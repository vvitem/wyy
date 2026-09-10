use super::matcher::normalize;
use super::providers::ResolvedSource;
use crate::models::Track;
use md5::{Digest, Md5};
use reqwest::header::{COOKIE, REFERER, SET_COOKIE, USER_AGENT};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    time::{SystemTime, UNIX_EPOCH},
};

const BROWSER_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36";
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

pub(crate) async fn resolve(
    http: &reqwest::Client,
    track: &Track,
) -> Result<Option<ResolvedSource>, String> {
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
            ("bvid", bvid),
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
    let url = audio
        .get("baseUrl")
        .or_else(|| audio.get("base_url"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    if url.is_empty() {
        return Ok(None);
    }
    Ok(Some(ResolvedSource {
        url: url.to_string(),
        source: "Bilibili Video",
        quality: "bilivideo".into(),
        confidence: Some(confidence),
        duration_ms,
    }))
}

#[cfg(test)]
mod tests {
    use super::{parse_duration_ms, strip_html, video_confidence};
    use crate::models::{Track, TrackPrivilege};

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
}
