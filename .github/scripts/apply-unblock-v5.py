from pathlib import Path


def replace_once(path: str, old: str, new: str) -> None:
    p = Path(path)
    text = p.read_text(encoding="utf-8")
    count = text.count(old)
    if count != 1:
        raise SystemExit(f"anchor count {count} for {path}: {old[:100]!r}")
    p.write_text(text.replace(old, new, 1), encoding="utf-8")


ADVANCED = r'''use super::{
    accepted_candidate, get_string, int_value, normalize, normalize_audio_url, provider_keyword,
    ResolvedSource, UnblockConfig,
};
use crate::models::Track;
use md5::{Digest, Md5};
use rand::Rng;
use reqwest::header::{COOKIE, ORIGIN, REFERER, USER_AGENT};
use serde_json::{json, Value};
use std::{process::Stdio, time::{SystemTime, UNIX_EPOCH}};
use tokio::{process::Command, time::{timeout, Duration}};

const DESKTOP_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36";

fn md5_hex(input: &str) -> String {
    Md5::digest(input.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn unix_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn cookie_value(cookie: &str, name: &str) -> String {
    cookie
        .split(';')
        .filter_map(|part| part.trim().split_once('='))
        .find_map(|(key, value)| (key == name).then_some(value.trim().to_string()))
        .unwrap_or_default()
}

fn candidate_identity(track: &Track, title: &str, author: &str) -> (String, Vec<String>) {
    let normalized_title = normalize(title);
    let normalized_author = normalize(author);
    let expected_name = normalize(&track.name);
    let name = if !expected_name.is_empty() && normalized_title.contains(&expected_name) {
        track.name.clone()
    } else {
        title.to_string()
    };
    let has_artist = track.artists.iter().any(|artist| {
        let artist = normalize(artist);
        !artist.is_empty()
            && (normalized_title.contains(&artist) || normalized_author.contains(&artist))
    });
    let artists = if has_artist {
        track.artists.clone()
    } else {
        Vec::new()
    };
    (name, artists)
}

pub(super) async fn resolve_bodian(
    http: &reqwest::Client,
    track: &Track,
    high_confidence_only: bool,
) -> Result<Option<ResolvedSource>, String> {
    let mut search = url::Url::parse("https://search.kuwo.cn/r.s")
        .map_err(|error| error.to_string())?;
    search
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
    let body = http
        .get(search)
        .send()
        .await
        .map_err(|error| format!("波点搜索失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("波点搜索返回错误状态：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("波点搜索响应无法解析：{error}"))?;
    let items = body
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
    let Some(items) = items else { return Ok(None); };

    let mut best: Option<(String, f64)> = None;
    for item in items.iter().take(10) {
        let music_rid = get_string(item, &["MUSICRID", "musicrid"]);
        let rid = music_rid.rsplit('_').next().unwrap_or("").to_string();
        if rid.is_empty() { continue; }
        let name = get_string(item, &["SONGNAME", "NAME", "songName"]);
        let artist = get_string(item, &["ARTIST", "artist"]);
        let album = get_string(item, &["ALBUM", "album"]);
        let duration_ms = int_value(item.get("DURATION"))
            .or_else(|| int_value(item.get("duration")))
            .filter(|value| *value > 0)
            .map(|value| value as u64 * 1000);
        let artists = if artist.is_empty() { Vec::new() } else { vec![artist] };
        let Some(score) = accepted_candidate(
            track, &name, &artists, &album, duration_ms, high_confidence_only,
        ) else { continue; };
        if best.as_ref().map(|(_, current)| score > *current).unwrap_or(true) {
            best = Some((rid, score));
        }
    }
    let Some((rid, score)) = best else { return Ok(None); };

    let device_id = rand::thread_rng().gen_range(1_u64..100_000_000_000_u64).to_string();
    let headers = [
        ("plat", "ar"),
        ("channel", "aliopen"),
        ("devid", device_id.as_str()),
        ("ver", "3.9.0"),
        ("qimei36", "1e9970cbcdc20a031dee9f37100017e1840e"),
    ];
    let ad_url = "https://bd-api.kuwo.cn/api/service/advert/watch?uid=-1&token=";
    let mut ad = http.post(ad_url).header(USER_AGENT, "Dart/2.19 (dart:io)");
    for (key, value) in headers { ad = ad.header(key, value); }
    let _ = ad.json(&json!({"type":5,"subType":5,"musicId":0,"adToken":""})).send().await;

    let base = format!(
        "https://bd-api.kuwo.cn/api/play/music/v2/audioUrl?br=320kmp3&musicId={rid}"
    );
    let timestamp = unix_millis();
    let unsigned = format!("{base}&timestamp={timestamp}");
    let parsed = url::Url::parse(&unsigned).map_err(|error| error.to_string())?;
    let mut chars: Vec<char> = parsed
        .query()
        .unwrap_or_default()
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .collect();
    chars.sort_unstable();
    let compact: String = chars.into_iter().collect();
    let sign = md5_hex(&format!("kuwotest{compact}{}", parsed.path()));
    let signed = format!("{unsigned}&sign={sign}");

    let mut request = http
        .get(signed)
        .header(USER_AGENT, "Dart/2.19 (dart:io)")
        .header("X-Forwarded-For", "1.0.1.114")
        .header("plat", "ar")
        .header("channel", "aliopen")
        .header("devid", &device_id)
        .header("ver", "3.9.0");
    request = request.header("qimei36", "1e9970cbcdc20a031dee9f37100017e1840e");
    let body = request
        .send()
        .await
        .map_err(|error| format!("波点播放地址请求失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("波点播放地址返回错误状态：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("波点播放地址响应无法解析：{error}"))?;
    if body.get("code").and_then(Value::as_i64) != Some(200) { return Ok(None); }
    let raw_url = body.pointer("/data/audioUrl").and_then(Value::as_str).unwrap_or("");
    if raw_url.is_empty() { return Ok(None); }
    Ok(Some(ResolvedSource {
        url: normalize_audio_url(raw_url)?,
        source: "波点音乐",
        quality: "bodian-320k".into(),
        confidence: Some(score),
    }))
}

pub(super) async fn resolve_qq(
    http: &reqwest::Client,
    track: &Track,
    high_confidence_only: bool,
) -> Result<Option<ResolvedSource>, String> {
    let cookie = std::env::var("WYYYY_QQ_COOKIE")
        .or_else(|_| std::env::var("QQ_COOKIE"))
        .unwrap_or_default();
    if cookie.trim().is_empty() { return Ok(None); }

    let data = json!({
        "search": {
            "method": "DoSearchForQQMusicDesktop",
            "module": "music.search.SearchCgiService",
            "param": {"num_per_page": 8, "page_num": 1, "query": provider_keyword(track), "search_type": 0}
        }
    });
    let mut search = url::Url::parse("https://u.y.qq.com/cgi-bin/musicu.fcg")
        .map_err(|error| error.to_string())?;
    search.query_pairs_mut().append_pair("data", &data.to_string());
    let body = http
        .get(search)
        .header(ORIGIN, "https://y.qq.com")
        .header(REFERER, "https://y.qq.com/")
        .header(COOKIE, &cookie)
        .send()
        .await
        .map_err(|error| format!("QQ 音乐搜索失败：{error}"))?
        .error_for_status()
        .map_err(|error| format!("QQ 音乐搜索返回错误状态：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("QQ 音乐搜索响应无法解析：{error}"))?;
    let Some(items) = body.pointer("/search/data/body/song/list").and_then(Value::as_array) else {
        return Ok(None);
    };
    let mut best: Option<(String, f64)> = None;
    for item in items.iter().take(8) {
        let mid = item.get("mid").and_then(Value::as_str).unwrap_or("").to_string();
        if mid.is_empty() { continue; }
        let name = item.get("name").and_then(Value::as_str).unwrap_or("");
        let album = item.pointer("/album/name").and_then(Value::as_str).unwrap_or("");
        let artists: Vec<String> = item
            .get("singer")
            .and_then(Value::as_array)
            .map(|list| list.iter().filter_map(|s| s.get("name").and_then(Value::as_str).map(str::to_string)).collect())
            .unwrap_or_default();
        let duration_ms = item.get("interval").and_then(Value::as_u64).map(|value| value * 1000);
        let Some(score) = accepted_candidate(track, name, &artists, album, duration_ms, high_confidence_only) else { continue; };
        if best.as_ref().map(|(_, current)| score > *current).unwrap_or(true) {
            best = Some((mid, score));
        }
    }
    let Some((mid, score)) = best else { return Ok(None); };
    let uin = cookie_value(&cookie, "uin");
    let uin = if uin.is_empty() { "0".to_string() } else { uin };

    for (prefix, suffix, quality) in [
        ("M800", ".mp3", "qq-320k"),
        ("M500", ".mp3", "qq-128k"),
    ] {
        let filename = format!("{prefix}{mid}{suffix}");
        let data = json!({
            "req_0": {
                "module":"vkey.GetVkeyServer",
                "method":"CgiGetVkey",
                "param": {
                    "guid":"7332953645",
                    "loginflag":1,
                    "filename":[filename],
                    "songmid":[mid],
                    "songtype":[0],
                    "uin":uin,
                    "platform":"20"
                }
            }
        });
        let mut endpoint = url::Url::parse("https://u.y.qq.com/cgi-bin/musicu.fcg")
            .map_err(|error| error.to_string())?;
        endpoint.query_pairs_mut().append_pair("data", &data.to_string());
        let body = http
            .get(endpoint)
            .header(ORIGIN, "https://y.qq.com")
            .header(REFERER, "https://y.qq.com/")
            .header(COOKIE, &cookie)
            .send()
            .await
            .map_err(|error| format!("QQ 音乐播放地址请求失败：{error}"))?
            .json::<Value>()
            .await
            .map_err(|error| format!("QQ 音乐播放地址响应无法解析：{error}"))?;
        let purl = body.pointer("/req_0/data/midurlinfo/0/purl").and_then(Value::as_str).unwrap_or("");
        let sip = body.pointer("/req_0/data/sip/0").and_then(Value::as_str).unwrap_or("");
        if !purl.is_empty() && !sip.is_empty() {
            return Ok(Some(ResolvedSource {
                url: normalize_audio_url(&format!("{sip}{purl}"))?,
                source: "QQ 音乐",
                quality: quality.into(),
                confidence: Some(score),
            }));
        }
    }
    Ok(None)
}

fn parse_clock_duration(raw: &str) -> Option<u64> {
    let parts: Vec<u64> = raw.split(':').filter_map(|part| part.parse().ok()).collect();
    match parts.as_slice() {
        [minutes, seconds] => Some((minutes * 60 + seconds) * 1000),
        [hours, minutes, seconds] => Some((hours * 3600 + minutes * 60 + seconds) * 1000),
        _ => None,
    }
}

async fn run_ytdlp(args: &[String], seconds: u64) -> Result<Option<String>, String> {
    let mut command = Command::new("yt-dlp");
    command.args(args).stdout(Stdio::piped()).stderr(Stdio::null());
    let output = match timeout(Duration::from_secs(seconds), command.output()).await {
        Ok(Ok(output)) => output,
        Ok(Err(error)) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Ok(Err(error)) => return Err(format!("yt-dlp 启动失败：{error}")),
        Err(_) => return Err("yt-dlp 执行超时".into()),
    };
    if !output.status.success() { return Ok(None); }
    Ok(Some(String::from_utf8_lossy(&output.stdout).to_string()))
}

pub(super) async fn resolve_ytdlp(
    track: &Track,
    high_confidence_only: bool,
) -> Result<Option<ResolvedSource>, String> {
    let target = format!("ytsearch5:{}", provider_keyword(track));
    let args = vec![
        "--no-warnings".into(), "--ignore-errors".into(), "--playlist-end".into(), "5".into(),
        "--dump-json".into(), target,
    ];
    let Some(stdout) = run_ytdlp(&args, 18).await? else { return Ok(None); };
    let mut best: Option<(String, f64)> = None;
    for line in stdout.lines().filter(|line| !line.trim().is_empty()) {
        let Ok(item) = serde_json::from_str::<Value>(line) else { continue; };
        let title = item.get("title").and_then(Value::as_str).unwrap_or("");
        let uploader = item.get("uploader").and_then(Value::as_str).unwrap_or("");
        let (name, artists) = candidate_identity(track, title, uploader);
        let duration_ms = item.get("duration").and_then(Value::as_f64).map(|value| (value * 1000.0) as u64);
        let Some(score) = accepted_candidate(track, &name, &artists, "", duration_ms, high_confidence_only) else { continue; };
        let page = item.get("webpage_url").and_then(Value::as_str)
            .or_else(|| item.get("original_url").and_then(Value::as_str))
            .unwrap_or("")
            .to_string();
        if page.is_empty() { continue; }
        if best.as_ref().map(|(_, current)| score > *current).unwrap_or(true) {
            best = Some((page, score));
        }
    }
    let Some((page, score)) = best else { return Ok(None); };
    let args = vec!["--no-warnings".into(), "-f".into(), "bestaudio/best".into(), "-g".into(), page];
    let Some(stdout) = run_ytdlp(&args, 15).await? else { return Ok(None); };
    let Some(raw_url) = stdout.lines().find(|line| line.starts_with("http://") || line.starts_with("https://")) else { return Ok(None); };
    Ok(Some(ResolvedSource {
        url: normalize_audio_url(raw_url)?,
        source: "YouTube · yt-dlp",
        quality: "ytdlp".into(),
        confidence: Some(score),
    }))
}

const MIXIN_KEY_ENC_TAB: [usize; 64] = [
    46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,
    12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,
    57,62,11,36,20,34,44,52,
];

async fn bilibili_wbi_keys(http: &reqwest::Client) -> Result<(String, String), String> {
    let body = http
        .get("https://api.bilibili.com/x/web-interface/nav")
        .header(USER_AGENT, DESKTOP_UA)
        .header(REFERER, "https://www.bilibili.com/")
        .send().await
        .map_err(|error| format!("Bilibili WBI key 请求失败：{error}"))?
        .json::<Value>().await
        .map_err(|error| format!("Bilibili WBI key 响应无法解析：{error}"))?;
    let img = body.pointer("/data/wbi_img/img_url").and_then(Value::as_str).unwrap_or("");
    let sub = body.pointer("/data/wbi_img/sub_url").and_then(Value::as_str).unwrap_or("");
    fn key(url: &str) -> String {
        url.rsplit('/').next().unwrap_or("").split('.').next().unwrap_or("").to_string()
    }
    let img = key(img);
    let sub = key(sub);
    if img.is_empty() || sub.is_empty() { return Err("Bilibili WBI key 缺失".into()); }
    Ok((img, sub))
}

fn bilibili_wbi_query(mut params: Vec<(String, String)>, img: &str, sub: &str) -> String {
    let original = format!("{img}{sub}");
    let mixin: String = MIXIN_KEY_ENC_TAB.iter().filter_map(|index| original.chars().nth(*index)).take(32).collect();
    params.push(("wts".into(), (unix_millis() / 1000).to_string()));
    params.sort_by(|left, right| left.0.cmp(&right.0));
    let query = params.into_iter().map(|(key, value)| {
        let filtered: String = value.chars().filter(|ch| !matches!(ch, '!' | '\'' | '(' | ')' | '*')).collect();
        format!("{}={}", urlencoding::encode(&key), urlencoding::encode(&filtered))
    }).collect::<Vec<_>>().join("&");
    let rid = md5_hex(&format!("{query}{mixin}"));
    format!("{query}&w_rid={rid}")
}

fn strip_html(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&amp;", "&").replace("&quot;", "\"")
}

pub(super) async fn resolve_bilivideo(
    http: &reqwest::Client,
    track: &Track,
    high_confidence_only: bool,
) -> Result<Option<ResolvedSource>, String> {
    let (img, sub) = bilibili_wbi_keys(http).await?;
    let search_query = bilibili_wbi_query(vec![
        ("search_type".into(), "video".into()),
        ("keyword".into(), provider_keyword(track)),
    ], &img, &sub);
    let body = http
        .get(format!("https://api.bilibili.com/x/web-interface/wbi/search/type?{search_query}"))
        .header(USER_AGENT, DESKTOP_UA)
        .header(REFERER, "https://search.bilibili.com/")
        .send().await
        .map_err(|error| format!("Bilibili Video 搜索失败：{error}"))?
        .json::<Value>().await
        .map_err(|error| format!("Bilibili Video 搜索响应无法解析：{error}"))?;
    let Some(items) = body.pointer("/data/result").and_then(Value::as_array) else { return Ok(None); };
    let mut best: Option<(String, f64)> = None;
    for item in items.iter().take(10) {
        let bvid = item.get("bvid").and_then(Value::as_str).unwrap_or("").to_string();
        if bvid.is_empty() { continue; }
        let title = strip_html(item.get("title").and_then(Value::as_str).unwrap_or(""));
        let author = item.get("author").and_then(Value::as_str).unwrap_or("");
        let (name, artists) = candidate_identity(track, &title, author);
        let duration_ms = item.get("duration").and_then(Value::as_str).and_then(parse_clock_duration);
        let Some(score) = accepted_candidate(track, &name, &artists, "", duration_ms, high_confidence_only) else { continue; };
        if best.as_ref().map(|(_, current)| score > *current).unwrap_or(true) {
            best = Some((bvid, score));
        }
    }
    let Some((bvid, score)) = best else { return Ok(None); };

    let view_query = bilibili_wbi_query(vec![("bvid".into(), bvid.clone())], &img, &sub);
    let view = http
        .get(format!("https://api.bilibili.com/x/web-interface/wbi/view?{view_query}"))
        .header(USER_AGENT, DESKTOP_UA)
        .header(REFERER, "https://www.bilibili.com/")
        .send().await
        .map_err(|error| format!("Bilibili Video 详情请求失败：{error}"))?
        .json::<Value>().await
        .map_err(|error| format!("Bilibili Video 详情响应无法解析：{error}"))?;
    let Some(cid) = view.pointer("/data/cid").and_then(Value::as_u64) else { return Ok(None); };
    let play_query = bilibili_wbi_query(vec![
        ("bvid".into(), bvid), ("cid".into(), cid.to_string()),
        ("fnval".into(), "16".into()), ("platform".into(), "pc".into()),
    ], &img, &sub);
    let play = http
        .get(format!("https://api.bilibili.com/x/player/wbi/playurl?{play_query}"))
        .header(USER_AGENT, DESKTOP_UA)
        .header(REFERER, "https://www.bilibili.com/")
        .send().await
        .map_err(|error| format!("Bilibili Video 播放地址请求失败：{error}"))?
        .json::<Value>().await
        .map_err(|error| format!("Bilibili Video 播放地址响应无法解析：{error}"))?;
    let raw_url = play.pointer("/data/dash/audio/0/base_url").and_then(Value::as_str)
        .or_else(|| play.pointer("/data/dash/audio/0/baseUrl").and_then(Value::as_str))
        .unwrap_or("");
    if raw_url.is_empty() { return Ok(None); }
    Ok(Some(ResolvedSource {
        url: normalize_audio_url(raw_url)?,
        source: "Bilibili Video",
        quality: "bilivideo".into(),
        confidence: Some(score),
    }))
}
'''
Path("src-tauri/src/unblock/advanced.rs").write_text(ADVANCED, encoding="utf-8")

