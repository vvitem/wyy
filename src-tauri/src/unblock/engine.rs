use super::credentials::qq_credential_status;
use super::providers::resolve_source;
use super::validator::validate_audio_url;
use super::ytdlp;
use crate::api::{ApiError, NeteaseClient};
use crate::models::{PlayUrl, PlayVia, Track, TrackPrivilege};
use serde::{Deserialize, Serialize};
use std::{
    cmp::Ordering,
    collections::HashMap,
    path::PathBuf,
    time::{Duration, Instant},
};
use tokio::{
    sync::{Mutex, RwLock},
    time::{interval, timeout, MissedTickBehavior},
};

const HIT_TTL: Duration = Duration::from_secs(30 * 60);
const MISS_TTL: Duration = Duration::from_secs(2 * 60);
const PROVIDER_COOLDOWN: Duration = Duration::from_secs(10 * 60);
const PLAYBACK_FAILURE_COOLDOWN: Duration = Duration::from_secs(60);
const PROVIDER_FAILURE_THRESHOLD: u32 = 3;
const FALLBACK_TOTAL_BUDGET: Duration = Duration::from_secs(18);
const YTDLP_AVAILABILITY_TTL: Duration = Duration::from_secs(30);
const PLAYBACK_SOURCE_TTL: Duration = Duration::from_secs(60 * 60);
const MAX_PLAYBACK_SOURCE_ENTRIES: usize = 256;
const HEALTH_PROBE_INTERVAL: Duration = Duration::from_secs(15);
const HEALTH_PROBE_GRACE: Duration = Duration::from_secs(45);
const HEALTH_PROBE_UNAVAILABLE_RETRY: Duration = Duration::from_secs(30);
const EWMA_ALPHA: f64 = 0.25;
const CONFIDENCE_WEIGHT: f64 = 0.40;
const HEALTH_WEIGHT: f64 = 0.25;
const SPEED_WEIGHT: f64 = 0.15;
const QUALITY_WEIGHT: f64 = 0.10;
const HISTORY_WEIGHT: f64 = 0.10;
const DEFAULT_CONFIDENCE_SCORE: f64 = 0.75;
const DEFAULT_SPEED_SCORE: f64 = 0.50;
const DEFAULT_QUALITY_SCORE: f64 = 0.70;
const DEFAULT_HISTORY_SCORE: f64 = 0.50;
const SUPPORTED_SOURCES: &[&str] = &[
    "bodian",
    "kugou",
    "qq",
    "ytdlp",
    "bilivideo",
    "pyncmd",
    "kuwo",
    "custom",
];

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SourceMode {
    #[default]
    Auto,
    Fixed,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FailureBehavior {
    #[default]
    Skip,
    Stop,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnblockConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub high_confidence_only: bool,
    #[serde(default = "default_true")]
    pub validate_audio: bool,
    #[serde(default = "default_true")]
    pub auto_bypass_unhealthy: bool,
    #[serde(default)]
    pub mode: SourceMode,
    #[serde(default = "default_fixed_source")]
    pub fixed_source: String,
    #[serde(default = "default_sources")]
    pub source_priority: Vec<String>,
    #[serde(default)]
    pub custom_resolver_endpoint: String,
    #[serde(default)]
    pub failure_behavior: FailureBehavior,
}

fn default_true() -> bool {
    true
}

pub(crate) fn default_sources() -> Vec<String> {
    // Fast lane first; QQ is effectively skipped until credentials exist.
    // BiliVideo and pyncmd are enabled fallbacks by default. yt-dlp stays
    // opt-in because it requires an external binary, and Kuwo stays opt-in.
    vec![
        "bodian".into(),
        "kugou".into(),
        "qq".into(),
        "bilivideo".into(),
        "pyncmd".into(),
        "custom".into(),
    ]
}

fn default_fixed_source() -> String {
    "bodian".into()
}

impl Default for UnblockConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            high_confidence_only: true,
            validate_audio: true,
            auto_bypass_unhealthy: true,
            mode: SourceMode::Auto,
            fixed_source: default_fixed_source(),
            source_priority: default_sources(),
            custom_resolver_endpoint: String::new(),
            failure_behavior: FailureBehavior::Skip,
        }
    }
}

#[derive(Clone)]
enum CacheValue {
    Hit(PlayUrl),
    Miss,
}

struct CacheEntry {
    expires_at: Instant,
    value: CacheValue,
}

struct PlaybackSourceEntry {
    track: Track,
    source: String,
    expires_at: Instant,
}

fn quality_score(quality: &str) -> f64 {
    let quality = quality.to_ascii_lowercase();
    if quality.contains("flac") || quality.contains("lossless") || quality.contains("hires") {
        1.0
    } else if quality.contains("320") {
        0.90
    } else if quality.contains("256") {
        0.84
    } else if quality.contains("192") {
        0.76
    } else if quality.contains("128") {
        0.62
    } else if quality.contains("bilivideo") {
        0.78
    } else if quality.contains("ytdlp") {
        0.72
    } else {
        DEFAULT_QUALITY_SCORE
    }
}

