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
    time::timeout,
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
const EWMA_ALPHA: f64 = 0.25;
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
    // BiliVideo is the built-in slow fallback. yt-dlp stays opt-in because it
    // requires an external binary. pyncmd and Kuwo remain compatibility-only.
    vec![
        "bodian".into(),
        "kugou".into(),
        "qq".into(),
        "bilivideo".into(),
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
    track_id: String,
    source: String,
    expires_at: Instant,
}

#[derive(Debug, Default)]
struct ProviderHealth {
    consecutive_failures: u32,
    successes: u64,
    misses: u64,
    errors: u64,
    average_latency_ms: Option<f64>,
    retry_at: Option<Instant>,
    last_error: Option<String>,
}

impl ProviderHealth {
    fn record_latency(&mut self, latency_ms: f64) {
        self.average_latency_ms = Some(match self.average_latency_ms {
            Some(previous) => previous * (1.0 - EWMA_ALPHA) + latency_ms * EWMA_ALPHA,
            None => latency_ms,
        });
    }

    fn attempts(&self) -> u64 {
        self.successes
            .saturating_add(self.misses)
            .saturating_add(self.errors)
    }

    fn auto_score(&self) -> f64 {
        let attempts = self.attempts();
        if attempts < 3 {
            return 0.5;
        }
        let success_rate = self.successes as f64 / attempts as f64;
        let error_rate = self.errors as f64 / attempts as f64;
        let latency_score = self
            .average_latency_ms
            .map(|latency| 1.0 - (latency / 4_000.0).clamp(0.0, 1.0))
            .unwrap_or(0.5);
        success_rate * 0.55 + latency_score * 0.25 + (1.0 - error_rate) * 0.20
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

    async fn remember_playback_source(&self, url: &str, track_id: &str, source: &str) {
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
                track_id: track_id.to_string(),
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

        self.cache.lock().await.remove(&attribution.track_id);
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
                .unwrap_or(0.5);
            let right_score = health
                .get(right)
                .map(ProviderHealth::auto_score)
                .unwrap_or(0.5);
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
        let mut health = self.health.lock().await;
        let Some(state) = health.get_mut(source) else {
            return true;
        };
        if let Some(retry_at) = state.retry_at {
            if retry_at > Instant::now() {
                return false;
            }
            state.retry_at = None;
            state.consecutive_failures = 0;
        }
        true
    }

    async fn provider_succeeded(&self, source: &str, elapsed: Duration) {
        let mut health = self.health.lock().await;
        let state = health.entry(source.to_string()).or_default();
        state.successes = state.successes.saturating_add(1);
        state.consecutive_failures = 0;
        state.retry_at = None;
        state.last_error = None;
        state.record_latency(elapsed.as_secs_f64() * 1000.0);
    }

    async fn provider_missed(&self, source: &str, elapsed: Duration) {
        let mut health = self.health.lock().await;
        let state = health.entry(source.to_string()).or_default();
        state.misses = state.misses.saturating_add(1);
        state.consecutive_failures = 0;
        state.record_latency(elapsed.as_secs_f64() * 1000.0);
    }

    async fn provider_failed(
        &self,
        source: &str,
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
                                    started.elapsed(),
                                    error,
                                    config.auto_bypass_unhealthy,
                                )
                                .await;
                            continue;
                        }
                    }
                }

                runtime.provider_succeeded(source, started.elapsed()).await;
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
                    .remember_playback_source(&url.url, &track.id, source)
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
        default_sources, normalize_source_priority, source_lane, FailureBehavior, ProviderHealth,
        SourceMode, UnblockConfig, UnblockRuntime,
    };

    #[test]
    fn default_provider_order_has_fast_then_builtin_slow_lane() {
        assert_eq!(
            default_sources(),
            vec!["bodian", "kugou", "qq", "bilivideo", "custom"]
        );
    }

    #[test]
    fn compatibility_and_external_binary_sources_are_opt_in() {
        let config = UnblockConfig::default();
        assert_eq!(config.mode, SourceMode::Auto);
        assert_eq!(config.fixed_source, "bodian");
        for source in ["pyncmd", "kuwo", "ytdlp"] {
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
    fn health_score_rewards_success_and_lower_latency() {
        let fast = ProviderHealth {
            successes: 8,
            misses: 1,
            errors: 1,
            average_latency_ms: Some(400.0),
            ..ProviderHealth::default()
        };
        let weak = ProviderHealth {
            successes: 3,
            misses: 4,
            errors: 3,
            average_latency_ms: Some(2_500.0),
            ..ProviderHealth::default()
        };
        assert!(fast.auto_score() > weak.auto_score());
        assert!(source_lane("kugou") < source_lane("bilivideo"));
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
    async fn playback_failure_is_attributed_once_and_temporarily_bypassed() {
        let runtime = UnblockRuntime::default();
        runtime
            .remember_playback_source("https://audio.example/test.mp3", "1", "kugou")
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
    }
}