# Cargo: yt-dlp subprocess + timeout support.
replace_once(
    "src-tauri/Cargo.toml",
    'tokio = { version = "1", features = ["rt-multi-thread", "macros", "sync"] }',
    'tokio = { version = "1", features = ["rt-multi-thread", "macros", "sync", "process", "time"] }',
)

# Rust root module wiring.
path = "src-tauri/src/unblock/mod.rs"
replace_once(path, '//! stricter metadata matching than the simple first-result strategy used by many\n//! unblock clients.\n\n', '//! stricter metadata matching than the simple first-result strategy used by many\n//! unblock clients.\n\nmod advanced;\n\n')
replace_once(path, 'use reqwest::header::USER_AGENT;', 'use reqwest::header::{ACCEPT_ENCODING, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, RANGE, USER_AGENT};')
replace_once(path, 'const PROVIDER_COOLDOWN: Duration = Duration::from_secs(60);', 'const PROVIDER_COOLDOWN: Duration = Duration::from_secs(10 * 60);')
replace_once(path, '''#[derive(Default)]\nstruct ProviderHealth {\n    failures: u8,\n    retry_at: Option<Instant>,\n}\n''', '''#[derive(Default)]\nstruct ProviderHealth {\n    consecutive_failures: u8,\n    successes: u32,\n    failures: u32,\n    latency_ema_ms: f64,\n    retry_at: Option<Instant>,\n}\n''')
replace_once(path, '''fn default_sources() -> Vec<String> {\n    // Kuwo is intentionally opt-in for automatic fallback because its current\n    // convert_url endpoint may return a spoken mobile-app placeholder.\n    vec!["pyncmd".into(), "kugou".into(), "custom".into()]\n}\n\nfn default_fixed_source() -> String {\n    "pyncmd".into()\n}\n''', '''fn default_sources() -> Vec<String> {\n    // Fast/stable first; external-tool and video sources are slower fallbacks.\n    // Legacy aggregate/Kuwo providers remain opt-in compatibility sources.\n    vec![\n        "bodian".into(),\n        "kugou".into(),\n        "qq".into(),\n        "ytdlp".into(),\n        "bilivideo".into(),\n        "custom".into(),\n    ]\n}\n\nfn default_fixed_source() -> String {\n    "bodian".into()\n}\n''')
replace_once(path, '''        if let Some(retry_at) = state.retry_at {\n            if retry_at > Instant::now() {\n                return false;\n            }\n            state.retry_at = None;\n            state.failures = 0;\n        }\n        true\n    }\n\n    async fn provider_succeeded(&self, source: &str) {\n        self.health.lock().await.remove(source);\n    }\n\n    async fn provider_failed(&self, source: &str) {\n        let mut health = self.health.lock().await;\n        let state = health.entry(source.to_string()).or_default();\n        state.failures = state.failures.saturating_add(1);\n        if state.failures >= PROVIDER_FAILURE_THRESHOLD {\n            state.failures = 0;\n            state.retry_at = Some(Instant::now() + PROVIDER_COOLDOWN);\n        }\n    }\n}\n''', '''        if let Some(retry_at) = state.retry_at {\n            if retry_at > Instant::now() {\n                return false;\n            }\n            state.retry_at = None;\n            state.consecutive_failures = 0;\n        }\n        true\n    }\n\n    async fn ranked_sources(&self, sources: &[String]) -> Vec<String> {\n        let health = self.health.lock().await;\n        let mut ranked: Vec<(usize, f64, String)> = sources\n            .iter()\n            .enumerate()\n            .map(|(index, source)| {\n                let mut score = 100.0 - index as f64 * 10.0;\n                if let Some(state) = health.get(source) {\n                    let attempts = state.successes + state.failures;\n                    if attempts > 0 {\n                        let success_rate = state.successes as f64 / attempts as f64;\n                        score += (success_rate - 0.5) * 30.0;\n                    }\n                    score -= (state.latency_ema_ms / 250.0).min(18.0);\n                    score -= state.consecutive_failures as f64 * 12.0;\n                }\n                (index, score, source.clone())\n            })\n            .collect();\n        ranked.sort_by(|left, right| {\n            right.1.partial_cmp(&left.1).unwrap_or(std::cmp::Ordering::Equal)\n                .then_with(|| left.0.cmp(&right.0))\n        });\n        ranked.into_iter().map(|(_, _, source)| source).collect()\n    }\n\n    async fn provider_succeeded(&self, source: &str, latency: Duration) {\n        let mut health = self.health.lock().await;\n        let state = health.entry(source.to_string()).or_default();\n        state.successes = state.successes.saturating_add(1);\n        state.consecutive_failures = 0;\n        state.retry_at = None;\n        let latency_ms = latency.as_secs_f64() * 1000.0;\n        state.latency_ema_ms = if state.latency_ema_ms <= 0.0 { latency_ms } else { state.latency_ema_ms * 0.75 + latency_ms * 0.25 };\n    }\n\n    async fn provider_failed(&self, source: &str, latency: Duration) {\n        let mut health = self.health.lock().await;\n        let state = health.entry(source.to_string()).or_default();\n        state.failures = state.failures.saturating_add(1);\n        state.consecutive_failures = state.consecutive_failures.saturating_add(1);\n        let latency_ms = latency.as_secs_f64() * 1000.0;\n        state.latency_ema_ms = if state.latency_ema_ms <= 0.0 { latency_ms } else { state.latency_ema_ms * 0.75 + latency_ms * 0.25 };\n        if state.consecutive_failures >= PROVIDER_FAILURE_THRESHOLD {\n            state.consecutive_failures = 0;\n            state.retry_at = Some(Instant::now() + PROVIDER_COOLDOWN);\n        }\n    }\n}\n''')
replace_once(path, '''fn normalize_fixed_source(source: &str) -> String {\n    let source = source.trim().to_ascii_lowercase();\n    if matches!(source.as_str(), "pyncmd" | "kugou" | "kuwo" | "custom") {\n        source\n    } else {\n        default_fixed_source()\n    }\n}\n''', '''fn normalize_fixed_source(source: &str) -> String {\n    let source = source.trim().to_ascii_lowercase();\n    if matches!(\n        source.as_str(),\n        "bodian" | "kugou" | "qq" | "ytdlp" | "bilivideo" | "pyncmd" | "kuwo" | "custom"\n    ) {\n        source\n    } else {\n        default_fixed_source()\n    }\n}\n''')
replace_once(path, 'if matches!(source.as_str(), "pyncmd" | "kugou" | "kuwo" | "custom") {\n            normalized.push(source);\n        }', 'if matches!(\n            source.as_str(),\n            "bodian" | "kugou" | "qq" | "ytdlp" | "bilivideo" | "pyncmd" | "kuwo" | "custom"\n        ) {\n            normalized.push(source);\n        }')