fn update_ewma(slot: &mut Option<f64>, sample: f64) {
    let sample = sample.clamp(0.0, 1.0);
    *slot = Some(match *slot {
        Some(previous) => previous * (1.0 - EWMA_ALPHA) + sample * EWMA_ALPHA,
        None => sample,
    });
}

#[derive(Debug, Default)]
struct ProviderHealth {
    consecutive_failures: u32,
    successes: u64,
    misses: u64,
    errors: u64,
    average_latency_ms: Option<f64>,
    average_confidence: Option<f64>,
    average_quality_score: Option<f64>,
    retry_at: Option<Instant>,
    last_error: Option<String>,
    probe_track: Option<Track>,
    probing: bool,
}

impl ProviderHealth {
    fn record_latency(&mut self, latency_ms: f64) {
        self.average_latency_ms = Some(match self.average_latency_ms {
            Some(previous) => previous * (1.0 - EWMA_ALPHA) + latency_ms * EWMA_ALPHA,
            None => latency_ms,
        });
    }

    fn record_success_signals(&mut self, confidence: Option<f64>, quality: &str) {
        if let Some(confidence) = confidence.filter(|value| value.is_finite()) {
            update_ewma(&mut self.average_confidence, confidence);
        }
        update_ewma(&mut self.average_quality_score, quality_score(quality));
    }

    fn attempts(&self) -> u64 {
        self.successes
            .saturating_add(self.misses)
            .saturating_add(self.errors)
    }

    fn current_health_score(&self) -> f64 {
        if self.probing || self.retry_at.is_some() {
            return 0.0;
        }
        let attempts = self.attempts();
        if attempts == 0 {
            return 1.0;
        }
        let error_rate = self.errors as f64 / attempts as f64;
        let failure_pressure =
            (self.consecutive_failures as f64 / PROVIDER_FAILURE_THRESHOLD as f64).clamp(0.0, 1.0);
        ((1.0 - error_rate) * 0.75 + (1.0 - failure_pressure) * 0.25).clamp(0.0, 1.0)
    }

    fn speed_score(&self) -> f64 {
        self.average_latency_ms
            .map(|latency| 1.0 - (latency / 4_000.0).clamp(0.0, 1.0))
            .unwrap_or(DEFAULT_SPEED_SCORE)
    }

    fn historical_success_score(&self) -> f64 {
        let attempts = self.attempts();
        if attempts == 0 {
            DEFAULT_HISTORY_SCORE
        } else {
            self.successes as f64 / attempts as f64
        }
    }

    fn auto_score(&self) -> f64 {
        let confidence = self.average_confidence.unwrap_or(DEFAULT_CONFIDENCE_SCORE);
        let health = self.current_health_score();
        let speed = self.speed_score();
        let quality = self.average_quality_score.unwrap_or(DEFAULT_QUALITY_SCORE);
        let history = self.historical_success_score();
        (confidence * CONFIDENCE_WEIGHT
            + health * HEALTH_WEIGHT
            + speed * SPEED_WEIGHT
            + quality * QUALITY_WEIGHT
            + history * HISTORY_WEIGHT)
            .clamp(0.0, 1.0)
    }
}

fn source_lane(source: &str) -> u8 {
    match source {
        "bodian" | "kugou" | "qq" => 0,
        "ytdlp" | "bilivideo" => 1,
        "custom" => 2,
        "pyncmd" | "kuwo" => 3,
        _ => 4,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderHealthSnapshot {
    pub source: String,
    pub status: String,
    pub successes: u64,
    pub misses: u64,
    pub errors: u64,
    pub success_rate: f64,
    pub average_latency_ms: Option<u64>,
    pub average_confidence: Option<f64>,
    pub average_quality_score: Option<f64>,
    pub auto_score: f64,
    pub consecutive_failures: u32,
    pub cooldown_remaining_ms: u64,
    pub last_error: Option<String>,
}

pub struct UnblockRuntime {
    config: RwLock<UnblockConfig>,
    cache: Mutex<HashMap<String, CacheEntry>>,
    health: Mutex<HashMap<String, ProviderHealth>>,
    playback_sources: Mutex<HashMap<String, PlaybackSourceEntry>>,
    ytdlp_availability: Mutex<Option<(Instant, bool)>>,
    pub(crate) http: reqwest::Client,
}

impl Default for UnblockRuntime {
    fn default() -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(8))
            .redirect(reqwest::redirect::Policy::limited(4))
            .user_agent("WYYYY/0.3 gray-fallback-v2")
            .build()
            .expect("fallback http client");
        Self {
            config: RwLock::new(UnblockConfig::default()),
            cache: Mutex::new(HashMap::new()),
            health: Mutex::new(HashMap::new()),
            playback_sources: Mutex::new(HashMap::new()),
            ytdlp_availability: Mutex::new(None),
            http,
        }
    }
}

