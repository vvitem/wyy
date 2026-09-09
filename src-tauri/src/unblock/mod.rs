//! Gray-track fallback pipeline.
//!
//! The official NetEase URL always wins. Gray tracks may then be resolved by a
//! user-configured HTTPS resolver. Candidates are metadata-scored before they
//! can be auto-played, preventing loose same-name matches.

use crate::api::{ApiError, NeteaseClient};
use crate::models::{PlayUrl, PlayVia, Track, TrackPrivilege};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    time::{Duration, Instant},
};
use tokio::sync::{Mutex, RwLock};

const HIT_TTL: Duration = Duration::from_secs(30 * 60);
const MISS_TTL: Duration = Duration::from_secs(2 * 60);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnblockConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub high_confidence_only: bool,
    #[serde(default = "default_sources")]
    pub source_priority: Vec<String>,
    #[serde(default)]
    pub custom_resolver_endpoint: String,
}

fn default_true() -> bool {
    true
}

fn default_sources() -> Vec<String> {
    vec!["official".into(), "custom".into()]
}

impl Default for UnblockConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            high_confidence_only: true,
            source_priority: default_sources(),
            custom_resolver_endpoint: String::new(),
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

pub struct UnblockRuntime {
    config: RwLock<UnblockConfig>,
    cache: Mutex<HashMap<String, CacheEntry>>,
}

impl Default for UnblockRuntime {
    fn default() -> Self {
        Self {
            config: RwLock::new(UnblockConfig::default()),
            cache: Mutex::new(HashMap::new()),
        }
    }
}

impl UnblockRuntime {
    pub async fn set_config(&self, config: UnblockConfig) {
        *self.config.write().await = config;
        self.cache.lock().await.clear();
    }

    async fn config(&self) -> UnblockConfig {
        self.config.read().await.clone()
    }

    async fn cached(&self, track_id: &str) -> Option<CacheValue> {
        let mut cache = self.cache.lock().await;
        let now = Instant::now();
        cache.retain(|_, entry| entry.expires_at > now);
        cache.get(track_id).map(|entry| entry.value.clone())
    }

    async fn remember(&self, track_id: String, value: CacheValue) {
        let ttl = match value {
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
        0..=2_000 => 1.0,
        2_001..=4_000 => 0.8,
        4_001..=8_000 => 0.5,
        _ => 0.0,
    }
}

fn candidate_score(track: &Track, candidate: &ResolverCandidate) -> f64 {
    if let Some(confidence) = candidate.confidence {
        if confidence.is_finite() {
            return confidence.clamp(0.0, 1.0);
        }
    }

    text_score(&track.name, &candidate.name) * 0.35
        + artist_score(&track.artists, &candidate.artists) * 0.35
        + text_score(&track.album, &candidate.album) * 0.10
        + duration_score(track.duration_ms, candidate.duration_ms) * 0.20
}

fn validate_endpoint(raw: &str) -> Result<url::Url, String> {
    let url = url::Url::parse(raw.trim()).map_err(|error| format!("灰歌 resolver 地址无效：{error}"))?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "::1"));
    if url.scheme() != "https" && !(url.scheme() == "http" && local) {
        return Err("灰歌 resolver 必须使用 HTTPS；仅本机 localhost 可使用 HTTP".into());
    }
    Ok(url)
}

fn validate_audio_url(raw: &str) -> Result<String, String> {
    let url = url::Url::parse(raw).map_err(|error| format!("resolver 返回了无效音频地址：{error}"))?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "::1"));
    if url.scheme() != "https" && !(url.scheme() == "http" && local) {
        return Err("resolver 音频地址必须使用 HTTPS；仅本机 localhost 可使用 HTTP".into());
    }
    Ok(url.to_string())
}