# Preflight: reject HTML/JSON/error payloads and implausibly tiny placeholder audio.
replace_once(path, '''fn normalize_audio_url(raw: &str) -> Result<String, String> {\n    let mut url = url::Url::parse(raw.trim())\n        .map_err(|error| format!("回退音源返回了无效播放地址：{error}"))?;\n    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "::1"));\n    if url.scheme() == "http" && !local {\n        let _ = url.set_scheme("https");\n    }\n    if url.scheme() != "https" && !(url.scheme() == "http" && local) {\n        return Err("回退播放地址必须使用 HTTP(S)".into());\n    }\n    Ok(url.to_string())\n}\n''', '''fn normalize_audio_url(raw: &str) -> Result<String, String> {\n    let mut url = url::Url::parse(raw.trim())\n        .map_err(|error| format!("回退音源返回了无效播放地址：{error}"))?;\n    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "::1"));\n    if url.scheme() == "http" && !local {\n        let _ = url.set_scheme("https");\n    }\n    if url.scheme() != "https" && !(url.scheme() == "http" && local) {\n        return Err("回退播放地址必须使用 HTTP(S)".into());\n    }\n    Ok(url.to_string())\n}\n\nfn minimum_plausible_audio_bytes(duration_ms: u64) -> u64 {\n    // 32 kbps is intentionally conservative. It still rejects short spoken\n    // placeholders returned for a multi-minute song without rejecting low-bitrate music.\n    ((duration_ms / 1000).max(1) * 4_000).max(96_000)\n}\n\nfn response_total_bytes(headers: &reqwest::header::HeaderMap) -> Option<u64> {\n    headers\n        .get(CONTENT_RANGE)\n        .and_then(|value| value.to_str().ok())\n        .and_then(|value| value.rsplit('/').next())\n        .and_then(|value| value.parse().ok())\n        .or_else(|| headers.get(CONTENT_LENGTH).and_then(|value| value.to_str().ok()).and_then(|value| value.parse().ok()))\n}\n\nasync fn preflight_audio(\n    http: &reqwest::Client,\n    track: &Track,\n    resolved: &ResolvedSource,\n) -> Result<(), String> {\n    let response = http\n        .get(&resolved.url)\n        .header(RANGE, "bytes=0-0")\n        .header(ACCEPT_ENCODING, "identity")\n        .send()\n        .await\n        .map_err(|error| format!("{} 音频预检失败：{error}", resolved.source))?;\n    if !response.status().is_success() {\n        return Err(format!("{} 音频预检状态异常：{}", resolved.source, response.status()));\n    }\n    if let Some(content_type) = response.headers().get(CONTENT_TYPE).and_then(|value| value.to_str().ok()) {\n        let content_type = content_type.to_ascii_lowercase();\n        if content_type.starts_with("text/") || content_type.contains("json") || content_type.contains("xml") {\n            return Err(format!("{} 返回的不是音频内容：{content_type}", resolved.source));\n        }\n    }\n    if track.duration_ms >= 30_000 {\n        if let Some(total) = response_total_bytes(response.headers()) {\n            let minimum = minimum_plausible_audio_bytes(track.duration_ms);\n            if total < minimum {\n                return Err(format!("{} 返回的音频体积异常（{total} bytes），疑似提示音/占位音频", resolved.source));\n            }\n        }\n    }\n    Ok(())\n}\n''')