impl UnblockRuntime {
    pub async fn set_config(&self, mut config: UnblockConfig) {
        config.source_priority = normalize_source_priority(config.source_priority);
        config.fixed_source = normalize_fixed_source(&config.fixed_source);
        *self.config.write().await = config;
        self.cache.lock().await.clear();
        self.playback_sources.lock().await.clear();
    }

    async fn config(&self) -> UnblockConfig {
        self.config.read().await.clone()
    }

    pub async fn should_skip_failures(&self) -> bool {
        self.config.read().await.failure_behavior == FailureBehavior::Skip
    }

    async fn cached(&self, track_id: &str) -> Option<CacheValue> {
        let mut cache = self.cache.lock().await;
        let now = Instant::now();
        cache.retain(|_, entry| entry.expires_at > now);
        cache.get(track_id).map(|entry| entry.value.clone())
    }

    async fn remember(&self, track_id: String, value: CacheValue) {
        let ttl = match &value {
            CacheValue::Hit(_) => HIT_TTL,
            CacheValue::Miss => MISS_TTL,
        };
        self.cache.lock().await.insert(
            track_id,
            CacheEntry {
                expires_at: Instant::now() + ttl,
                value,
            },
        );
    }

    async fn remember_playback_source(&self, url: &str, track: &Track, source: &str) {
        let now = Instant::now();
        let mut sources = self.playback_sources.lock().await;
        sources.retain(|_, entry| entry.expires_at > now);
        while sources.len() >= MAX_PLAYBACK_SOURCE_ENTRIES {
            let Some(oldest_url) = sources
                .iter()
                .min_by_key(|(_, entry)| entry.expires_at)
                .map(|(url, _)| url.clone())
            else {
                break;
            };
            sources.remove(&oldest_url);
        }
        sources.insert(
            url.to_string(),
            PlaybackSourceEntry {
                track: track.clone(),
                source: source.to_string(),
                expires_at: now + PLAYBACK_SOURCE_TTL,
            },
        );
    }

    pub async fn report_playback_failure(&self, url: &str, error: String) -> bool {
        let attribution = {
            let now = Instant::now();
            let mut sources = self.playback_sources.lock().await;
            sources.retain(|_, entry| entry.expires_at > now);
            sources.remove(url)
        };
        let Some(attribution) = attribution else {
            return false;
        };

        self.cache.lock().await.remove(&attribution.track.id);
        if attribution.source == "bilivideo" {
            invalidate_bilivideo_asset(url).await;
        }

        let auto_bypass_unhealthy = self.config.read().await.auto_bypass_unhealthy;
        let mut health = self.health.lock().await;
        let state = health.entry(attribution.source).or_default();
        state.errors = state.errors.saturating_add(1);
        state.consecutive_failures = state.consecutive_failures.saturating_add(1);
        let error: String = error.chars().take(240).collect();
        state.last_error = Some(format!("播放器反馈：{error}"));
        if auto_bypass_unhealthy {
            let cooldown = if state.consecutive_failures >= PROVIDER_FAILURE_THRESHOLD {
                PROVIDER_COOLDOWN
            } else {
                PLAYBACK_FAILURE_COOLDOWN
            };
            state.retry_at = Some(Instant::now() + cooldown);
            state.probe_track = Some(attribution.track);
            state.probing = false;
        }
        true
    }

    async fn ordered_sources(&self, configured: &[String]) -> Vec<String> {
        let health = self.health.lock().await;
        let positions: HashMap<&str, usize> = configured
            .iter()
            .enumerate()
            .map(|(index, source)| (source.as_str(), index))
            .collect();
        let mut ordered = configured.to_vec();
        ordered.sort_by(|left, right| {
            let lane_order = source_lane(left).cmp(&source_lane(right));
            if lane_order != Ordering::Equal {
                return lane_order;
            }
            let left_score = health
                .get(left)
                .map(ProviderHealth::auto_score)
                .unwrap_or_else(|| ProviderHealth::default().auto_score());
            let right_score = health
                .get(right)
                .map(ProviderHealth::auto_score)
                .unwrap_or_else(|| ProviderHealth::default().auto_score());
            right_score
                .partial_cmp(&left_score)
                .unwrap_or(Ordering::Equal)
                .then_with(|| positions[left.as_str()].cmp(&positions[right.as_str()]))
        });
        ordered
    }

    async fn ytdlp_available(&self) -> bool {
        let now = Instant::now();
        if let Some((checked_at, available)) = *self.ytdlp_availability.lock().await {
            if now.duration_since(checked_at) < YTDLP_AVAILABILITY_TTL {
                return available;
            }
        }

        let available = ytdlp::available().await;
        *self.ytdlp_availability.lock().await = Some((Instant::now(), available));
        available
    }

