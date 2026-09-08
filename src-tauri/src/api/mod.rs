//! NetEase HTTP client (weapi/eapi) + cookie persistence.

mod jar;

use crate::crypto::{eapi_encrypt, weapi_encrypt};
use crate::models::{
    CommentPage, HomeFeed, LyricLine, LyricPayload, PlayUrl, PlayVia, PlaylistCard, SongComment,
    Track, TrackPrivilege,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use jar::{new_jar, seed_jar_from_bag, sync_jar_into_bag};
use md5::{Digest, Md5};
use reqwest::cookie::Jar;
use reqwest::header::{HeaderMap, HeaderValue, CONTENT_TYPE, REFERER, USER_AGENT};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use thiserror::Error;

/// Empty home — never invent fake tracks.
pub fn empty_home_feed() -> HomeFeed {
    HomeFeed {
        source: "empty".into(),
        daily: vec![],
        playlists: vec![],
        radar: vec![],
    }
}

const UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

#[derive(Debug, Error)]
pub enum ApiError {
    #[error("network: {0}")]
    Network(String),
    #[error("api code {0}: {1}")]
    Api(i64, String),
    #[error("not playable on official source")]
    NotPlayable,
    #[error("parse: {0}")]
    Parse(String),
    #[error("io: {0}")]
    Io(String),
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct CookieBag {
    pub cookies: HashMap<String, String>,
}

impl CookieBag {
    pub fn load(path: &Path) -> Self {
        std::fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> Result<(), ApiError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| ApiError::Io(e.to_string()))?;
        }
        // Compact JSON — hot path (weapi) used to pretty-print on every request.
        let raw = serde_json::to_string(self).map_err(|e| ApiError::Parse(e.to_string()))?;
        std::fs::write(path, raw).map_err(|e| ApiError::Io(e.to_string()))
    }

    pub fn header_value(&self) -> Option<String> {
        if self.cookies.is_empty() {
            return None;
        }
        let mut parts = Vec::new();
        for (k, v) in &self.cookies {
            // Skip empty / deleted cookies
            if v.is_empty() || v == "\"\"" {
                continue;
            }
            parts.push(format!("{k}={v}"));
        }
        if parts.is_empty() {
            None
        } else {
            Some(parts.join("; "))
        }
    }

    pub fn csrf(&self) -> String {
        self.cookies
            .get("__csrf")
            .cloned()
            .unwrap_or_default()
    }

    pub fn merge_set_cookie_line(&mut self, line: &str) -> bool {
        let Some(pair) = line.split(';').next() else {
            return false;
        };
        let pair = pair.trim();
        if pair.is_empty() {
            return false;
        }
        if let Some((k, v)) = pair.split_once('=') {
            let k = k.trim();
            let v = v.trim().trim_matches('"');
            if k.is_empty() {
                return false;
            }
            // Expiry / delete
            if v.is_empty() {
                return self.cookies.remove(k).is_some();
            }
            return match self.cookies.insert(k.to_string(), v.to_string()) {
                Some(old) => old != v,
                None => true,
            };
        }
        false
    }

    pub fn merge_from_headers(&mut self, headers: &HeaderMap) -> bool {
        let mut dirty = false;
        // Prefer get_all; also try raw "set-cookie" for case variants.
        for value in headers.get_all(reqwest::header::SET_COOKIE) {
            if let Ok(s) = value.to_str() {
                dirty |= self.merge_set_cookie_line(s);
            } else {
                // MUSIC_U is ASCII; if to_str fails, still try lossy bytes
                let lossy = String::from_utf8_lossy(value.as_bytes());
                dirty |= self.merge_set_cookie_line(&lossy);
            }
        }
        dirty
    }

    pub fn merge_cookie_string(&mut self, cookie: &str) -> bool {
        let mut dirty = false;
        for part in cookie.split(';') {
            let part = part.trim();
            if part.contains('=')
                && !part.to_ascii_lowercase().starts_with("max-age")
                && !part.to_ascii_lowercase().starts_with("expires")
                && !part.to_ascii_lowercase().starts_with("path")
                && !part.to_ascii_lowercase().starts_with("domain")
                && !part.to_ascii_lowercase().starts_with("samesite")
                && !part.eq_ignore_ascii_case("httponly")
                && !part.eq_ignore_ascii_case("secure")
            {
                dirty |= self.merge_set_cookie_line(part);
            }
        }
        dirty
    }

    pub fn is_logged_in(&self) -> bool {
        self.cookies
            .get("MUSIC_U")
            .map(|v| !v.is_empty())
            .unwrap_or(false)
    }

    pub fn names(&self) -> Vec<String> {
        let mut keys: Vec<_> = self.cookies.keys().cloned().collect();
        keys.sort();
        keys
    }
}

pub struct NeteaseClient {
    http: reqwest::Client,
    jar: Arc<Jar>,
    cookies: CookieBag,
    cookie_path: PathBuf,
    cookies_dirty: bool,
}

impl NeteaseClient {
    pub fn new(cookie_path: PathBuf) -> Self {
        let cookies = CookieBag::load(&cookie_path);
        let jar = new_jar();
        seed_jar_from_bag(&jar, &cookies);
        let http = reqwest::Client::builder()
            .user_agent(UA)
            .cookie_provider(jar.clone())
            .http1_only()
            .redirect(reqwest::redirect::Policy::limited(5))
            .build()
            .expect("http client");
        Self {
            http,
            jar,
            cookies,
            cookie_path,
            cookies_dirty: false,
        }
    }

    pub fn logged_in(&self) -> bool {
        self.cookies.is_logged_in()
    }

    pub fn save_cookies(&self) -> Result<(), ApiError> {
        self.cookies.save(&self.cookie_path)
    }

    fn mark_cookies_dirty(&mut self) {
        self.cookies_dirty = true;
    }

    fn flush_cookies_if_dirty(&mut self) {
        if !self.cookies_dirty {
            return;
        }
        let _ = self.save_cookies();
        self.cookies_dirty = false;
    }

