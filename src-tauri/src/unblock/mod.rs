//! Gray-track / unavailable-track fallback pipeline.
//!
//! NetEase is always attempted first. When the official player URL is unavailable,
//! WYYYY can resolve the same track from built-in fallback providers. The provider
//! behavior is independently implemented for this project and intentionally keeps
//! stricter metadata matching than the simple first-result strategy used by many
//! unblock clients.

use crate::api::{ApiError, NeteaseClient};
use crate::models::{PlayUrl, PlayVia, Track, TrackPrivilege};
use md5::{Digest, Md5};
use reqwest::header::USER_AGENT;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};
use tokio::sync::{Mutex, RwLock};

const HIT_TTL: Duration = Duration::from_secs(30 * 60);
const MISS_TTL: Duration = Duration::from_secs(2 * 60);
const PROVIDER_COOLDOWN: Duration = Duration::from_secs(60);
const PROVIDER_FAILURE_THRESHOLD: u8 = 3;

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

fn default_sources() -> Vec<String> {
    // Kuwo is intentionally opt-in for automatic fallback because its current
    // convert_url endpoint may return a spoken mobile-app placeholder.
    vec!["pyncmd".into(), "kugou".into(), "custom".into()]
}

fn default_fixed_source() -> String {
    "pyncmd".into()
}

impl Default for UnblockConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            high_confidence_only: true,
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

#[derive(Default)]
struct ProviderHealth {
    failures: u8,
    retry_at: Option<Instant>,
}

pub struct UnblockRuntime {
    config: RwLock<UnblockConfig>,
    cache: Mutex<HashMap<String, CacheEntry>>,
    health: Mutex<HashMap<String, ProviderHealth>>,
    http: reqwest::Client,
}

impl Default for UnblockRuntime {
    fn default() -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(8))
            .redirect(reqwest::redirect::Policy::limited(4))
            .user_agent("WYYYY/0.3 gray-fallback")
            .build()
            .expect("fallback http client");
        Self {
            config: RwLock::new(UnblockConfig::default()),
            cache: Mutex::new(HashMap::new()),
            health: Mutex::new(HashMap::new()),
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
        self.health.lock().await.clear();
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

    async fn provider_ready(&self, source: &str) -> bool {
        let mut health = self.health.lock().await;
        let Some(state) = health.get_mut(source) else {
            return true;
        };
        if let Some(retry_at) = state.retry_at {
            if retry_at > Instant::now() {
                return false;
            }
            state.retry_at = None;
            state.failures = 0;
        }
        true
    }

    async fn provider_succeeded(&self, source: &str) {
        self.health.lock().await.remove(source);
    }

    async fn provider_failed(&self, source: &str) {
        let mut health = self.health.lock().await;
        let state = health.entry(source.to_string()).or_default();
        state.failures = state.failures.saturating_add(1);
        if state.failures >= PROVIDER_FAILURE_THRESHOLD {
            state.failures = 0;
            state.retry_at = Some(Instant::now() + PROVIDER_COOLDOWN);
        }
    }
}

fn normalize_fixed_source(source: &str) -> String {
    let source = source.trim().to_ascii_lowercase();
    if matches!(source.as_str(), "pyncmd" | "kugou" | "kuwo" | "custom") {
        source
    } else {
        default_fixed_source()
    }
}

fn normalize_source_priority(sources: Vec<String>) -> Vec<String> {
    let mut normalized = Vec::new();
    for source in sources {
        let source = source.trim().to_ascii_lowercase();
        if source == "official" || source.is_empty() || normalized.contains(&source) {
            continue;
        }
        if matches!(source.as_str(), "pyncmd" | "kugou" | "kuwo" | "custom") {
            normalized.push(source);
        }
    }
    if normalized.is_empty() {
        default_sources()
    } else {
        normalized
    }
}