    async fn source_available(&self, source: &str) -> bool {
        match source {
            "qq" => qq_credential_status().configured,
            "ytdlp" => self.ytdlp_available().await,
            _ => true,
        }
    }

    async fn provider_ready(&self, source: &str, bypass_unhealthy: bool) -> bool {
        if !bypass_unhealthy {
            return true;
        }
        let now = Instant::now();
        let mut health = self.health.lock().await;
        let Some(state) = health.get_mut(source) else {
            return true;
        };
        let Some(retry_at) = state.retry_at else {
            return !state.probing;
        };
        if retry_at > now {
            return false;
        }

        let overdue = now.duration_since(retry_at);
        if state.probing || state.probe_track.is_some() {
            if overdue <= HEALTH_PROBE_GRACE {
                return false;
            }
            // Fail open if the background probe task is unavailable or wedged.
            state.probing = false;
            state.probe_track = None;
        }
        state.retry_at = None;
        state.consecutive_failures = 0;
        true
    }

    async fn provider_succeeded(
        &self,
        source: &str,
        elapsed: Duration,
        confidence: Option<f64>,
        quality: &str,
    ) {
        let mut health = self.health.lock().await;
        let state = health.entry(source.to_string()).or_default();
        state.successes = state.successes.saturating_add(1);
        state.consecutive_failures = 0;
        state.retry_at = None;
        state.last_error = None;
        state.probe_track = None;
        state.probing = false;
        state.record_latency(elapsed.as_secs_f64() * 1000.0);
        state.record_success_signals(confidence, quality);
    }

    async fn provider_missed(&self, source: &str, elapsed: Duration) {
        let mut health = self.health.lock().await;
        let state = health.entry(source.to_string()).or_default();
        state.misses = state.misses.saturating_add(1);
        state.consecutive_failures = 0;
        state.probe_track = None;
        state.probing = false;
        state.record_latency(elapsed.as_secs_f64() * 1000.0);
    }

    async fn provider_failed(
        &self,
        source: &str,
        track: &Track,
        elapsed: Duration,
        error: String,
        auto_bypass_unhealthy: bool,
    ) {
        let mut health = self.health.lock().await;
        let state = health.entry(source.to_string()).or_default();
        state.errors = state.errors.saturating_add(1);
        state.consecutive_failures = state.consecutive_failures.saturating_add(1);
        state.last_error = Some(error);
        state.record_latency(elapsed.as_secs_f64() * 1000.0);
        if auto_bypass_unhealthy && state.consecutive_failures >= PROVIDER_FAILURE_THRESHOLD {
            state.retry_at = Some(Instant::now() + PROVIDER_COOLDOWN);
            state.probe_track = Some(track.clone());
            state.probing = false;
        }
    }

    async fn claim_due_probe(&self, config: &UnblockConfig) -> Option<(String, Track)> {
        if !config.enabled || !config.auto_bypass_unhealthy || config.mode != SourceMode::Auto {
            return None;
        }

        let now = Instant::now();
        let mut health = self.health.lock().await;
        for source in &config.source_priority {
            let Some(state) = health.get_mut(source) else {
                continue;
            };
            if state.probing || state.retry_at.is_none_or(|retry_at| retry_at > now) {
                continue;
            }
            let Some(track) = state.probe_track.clone() else {
                continue;
            };
            state.probing = true;
            return Some((source.clone(), track));
        }
        None
    }

    async fn defer_probe(&self, source: &str) {
        let mut health = self.health.lock().await;
        if let Some(state) = health.get_mut(source) {
            state.probing = false;
            state.retry_at = Some(Instant::now() + HEALTH_PROBE_UNAVAILABLE_RETRY);
        }
    }

    async fn provider_probe_succeeded(
        &self,
        source: &str,
        elapsed: Duration,
        confidence: Option<f64>,
        quality: &str,
    ) {
        let mut health = self.health.lock().await;
        let state = health.entry(source.to_string()).or_default();
        state.successes = state.successes.saturating_add(1);
        state.consecutive_failures = 0;
        state.retry_at = None;
        state.last_error = None;
        state.probe_track = None;
        state.probing = false;
        state.record_latency(elapsed.as_secs_f64() * 1000.0);
        state.record_success_signals(confidence, quality);
    }

    async fn provider_probe_failed(&self, source: &str, elapsed: Duration, error: String) {
        let mut health = self.health.lock().await;
        let state = health.entry(source.to_string()).or_default();
        state.errors = state.errors.saturating_add(1);
        state.consecutive_failures = state
            .consecutive_failures
            .saturating_add(1)
            .max(PROVIDER_FAILURE_THRESHOLD);
        let error: String = error.chars().take(220).collect();
        state.last_error = Some(format!("后台探针：{error}"));
        state.retry_at = Some(Instant::now() + PROVIDER_COOLDOWN);
        state.probing = false;
        state.record_latency(elapsed.as_secs_f64() * 1000.0);
    }