replace_once(path, '''    match source {\n        "pyncmd" => resolve_pyncmd(&runtime.http, track).await,\n        "kugou" => resolve_kugou(&runtime.http, track, config.high_confidence_only).await,\n        "kuwo" => resolve_kuwo(&runtime.http, track, config.high_confidence_only).await,\n        "custom" => resolve_custom(&runtime.http, track, config).await,\n        _ => Ok(None),\n    }\n''', '''    match source {\n        "bodian" => advanced::resolve_bodian(&runtime.http, track, config.high_confidence_only).await,\n        "kugou" => resolve_kugou(&runtime.http, track, config.high_confidence_only).await,\n        "qq" => advanced::resolve_qq(&runtime.http, track, config.high_confidence_only).await,\n        "ytdlp" => advanced::resolve_ytdlp(track, config.high_confidence_only).await,\n        "bilivideo" => advanced::resolve_bilivideo(&runtime.http, track, config.high_confidence_only).await,\n        "pyncmd" => resolve_pyncmd(&runtime.http, track).await,\n        "kuwo" => resolve_kuwo(&runtime.http, track, config.high_confidence_only).await,\n        "custom" => resolve_custom(&runtime.http, track, config).await,\n        _ => Ok(None),\n    }\n''')
replace_once(path, '''    let sources = match config.mode {\n        SourceMode::Auto => config.source_priority.clone(),\n        SourceMode::Fixed => vec![normalize_fixed_source(&config.fixed_source)],\n    };\n\n    for source in &sources {\n        if !runtime.provider_ready(source).await {\n            continue;\n        }\n        match resolve_source(runtime, source, track, &config).await {\n            Ok(Some(resolved)) => {\n                runtime.provider_succeeded(source).await;\n                let message = resolved\n                    .confidence\n                    .map(|score| format!("已解锁 · {} · {:.0}%", resolved.source, score * 100.0))\n                    .unwrap_or_else(|| format!("已解锁 · {}", resolved.source));\n                let url = PlayUrl {\n                    url: resolved.url,\n                    quality: resolved.quality,\n                    via: PlayVia::Unblock,\n                    message: Some(message),\n                };\n                runtime\n                    .remember(track.id.clone(), CacheValue::Hit(url.clone()))\n                    .await;\n                return Ok(url);\n            }\n            Ok(None) => {}\n            Err(error) => {\n                eprintln!(\n                    "[wyyyy] fallback source={source} track={} error={error}",\n                    track.id\n                );\n                runtime.provider_failed(source).await;\n            }\n        }\n    }\n''', '''    let sources = match config.mode {\n        SourceMode::Auto => runtime.ranked_sources(&config.source_priority).await,\n        SourceMode::Fixed => vec![normalize_fixed_source(&config.fixed_source)],\n    };\n\n    for source in &sources {\n        if !runtime.provider_ready(source).await {\n            continue;\n        }\n        let started = Instant::now();\n        match resolve_source(runtime, source, track, &config).await {\n            Ok(Some(resolved)) => {\n                if let Err(error) = preflight_audio(&runtime.http, track, &resolved).await {\n                    eprintln!("[wyyyy] fallback preflight source={source} track={} error={error}", track.id);\n                    runtime.provider_failed(source, started.elapsed()).await;\n                    continue;\n                }\n                runtime.provider_succeeded(source, started.elapsed()).await;\n                let message = resolved\n                    .confidence\n                    .map(|score| format!("已解锁 · {} · {:.0}%", resolved.source, score * 100.0))\n                    .unwrap_or_else(|| format!("已解锁 · {}", resolved.source));\n                let url = PlayUrl {\n                    url: resolved.url,\n                    quality: resolved.quality,\n                    via: PlayVia::Unblock,\n                    message: Some(message),\n                };\n                runtime\n                    .remember(track.id.clone(), CacheValue::Hit(url.clone()))\n                    .await;\n                return Ok(url);\n            }\n            Ok(None) => {}\n            Err(error) => {\n                eprintln!(\n                    "[wyyyy] fallback source={source} track={} error={error}",\n                    track.id\n                );\n                runtime.provider_failed(source, started.elapsed()).await;\n            }\n        }\n    }\n''')
replace_once(path, 'fn default_provider_order_prefers_id_and_kugou_before_kuwo() {\n        assert_eq!(default_sources(), vec!["pyncmd", "kugou", "custom"]);\n    }', 'fn default_provider_order_prefers_stable_sources_and_keeps_legacy_opt_in() {\n        assert_eq!(default_sources(), vec!["bodian", "kugou", "qq", "ytdlp", "bilivideo", "custom"]);\n    }')
replace_once(path, 'accepted_candidate, default_sources, normalize_source_priority, text_score,', 'accepted_candidate, default_sources, minimum_plausible_audio_bytes, normalize_source_priority, text_score,')
# append a pure validation test before the final test module close
marker = '\n}\n'
text = Path(path).read_text(encoding="utf-8")
pos = text.rfind(marker)
if pos < 0: raise SystemExit("test module close not found")
extra = '''\n    #[test]\n    fn placeholder_audio_size_threshold_is_conservative_but_useful() {\n        assert_eq!(minimum_plausible_audio_bytes(200_000), 800_000);\n        assert!(minimum_plausible_audio_bytes(240_000) > 500_000);\n    }\n'''
Path(path).write_text(text[:pos] + extra + text[pos:], encoding="utf-8")

