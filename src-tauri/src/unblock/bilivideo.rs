use super::matcher::normalize;
use super::providers::ResolvedSource;
use crate::models::Track;
use md5::{Digest, Md5};
use reqwest::header::{CONTENT_LENGTH, CONTENT_TYPE, COOKIE, REFERER, SET_COOKIE, USER_AGENT};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::io::AsyncWriteExt;

const BROWSER_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36";
const MIN_CACHED_AUDIO_BYTES: u64 = 128 * 1024;
const MAX_CACHED_AUDIO_BYTES: u64 = 64 * 1024 * 1024;
const MAX_CACHE_TOTAL_BYTES: u64 = 300 * 1024 * 1024;
const MAX_CACHE_FILES: usize = 24;
const MIN_BYTES_PER_EXPECTED_SECOND: u64 = 1_500;
const MIXIN_KEY_ENC_TAB: [usize; 64] = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29,
    28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25,
    54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

fn md5_hex(value: &str) -> String {
    Md5::digest(value.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn filename_key(url: &str) -> Option<String> {
    let last = url.rsplit('/').next()?;
    Some(last.split('.').next()?.to_string())
}

fn mixin_key(img_key: &str, sub_key: &str) -> String {
    let original = format!("{img_key}{sub_key}");
    MIXIN_KEY_ENC_TAB
        .iter()
        .filter_map(|index| original.chars().nth(*index))
        .take(32)
        .collect()
}

fn clean_wbi_value(value: &str) -> String {
    value
        .chars()
        .filter(|ch| !matches!(ch, '!' | '\'' | '(' | ')' | '*'))
        .collect()
}

fn wbi_query(params: &[(&str, String)], img_key: &str, sub_key: &str) -> Result<String, String> {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_secs();
    let mut sorted = BTreeMap::new();
    for (key, value) in params {
        sorted.insert((*key).to_string(), clean_wbi_value(value));
    }
    sorted.insert("wts".into(), timestamp.to_string());
    let query = sorted
        .iter()
        .map(|(key, value)| {
            format!(
                "{}={}",
                urlencoding::encode(key),
                urlencoding::encode(value)
            )
        })
        .collect::<Vec<_>>()
        .join("&");
    let signature = md5_hex(&format!("{query}{}", mixin_key(img_key, sub_key)));
    Ok(format!("{query}&w_rid={signature}"))
}

async fn session_cookie(http: &reqwest::Client) -> String {
    let Ok(response) = http
        .get("https://www.bilibili.com/")
        .header(USER_AGENT, BROWSER_UA)
        .send()
        .await
    else {
        return String::new();
    };
    response
        .headers()
        .get_all(SET_COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .filter_map(|value| value.split(';').next())
        .collect::<Vec<_>>()
        .join("; ")
}

async fn wbi_keys(http: &reqwest::Client, cookie: &str) -> Result<(String, String), String> {
    let mut request = http
        .get("https://api.bilibili.com/x/web-interface/nav")
        .header(USER_AGENT, BROWSER_UA)
        .header(REFERER, "https://www.bilibili.com/");
    if !cookie.is_empty() {
        request = request.header(COOKIE, cookie);
    }
    let response = request
        .send()
        .await
        .map_err(|error| format!("BiliVideo WBI key 请求失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("BiliVideo WBI key 返回错误状态：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("BiliVideo WBI key 响应无法解析：{error}"))?;
    let img_url = response
        .pointer("/data/wbi_img/img_url")
        .and_then(Value::as_str)
        .ok_or_else(|| "BiliVideo 缺少 img_key".to_string())?;
    let sub_url = response
        .pointer("/data/wbi_img/sub_url")
        .and_then(Value::as_str)
        .ok_or_else(|| "BiliVideo 缺少 sub_key".to_string())?;
    Ok((
        filename_key(img_url).ok_or_else(|| "BiliVideo img_key 无效".to_string())?,
        filename_key(sub_url).ok_or_else(|| "BiliVideo sub_key 无效".to_string())?,
    ))
}

fn strip_html(value: &str) -> String {
    let mut output = String::with_capacity(value.len());
    let mut in_tag = false;
    for ch in value.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => output.push(ch),
            _ => {}
        }
    }
    output
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

fn parse_duration_ms(value: &str) -> Option<u64> {
    let parts: Vec<u64> = value
        .split(':')
        .map(str::trim)
        .map(str::parse::<u64>)
        .collect::<Result<_, _>>()
        .ok()?;
    let seconds = match parts.as_slice() {
        [minutes, seconds] => minutes * 60 + seconds,
        [hours, minutes, seconds] => hours * 3600 + minutes * 60 + seconds,
        _ => return None,
    };
    Some(seconds * 1000)
}

fn video_confidence(track: &Track, title: &str, duration_ms: Option<u64>) -> Option<f64> {
    let normalized_title = normalize(title);
    if !normalized_title.contains(&normalize(&track.name)) {
        return None;
    }
    let artist_match = track
        .artists
        .iter()
        .any(|artist| normalized_title.contains(&normalize(artist)));
    if !artist_match {
        return None;
    }
    if let Some(duration_ms) = duration_ms {
        if track.duration_ms.abs_diff(duration_ms) > 8_000 {
            return None;
        }
    }
    let noisy = ["翻唱", "cover", "live", "现场", "remix", "加速", "spedup"]
        .iter()
        .any(|marker| {
            title
                .to_ascii_lowercase()
                .contains(&marker.to_ascii_lowercase())
        });
    if noisy {
        None
    } else if duration_ms.is_some() {
        Some(0.96)
    } else {
        Some(0.92)
    }
}

async fn signed_get(
    http: &reqwest::Client,
    path: &str,
    params: &[(&str, String)],
    img_key: &str,
    sub_key: &str,
    cookie: &str,
    referer: &str,
) -> Result<Value, String> {
    let query = wbi_query(params, img_key, sub_key)?;
    let url = format!("https://api.bilibili.com{path}?{query}");
    let mut request = http
        .get(url)
        .header(USER_AGENT, BROWSER_UA)
        .header(REFERER, referer);
    if !cookie.is_empty() {
        request = request.header(COOKIE, cookie);
    }
    request
        .send()
        .await
        .map_err(|error| format!("BiliVideo 请求失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("BiliVideo 返回错误状态：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("BiliVideo 响应无法解析：{error}"))
}

fn media_cache_dir() -> PathBuf {
    dirs::cache_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("wyyyy")
        .join("media")
}

fn media_cache_path(track: &Track) -> PathBuf {
    media_cache_dir().join(format!("bilivideo-{}.m4a", md5_hex(&track.id)))
}

fn minimum_cached_bytes(track: &Track) -> u64 {
    MIN_CACHED_AUDIO_BYTES
        .max((track.duration_ms / 1_000).saturating_mul(MIN_BYTES_PER_EXPECTED_SECOND))
}

fn asset_url(path: &Path) -> String {
    let path_string = path.to_string_lossy();
    let encoded = urlencoding::encode(path_string.as_ref());
    if cfg!(target_os = "windows") {
        format!("http://asset.localhost/{encoded}")
    } else {
        format!("asset://localhost/{encoded}")
    }
}

fn cached_source(track: &Track) -> Option<ResolvedSource> {
    let path = media_cache_path(track);
    let bytes = std::fs::metadata(&path).ok()?.len();
    if bytes < minimum_cached_bytes(track) || bytes > MAX_CACHED_AUDIO_BYTES {
        return None;
    }
    Some(ResolvedSource {
        url: asset_url(&path),
        source: "Bilibili Video · 缓存",
        quality: "bilivideo-cache".into(),
        confidence: Some(1.0),
        duration_ms: Some(track.duration_ms),
        prevalidated: true,
    })
}

async fn prune_media_cache(dir: &Path) {
    let Ok(mut reader) = tokio::fs::read_dir(dir).await else {
        return;
    };
    let mut entries = Vec::new();
    while let Ok(Some(entry)) = reader.next_entry().await {
        let Ok(metadata) = entry.metadata().await else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        entries.push((
            entry.path(),
            metadata.modified().unwrap_or(UNIX_EPOCH),
            metadata.len(),
        ));
    }
    entries.sort_by_key(|(_, modified, _)| *modified);
    let mut total_bytes = entries.iter().map(|(_, _, bytes)| *bytes).sum::<u64>();
    let mut remaining = entries.len();
    for (path, _, bytes) in entries {
        if remaining <= MAX_CACHE_FILES && total_bytes <= MAX_CACHE_TOTAL_BYTES {
            break;
        }
        if tokio::fs::remove_file(path).await.is_ok() {
            remaining = remaining.saturating_sub(1);
            total_bytes = total_bytes.saturating_sub(bytes);
        }
    }
}

fn cache_content_type_allowed(value: &str) -> bool {
    let mime = value
        .split(';')
        .next()
        .unwrap_or(value)
        .trim()
        .to_ascii_lowercase();
    mime.starts_with("audio/")
        || mime.starts_with("video/")
        || matches!(
            mime.as_str(),
            "application/octet-stream" | "binary/octet-stream"
        )
}

async fn cache_audio(
    http: &reqwest::Client,
    track: &Track,
    bvid: &str,
    remote_url: &str,
) -> Result<String, String> {
    let dir = media_cache_dir();
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|error| format!("BiliVideo 创建媒体缓存失败：{error}"))?;
    let path = media_cache_path(track);
    let part_path = path.with_extension("m4a.part");
    let referer = format!("https://www.bilibili.com/video/{bvid}");
    let mut response = http
        .get(remote_url)
        .header(USER_AGENT, BROWSER_UA)
        .header(REFERER, referer)
        .send()
        .await
        .map_err(|error| format!("BiliVideo 音频下载失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("BiliVideo 音频下载返回错误状态：{error}"))?;

    if let Some(content_type) = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
    {
        if !cache_content_type_allowed(content_type) {
            return Err(format!("BiliVideo 拒绝媒体类型：{content_type}"));
        }
    }
    if let Some(length) = response
        .headers()
        .get(CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok())
    {
        if length > MAX_CACHED_AUDIO_BYTES {
            return Err(format!("BiliVideo 音频过大：{length} bytes"));
        }
        if length < minimum_cached_bytes(track) {
            return Err(format!("BiliVideo 音频体积异常：仅 {length} bytes"));
        }
    }

    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|error| format!("BiliVideo 创建媒体缓存文件失败：{error}"))?;
    let mut written = 0_u64;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| format!("BiliVideo 音频流读取失败：{error}"))?
    {
        written = written.saturating_add(chunk.len() as u64);
        if written > MAX_CACHED_AUDIO_BYTES {
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err("BiliVideo 音频超过 64 MiB 安全上限".into());
        }
        file.write_all(&chunk)
            .await
            .map_err(|error| format!("BiliVideo 写入媒体缓存失败：{error}"))?;
    }
    file.flush()
        .await
        .map_err(|error| format!("BiliVideo 刷新媒体缓存失败：{error}"))?;
    drop(file);

    let minimum = minimum_cached_bytes(track);
    if written < minimum {
        let _ = tokio::fs::remove_file(&part_path).await;
        return Err(format!(
            "BiliVideo 下载音频体积异常：{written} bytes，至少需要 {minimum} bytes"
        ));
    }
    if tokio::fs::try_exists(&path).await.unwrap_or(false) {
        let _ = tokio::fs::remove_file(&path).await;
    }
    tokio::fs::rename(&part_path, &path)
        .await
        .map_err(|error| format!("BiliVideo 提交媒体缓存失败：{error}"))?;
    prune_media_cache(&dir).await;
    Ok(asset_url(&path))
}

pub(crate) async fn resolve(
    http: &reqwest::Client,
    track: &Track,
) -> Result<Option<ResolvedSource>, String> {
    if let Some(cached) = cached_source(track) {
        return Ok(Some(cached));
    }

    let cookie = session_cookie(http).await;
    let (img_key, sub_key) = wbi_keys(http, &cookie).await?;
    let keyword = match track.artists.first() {
        Some(artist) => format!("{} {}", track.name, artist),
        None => track.name.clone(),
    };
    let search = signed_get(
        http,
        "/x/web-interface/wbi/search/type",
        &[("search_type", "video".into()), ("keyword", keyword)],
        &img_key,
        &sub_key,
        &cookie,
        "https://search.bilibili.com/",
    )
    .await?;
    let Some(items) = search.pointer("/data/result").and_then(Value::as_array) else {
        return Ok(None);
    };

    let mut best: Option<(String, f64, Option<u64>)> = None;
    for item in items.iter().take(10) {
        let bvid = item.get("bvid").and_then(Value::as_str).unwrap_or_default();
        if bvid.is_empty() {
            continue;
        }
        let title = strip_html(
            item.get("title")
                .and_then(Value::as_str)
                .unwrap_or_default(),
        );
        let duration_ms = item
            .get("duration")
            .and_then(Value::as_str)
            .and_then(parse_duration_ms);
        let Some(confidence) = video_confidence(track, &title, duration_ms) else {
            continue;
        };
        if best
            .as_ref()
            .map(|candidate| confidence > candidate.1)
            .unwrap_or(true)
        {
            best = Some((bvid.to_string(), confidence, duration_ms));
        }
    }
    let Some((bvid, confidence, search_duration_ms)) = best else {
        return Ok(None);
    };

    let view = signed_get(
        http,
        "/x/web-interface/wbi/view",
        &[("bvid", bvid.clone())],
        &img_key,
        &sub_key,
        &cookie,
        "https://www.bilibili.com/",
    )
    .await?;
    if view.get("code").and_then(Value::as_i64) != Some(0) {
        return Ok(None);
    }
    let cid = view
        .pointer("/data/cid")
        .and_then(Value::as_u64)
        .or_else(|| view.pointer("/data/pages/0/cid").and_then(Value::as_u64));
    let Some(cid) = cid else {
        return Ok(None);
    };
    let duration_ms = view
        .pointer("/data/duration")
        .and_then(Value::as_u64)
        .map(|seconds| seconds * 1000)
        .or(search_duration_ms);
    if let Some(duration_ms) = duration_ms {
        if track.duration_ms.abs_diff(duration_ms) > 8_000 {
            return Ok(None);
        }
    }

    let play = signed_get(
        http,
        "/x/player/wbi/playurl",
        &[
            ("bvid", bvid.clone()),
            ("cid", cid.to_string()),
            ("fnval", "16".into()),
            ("platform", "pc".into()),
        ],
        &img_key,
        &sub_key,
        &cookie,
        "https://www.bilibili.com/",
    )
    .await?;
    if play.get("code").and_then(Value::as_i64) != Some(0) {
        return Ok(None);
    }
    let Some(audio) = play
        .pointer("/data/dash/audio")
        .and_then(Value::as_array)
        .and_then(|items| {
            items
                .iter()
                .max_by_key(|item| item.get("bandwidth").and_then(Value::as_u64).unwrap_or(0))
        })
    else {
        return Ok(None);
    };
    let remote_url = audio
        .get("baseUrl")
        .or_else(|| audio.get("base_url"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    if remote_url.is_empty() {
        return Ok(None);
    }

    let url = cache_audio(http, track, &bvid, remote_url).await?;
    Ok(Some(ResolvedSource {
        url,
        source: "Bilibili Video · 本地缓存",
        quality: "bilivideo-cache".into(),
        confidence: Some(confidence),
        duration_ms,
        prevalidated: true,
    }))
}

#[cfg(test)]
mod tests {
    use super::{
        asset_url, cache_content_type_allowed, minimum_cached_bytes, parse_duration_ms, strip_html,
        video_confidence,
    };
    use crate::models::{Track, TrackPrivilege};
    use std::path::Path;

    fn track() -> Track {
        Track {
            id: "1".into(),
            name: "Example Song".into(),
            artists: vec!["Example Artist".into()],
            album: "Album".into(),
            cover_url: String::new(),
            duration_ms: 200_000,
            privilege: TrackPrivilege::Gray,
            source_hint: None,
        }
    }

    #[test]
    fn parses_bilibili_duration() {
        assert_eq!(parse_duration_ms("03:20"), Some(200_000));
        assert_eq!(parse_duration_ms("1:03:20"), Some(3_800_000));
    }

    #[test]
    fn strips_search_highlight_markup() {
        assert_eq!(
            strip_html("<em class=\"keyword\">Example</em> Song"),
            "Example Song"
        );
    }

    #[test]
    fn rejects_cover_and_wrong_duration() {
        assert!(
            video_confidence(&track(), "Example Artist - Example Song", Some(201_000)).is_some()
        );
        assert!(video_confidence(
            &track(),
            "Example Artist - Example Song cover",
            Some(201_000)
        )
        .is_none());
        assert!(
            video_confidence(&track(), "Example Artist - Example Song", Some(220_000)).is_none()
        );
    }

    #[test]
    fn cache_rules_reject_text_and_require_song_sized_payloads() {
        assert!(cache_content_type_allowed("audio/mp4"));
        assert!(cache_content_type_allowed("application/octet-stream"));
        assert!(!cache_content_type_allowed("text/html"));
        assert!(minimum_cached_bytes(&track()) >= 300_000);
    }

    #[test]
    fn asset_url_uses_tauri_asset_origin() {
        let url = asset_url(Path::new("/tmp/wyyyy/media/test.m4a"));
        if cfg!(target_os = "windows") {
            assert!(url.starts_with("http://asset.localhost/"));
        } else {
            assert!(url.starts_with("asset://localhost/"));
        }
    }
}