    async fn run_due_health_probe(&self) {
        let config = self.config().await;
        let Some((source, track)) = self.claim_due_probe(&config).await else {
            return;
        };

        if !self.source_available(&source).await {
            self.defer_probe(&source).await;
            return;
        }

        let started = Instant::now();
        let result = match resolve_source(&self.http, &source, &track, &config).await {
            Ok(Some(resolved)) => {
                let success_signals = (resolved.confidence, resolved.quality.clone());
                if config.validate_audio && !resolved.prevalidated {
                    validate_audio_url(&self.http, &track, &resolved.url, resolved.duration_ms)
                        .await
                        .map(|_| success_signals)
                } else {
                    Ok(success_signals)
                }
            }
            Ok(None) => Err("未找到可验证候选".to_string()),
            Err(error) => Err(error),
        };

        match result {
            Ok((confidence, quality)) => {
                eprintln!(
                    "[wyyyy] health probe recovered source={source} track={}",
                    track.id
                );
                self.provider_probe_succeeded(&source, started.elapsed(), confidence, &quality)
                    .await;
            }
            Err(error) => {
                eprintln!(
                    "[wyyyy] health probe failed source={source} track={} error={error}",
                    track.id
                );
                self.provider_probe_failed(&source, started.elapsed(), error)
                    .await;
            }
        }
    }

    pub async fn health_probe_loop(&self) {
        let mut ticker = interval(HEALTH_PROBE_INTERVAL);
        ticker.set_missed_tick_behavior(MissedTickBehavior::Skip);
        // Consume Tokio interval's immediate first tick. There is nothing to
        // probe at startup and this keeps recovery traffic intentionally paced.
        ticker.tick().await;
        loop {
            ticker.tick().await;
            self.run_due_health_probe().await;
        }
    }

    pub async fn health_snapshot(&self) -> Vec<ProviderHealthSnapshot> {
        let qq_configured = qq_credential_status().configured;
        let ytdlp_available = self.ytdlp_available().await;
        let health = self.health.lock().await;
        let now = Instant::now();
        SUPPORTED_SOURCES
            .iter()
            .map(|source| {
                let state = health.get(*source);
                let successes = state.map(|value| value.successes).unwrap_or(0);
                let misses = state.map(|value| value.misses).unwrap_or(0);
                let errors = state.map(|value| value.errors).unwrap_or(0);
                let total = successes.saturating_add(misses).saturating_add(errors);
                let cooldown_remaining_ms = state
                    .and_then(|value| value.retry_at)
                    .and_then(|retry_at| retry_at.checked_duration_since(now))
                    .map(|duration| duration.as_millis().min(u64::MAX as u128) as u64)
                    .unwrap_or(0);
                let status = if *source == "qq" && !qq_configured {
                    "login-required"
                } else if *source == "ytdlp" && !ytdlp_available {
                    "unavailable"
                } else if state.is_some_and(|value| value.probing) {
                    "probing"
                } else if cooldown_remaining_ms > 0 {
                    "cooldown"
                } else if errors > 0 && successes == 0 {
                    "degraded"
                } else if total == 0 {
                    "unknown"
                } else {
                    "healthy"
                };
                ProviderHealthSnapshot {
                    source: (*source).to_string(),
                    status: status.to_string(),
                    successes,
                    misses,
                    errors,
                    success_rate: if total == 0 {
                        0.0
                    } else {
                        successes as f64 / total as f64
                    },
                    average_latency_ms: state
                        .and_then(|value| value.average_latency_ms)
                        .map(|value| value.max(0.0).round() as u64),
                    average_confidence: state.and_then(|value| value.average_confidence),
                    average_quality_score: state.and_then(|value| value.average_quality_score),
                    auto_score: state
                        .map(ProviderHealth::auto_score)
                        .unwrap_or_else(|| ProviderHealth::default().auto_score()),
                    consecutive_failures: state
                        .map(|value| value.consecutive_failures)
                        .unwrap_or(0),
                    cooldown_remaining_ms,
                    last_error: state.and_then(|value| value.last_error.clone()),
                }
            })
            .collect()
    }
}

async fn invalidate_bilivideo_asset(url: &str) {
    let Some((_, encoded_path)) = url.split_once("localhost/") else {
        return;
    };
    let Ok(decoded_path) = urlencoding::decode(encoded_path) else {
        return;
    };
    let path = PathBuf::from(decoded_path.as_ref());
    let cache_dir = dirs::cache_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("wyyyy")
        .join("media");
    let valid_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with("bilivideo-") && name.ends_with(".m4a"));
    if path.parent() == Some(cache_dir.as_path()) && valid_name {
        let _ = tokio::fs::remove_file(path).await;
    }
}