# Frontend settings v5.
path = "src/lib/settings.ts"
replace_once(path, 'export const SETTINGS_VERSION = 4;', 'export const SETTINGS_VERSION = 5;')
replace_once(path, 'export type UnblockSource = "pyncmd" | "kugou" | "kuwo" | "custom";', 'export type UnblockSource =\n  | "bodian"\n  | "kugou"\n  | "qq"\n  | "ytdlp"\n  | "bilivideo"\n  | "pyncmd"\n  | "kuwo"\n  | "custom";')
replace_once(path, 'version: 4;', 'version: 5;')
replace_once(path, '''    fixedSource: "pyncmd",\n    // Kuwo is opt-in in auto mode: its upstream increasingly returns a\n    // spoken "open in Kuwo app" placeholder instead of the actual song.\n    sourcePriority: ["pyncmd", "kugou", "custom"],''', '''    fixedSource: "bodian",\n    // Stable/fast sources first. yt-dlp and Bilibili are slower fallbacks;\n    // pyncmd/Kuwo remain available as compatibility sources but are opt-in.\n    sourcePriority: ["bodian", "kugou", "qq", "ytdlp", "bilivideo", "custom"],''')
replace_once(path, 'return value === "pyncmd" || value === "kugou" || value === "kuwo" || value === "custom";', 'return (\n    value === "bodian" ||\n    value === "kugou" ||\n    value === "qq" ||\n    value === "ytdlp" ||\n    value === "bilivideo" ||\n    value === "pyncmd" ||\n    value === "kuwo" ||\n    value === "custom"\n  );')
replace_once(path, '''  return incoming.length > 0\n    ? [...incoming]\n    : [...DEFAULT_SETTINGS.unblock.sourcePriority];''', '''  // v4 defaulted to pyncmd + kugou + custom. Upgrade only that exact default\n  // to the healthier source pool; preserve user-customized source lists.\n  if (incomingVersion < 5 && incoming.join(",") === "pyncmd,kugou,custom") {\n    return [...DEFAULT_SETTINGS.unblock.sourcePriority];\n  }\n\n  return incoming.length > 0\n    ? [...incoming]\n    : [...DEFAULT_SETTINGS.unblock.sourcePriority];''')