    pub fn clear_session(&mut self) -> Result<(), ApiError> {
        self.cookies = CookieBag::default();
        // Replace jar by rebuilding client would be heavy; clear bag + re-seed empty.
        self.jar = new_jar();
        let http = reqwest::Client::builder()
            .user_agent(UA)
            .cookie_provider(self.jar.clone())
            .http1_only()
            .redirect(reqwest::redirect::Policy::limited(5))
            .build()
            .expect("http client");
        self.http = http;
        self.cookies_dirty = false;
        self.save_cookies()
    }

    /// Inject web-client cookie flags NetEase expects before QR / weapi calls.
    fn ensure_client_cookies(&mut self) {
        self.cookies
            .cookies
            .entry("os".into())
            .or_insert_with(|| "pc".into());
        self.cookies
            .cookies
            .entry("appver".into())
            .or_insert_with(|| "3.1.7".into());
        self.cookies
            .cookies
            .entry("channel".into())
            .or_insert_with(|| "netease".into());
        seed_jar_from_bag(&self.jar, &self.cookies);
    }

    /// Anonymous device registration — required before QR login on many accounts (avoids 8821).
    pub async fn ensure_anonymous(&mut self) -> Result<(), ApiError> {
        self.ensure_client_cookies();
        if self.cookies.cookies.contains_key("MUSIC_A") || self.logged_in() {
            return Ok(());
        }
        let device_id = format!("{:x}", rand::random::<u128>());
        let username = anon_username(&device_id);
        let json = self
            .weapi_post(
                "/weapi/register/anonimous",
                json!({ "username": username }),
            )
            .await?;
        // Also try /api path style used by some clients
        if !self.cookies.cookies.contains_key("MUSIC_A") {
            let _ = self
                .weapi_post(
                    "https://music.163.com/weapi/register/anonimous",
                    json!({ "username": username }),
                )
                .await;
        }
        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        eprintln!(
            "[wyyyy] anonymous register code={} jar={:?}",
            code,
            self.cookies.names()
        );
        let _ = self.save_cookies();
        self.cookies_dirty = false;
        Ok(())
    }

    fn persist_from_jar(&mut self) {
        if sync_jar_into_bag(&self.jar, &mut self.cookies) {
            self.mark_cookies_dirty();
        }
    }