fn normalize_fixed_source(source: &str) -> String {
    let source = source.trim().to_ascii_lowercase();
    if SUPPORTED_SOURCES.contains(&source.as_str()) {
        source
    } else {
        default_fixed_source()
    }
}

pub(crate) fn normalize_source_priority(sources: Vec<String>) -> Vec<String> {
    let mut normalized = Vec::new();
    for source in sources {
        let source = source.trim().to_ascii_lowercase();
        if source == "official" || source.is_empty() || normalized.contains(&source) {
            continue;
        }
        if SUPPORTED_SOURCES.contains(&source.as_str()) {
            normalized.push(source);
        }
    }
    if normalized.is_empty() {
        default_sources()
    } else {
        normalized
    }
}

async fn fallback_inner(runtime: &UnblockRuntime, track: &Track) -> Result<PlayUrl, String> {
    let config = runtime.config().await;
    if !config.enabled {
        return Err("灰歌回退已关闭".into());
    }

    if let Some(cached) = runtime.cached(&track.id).await {
        return match cached {
            CacheValue::Hit(url) => Ok(url),
            CacheValue::Miss => Err("当前歌曲暂无可用回退音源".into()),
        };
    }

    let sources = match config.mode {
        SourceMode::Auto => runtime.ordered_sources(&config.source_priority).await,
        SourceMode::Fixed => vec![normalize_fixed_source(&config.fixed_source)],
    };

    for source in &sources {
        if !runtime.source_available(source).await {
            continue;
        }
        let should_bypass = config.mode == SourceMode::Auto && config.auto_bypass_unhealthy;
        if !runtime.provider_ready(source, should_bypass).await {
            continue;
        }
        let started = Instant::now();
        match resolve_source(&runtime.http, source, track, &config).await {
            Ok(Some(resolved)) => {
                let prevalidated = resolved.prevalidated;
                if config.validate_audio && !prevalidated {
                    match validate_audio_url(
                        &runtime.http,
                        track,
                        &resolved.url,
                        resolved.duration_ms,
                    )
                    .await
                    {
                        Ok(validation) => {
                            let _ = (&validation.content_type, validation.content_length);
                        }
                        Err(error) => {
                            eprintln!(
                                "[wyyyy] fallback validation source={source} track={} error={error}",
                                track.id
                            );
                            runtime
                                .provider_failed(
                                    source,
                                    track,
                                    started.elapsed(),
                                    error,
                                    config.auto_bypass_unhealthy,
                                )
                                .await;
                            continue;
                        }
                    }
                }

                runtime
                    .provider_succeeded(
                        source,
                        started.elapsed(),
                        resolved.confidence,
                        &resolved.quality,
                    )
                    .await;
                let validation_suffix = if prevalidated {
                    " · 已缓存验证"
                } else if config.validate_audio {
                    " · 已预验证"
                } else {
                    ""
                };
                let message = resolved
                    .confidence
                    .map(|score| {
                        format!(
                            "已解锁 · {} · {:.0}%{}",
                            resolved.source,
                            score * 100.0,
                            validation_suffix
                        )
                    })
                    .unwrap_or_else(|| {
                        format!("已解锁 · {}{}", resolved.source, validation_suffix)
                    });
                let url = PlayUrl {
                    url: resolved.url,
                    quality: resolved.quality,
                    via: PlayVia::Unblock,
                    message: Some(message),
                };
                runtime
                    .remember_playback_source(&url.url, track, source)
                    .await;
                if !prevalidated {
                    runtime
                        .remember(track.id.clone(), CacheValue::Hit(url.clone()))
                        .await;
                }
                return Ok(url);
            }
            Ok(None) => {
                runtime.provider_missed(source, started.elapsed()).await;
            }
            Err(error) => {
                eprintln!(
                    "[wyyyy] fallback source={source} track={} error={error}",
                    track.id
                );
                runtime
                    .provider_failed(
                        source,
                        track,
                        started.elapsed(),
                        error,
                        config.auto_bypass_unhealthy,
                    )
                    .await;
            }
        }
    }

    runtime.remember(track.id.clone(), CacheValue::Miss).await;
    if config.mode == SourceMode::Fixed {
        Err(format!("指定音源 {} 暂无可用播放地址", config.fixed_source))
    } else {
        Err("当前歌曲暂无可用回退音源".into())
    }
}

async fn fallback(runtime: &UnblockRuntime, track: &Track) -> Result<PlayUrl, String> {
    match timeout(FALLBACK_TOTAL_BUDGET, fallback_inner(runtime, track)).await {
        Ok(result) => result,
        Err(_) => Err(format!(
            "灰歌回退总耗时超过 {} 秒",
            FALLBACK_TOTAL_BUDGET.as_secs()
        )),
    }
}