# Settings UI providers and smart-auto copy.
path = "src/features/SettingsView.tsx"
old = '''const UNBLOCK_SOURCES = [\n  { id: "pyncmd", label: "pyncmd", note: "按网易云歌曲 ID 解析" },\n  { id: "kugou", label: "酷狗", note: "高置信度搜索匹配" },\n  { id: "custom", label: "自定义", note: "你配置的 Resolver" },\n  { id: "kuwo", label: "酷我", note: "上游不稳定，默认关闭" },\n] as const;'''
new = '''const UNBLOCK_SOURCES = [\n  { id: "bodian", label: "波点", note: "快速主力源" },\n  { id: "kugou", label: "酷狗", note: "高置信度搜索匹配" },\n  { id: "qq", label: "QQ 音乐", note: "需 WYYYY_QQ_COOKIE / QQ_COOKIE" },\n  { id: "ytdlp", label: "yt-dlp", note: "慢速兜底，需本机安装 yt-dlp" },\n  { id: "bilivideo", label: "Bilibili Video", note: "视频音轨兜底" },\n  { id: "custom", label: "自定义", note: "你配置的 Resolver" },\n  { id: "pyncmd", label: "pyncmd", note: "第三方聚合兼容源，默认关闭" },\n  { id: "kuwo", label: "酷我", note: "稳定性较低，默认关闭" },\n] as const;'''
replace_once(path, old, new)
replace_once(path, '<option value="auto">自动切换</option>', '<option value="auto">智能自动</option>')
replace_once(path, '自动模式会依次尝试已启用的源；指定模式只使用你选中的一个源。', '智能自动会结合优先级、历史成功率、响应速度和熔断状态动态排序；指定模式只使用你选中的一个源。')
replace_once(path, '默认启用 pyncmd、酷狗；酷我保持手动可选，自定义 Resolver 可作为额外回退。', '默认启用波点、酷狗、QQ、yt-dlp、Bilibili Video；未配置/未安装的源会快速跳过，pyncmd 与酷我保持手动兼容。')
replace_once(path, '酷我默认不加入自动链路：其 convert_url 目前可能返回“请在酷我音乐 APP 播放”的提示音。需要时仍可手动启用或指定酷我。', '自动链路会对候选 URL 做 HTTP/内容类型/体积预检，并在连续失败后临时熔断异常源；酷我与 pyncmd 默认关闭，需要时仍可手动启用。')

# Frontend tests: update old default expectations and add v4 migration coverage.
path = "src/lib/settings.test.ts"
text = Path(path).read_text(encoding="utf-8")
text = text.replace('expect(value.unblock.sourcePriority).toEqual(["pyncmd", "kugou", "custom"]);', 'expect(value.unblock.sourcePriority).toEqual(["bodian", "kugou", "qq", "ytdlp", "bilivideo", "custom"]);')
text = text.replace('expect(value.unblock.fixedSource).toBe("pyncmd");', 'expect(value.unblock.fixedSource).toBe("bodian");')
insert = '''\n  it("migrates the v4 default source chain to the smart provider pool", () => {\n    const value = migrateAppSettings({\n      version: 4,\n      unblock: {\n        enabled: true,\n        sourcePriority: ["pyncmd", "kugou", "custom"],\n      },\n    });\n    expect(value.unblock.sourcePriority).toEqual([\n      "bodian",\n      "kugou",\n      "qq",\n      "ytdlp",\n      "bilivideo",\n      "custom",\n    ]);\n  });\n'''
pos = text.rfind('\n});')
if pos < 0: raise SystemExit("settings test close not found")
text = text[:pos] + insert + text[pos:]
Path(path).write_text(text, encoding="utf-8")
