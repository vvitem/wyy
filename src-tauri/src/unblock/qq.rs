use super::credentials::qq_cookie;
use super::matcher::accepted_candidate;
use super::providers::ResolvedSource;
use crate::models::Track;
use rand::Rng;
use reqwest::header::{COOKIE, ORIGIN, REFERER};
use serde_json::{json, Value};

fn uin_from_cookie(cookie: &str) -> String {
    cookie
        .split(';')
        .find_map(|part| {
            let (key, value) = part.trim().split_once('=')?;
            key.trim()
                .eq_ignore_ascii_case("uin")
                .then(|| value.trim().trim_start_matches('o').to_string())
        })
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "0".into())
}

async fn search(
    http: &reqwest::Client,
    track: &Track,
    cookie: &str,
    high_confidence_only: bool,
) -> Result<Option<(String, f64, Option<u64>)>, String> {
    let keyword = match track.artists.first() {
        Some(artist) => format!("{} {}", track.name, artist),
        None => track.name.clone(),
    };
    let data = json!({
        "search": {
            "method": "DoSearchForQQMusicDesktop",
            "module": "music.search.SearchCgiService",
            "param": {
                "num_per_page": 8,
                "page_num": 1,
                "query": keyword,
                "search_type": 0
            }
        }
    });
    let mut endpoint = url::Url::parse("https://u.y.qq.com/cgi-bin/musicu.fcg")
        .map_err(|error| error.to_string())?;
    endpoint
        .query_pairs_mut()
        .append_pair("data", &data.to_string());
    let response = http
        .get(endpoint)
        .header(ORIGIN, "https://y.qq.com")
        .header(REFERER, "https://y.qq.com/")
        .header(COOKIE, cookie)
        .send()
        .await
        .map_err(|error| format!("QQ 音乐搜索失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("QQ 音乐搜索返回错误状态：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("QQ 音乐搜索响应无法解析：{error}"))?;
    let Some(items) = response
        .pointer("/search/data/body/song/list")
        .and_then(Value::as_array)
    else {
        return Ok(None);
    };

    let mut best: Option<(String, f64, Option<u64>)> = None;
    for item in items.iter().take(8) {
        let mid = item.get("mid").and_then(Value::as_str).unwrap_or_default();
        if mid.is_empty() {
            continue;
        }
        let name = item.get("name").and_then(Value::as_str).unwrap_or_default();
        let album = item
            .pointer("/album/name")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let artists: Vec<String> = item
            .get("singer")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|artist| artist.get("name").and_then(Value::as_str))
            .map(str::to_string)
            .collect();
        let duration_ms = item
            .get("interval")
            .and_then(Value::as_u64)
            .filter(|seconds| *seconds > 0)
            .map(|seconds| seconds * 1000);
        let Some(score) = accepted_candidate(
            track,
            name,
            &artists,
            album,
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
            best = Some((mid.to_string(), score, duration_ms));
        }
    }
    Ok(best)
}

async fn play_url(
    http: &reqwest::Client,
    mid: &str,
    cookie: &str,
) -> Result<Option<(String, &'static str)>, String> {
    let uin = uin_from_cookie(cookie);
    let guid = rand::thread_rng().gen_range(1_000_000_u64..99_999_999_u64);
    for (prefix, suffix, quality) in [
        ("F000", ".flac", "qq-flac"),
        ("M800", ".mp3", "qq-320"),
        ("M500", ".mp3", "qq-128"),
    ] {
        let filename = format!("{prefix}{mid}{suffix}");
        let data = json!({
            "req_0": {
                "module": "vkey.GetVkeyServer",
                "method": "CgiGetVkey",
                "param": {
                    "guid": guid.to_string(),
                    "loginflag": 1,
                    "filename": [filename],
                    "songmid": [mid],
                    "songtype": [0],
                    "uin": uin,
                    "platform": "20"
                }
            }
        });
        let mut endpoint = url::Url::parse("https://u.y.qq.com/cgi-bin/musicu.fcg")
            .map_err(|error| error.to_string())?;
        endpoint
            .query_pairs_mut()
            .append_pair("data", &data.to_string());
        let response = http
            .get(endpoint)
            .header(ORIGIN, "https://y.qq.com")
            .header(REFERER, "https://y.qq.com/")
            .header(COOKIE, cookie)
            .send()
            .await
            .map_err(|error| format!("QQ 音乐播放地址请求失败：{error}"))?
            .error_for_status()
            .map_err(|error| format!("QQ 音乐播放地址返回错误状态：{error}"))?
            .json::<Value>()
            .await
            .map_err(|error| format!("QQ 音乐播放地址响应无法解析：{error}"))?;
        let purl = response
            .pointer("/req_0/data/midurlinfo/0/purl")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let sip = response
            .pointer("/req_0/data/sip/0")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if purl.is_empty() || sip.is_empty() {
            continue;
        }
        let url = format!("{sip}{purl}");
        if url.starts_with("http://") || url.starts_with("https://") {
            return Ok(Some((url, quality)));
        }
    }
    Ok(None)
}

pub(crate) async fn resolve(
    http: &reqwest::Client,
    track: &Track,
    high_confidence_only: bool,
) -> Result<Option<ResolvedSource>, String> {
    let Some(cookie) = qq_cookie() else {
        return Ok(None);
    };
    let Some((mid, confidence, duration_ms)) =
        search(http, track, &cookie, high_confidence_only).await?
    else {
        return Ok(None);
    };
    let Some((url, quality)) = play_url(http, &mid, &cookie).await? else {
        return Ok(None);
    };
    Ok(Some(ResolvedSource {
        url,
        source: "QQ 音乐",
        quality: quality.into(),
        confidence: Some(confidence),
        duration_ms,
        prevalidated: false,
    }))
}

#[cfg(test)]
mod tests {
    use super::uin_from_cookie;

    #[test]
    fn extracts_uin_from_common_cookie_forms() {
        assert_eq!(uin_from_cookie("uin=o123456; qqmusic_key=x"), "123456");
        assert_eq!(uin_from_cookie("uin=98765"), "98765");
    }
}