async fn resolve_custom(
    track: &Track,
    config: &UnblockConfig,
) -> Result<Option<PlayUrl>, String> {
    if config.custom_resolver_endpoint.trim().is_empty()
        || !config
            .source_priority
            .iter()
            .any(|source| source.eq_ignore_ascii_case("custom"))
    {
        return Ok(None);
    }

    let endpoint = validate_endpoint(&config.custom_resolver_endpoint)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|error| format!("初始化灰歌 resolver 失败：{error}"))?;
    let response = client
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
        .map_err(|error| format!("灰歌 resolver 请求失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("灰歌 resolver 返回错误状态：{error}"))?
        .json::<ResolverResponse>()
        .await
        .map_err(|error| format!("灰歌 resolver 响应无法解析：{error}"))?;

    let threshold = if config.high_confidence_only { 0.90 } else { 0.75 };
    let best = response
        .candidates()
        .into_iter()
        .map(|candidate| {
            let score = candidate_score(track, &candidate);
            (candidate, score)
        })
        .filter(|(_, score)| *score >= threshold)
        .max_by(|left, right| left.1.total_cmp(&right.1));

    let Some((candidate, score)) = best else {
        return Ok(None);
    };
    let url = validate_audio_url(&candidate.url)?;
    Ok(Some(PlayUrl {
        url,
        quality: candidate.quality.unwrap_or_else(|| "fallback".into()),
        via: PlayVia::Unblock,
        message: Some(format!("灰歌回退匹配 {:.0}%", score * 100.0)),
    }))
}

async fn fallback_gray(runtime: &UnblockRuntime, track: &Track) -> Result<PlayUrl, String> {
    let config = runtime.config().await;
    if !config.enabled {
        return Err("灰歌回退已关闭".into());
    }

    if let Some(cached) = runtime.cached(&track.id).await {
        return match cached {
            CacheValue::Hit(url) => Ok(url),
            CacheValue::Miss => Err("灰歌暂未找到可信回退音源".into()),
        };
    }

    match resolve_custom(track, &config).await {
        Ok(Some(url)) => {
            runtime
                .remember(track.id.clone(), CacheValue::Hit(url.clone()))
                .await;
            Ok(url)
        }
        Ok(None) => {
            runtime
                .remember(track.id.clone(), CacheValue::Miss)
                .await;
            Err("灰歌暂未找到可信回退音源".into())
        }
        Err(error) => Err(error),
    }
}

pub async fn resolve_play_url(
    client: &NeteaseClient,
    runtime: &UnblockRuntime,
    track: &Track,
) -> Result<PlayUrl, String> {
    match client.resolve_official_url(track).await {
        Ok(url) => Ok(url),
        Err(ApiError::NotPlayable) if track.privilege == TrackPrivilege::Gray => {
            fallback_gray(runtime, track).await
        }
        Err(ApiError::NotPlayable) => Err("当前歌曲暂无可用音源".into()),
        Err(error) if track.privilege == TrackPrivilege::Gray => fallback_gray(runtime, track)
            .await
            .map_err(|fallback| format!("{error}；{fallback}")),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::{candidate_score, text_score, ResolverCandidate};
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
    fn normalized_text_match_is_case_and_space_insensitive() {
        assert_eq!(text_score("Example Song", "example-song"), 1.0);
    }

    #[test]
    fn exact_candidate_reaches_high_confidence_threshold() {
        let candidate = ResolverCandidate {
            url: "https://audio.example.com/song.mp3".into(),
            name: "Example Song".into(),
            artists: vec!["Example Artist".into()],
            album: "Example Album".into(),
            duration_ms: Some(201_000),
            quality: None,
            confidence: None,
        };
        assert!(candidate_score(&track(), &candidate) >= 0.9);
    }

    #[test]
    fn wrong_artist_does_not_pass_high_confidence() {
        let candidate = ResolverCandidate {
            url: "https://audio.example.com/song.mp3".into(),
            name: "Example Song".into(),
            artists: vec!["Different Artist".into()],
            album: "Example Album".into(),
            duration_ms: Some(200_000),
            quality: None,
            confidence: None,
        };
        assert!(candidate_score(&track(), &candidate) < 0.9);
    }
}