pub async fn resolve_play_url(
    client: &NeteaseClient,
    runtime: &UnblockRuntime,
    track: &Track,
) -> Result<PlayUrl, String> {
    let config = runtime.config().await;
    match client.resolve_official_url(track).await {
        Ok(url)
            if config.enabled
                && (track.privilege == TrackPrivilege::Trial
                    || url.message.as_deref() == Some("试听")) =>
        {
            match fallback(runtime, track).await {
                Ok(unblocked) => Ok(unblocked),
                Err(_) => Ok(url),
            }
        }
        Ok(url) => Ok(url),
        Err(ApiError::NotPlayable) if config.enabled => fallback(runtime, track).await,
        Err(ApiError::NotPlayable) => Err("当前歌曲暂无可用音源".into()),
        Err(error) if config.enabled => fallback(runtime, track)
            .await
            .map_err(|fallback_error| format!("{error}；{fallback_error}")),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        default_sources, normalize_source_priority, quality_score, source_lane, FailureBehavior,
        ProviderHealth, SourceMode, UnblockConfig, UnblockRuntime, CONFIDENCE_WEIGHT,
        HEALTH_PROBE_GRACE, HEALTH_WEIGHT, HISTORY_WEIGHT, QUALITY_WEIGHT, SPEED_WEIGHT,
    };
    use crate::models::{Track, TrackPrivilege};
    use std::time::{Duration, Instant};

    fn track() -> Track {
        Track {
            id: "1".into(),
            name: "Example Song".into(),
            artists: vec!["Example Artist".into()],
            album: "Example Album".into(),
            cover_url: String::new(),
            duration_ms: 200_000,
            privilege: TrackPrivilege::Gray,
            source_hint: None,
        }
    }

    #[test]
    fn default_provider_order_includes_pyncmd_fallback() {
        assert_eq!(
            default_sources(),
            vec![
                "bodian",
                "kugou",
                "qq",
                "bilivideo",
                "pyncmd",
                "custom"
            ]
        );
    }

    #[test]
    fn external_binary_and_kuwo_sources_are_opt_in() {
        let config = UnblockConfig::default();
        assert_eq!(config.mode, SourceMode::Auto);
        assert_eq!(config.fixed_source, "bodian");
        assert!(config.source_priority.iter().any(|item| item == "pyncmd"));
        for source in ["kuwo", "ytdlp"] {
            assert!(!config.source_priority.iter().any(|item| item == source));
        }
    }

    #[test]
    fn unknown_sources_are_removed() {
        assert_eq!(
            normalize_source_priority(vec![
                "official".into(),
                "bodian".into(),
                "unknown".into(),
                "ytdlp".into(),
            ]),
            vec!["bodian", "ytdlp"]
        );
    }

    #[test]
    fn health_score_uses_requested_five_factor_weights() {
        let total =
            CONFIDENCE_WEIGHT + HEALTH_WEIGHT + SPEED_WEIGHT + QUALITY_WEIGHT + HISTORY_WEIGHT;
        assert!((total - 1.0).abs() < f64::EPSILON);

        let strong = ProviderHealth {
            successes: 8,
            misses: 1,
            errors: 1,
            average_latency_ms: Some(400.0),
            average_confidence: Some(0.97),
            average_quality_score: Some(0.90),
            ..ProviderHealth::default()
        };
        let weak = ProviderHealth {
            successes: 3,
            misses: 4,
            errors: 3,
            average_latency_ms: Some(2_500.0),
            average_confidence: Some(0.78),
            average_quality_score: Some(0.62),
            ..ProviderHealth::default()
        };
        assert!(strong.auto_score() > weak.auto_score());
        assert!(source_lane("kugou") < source_lane("bilivideo"));
    }

    #[test]
    fn health_score_prioritizes_confidence_when_other_signals_match() {
        let high_confidence = ProviderHealth {
            successes: 5,
            misses: 1,
            average_latency_ms: Some(700.0),
            average_confidence: Some(0.98),
            average_quality_score: Some(0.80),
            ..ProviderHealth::default()
        };
        let lower_confidence = ProviderHealth {
            average_confidence: Some(0.80),
            ..ProviderHealth {
                successes: 5,
                misses: 1,
                average_latency_ms: Some(700.0),
                average_quality_score: Some(0.80),
                ..ProviderHealth::default()
            }
        };
        assert!(high_confidence.auto_score() > lower_confidence.auto_score());
    }

    #[test]
    fn open_circuit_zeroes_current_health_component() {
        let healthy = ProviderHealth {
            successes: 4,
            average_confidence: Some(0.95),
            average_quality_score: Some(0.90),
            average_latency_ms: Some(500.0),
            ..ProviderHealth::default()
        };
        let cooling = ProviderHealth {
            retry_at: Some(Instant::now() + Duration::from_secs(60)),
            ..ProviderHealth {
                successes: 4,
                average_confidence: Some(0.95),
                average_quality_score: Some(0.90),
                average_latency_ms: Some(500.0),
                ..ProviderHealth::default()
            }
        };
        assert_eq!(cooling.current_health_score(), 0.0);
        assert!(healthy.auto_score() > cooling.auto_score());
    }

    #[test]
    fn quality_labels_map_to_monotonic_scores() {
        assert!(quality_score("qq-flac") > quality_score("bodian-320"));
        assert!(quality_score("bodian-320") > quality_score("qq-128"));
        assert!(quality_score("bilivideo-cache") > quality_score("ytdlp"));
    }

    #[test]
    fn safety_features_default_on() {
        let config = UnblockConfig::default();
        assert!(config.high_confidence_only);
        assert!(config.validate_audio);
        assert!(config.auto_bypass_unhealthy);
        assert_eq!(config.failure_behavior, FailureBehavior::Skip);
    }

    #[tokio::test]
    async fn playback_failure_is_attributed_once_and_schedules_probe() {
        let runtime = UnblockRuntime::default();
        let track = track();
        runtime
            .remember_playback_source("https://audio.example/test.mp3", &track, "kugou")
            .await;
        assert!(
            runtime
                .report_playback_failure(
                    "https://audio.example/test.mp3",
                    "MEDIA_ERR_NETWORK".into()
                )
                .await
        );
        assert!(
            !runtime
                .report_playback_failure(
                    "https://audio.example/test.mp3",
                    "MEDIA_ERR_NETWORK".into()
                )
                .await
        );

        let health = runtime.health.lock().await;
        let state = health.get("kugou").expect("kugou health");
        assert_eq!(state.errors, 1);
        assert_eq!(state.consecutive_failures, 1);
        assert!(state.retry_at.is_some());
        assert_eq!(
            state.probe_track.as_ref().map(|track| track.id.as_str()),
            Some("1")
        );
    }

    #[tokio::test]
    async fn due_probe_is_claimed_and_marked_in_progress() {
        let runtime = UnblockRuntime::default();
        runtime.health.lock().await.insert(
            "kugou".into(),
            ProviderHealth {
                consecutive_failures: 3,
                retry_at: Some(Instant::now() - Duration::from_secs(1)),
                probe_track: Some(track()),
                ..ProviderHealth::default()
            },
        );

        let (source, probe_track) = runtime
            .claim_due_probe(&UnblockConfig::default())
            .await
            .expect("due probe");
        assert_eq!(source, "kugou");
        assert_eq!(probe_track.id, "1");
        assert!(
            runtime
                .health
                .lock()
                .await
                .get("kugou")
                .expect("health")
                .probing
        );
    }

    #[tokio::test]
    async fn provider_waits_for_probe_then_fails_open_after_grace() {
        let runtime = UnblockRuntime::default();
        runtime.health.lock().await.insert(
            "kugou".into(),
            ProviderHealth {
                consecutive_failures: 3,
                retry_at: Some(Instant::now() - Duration::from_secs(1)),
                probe_track: Some(track()),
                ..ProviderHealth::default()
            },
        );
        assert!(!runtime.provider_ready("kugou", true).await);

        {
            let mut health = runtime.health.lock().await;
            let state = health.get_mut("kugou").expect("health");
            state.retry_at = Some(Instant::now() - HEALTH_PROBE_GRACE - Duration::from_secs(1));
        }
        assert!(runtime.provider_ready("kugou", true).await);
        let health = runtime.health.lock().await;
        let state = health.get("kugou").expect("health");
        assert!(state.retry_at.is_none());
        assert!(state.probe_track.is_none());
        assert_eq!(state.consecutive_failures, 0);
    }

    #[tokio::test]
    async fn successful_probe_closes_circuit_without_waiting_for_user_traffic() {
        let runtime = UnblockRuntime::default();
        runtime.health.lock().await.insert(
            "kugou".into(),
            ProviderHealth {
                consecutive_failures: 3,
                errors: 3,
                retry_at: Some(Instant::now()),
                last_error: Some("boom".into()),
                probe_track: Some(track()),
                probing: true,
                ..ProviderHealth::default()
            },
        );

        runtime
            .provider_probe_succeeded("kugou", Duration::from_millis(120), Some(0.96), "kugou-320")
            .await;
        let health = runtime.health.lock().await;
        let state = health.get("kugou").expect("health");
        assert_eq!(state.successes, 1);
        assert_eq!(state.consecutive_failures, 0);
        assert!(state.retry_at.is_none());
        assert!(state.last_error.is_none());
        assert!(state.probe_track.is_none());
        assert!(!state.probing);
        assert_eq!(state.average_confidence, Some(0.96));
        assert_eq!(state.average_quality_score, Some(0.90));
    }
}
