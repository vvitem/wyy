use super::engine::UnblockConfig;
use super::matcher::accepted_candidate;
use crate::models::Track;
use md5::{Digest, Md5};
use rand::Rng;
use reqwest::header::USER_AGENT;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone)]
pub(crate) struct ResolvedSource {
    pub(crate) url: String,
    pub(crate) source: &'static str,
    pub(crate) quality: String,
    pub(crate) confidence: Option<f64>,
    pub(crate) duration_ms: Option<u64>,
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

fn kuwo_search_items(response: &Value) -> Option<&Vec<Value>> {
    response
        .get("content")
        .and_then(Value::as_array)
        .and_then(|content| {
            content.iter().find_map(|entry| {
                entry
                    .get("musicpage")
                    .and_then(|page| page.get("abslist"))
                    .and_then(Value::as_array)
            })
        })
}

async fn search_kuwo_catalog(
    http: &reqwest::Client,
    track: &Track,
    high_confidence_only: bool,
) -> Result<Option<(String, f64, Option<u64>)>, String> {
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
        .map_err(|error| format!("音乐目录搜索失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("音乐目录搜索返回错误状态：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("音乐目录搜索响应无法解析：{error}"))?;
    let Some(items) = kuwo_search_items(&response) else {
        return Ok(None);
    };

    let mut best: Option<(String, f64, Option<u64>)> = None;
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
            artist
                .split('&')
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_string)
                .collect()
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
            best = Some((rid, score, duration_ms));
        }
    }
    Ok(best)
}

fn bodian_signed_url(base: &str) -> Result<String, String> {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_millis();
    let unsigned = format!("{base}&timestamp={timestamp}");
    let parsed = url::Url::parse(&unsigned).map_err(|error| error.to_string())?;
    let query = unsigned
        .split_once('?')
        .map(|(_, query)| query)
        .unwrap_or_default();
    let mut chars: Vec<char> = query
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .collect();
    chars.sort_unstable();
    let compact: String = chars.into_iter().collect();
    let digest = Md5::digest(format!("kuwotest{compact}{}", parsed.path()).as_bytes());
    let sign = digest
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    Ok(format!("{unsigned}&sign={sign}"))
}

async fn resolve_bodian(
    http: &reqwest::Client,
    track: &Track,
    high_confidence_only: bool,
) -> Result<Option<ResolvedSource>, String> {
    let Some((music_id, score, duration_ms)) =
        search_kuwo_catalog(http, track, high_confidence_only).await?
    else {
        return Ok(None);
    };

    let device_id = rand::thread_rng()
        .gen_range(1_u64..100_000_000_000_u64)
        .to_string();
    let ad_endpoint = "http://bd-api.kuwo.cn/api/service/advert/watch?uid=-1&token=&timestamp=1724306124436&sign=15a676d66285117ad714e8c8371691da";
    let _ = http
        .post(ad_endpoint)
        .header(USER_AGENT, "Dart/2.19 (dart:io)")
        .header("plat", "ar")
        .header("channel", "aliopen")
        .header("devid", &device_id)
        .header("ver", "3.9.0")
        .header("qimei36", "1e9970cbcdc20a031dee9f37100017e1840e")
        .json(&serde_json::json!({
            "type": 5,
            "subType": 5,
            "musicId": 0,
            "adToken": ""
        }))
        .send()
        .await;

    let base =
        format!("http://bd-api.kuwo.cn/api/play/music/v2/audioUrl?&br=320kmp3&musicId={music_id}");
    let endpoint = bodian_signed_url(&base)?;
    let response = http
        .get(endpoint)
        .header(USER_AGENT, "Dart/2.19 (dart:io)")
        .header("plat", "ar")
        .header("channel", "aliopen")
        .header("devid", device_id)
        .header("ver", "3.9.0")
        .header("X-Forwarded-For", "1.0.1.114")
        .send()
        .await
        .map_err(|error| format!("波点播放地址请求失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("波点播放地址返回错误状态：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("波点播放地址响应无法解析：{error}"))?;
    if int_value(response.get("code")) != Some(200) {
        return Ok(None);
    }
    let raw_url = response
        .pointer("/data/audioUrl")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if raw_url.is_empty() {
        return Ok(None);
    }
    Ok(Some(ResolvedSource {
        url: normalize_audio_url(raw_url)?,
        source: "波点音乐",
        quality: "bodian-320".into(),
        confidence: Some(score),
        duration_ms,
    }))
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
        duration_ms: None,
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

    let mut best: Option<(String, String, f64, Option<u64>)> = None;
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
            best = Some((hash, album_id, score, duration_ms));
        }
    }

    let Some((hash, album_id, score, duration_ms)) = best else {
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
        duration_ms,
    }))
}

async fn resolve_kuwo(
    http: &reqwest::Client,
    track: &Track,
    high_confidence_only: bool,
) -> Result<Option<ResolvedSource>, String> {
    let Some((rid, score, duration_ms)) =
        search_kuwo_catalog(http, track, high_confidence_only).await?
    else {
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
        duration_ms,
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
        if let Some(duration_ms) = candidate.duration_ms {
            if track.duration_ms.abs_diff(duration_ms) > 8_000 {
                continue;
            }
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
        duration_ms: candidate.duration_ms,
    }))
}

pub(crate) async fn resolve_source(
    http: &reqwest::Client,
    source: &str,
    track: &Track,
    config: &UnblockConfig,
) -> Result<Option<ResolvedSource>, String> {
    match source {
        "bodian" => resolve_bodian(http, track, config.high_confidence_only).await,
        "kugou" => resolve_kugou(http, track, config.high_confidence_only).await,
        "pyncmd" => resolve_pyncmd(http, track).await,
        "kuwo" => resolve_kuwo(http, track, config.high_confidence_only).await,
        "custom" => resolve_custom(http, track, config).await,
        _ => Ok(None),
    }
}