fn normalize(value: &str) -> String {
    value
        .chars()
        .filter(|ch| ch.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn text_score(left: &str, right: &str) -> f64 {
    let left = normalize(left);
    let right = normalize(right);
    if left.is_empty() || right.is_empty() {
        return 0.0;
    }
    if left == right {
        return 1.0;
    }
    if left.len().min(right.len()) >= 3 && (left.contains(&right) || right.contains(&left)) {
        return 0.85;
    }
    0.0
}

fn artist_score(expected: &[String], candidate: &[String]) -> f64 {
    expected
        .iter()
        .flat_map(|left| candidate.iter().map(move |right| text_score(left, right)))
        .fold(0.0, f64::max)
}

fn duration_score(expected: u64, candidate: Option<u64>) -> f64 {
    let Some(candidate) = candidate else {
        return 0.0;
    };
    let delta = expected.abs_diff(candidate);
    match delta {
        0..=5_000 => 1.0,
        5_001..=8_000 => 0.6,
        8_001..=12_000 => 0.3,
        _ => 0.0,
    }
}

fn candidate_score(
    track: &Track,
    name: &str,
    artists: &[String],
    album: &str,
    duration_ms: Option<u64>,
) -> f64 {
    text_score(&track.name, name) * 0.35
        + artist_score(&track.artists, artists) * 0.35
        + text_score(&track.album, album) * 0.10
        + duration_score(track.duration_ms, duration_ms) * 0.20
}

fn accepted_candidate(
    track: &Track,
    name: &str,
    artists: &[String],
    album: &str,
    duration_ms: Option<u64>,
    high_confidence_only: bool,
) -> Option<f64> {
    let title = text_score(&track.name, name);
    let artist = artist_score(&track.artists, artists);
    if !name.is_empty() && title < 0.85 {
        return None;
    }
    if !artists.is_empty() && artist < 0.85 {
        return None;
    }
    let score = candidate_score(track, name, artists, album, duration_ms);
    let threshold = if high_confidence_only { 0.90 } else { 0.75 };
    (score + 1e-9 >= threshold).then_some(score)
}

fn string_value(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(value)) => value.clone(),
        Some(Value::Number(value)) => value.to_string(),
        _ => String::new(),
    }
}

fn int_value(value: Option<&Value>) -> Option<i64> {
    match value {
        Some(Value::Number(value)) => value.as_i64(),
        Some(Value::String(value)) => value.parse().ok(),
        _ => None,
    }
}

fn get_string(item: &Value, keys: &[&str]) -> String {
    keys.iter()
        .find_map(|key| {
            let value = string_value(item.get(*key));
            (!value.is_empty()).then_some(value)
        })
        .unwrap_or_default()
}

fn provider_keyword(track: &Track) -> String {
    match track.artists.first() {
        Some(artist) if !artist.trim().is_empty() => format!("{} {}", track.name, artist),
        _ => track.name.clone(),
    }
}

fn normalize_audio_url(raw: &str) -> Result<String, String> {
    let mut url = url::Url::parse(raw.trim())
        .map_err(|error| format!("回退音源返回了无效播放地址：{error}"))?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "::1"));
    if url.scheme() == "http" && !local {
        let _ = url.set_scheme("https");
    }
    if url.scheme() != "https" && !(url.scheme() == "http" && local) {
        return Err("回退播放地址必须使用 HTTP(S)".into());
    }
    Ok(url.to_string())
}

fn validate_custom_endpoint(raw: &str) -> Result<url::Url, String> {
    let url =
        url::Url::parse(raw.trim()).map_err(|error| format!("灰歌 resolver 地址无效：{error}"))?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "::1"));
    if url.scheme() != "https" && !(url.scheme() == "http" && local) {
        return Err("灰歌 resolver 必须使用 HTTPS；仅本机 localhost 可使用 HTTP".into());
    }
    Ok(url)
}

fn first_http_url(text: &str) -> Option<String> {
    let http = text.find("http://");
    let https = text.find("https://");
    let start = match (http, https) {
        (Some(a), Some(b)) => a.min(b),
        (Some(a), None) | (None, Some(a)) => a,
        (None, None) => return None,
    };
    let rest = &text[start..];
    let end = rest
        .find(|ch: char| ch.is_whitespace() || matches!(ch, '$' | '"' | '\''))
        .unwrap_or(rest.len());
    Some(rest[..end].to_string())
}

#[derive(Debug)]
struct ResolvedSource {
    url: String,
    source: &'static str,
    quality: String,
    confidence: Option<f64>,
}