    fn base_headers(&self) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(USER_AGENT, HeaderValue::from_static(UA));
        headers.insert(REFERER, HeaderValue::from_static("https://music.163.com/"));
        headers.insert(
            CONTENT_TYPE,
            HeaderValue::from_static("application/x-www-form-urlencoded"),
        );
        headers.insert("Origin", HeaderValue::from_static("https://music.163.com"));
        headers.insert("Accept", HeaderValue::from_static("*/*"));
        let _ = headers.insert("Accept-Language", HeaderValue::from_static("zh-CN,zh;q=0.9"));
        // Cookie header is managed by the Jar — do not set manually.
        headers
    }

    async fn weapi_post(&mut self, path: &str, mut body: Value) -> Result<Value, ApiError> {
        if body.get("csrf_token").is_none() {
            body["csrf_token"] = json!(self.cookies.csrf());
        }
        let (params, enc_sec_key) = weapi_encrypt(&body);
        let form = format!(
            "params={}&encSecKey={}",
            urlencoding::encode(&params),
            urlencoding::encode(&enc_sec_key)
        );
        let url = if path.starts_with("http") {
            path.to_string()
        } else {
            format!("https://music.163.com{path}")
        };
        let csrf = self.cookies.csrf();
        let url = if url.contains('?') {
            format!("{url}&csrf_token={csrf}")
        } else {
            format!("{url}?csrf_token={csrf}")
        };
        let res = self
            .http
            .post(&url)
            .headers(self.base_headers())
            .body(form)
            .send()
            .await
            .map_err(|e| ApiError::Network(e.to_string()))?;

        let set_cookie_count = res.headers().get_all(reqwest::header::SET_COOKIE).iter().count();
        if self.cookies.merge_from_headers(res.headers()) {
            self.mark_cookies_dirty();
        }
        self.persist_from_jar();

        let json: Value = res
            .json()
            .await
            .map_err(|e| ApiError::Parse(e.to_string()))?;

        if let Some(cookie) = json.get("cookie").and_then(|c| c.as_str()) {
            if self.cookies.merge_cookie_string(cookie) {
                self.mark_cookies_dirty();
            }
            // Also feed jar so subsequent requests carry them
            if let Ok(u) = reqwest::Url::parse("https://music.163.com/") {
                for part in cookie.split(';') {
                    let part = part.trim();
                    if part.contains('=') {
                        self.jar
                            .add_cookie_str(&format!("{part}; Domain=.music.163.com; Path=/"), &u);
                    }
                }
            }
            self.persist_from_jar();
        }

        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        eprintln!(
            "[wyyyy] weapi {} code={} set-cookie-hdr={} jar={:?}",
            path,
            code,
            set_cookie_count,
            self.cookies.names()
        );

        self.flush_cookies_if_dirty();
        Ok(json)
    }

    async fn eapi_post(&mut self, api_path: &str, body: Value) -> Result<Value, ApiError> {
        let params = eapi_encrypt(api_path, &body);
        let form = format!("params={}", urlencoding::encode(&params));
        let path = api_path.trim_start_matches("/api/");
        let url = format!("https://interface.music.163.com/eapi/{path}");
        let res = self
            .http
            .post(&url)
            .headers(self.base_headers())
            .body(form)
            .send()
            .await
            .map_err(|e| ApiError::Network(e.to_string()))?;
        if self.cookies.merge_from_headers(res.headers()) {
            self.mark_cookies_dirty();
        }
        self.persist_from_jar();
        let json: Value = res
            .json()
            .await
            .map_err(|e| ApiError::Parse(e.to_string()))?;
        if let Some(cookie) = json.get("cookie").and_then(|c| c.as_str()) {
            if self.cookies.merge_cookie_string(cookie) {
                self.mark_cookies_dirty();
            }
        }
        self.persist_from_jar();
        self.flush_cookies_if_dirty();
        Ok(json)
    }

    pub async fn qr_unikey(&mut self) -> Result<String, ApiError> {
        let _ = self.ensure_anonymous().await;
        self.ensure_client_cookies();
        let json = self
            .weapi_post("/weapi/login/qrcode/unikey", json!({ "type": 1 }))
            .await?;
        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 200 {
            return Err(ApiError::Api(code, json.to_string()));
        }
        json.get("unikey")
            .and_then(|u| u.as_str())
            .map(|s| s.to_string())
            .ok_or_else(|| ApiError::Parse("missing unikey".into()))
    }

    pub async fn qr_check(&mut self, key: &str) -> Result<QrCheckResult, ApiError> {
        self.ensure_client_cookies();
        let json = self
            .weapi_post(
                "/weapi/login/qrcode/client/login",
                json!({ "key": key, "type": 1 }),
            )
            .await?;
        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        let mut message = json
            .get("message")
            .and_then(|m| m.as_str())
            .unwrap_or("")
            .to_string();

        if code == 8821 {
            message = if message.is_empty() {
                "登录被风控拦截 (8821)。请点「刷新二维码」重试；仍失败可稍后再试。".into()
            } else {
                format!("8821: {message}")
            };
        }

        // 803 = authorized. Cookie must contain MUSIC_U for a real session.
        if code == 803 && !self.cookies.is_logged_in() {
            let _ = self
                .weapi_post(
                    "https://interface.music.163.com/weapi/login/qrcode/client/login",
                    json!({ "key": key, "type": 1 }),
                )
                .await;
        }

        let logged_in = self.cookies.is_logged_in();
        let message = if code == 803 && !logged_in {
            format!(
                "扫码成功但未拿到 MUSIC_U（已有 cookie: {}）",
                self.cookies.names().join(",")
            )
        } else {
            message
        };

        Ok(QrCheckResult {
            code,
            message,
            logged_in,
            cookie_names: self.cookies.names(),
        })
    }

    pub async fn account_profile(&mut self) -> Result<Option<AccountProfile>, ApiError> {
        if !self.logged_in() {
            return Ok(None);
        }
        // Prefer the common account endpoint; fall back to /w/ variant.
        let json = match self
            .weapi_post("/weapi/nuser/account/get", json!({}))
            .await
        {
            Ok(v) => v,
            Err(_) => {
                self.weapi_post("/weapi/w/nuser/account/get", json!({}))
                    .await?
            }
        };
        let profile = json.get("profile");
        let Some(profile) = profile else {
            return Ok(None);
        };
        if profile.is_null() {
            return Ok(None);
        }
        Ok(Some(AccountProfile {
            user_id: profile
                .get("userId")
                .and_then(|v| v.as_i64())
                .unwrap_or(0)
                .to_string(),
            nickname: profile
                .get("nickname")
                .and_then(|v| v.as_str())
                .unwrap_or("网易云用户")
                .to_string(),
            avatar_url: normalize_cover_url(
                profile
                    .get("avatarUrl")
                    .and_then(|v| v.as_str())
                    .unwrap_or(""),
            ),
        }))
    }

    pub async fn home_feed(&mut self) -> Result<HomeFeed, ApiError> {
        // Public playlist endpoints work with anonymous cookies; daily songs need login.
        let _ = self.ensure_anonymous().await;
        self.ensure_client_cookies();
        let logged_in = self.logged_in();

        let recommend = if logged_in {
            self.weapi_post("/weapi/v3/discovery/recommend/songs", json!({}))
                .await
                .unwrap_or(json!({}))
        } else {
            json!({})
        };

        // Official path is /weapi/personalized/playlist (not /weapi/personalized).
        // Works for guests with anonymous session on most accounts.
        let mut personalized = self
            .weapi_post(
                "/weapi/personalized/playlist",
                json!({ "limit": 30, "total": true, "n": 1000 }),
            )
            .await
            .unwrap_or(json!({}));

        let mut playlists = parse_personalized(&personalized);
        if playlists.is_empty() && logged_in {
            // Logged-in daily playlist cards
            if let Ok(res) = self
                .weapi_post(
                    "/weapi/v1/discovery/recommend/resource",
                    json!({ "csrf_token": self.cookies.csrf() }),
                )
                .await
            {
                playlists = parse_recommend_resource(&res);
                personalized = res;
            }
        }
        if playlists.is_empty() {
            // Public top playlists — primary guest path
            if let Ok(top) = self
                .weapi_post(
                    "/weapi/playlist/list",
                    json!({
                        "cat": "全部",
                        "order": "hot",
                        "limit": 24,
                        "offset": 0,
                        "total": true,
                    }),
                )
                .await
            {
                playlists = parse_top_playlists(&top);
            }
        }

        let mut daily = if logged_in {
            parse_recommend_songs(&recommend)
        } else {
            Vec::new()
        };
        if daily.is_empty() {
            if let Some(pid) = playlists.first().map(|p| p.id.clone()) {
                if let Ok(detail) = self.playlist_detail(&pid).await {
                    daily = detail.tracks;
                }
            } else if let Some(pid) = personalized
                .get("result")
                .and_then(|r| r.as_array())
                .and_then(|a| a.first())
                .and_then(json_id)
            {
                if let Ok(detail) = self.playlist_detail(&pid).await {
                    daily = detail.tracks;
                }
            }
        }

        let radar = daily.iter().take(8).cloned().collect();
        let source = if playlists.is_empty() && daily.is_empty() {
            "empty"
        } else {
            "live"
        };

        eprintln!(
            "[wyyyy] home_feed guest={} playlists={} daily={} personalized_code={:?}",
            !logged_in,
            playlists.len(),
            daily.len(),
            personalized.get("code")
        );

        Ok(HomeFeed {
            daily,
            playlists,
            radar,
            source: source.into(),
        })
    }

    pub async fn playlist_detail(&mut self, id: &str) -> Result<crate::models::PlaylistDetail, ApiError> {
        let pid: i64 = id.parse().map_err(|_| ApiError::Parse("bad playlist id".into()))?;
        let json = self
            .weapi_post(
                "/weapi/v6/playlist/detail",
                json!({ "id": pid, "n": 500, "s": 8 }),
            )
            .await?;
        let pl = json.get("playlist").ok_or_else(|| ApiError::Parse("no playlist".into()))?;
        let playlist = PlaylistCard {
            id: pl
                .get("id")
                .and_then(|v| v.as_i64())
                .unwrap_or(pid)
                .to_string(),
            name: pl
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("歌单")
                .to_string(),
            cover_url: normalize_cover_url(
                pl.get("coverImgUrl")
                    .or_else(|| pl.get("picUrl"))
                    .and_then(|u| u.as_str())
                    .unwrap_or(""),
            ),
            track_count: pl
                .get("trackCount")
                .and_then(|c| c.as_u64())
                .unwrap_or(0) as u32,
            creator_id: pl
                .pointer("/creator/userId")
                .and_then(|v| v.as_i64())
                .map(|n| n.to_string())
                .unwrap_or_default(),
            special_type: pl
                .get("specialType")
                .and_then(|c| c.as_u64())
                .unwrap_or(0) as u32,
        };
        let subscribed = pl
            .get("subscribed")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let creator_id = playlist.creator_id.clone();
        let mut tracks = parse_playlist_tracks(&json);
        if tracks.is_empty() {
            // Some responses only have trackIds — fetch song detail
            if let Some(ids) = pl
                .get("trackIds")
                .and_then(|t| t.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.get("id").and_then(|i| i.as_i64()))
                        .take(100)
                        .collect::<Vec<_>>()
                })
            {
                if !ids.is_empty() {
                    tracks = self.songs_detail(&ids).await.unwrap_or_default();
                }
            }
        }
        Ok(crate::models::PlaylistDetail {
            playlist,
            tracks,
            subscribed,
            creator_id,
        })
    }

    pub async fn songs_detail(&mut self, ids: &[i64]) -> Result<Vec<Track>, ApiError> {
        let c: Vec<Value> = ids.iter().map(|id| json!({ "id": id })).collect();
        let json = self
            .weapi_post(
                "/weapi/v3/song/detail",
                json!({
                    "c": serde_json::to_string(&c).unwrap_or_else(|_| "[]".into()),
                    "ids": format!("{:?}", ids).replace(' ', "")
                }),
            )
            .await?;
        let songs = json
            .get("songs")
            .and_then(|s| s.as_array())
            .cloned()
            .unwrap_or_default();
        Ok(songs.iter().filter_map(parse_song_value).collect())
    }

    pub async fn search_songs(&mut self, keyword: &str, limit: u32, offset: u32) -> Result<Vec<Track>, ApiError> {
        let json = self
            .weapi_post(
                "/weapi/cloudsearch/pc",
                json!({
                    "s": keyword,
                    "type": 1,
                    "limit": limit,
                    "offset": offset,
                    "total": true
                }),
            )
            .await?;
        let songs = json
            .pointer("/result/songs")
            .or_else(|| json.pointer("/result/song/songs"))
            .and_then(|s| s.as_array());
        Ok(songs
            .map(|arr| arr.iter().filter_map(parse_song_value).collect())
            .unwrap_or_default())
    }

    /// Cloud search playlists (`type` 1000).
    pub async fn search_playlists(
        &mut self,
        keyword: &str,
        limit: u32,
        offset: u32,
    ) -> Result<Vec<PlaylistCard>, ApiError> {
        let json = self
            .weapi_post(
                "/weapi/cloudsearch/pc",
                json!({
                    "s": keyword,
                    "type": 1000,
                    "limit": limit,
                    "offset": offset,
                    "total": true
                }),
            )
            .await?;
        let list = json
            .pointer("/result/playlists")
            .or_else(|| json.pointer("/result/playlist/playlists"))
            .and_then(|p| p.as_array());
        Ok(list
            .map(|arr| arr.iter().filter_map(parse_playlist_card).collect())
            .unwrap_or_default())
    }

    pub async fn fm_get(&mut self) -> Result<Vec<Track>, ApiError> {
        let json = self.weapi_post("/weapi/v1/radio/get", json!({})).await?;
        let data = json.get("data").and_then(|d| d.as_array());
        Ok(data
            .map(|arr| arr.iter().filter_map(parse_song_value).collect())
            .unwrap_or_default())
    }

    pub async fn fm_trash(&mut self, song_id: &str) -> Result<(), ApiError> {
        let id: i64 = song_id.parse().map_err(|_| ApiError::Parse("bad id".into()))?;
        let _ = self
            .weapi_post(
                "/weapi/radio/trash/add",
                json!({ "alg": "IT5O-FCAbrogbokb", "songId": id, "time": 25 }),
            )
            .await?;
        Ok(())
    }

    pub async fn user_playlists(&mut self, uid: &str) -> Result<Vec<PlaylistCard>, ApiError> {
        let uid: i64 = uid.parse().map_err(|_| ApiError::Parse("bad uid".into()))?;
        let json = self
            .weapi_post(
                "/weapi/user/playlist",
                json!({ "uid": uid, "limit": 1000, "offset": 0 }),
            )
            .await?;
        let list = json.get("playlist").and_then(|p| p.as_array());
        Ok(list
            .map(|arr| {
                arr.iter()
                    .filter_map(|p| {
                        Some(PlaylistCard {
                            id: p.get("id")?.as_i64()?.to_string(),
                            name: p.get("name")?.as_str()?.to_string(),
                            cover_url: normalize_cover_url(
                                p.get("coverImgUrl")
                                    .and_then(|u| u.as_str())
                                    .unwrap_or(""),
                            ),
                            track_count: p
                                .get("trackCount")
                                .and_then(|c| c.as_u64())
                                .unwrap_or(0) as u32,
                            creator_id: p
                                .pointer("/creator/userId")
                                .and_then(|v| v.as_i64())
                                .map(|n| n.to_string())
                                .unwrap_or_default(),
                            special_type: p
                                .get("specialType")
                                .and_then(|c| c.as_u64())
                                .unwrap_or(0) as u32,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    /// Subscribe / unsubscribe a playlist.
    /// Official weapi uses separate paths — not a `t` body flag.
    pub async fn playlist_subscribe(
        &mut self,
        playlist_id: &str,
        subscribe: bool,
    ) -> Result<(), ApiError> {
        let id: i64 = playlist_id
            .parse()
            .map_err(|_| ApiError::Parse("bad playlist id".into()))?;
        let path = if subscribe {
            "/weapi/playlist/subscribe"
        } else {
            "/weapi/playlist/unsubscribe"
        };
        let json = self.weapi_post(path, json!({ "id": id })).await?;
        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 200 {
            let msg = json
                .get("message")
                .or_else(|| json.get("msg"))
                .and_then(|m| m.as_str())
                .unwrap_or("收藏操作失败");
            return Err(ApiError::Api(code, format!("{msg} ({code})")));
        }
        Ok(())
    }

    /// Add or remove tracks on a playlist (`/weapi/playlist/manipulate/tracks`).
    /// NeteaseCloudMusicApi shape: `op`, `pid`, `trackIds` (JSON string), `imme`.
    pub async fn playlist_tracks_manipulate(
        &mut self,
        op: &str,
        playlist_id: &str,
        track_ids: &[String],
    ) -> Result<(), ApiError> {
        let op = op.trim();
        if op != "add" && op != "del" {
            return Err(ApiError::Parse("op must be add or del".into()));
        }
        if track_ids.is_empty() {
            return Err(ApiError::Parse("empty track ids".into()));
        }
        let pid: i64 = playlist_id
            .parse()
            .map_err(|_| ApiError::Parse("bad playlist id".into()))?;
        let ids: Vec<i64> = track_ids
            .iter()
            .filter_map(|id| id.parse::<i64>().ok())
            .collect();
        if ids.is_empty() {
            return Err(ApiError::Parse("bad track ids".into()));
        }
        let track_ids_json = serde_json::to_string(&ids).unwrap_or_else(|_| "[]".into());
        let mut json = self
            .weapi_post(
                "/weapi/playlist/manipulate/tracks",
                json!({
                    "op": op,
                    "pid": pid,
                    "trackIds": track_ids_json,
                    "imme": "true"
                }),
            )
            .await?;
        let mut code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        // Code 512: NetEase sometimes wants duplicated trackIds for cloud tracks.
        if code == 512 {
            let mut doubled = ids.clone();
            doubled.extend_from_slice(&ids);
            json = self
                .weapi_post(
                    "/weapi/playlist/manipulate/tracks",
                    json!({
                        "op": op,
                        "pid": pid,
                        "trackIds": serde_json::to_string(&doubled).unwrap_or_else(|_| "[]".into()),
                        "imme": "true"
                    }),
                )
                .await?;
            code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        }
        // 502 = already in playlist — treat add as success
        if code == 200 || (op == "add" && code == 502) {
            return Ok(());
        }
        let msg = json
            .get("message")
            .or_else(|| json.get("msg"))
            .and_then(|m| m.as_str())
            .unwrap_or("歌单歌曲操作失败");
        Err(ApiError::Api(code, format!("{msg} ({code})")))
    }

    /// Create a new playlist. Returns the created card when possible.
    pub async fn playlist_create(&mut self, name: &str) -> Result<PlaylistCard, ApiError> {
        let name = name.trim();
        if name.is_empty() {
            return Err(ApiError::Parse("empty playlist name".into()));
        }
        let json = self
            .weapi_post(
                "/weapi/playlist/create",
                json!({ "name": name, "privacy": 0, "type": "NORMAL" }),
            )
            .await?;
        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 200 {
            let msg = json
                .get("message")
                .or_else(|| json.get("msg"))
                .and_then(|m| m.as_str())
                .unwrap_or("创建歌单失败");
            return Err(ApiError::Api(code, format!("{msg} ({code})")));
        }
        if let Some(card) = json.get("playlist").and_then(parse_playlist_card) {
            return Ok(card);
        }
        // Fallback: id-only response
        let id = json
            .get("id")
            .and_then(|v| v.as_i64())
            .or_else(|| json.pointer("/playlist/id").and_then(|v| v.as_i64()))
            .map(|n| n.to_string())
            .unwrap_or_default();
        Ok(PlaylistCard {
            id,
            name: name.to_string(),
            cover_url: String::new(),
            track_count: 0,
            creator_id: String::new(),
            special_type: 0,
        })
    }

    /// Rename a playlist (`/weapi/playlist/update/name`).
    pub async fn playlist_update_name(
        &mut self,
        playlist_id: &str,
        name: &str,
    ) -> Result<(), ApiError> {
        let name = name.trim();
        if name.is_empty() {
            return Err(ApiError::Parse("empty playlist name".into()));
        }
        let id: i64 = playlist_id
            .parse()
            .map_err(|_| ApiError::Parse("bad playlist id".into()))?;
        let json = self
            .weapi_post(
                "/weapi/playlist/update/name",
                json!({ "id": id, "name": name }),
            )
            .await?;
        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 200 {
            let msg = json
                .get("message")
                .or_else(|| json.get("msg"))
                .and_then(|m| m.as_str())
                .unwrap_or("重命名失败");
            return Err(ApiError::Api(code, format!("{msg} ({code})")));
        }
        Ok(())
    }

    /// Recent play — songs (`/weapi/play-record/song/list`).
    pub async fn record_recent_songs(&mut self, limit: u32) -> Result<Vec<Track>, ApiError> {
        let limit = limit.clamp(1, 100);
        let json = self
            .weapi_post(
                "/weapi/play-record/song/list",
                json!({ "limit": limit }),
            )
            .await?;
        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 200 {
            let msg = json
                .get("message")
                .or_else(|| json.get("msg"))
                .and_then(|m| m.as_str())
                .unwrap_or("最近播放歌曲加载失败");
            return Err(ApiError::Api(code, format!("{msg} ({code})")));
        }
        Ok(parse_recent_song_list(&json))
    }

    /// Recent play — playlists (`/weapi/play-record/playlist/list`).
    pub async fn record_recent_playlists(
        &mut self,
        limit: u32,
    ) -> Result<Vec<PlaylistCard>, ApiError> {
        let limit = limit.clamp(1, 100);
        let json = self
            .weapi_post(
                "/weapi/play-record/playlist/list",
                json!({ "limit": limit }),
            )
            .await?;
        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 200 {
            let msg = json
                .get("message")
                .or_else(|| json.get("msg"))
                .and_then(|m| m.as_str())
                .unwrap_or("最近播放歌单加载失败");
            return Err(ApiError::Api(code, format!("{msg} ({code})")));
        }
        Ok(parse_recent_playlist_list(&json))
    }

    /// Liked song ids for the given user (`/likelist`).
    pub async fn liked_ids(&mut self, uid: &str) -> Result<Vec<String>, ApiError> {
        let uid: i64 = uid.parse().map_err(|_| ApiError::Parse("bad uid".into()))?;
        let json = self
            .weapi_post("/weapi/song/like/get", json!({ "uid": uid }))
            .await?;
        let ids = json
            .get("ids")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| {
                        x.as_i64()
                            .map(|n| n.to_string())
                            .or_else(|| x.as_u64().map(|n| n.to_string()))
                            .or_else(|| x.as_str().map(|s| s.to_string()))
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(ids)
    }

    /// Like / unlike a track (`/like`).
    pub async fn set_like(&mut self, track_id: &str, like: bool) -> Result<(), ApiError> {
        let id: i64 = track_id
            .parse()
            .map_err(|_| ApiError::Parse("bad track id".into()))?;
        // Official clients put alg/trackId/like/time on the query string as well as body.
        let path = format!(
            "/weapi/radio/like?alg=itembased&trackId={id}&like={like}&time=25"
        );
        let json = self
            .weapi_post(
                &path,
                json!({
                    "alg": "itembased",
                    "trackId": id,
                    "like": like,
                    "time": "25",
                }),
            )
            .await?;
        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 200 {
            let msg = json
                .get("message")
                .or_else(|| json.get("msg"))
                .and_then(|m| m.as_str())
                .unwrap_or("喜欢操作失败");
            return Err(ApiError::Api(code, msg.to_string()));
        }
        Ok(())
    }

    /// Song comments (`/comment/music`).
    pub async fn song_comments(
        &mut self,
        track_id: &str,
        limit: u32,
        offset: u32,
    ) -> Result<CommentPage, ApiError> {
        let thread = format!("R_SO_4_{track_id}");
        let path = format!("/weapi/v1/resource/comments/{thread}");
        let json = self
            .weapi_post(
                &path,
                json!({
                    "rid": thread,
                    "limit": limit,
                    "offset": offset,
                    "beforeTime": 0,
                    "total": true,
                }),
            )
            .await?;

        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if code != 200 {
            let msg = json
                .get("message")
                .or_else(|| json.get("msg"))
                .and_then(|m| m.as_str())
                .unwrap_or("评论加载失败");
            return Err(ApiError::Api(code, msg.to_string()));
        }

        let total = json.get("total").and_then(|t| t.as_u64()).unwrap_or(0);
        let more = json.get("more").and_then(|m| m.as_bool()).unwrap_or(false);
        let hot = json
            .get("hotComments")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|c| parse_comment(c, true))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        let comments = json
            .get("comments")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|c| parse_comment(c, false))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();

        Ok(CommentPage {
            track_id: track_id.to_string(),
            total,
            has_more: more || (offset as u64 + comments.len() as u64) < total,
            hot,
            comments,
        })
    }

    pub async fn cloud_songs(
        &mut self,
        limit: u32,
        offset: u32,
    ) -> Result<crate::models::CloudPage, ApiError> {
        let json = self
            .weapi_post(
                "/weapi/v1/cloud/get",
                json!({ "limit": limit, "offset": offset }),
            )
            .await?;
        let has_more = json.get("hasMore").and_then(|h| h.as_bool()).unwrap_or(false);
        let data = json.get("data").and_then(|d| d.as_array());
        let tracks = data
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| {
                        if let Some(song) = item.get("simpleSong") {
                            return parse_song_value(song);
                        }
                        let id = item.get("songId").or_else(|| item.get("id"))?.as_i64()?;
                        let name = item
                            .get("songName")
                            .or_else(|| item.get("fileName"))
                            .and_then(|n| n.as_str())
                            .unwrap_or("云盘歌曲")
                            .to_string();
                        Some(Track {
                            id: id.to_string(),
                            name,
                            artists: item
                                .get("artist")
                                .and_then(|a| a.as_str())
                                .map(|s| vec![s.to_string()])
                                .unwrap_or_default(),
                            album: "云盘".into(),
                            cover_url: String::new(),
                            duration_ms: 0,
                            privilege: TrackPrivilege::Playable,
                            source_hint: Some("cloud".into()),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(crate::models::CloudPage {
            tracks,
            has_more,
            offset,
        })
    }

    pub async fn resolve_official_url(&mut self, track: &Track) -> Result<PlayUrl, ApiError> {
        if track.privilege == TrackPrivilege::Gray {
            return Err(ApiError::NotPlayable);
        }

        let id: i64 = track.id.parse().map_err(|_| ApiError::Parse("bad id".into()))?;
        let json = self
            .weapi_post(
                "/weapi/song/enhance/player/url/v1",
                json!({
                    "ids": [id],
                    "level": "exhigh",
                    "encodeType": "mp3"
                }),
            )
            .await?;

        let data = json
            .get("data")
            .and_then(|d| d.as_array())
            .and_then(|arr| arr.first());
        let Some(item) = data else {
            return Err(ApiError::NotPlayable);
        };
        let url = item.get("url").and_then(|u| u.as_str()).unwrap_or("");
        if url.is_empty() {
            return Err(ApiError::NotPlayable);
        }
        let br = item.get("br").and_then(|b| b.as_i64()).unwrap_or(0);
        Ok(PlayUrl {
            url: url.to_string(),
            quality: format!("{br}"),
            via: PlayVia::Official,
            message: if track.privilege == TrackPrivilege::Trial {
                Some("试听".into())
            } else {
                None
            },
        })
    }

    #[allow(dead_code)]
    pub async fn resolve_eapi_url(&mut self, id: i64) -> Result<PlayUrl, ApiError> {
        let json = self
            .eapi_post(
                "/api/song/enhance/player/url/v1",
                json!({
                    "ids": format!("[{id}]"),
                    "level": "exhigh",
                    "encodeType": "mp3"
                }),
            )
            .await?;
        let data = json
            .get("data")
            .and_then(|d| d.as_array())
            .and_then(|arr| arr.first());
        let Some(item) = data else {
            return Err(ApiError::NotPlayable);
        };
        let url = item.get("url").and_then(|u| u.as_str()).unwrap_or("");
        if url.is_empty() {
            return Err(ApiError::NotPlayable);
        }
        Ok(PlayUrl {
            url: url.to_string(),
            quality: item
                .get("br")
                .and_then(|b| b.as_i64())
                .map(|b| b.to_string())
                .unwrap_or_else(|| "unknown".into()),
            via: PlayVia::Official,
            message: None,
        })
    }

    pub async fn song_lyric(&mut self, track_id: &str) -> Result<LyricPayload, ApiError> {
        let id: i64 = track_id
            .parse()
            .map_err(|_| ApiError::Parse("bad lyric id".into()))?;
        let json = self
            .weapi_post(
                "/weapi/song/lyric",
                json!({
                    "id": id,
                    "lv": -1,
                    "tv": -1,
                    "rv": -1,
                    "kv": -1,
                    "yv": -1,
                }),
            )
            .await?;
        let raw = json
            .pointer("/lrc/lyric")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let tlyric = json
            .pointer("/tlyric/lyric")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        Ok(LyricPayload {
            track_id: track_id.to_string(),
            lines: parse_lrc(&raw),
            translated: parse_lrc(&tlyric),
            raw,
        })
    }
}

fn parse_lrc(raw: &str) -> Vec<LyricLine> {
    let mut lines = Vec::new();
    for line in raw.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        // [mm:ss.xx] or [mm:ss.xxx] text — may have multiple tags
        let mut rest = line;
        let mut times = Vec::new();
        while rest.starts_with('[') {
            let Some(end) = rest.find(']') else { break };
            let tag = &rest[1..end];
            rest = &rest[end + 1..];
            if let Some(ms) = parse_lrc_time(tag) {
                times.push(ms);
            }
        }
        let text = rest.trim().to_string();
        if text.is_empty() && times.is_empty() {
            continue;
        }
        for time_ms in times {
            lines.push(LyricLine {
                time_ms,
                text: text.clone(),
            });
        }
    }
    lines.sort_by_key(|l| l.time_ms);
    lines
}

fn parse_lrc_time(tag: &str) -> Option<u64> {
    // mm:ss.xx or mm:ss
    let mut parts = tag.split(':');
    let mins: f64 = parts.next()?.parse().ok()?;
    let secs: f64 = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some(((mins * 60.0 + secs) * 1000.0).round() as u64)
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrCheckResult {
    pub code: i64,
    pub message: String,
    pub logged_in: bool,
    pub cookie_names: Vec<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountProfile {
    pub user_id: String,
    pub nickname: String,
    pub avatar_url: String,
}

fn parse_recommend_songs(json: &Value) -> Vec<Track> {
    let songs = json
        .pointer("/data/dailySongs")
        .or_else(|| json.get("recommend"))
        .or_else(|| json.pointer("/data/songs"))
        .and_then(|v| v.as_array());
    let Some(songs) = songs else {
        return Vec::new();
    };
    songs.iter().filter_map(parse_song_value).collect()
}

fn parse_playlist_tracks(json: &Value) -> Vec<Track> {
    let tracks = json
        .pointer("/playlist/tracks")
        .or_else(|| json.pointer("/playlist/trackIds"))
        .and_then(|v| v.as_array());
    let Some(tracks) = tracks else {
        return Vec::new();
    };
    // trackIds only have id — skip those
    tracks.iter().filter_map(parse_song_value).collect()
}

fn json_id(v: &Value) -> Option<String> {
    let id = v.get("id")?;
    id.as_i64()
        .map(|n| n.to_string())
        .or_else(|| id.as_u64().map(|n| n.to_string()))
        .or_else(|| id.as_str().map(|s| s.to_string()))
}

fn parse_comment(v: &Value, is_hot: bool) -> Option<SongComment> {
    let user = v.get("user")?;
    let id = v
        .get("commentId")
        .or_else(|| v.get("commentid"))
        .and_then(|x| {
            x.as_i64()
                .map(|n| n.to_string())
                .or_else(|| x.as_u64().map(|n| n.to_string()))
                .or_else(|| x.as_str().map(|s| s.to_string()))
        })?;
    let content = v.get("content")?.as_str()?.to_string();
    Some(SongComment {
        id,
        content,
        time_ms: v.get("time").and_then(|t| t.as_u64()).unwrap_or(0),
        liked_count: v.get("likedCount").and_then(|c| c.as_u64()).unwrap_or(0) as u32,
        user_id: user
            .get("userId")
            .and_then(|u| u.as_i64())
            .map(|n| n.to_string())
            .unwrap_or_default(),
        nickname: user
            .get("nickname")
            .and_then(|n| n.as_str())
            .unwrap_or("网易云用户")
            .to_string(),
        avatar_url: normalize_cover_url(
            user
                .get("avatarUrl")
                .and_then(|a| a.as_str())
                .unwrap_or(""),
        ),
        is_hot,
    })
}

fn parse_playlist_card(p: &Value) -> Option<PlaylistCard> {
    Some(PlaylistCard {
        id: json_id(p)?,
        name: p
            .get("name")
            .and_then(|n| n.as_str())
            .unwrap_or("歌单")
            .to_string(),
        cover_url: normalize_cover_url(
            p.get("picUrl")
                .or_else(|| p.get("coverImgUrl"))
                .and_then(|u| u.as_str())
                .unwrap_or(""),
        ),
        track_count: p
            .get("trackCount")
            .and_then(|c| c.as_u64())
            .unwrap_or(0) as u32,
        creator_id: p
            .pointer("/creator/userId")
            .and_then(|v| v.as_i64())
            .map(|n| n.to_string())
            .or_else(|| {
                p.get("userId")
                    .and_then(|v| v.as_i64())
                    .map(|n| n.to_string())
            })
            .unwrap_or_default(),
        special_type: p
            .get("specialType")
            .and_then(|c| c.as_u64())
            .unwrap_or(0) as u32,
    })
}

fn parse_recent_list_items(json: &Value) -> Option<&Vec<Value>> {
    json.pointer("/data/list")
        .or_else(|| json.get("list"))
        .and_then(|v| v.as_array())
}

fn parse_recent_song_list(json: &Value) -> Vec<Track> {
    let Some(list) = parse_recent_list_items(json) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|item| {
            item.get("data")
                .and_then(parse_song_value)
                .or_else(|| parse_song_value(item))
        })
        .collect()
}

fn parse_recent_playlist_list(json: &Value) -> Vec<PlaylistCard> {
    let Some(list) = parse_recent_list_items(json) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|item| {
            item.get("data")
                .and_then(parse_playlist_card)
                .or_else(|| parse_playlist_card(item))
        })
        .collect()
}

fn parse_personalized(json: &Value) -> Vec<PlaylistCard> {
    let list = json
        .get("result")
        .or_else(|| json.get("playlists"))
        .and_then(|v| v.as_array());
    let Some(list) = list else {
        return Vec::new();
    };
    list.iter().filter_map(parse_playlist_card).collect()
}

fn parse_recommend_resource(json: &Value) -> Vec<PlaylistCard> {
    let list = json.get("recommend").and_then(|v| v.as_array());
    let Some(list) = list else {
        return Vec::new();
    };
    list.iter().filter_map(parse_playlist_card).collect()
}

fn parse_top_playlists(json: &Value) -> Vec<PlaylistCard> {
    let list = json.get("playlists").and_then(|v| v.as_array());
    let Some(list) = list else {
        return Vec::new();
    };
    list.iter().filter_map(parse_playlist_card).collect()
}

fn normalize_cover_url(url: &str) -> String {
    let t = url.trim();
    if t.is_empty() {
        return String::new();
    }
    if let Some(rest) = t.strip_prefix("//") {
        return format!("https://{rest}");
    }
    if let Some(rest) = t.strip_prefix("http://") {
        return format!("https://{rest}");
    }
    t.to_string()
}

fn parse_song_value(v: &Value) -> Option<Track> {
    let id = v.get("id")?.as_i64()?.to_string();
    let name = v.get("name")?.as_str()?.to_string();
    let artists = v
        .get("ar")
        .or_else(|| v.get("artists"))
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.get("name").and_then(|n| n.as_str()).map(str::to_string))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let album = v
        .get("al")
        .or_else(|| v.get("album"))
        .and_then(|a| a.get("name"))
        .and_then(|n| n.as_str())
        .unwrap_or("")
        .to_string();
    let cover_url = normalize_cover_url(
        v.get("al")
            .or_else(|| v.get("album"))
            .and_then(|a| a.get("picUrl"))
            .and_then(|u| u.as_str())
            .unwrap_or(""),
    );
    let duration_ms = v
        .get("dt")
        .or_else(|| v.get("duration"))
        .and_then(|d| d.as_u64())
        .unwrap_or(0);
    let privilege = map_privilege(v.get("privilege"));
    Some(Track {
        id,
        name,
        artists,
        album,
        cover_url,
        duration_ms,
        privilege,
        source_hint: None,
    })
}

fn map_privilege(p: Option<&Value>) -> TrackPrivilege {
    let Some(p) = p else {
        return TrackPrivilege::Playable;
    };
    let st = p.get("st").and_then(|v| v.as_i64()).unwrap_or(0);
    let pl = p.get("pl").and_then(|v| v.as_i64()).unwrap_or(1);
    let fee = p.get("fee").and_then(|v| v.as_i64()).unwrap_or(0);
    if st < 0 || pl == 0 {
        TrackPrivilege::Gray
    } else if fee == 1 || fee == 4 {
        TrackPrivilege::Trial
    } else {
        TrackPrivilege::Playable
    }
}

/// NetEase anonymous username = base64("{deviceId} {md5_xor_b64url(deviceId)}")
fn anon_username(device_id: &str) -> String {
    const XOR_KEY: &[u8] = b"3go8&$8*3*3h0k(2)2";
    let xored: Vec<u8> = device_id
        .bytes()
        .enumerate()
        .map(|(i, b)| b ^ XOR_KEY[i % XOR_KEY.len()])
        .collect();
    let digest = Md5::digest(&xored);
    let encoded = B64
        .encode(digest)
        .replace('/', "_")
        .replace('+', "-");
    B64.encode(format!("{device_id} {encoded}"))
}