async fn resolve_pyncmd(
    http: &reqwest::Client,
    track: &Track,
) -> Result<Option<ResolvedSource>, String> {
    let mut endpoint = url::Url::parse("https://music-api.gdstudio.xyz/api.php")
        .map_err(|error| error.to_string())?;
    endpoint
        .query_pairs_mut()
        .append_pair("types", "url")
        .append_pair("source", "netease")
        .append_pair("id", &track.id)
        .append_pair("br", "320");
    let response = http
        .get(endpoint)
        .send()
        .await
        .map_err(|error| format!("pyncmd 请求失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("pyncmd 返回错误状态：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("pyncmd 响应无法解析：{error}"))?;
    let bitrate = int_value(response.get("br")).unwrap_or(0);
    let raw_url = string_value(response.get("url"));
    if bitrate <= 0 || raw_url.is_empty() {
        return Ok(None);
    }
    Ok(Some(ResolvedSource {
        url: normalize_audio_url(&raw_url)?,
        source: "pyncmd",
        quality: format!("pyncmd-{bitrate}"),
        confidence: Some(1.0),
    }))
}

async fn resolve_kugou(
    http: &reqwest::Client,
    track: &Track,
    high_confidence_only: bool,
) -> Result<Option<ResolvedSource>, String> {
    let mut endpoint = url::Url::parse("http://mobilecdn.kugou.com/api/v3/search/song")
        .map_err(|error| error.to_string())?;
    endpoint
        .query_pairs_mut()
        .append_pair("format", "json")
        .append_pair("keyword", &provider_keyword(track))
        .append_pair("page", "1")
        .append_pair("pagesize", "10");
    let response = http
        .get(endpoint)
        .send()
        .await
        .map_err(|error| format!("酷狗搜索失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("酷狗搜索返回错误状态：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("酷狗搜索响应无法解析：{error}"))?;
    let Some(items) = response.pointer("/data/info").and_then(Value::as_array) else {
        return Ok(None);
    };

    let mut best: Option<(String, String, f64)> = None;
    for item in items.iter().take(10) {
        let hash = get_string(item, &["hash", "HASH"]);
        if hash.is_empty() {
            continue;
        }
        let name = get_string(item, &["songname", "songname_original", "filename"]);
        let artist = get_string(item, &["singername", "singer_name", "author_name"]);
        let album = get_string(item, &["album_name", "album_name_original"]);
        let duration_ms = int_value(item.get("duration"))
            .filter(|value| *value > 0)
            .map(|value| value as u64 * 1000);
        let artists = if artist.is_empty() {
            Vec::new()
        } else {
            vec![artist]
        };
        let Some(score) = accepted_candidate(
            track,
            &name,
            &artists,
            &album,
            duration_ms,
            high_confidence_only,
        ) else {
            continue;
        };
        let album_id = get_string(item, &["album_id", "albumid"]);
        if best
            .as_ref()
            .map(|candidate| score > candidate.2)
            .unwrap_or(true)
        {
            best = Some((hash, album_id, score));
        }
    }

    let Some((hash, album_id, score)) = best else {
        return Ok(None);
    };
    let digest = Md5::digest(format!("{hash}kgcloudv2").as_bytes());
    let key = digest
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let mut tracker =
        url::Url::parse("https://trackercdn.kugou.com/i/v2/").map_err(|error| error.to_string())?;
    tracker
        .query_pairs_mut()
        .append_pair("key", &key)
        .append_pair("hash", &hash)
        .append_pair("appid", "1005")
        .append_pair("pid", "2")
        .append_pair("cmd", "25")
        .append_pair("behavior", "play")
        .append_pair("album_id", &album_id);
    let response = http
        .get(tracker)
        .send()
        .await
        .map_err(|error| format!("酷狗播放地址请求失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("酷狗播放地址返回错误状态：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("酷狗播放地址响应无法解析：{error}"))?;
    let raw_url = response
        .get("url")
        .and_then(Value::as_array)
        .and_then(|urls| urls.iter().find_map(Value::as_str))
        .or_else(|| response.get("url").and_then(Value::as_str));
    let Some(raw_url) = raw_url else {
        return Ok(None);
    };
    Ok(Some(ResolvedSource {
        url: normalize_audio_url(raw_url)?,
        source: "酷狗音乐",
        quality: "kugou".into(),
        confidence: Some(score),
    }))
}

async fn resolve_kuwo(
    http: &reqwest::Client,
    track: &Track,
    high_confidence_only: bool,
) -> Result<Option<ResolvedSource>, String> {
    let mut endpoint =
        url::Url::parse("https://search.kuwo.cn/r.s").map_err(|error| error.to_string())?;
    endpoint
        .query_pairs_mut()
        .append_pair("correct", "1")
        .append_pair("vipver", "1")
        .append_pair("stype", "comprehensive")
        .append_pair("encoding", "utf8")
        .append_pair("rformat", "json")
        .append_pair("mobi", "1")
        .append_pair("show_copyright_off", "1")
        .append_pair("searchapi", "6")
        .append_pair("all", &provider_keyword(track));
    let response = http
        .get(endpoint)
        .send()
        .await
        .map_err(|error| format!("酷我搜索失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("酷我搜索返回错误状态：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("酷我搜索响应无法解析：{error}"))?;
    let items = response
        .get("content")
        .and_then(Value::as_array)
        .and_then(|content| {
            content.iter().find_map(|entry| {
                entry
                    .get("musicpage")
                    .and_then(|page| page.get("abslist"))
                    .and_then(Value::as_array)
            })
        });
    let Some(items) = items else {
        return Ok(None);
    };

    let mut best: Option<(String, f64)> = None;
    for item in items.iter().take(10) {
        let music_rid = get_string(item, &["MUSICRID", "musicrid"]);
        let rid = music_rid
            .rsplit('_')
            .next()
            .filter(|value| !value.is_empty())
            .unwrap_or("")
            .to_string();
        if rid.is_empty() {
            continue;
        }
        let name = get_string(item, &["SONGNAME", "NAME", "songName"]);
        let artist = get_string(item, &["ARTIST", "artist"]);
        let album = get_string(item, &["ALBUM", "album"]);
        let duration_ms = int_value(item.get("DURATION"))
            .or_else(|| int_value(item.get("duration")))
            .filter(|value| *value > 0)
            .map(|value| value as u64 * 1000);
        let artists = if artist.is_empty() {
            Vec::new()
        } else {
            vec![artist]
        };
        let Some(score) = accepted_candidate(
            track,
            &name,
            &artists,
            &album,
            duration_ms,
            high_confidence_only,
        ) else {
            continue;
        };
        if best
            .as_ref()
            .map(|candidate| score > candidate.1)
            .unwrap_or(true)
        {
            best = Some((rid, score));
        }
    }

    let Some((rid, score)) = best else {
        return Ok(None);
    };
    let mut convert =
        url::Url::parse("https://antiserver.kuwo.cn/anti.s").map_err(|error| error.to_string())?;
    convert
        .query_pairs_mut()
        .append_pair("type", "convert_url")
        .append_pair("format", "mp3")
        .append_pair("response", "url")
        .append_pair("rid", &format!("MUSIC_{rid}"));
    let body = http
        .get(convert)
        .header(USER_AGENT, "okhttp/3.10.0")
        .send()
        .await
        .map_err(|error| format!("酷我播放地址请求失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("酷我播放地址返回错误状态：{error}"))?
        .text()
        .await
        .map_err(|error| format!("酷我播放地址响应无法读取：{error}"))?;
    let body_lower = body.to_ascii_lowercase();
    if body.contains("酷我")
        && body.contains("播放")
        && (body_lower.contains("app") || body.contains("手机"))
    {
        return Ok(None);
    }
    let Some(raw_url) = first_http_url(&body) else {
        return Ok(None);
    };
    Ok(Some(ResolvedSource {
        url: normalize_audio_url(&raw_url)?,
        source: "酷我音乐",
        quality: "kuwo".into(),
        confidence: Some(score),
    }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ResolverRequest<'a> {
    id: &'a str,
    name: &'a str,
    artists: &'a [String],
    album: &'a str,
    duration_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResolverCandidate {
    url: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    artists: Vec<String>,
    #[serde(default)]
    album: String,
    #[serde(default)]
    duration_ms: Option<u64>,
    #[serde(default)]
    quality: Option<String>,
    #[serde(default)]
    confidence: Option<f64>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum ResolverResponse {
    Envelope { candidates: Vec<ResolverCandidate> },
    One(ResolverCandidate),
}

impl ResolverResponse {
    fn candidates(self) -> Vec<ResolverCandidate> {
        match self {
            Self::Envelope { candidates } => candidates,
            Self::One(candidate) => vec![candidate],
        }
    }
}

async fn resolve_custom(
    http: &reqwest::Client,
    track: &Track,
    config: &UnblockConfig,
) -> Result<Option<ResolvedSource>, String> {
    if config.custom_resolver_endpoint.trim().is_empty() {
        return Ok(None);
    }
    let endpoint = validate_custom_endpoint(&config.custom_resolver_endpoint)?;
    let response = http
        .post(endpoint)
        .json(&ResolverRequest {
            id: &track.id,
            name: &track.name,
            artists: &track.artists,
            album: &track.album,
            duration_ms: track.duration_ms,
        })
        .send()
        .await
        .map_err(|error| format!("自定义 resolver 请求失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("自定义 resolver 返回错误状态：{error}"))?
        .json::<ResolverResponse>()
        .await
        .map_err(|error| format!("自定义 resolver 响应无法解析：{error}"))?;

    let mut best: Option<(ResolverCandidate, f64)> = None;
    for candidate in response.candidates() {
        let score = candidate
            .confidence
            .filter(|value| value.is_finite())
            .map(|value| value.clamp(0.0, 1.0))
            .or_else(|| {
                accepted_candidate(
                    track,
                    &candidate.name,
                    &candidate.artists,
                    &candidate.album,
                    candidate.duration_ms,
                    config.high_confidence_only,
                )
            });
        let Some(score) = score else {
            continue;
        };
        let threshold = if config.high_confidence_only {
            0.90
        } else {
            0.75
        };
        if score < threshold {
            continue;
        }
        if best.as_ref().map(|entry| score > entry.1).unwrap_or(true) {
            best = Some((candidate, score));
        }
    }
    let Some((candidate, score)) = best else {
        return Ok(None);
    };
    Ok(Some(ResolvedSource {
        url: normalize_audio_url(&candidate.url)?,
        source: "自定义音源",
        quality: candidate.quality.unwrap_or_else(|| "custom".into()),
        confidence: Some(score),
    }))
}

async fn resolve_source(
    runtime: &UnblockRuntime,
    source: &str,
    track: &Track,
    config: &UnblockConfig,
) -> Result<Option<ResolvedSource>, String> {
    match source {
        "pyncmd" => resolve_pyncmd(&runtime.http, track).await,
        "kugou" => resolve_kugou(&runtime.http, track, config.high_confidence_only).await,
        "kuwo" => resolve_kuwo(&runtime.http, track, config.high_confidence_only).await,
        "custom" => resolve_custom(&runtime.http, track, config).await,
        _ => Ok(None),
    }
}

async fn fallback(runtime: &UnblockRuntime, track: &Track) -> Result<PlayUrl, String> {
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
        SourceMode::Auto => config.source_priority.clone(),
        SourceMode::Fixed => vec![normalize_fixed_source(&config.fixed_source)],
    };

    for source in &sources {
        if !runtime.provider_ready(source).await {
            continue;
        }
        match resolve_source(runtime, source, track, &config).await {
            Ok(Some(resolved)) => {
                runtime.provider_succeeded(source).await;
                let message = resolved
                    .confidence
                    .map(|score| format!("已解锁 · {} · {:.0}%", resolved.source, score * 100.0))
                    .unwrap_or_else(|| format!("已解锁 · {}", resolved.source));
                let url = PlayUrl {
                    url: resolved.url,
                    quality: resolved.quality,
                    via: PlayVia::Unblock,
                    message: Some(message),
                };
                runtime
                    .remember(track.id.clone(), CacheValue::Hit(url.clone()))
                    .await;
                return Ok(url);
            }
            Ok(None) => {}
            Err(error) => {
                eprintln!(
                    "[wyyyy] fallback source={source} track={} error={error}",
                    track.id
                );
                runtime.provider_failed(source).await;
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
            // Prefer a full fallback source for trial-only tracks, but preserve the
            // official trial URL when all fallback providers miss.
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
        accepted_candidate, default_sources, normalize_source_priority, text_score,
        FailureBehavior, SourceMode, UnblockConfig,
    };
    use crate::models::{Track, TrackPrivilege};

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
    fn default_provider_order_prefers_id_and_kugou_before_kuwo() {
        assert_eq!(default_sources(), vec!["pyncmd", "kugou", "custom"]);
    }

    #[test]
    fn legacy_official_entry_is_removed_from_fallback_priority() {
        assert_eq!(
            normalize_source_priority(vec!["official".into(), "custom".into()]),
            vec!["custom"]
        );
    }

    #[test]
    fn normalized_text_match_is_case_and_space_insensitive() {
        assert_eq!(text_score("Example Song", "example-song"), 1.0);
    }

    #[test]
    fn exact_title_artist_and_duration_pass_high_confidence_without_album() {
        let score = accepted_candidate(
            &track(),
            "Example Song",
            &["Example Artist".into()],
            "",
            Some(204_000),
            true,
        );
        assert!(score.is_some());
    }

    #[test]
    fn wrong_artist_is_rejected_even_when_duration_matches() {
        let score = accepted_candidate(
            &track(),
            "Example Song",
            &["Different Artist".into()],
            "Example Album",
            Some(200_000),
            true,
        );
        assert!(score.is_none());
    }

    #[test]
    fn source_strategy_defaults_to_safe_auto_mode() {
        let config = UnblockConfig::default();
        assert_eq!(config.mode, SourceMode::Auto);
        assert_eq!(config.fixed_source, "pyncmd");
        assert!(!config.source_priority.iter().any(|source| source == "kuwo"));
    }

    #[test]
    fn fallback_failure_behavior_defaults_to_skip() {
        assert_eq!(
            UnblockConfig::default().failure_behavior,
            FailureBehavior::Skip
        );
    }
}
