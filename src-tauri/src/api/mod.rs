//! NetEase HTTP client (weapi/eapi) + cookie persistence.

mod parser;
mod session;

use crate::crypto::weapi_encrypt;
use crate::models::{
    CommentPage, HomeFeed, LyricPayload, PlayUrl, PlayVia, PlaylistCard, Track, TrackPrivilege,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use md5::{Digest, Md5};
use parking_lot::{Mutex, RwLock};
use parser::{
    apply_privileges, json_id, normalize_cover_url, parse_comment, parse_lrc, parse_personalized,
    parse_playlist_card, parse_playlist_tracks, parse_recent_playlist_list, parse_recent_song_list,
    parse_recommend_resource, parse_recommend_songs, parse_song_value, parse_top_playlists,
};
use reqwest::cookie::Jar;
use reqwest::header::{HeaderMap, HeaderValue, CONTENT_TYPE, REFERER, USER_AGENT};
use serde_json::{json, Value};
use session::{new_jar, seed_jar_from_bag, CookieBag, SessionState};
use std::path::PathBuf;
use std::sync::Arc;
use thiserror::Error;
use tokio::sync::Mutex as AsyncMutex;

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

struct Transport {
    http: reqwest::Client,
    jar: Arc<Jar>,
    generation: u64,
}

impl Transport {
    fn new(cookies: &CookieBag, generation: u64) -> Self {
        let jar = new_jar();
        seed_jar_from_bag(&jar, cookies);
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
            generation,
        }
    }
}

pub struct NeteaseClient {
    transport: RwLock<Transport>,
    session: Mutex<SessionState>,
    anonymous_init: AsyncMutex<()>,
}

impl NeteaseClient {
    pub fn new(cookie_path: PathBuf) -> Self {
        let session = SessionState::new(cookie_path);
        let generation = session.generation();
        let transport = Transport::new(&session.cookie_snapshot(), generation);
        Self {
            transport: RwLock::new(transport),
            session: Mutex::new(session),
            anonymous_init: AsyncMutex::new(()),
        }
    }

    fn transport_snapshot(&self) -> (reqwest::Client, Arc<Jar>, u64) {
        let transport = self.transport.read();
        (
            transport.http.clone(),
            transport.jar.clone(),
            transport.generation,
        )
    }

    fn session_generation(&self) -> u64 {
        self.session.lock().generation()
    }

    pub fn logged_in(&self) -> bool {
        self.session.lock().logged_in()
    }

    fn csrf(&self) -> String {
        self.session.lock().csrf()
    }

    fn cookie_names(&self) -> Vec<String> {
        self.session.lock().cookie_names()
    }

    pub fn save_cookies(&self) -> Result<(), ApiError> {
        self.session.lock().save_now()
    }

    pub fn clear_session(&self) -> Result<(), ApiError> {
        // Block new transport snapshots while invalidating the current session epoch.
        // Rebuild transport even when persisting the cleared cookie bag fails: the
        // in-memory session must never keep using a jar from the logged-out epoch.
        let mut transport = self.transport.write();
        let (cookies, generation, persist_result) = {
            let mut session = self.session.lock();
            let persist_result = session.clear();
            (
                session.cookie_snapshot(),
                session.generation(),
                persist_result,
            )
        };
        *transport = Transport::new(&cookies, generation);
        persist_result
    }

    /// Inject web-client cookie flags NetEase expects before QR / weapi calls.
    fn ensure_client_cookies(&self) {
        let jar = { self.transport.read().jar.clone() };
        self.session.lock().ensure_client_cookies(&jar);
    }

    /// Anonymous device registration — required before QR login on many accounts (avoids 8821).
    pub async fn ensure_anonymous(&self) -> Result<(), ApiError> {
        self.ensure_client_cookies();
        let ready = {
            let session = self.session.lock();
            session.contains_cookie("MUSIC_A") || session.logged_in()
        };
        if ready {
            return Ok(());
        }

        // Only anonymous bootstrap is serialized. Normal API calls stay concurrent.
        let _anonymous_guard = self.anonymous_init.lock().await;
        self.ensure_client_cookies();
        let ready = {
            let session = self.session.lock();
            session.contains_cookie("MUSIC_A") || session.logged_in()
        };
        if ready {
            return Ok(());
        }

        let device_id = format!("{:x}", rand::random::<u128>());
        let username = anon_username(&device_id);
        let json = self
            .weapi_post("/weapi/register/anonimous", json!({ "username": username }))
            .await?;
        if !self.session.lock().contains_cookie("MUSIC_A") {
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
            self.cookie_names()
        );
        let _ = self.save_cookies();
        Ok(())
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
        let _ = headers.insert(
            "Accept-Language",
            HeaderValue::from_static("zh-CN,zh;q=0.9"),
        );
        headers
    }

    async fn weapi_post(&self, path: &str, mut body: Value) -> Result<Value, ApiError> {
        let csrf = self.csrf();
        if body.get("csrf_token").is_none() {
            body["csrf_token"] = json!(csrf);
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
        let url = if url.contains('?') {
            format!("{url}&csrf_token={csrf}")
        } else {
            format!("{url}?csrf_token={csrf}")
        };

        let (http, jar, generation) = self.transport_snapshot();
        let res = http
            .post(&url)
            .headers(self.base_headers())
            .body(form)
            .send()
            .await
            .map_err(|e| ApiError::Network(e.to_string()))?;

        let headers = res.headers().clone();
        let set_cookie_count = headers.get_all(reqwest::header::SET_COOKIE).iter().count();
        let json: Value = res
            .json()
            .await
            .map_err(|e| ApiError::Parse(e.to_string()))?;
        let response_cookie = json.get("cookie").and_then(|c| c.as_str());
        self.session
            .lock()
            .merge_response(generation, &headers, &jar, response_cookie);

        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        eprintln!(
            "[wyyyy] weapi {} code={} set-cookie-hdr={} jar={:?}",
            path,
            code,
            set_cookie_count,
            self.cookie_names()
        );
        Ok(json)
    }

    pub async fn qr_unikey(&self) -> Result<String, ApiError> {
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

    pub async fn qr_check(&self, key: &str) -> Result<QrCheckResult, ApiError> {
        self.ensure_client_cookies();
        let request_generation = self.session_generation();
        let json = self
            .weapi_post(
                "/weapi/login/qrcode/client/login",
                json!({ "key": key, "type": 1 }),
            )
            .await?;
        let code = json.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        if self.session_generation() != request_generation {
            return Ok(QrCheckResult {
                code,
                message: "登录状态已变更，请重新扫码".into(),
                logged_in: false,
                cookie_names: self.cookie_names(),
            });
        }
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
        if code == 803 && !self.logged_in() {
            let _ = self
                .weapi_post(
                    "https://interface.music.163.com/weapi/login/qrcode/client/login",
                    json!({ "key": key, "type": 1 }),
                )
                .await;
        }

        let logged_in = self.logged_in();
        let message = if code == 803 && !logged_in {
            format!(
                "扫码成功但未拿到 MUSIC_U（已有 cookie: {}）",
                self.cookie_names().join(",")
            )
        } else {
            message
        };

        Ok(QrCheckResult {
            code,
            message,
            logged_in,
            cookie_names: self.cookie_names(),
        })
    }

    pub async fn account_profile(&self) -> Result<Option<AccountProfile>, ApiError> {
        if !self.logged_in() {
            return Ok(None);
        }
        // Prefer the common account endpoint; fall back to /w/ variant.
        let json = match self.weapi_post("/weapi/nuser/account/get", json!({})).await {
            Ok(v) => v,
            Err(_) => {
                self.weapi_post("/weapi/w/nuser/account/get", json!({}))
                    .await?
            }
        };
        // Membership lookup is best-effort: an unavailable VIP endpoint must not
        // make a valid account appear logged out.
        let vip = self
            .weapi_post("/weapi/music-vip-membership/client/vip/info", json!({}))
            .await
            .ok();
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;

        Ok(parse_account_profile(&json, vip.as_ref(), now_ms))
    }

    pub async fn home_feed(&self) -> Result<HomeFeed, ApiError> {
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
                    json!({ "csrf_token": self.csrf() }),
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
        apply_privileges(&mut daily, &recommend);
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

    pub async fn playlist_detail(
        &self,
        id: &str,
    ) -> Result<crate::models::PlaylistDetail, ApiError> {
        let pid: i64 = id
            .parse()
            .map_err(|_| ApiError::Parse("bad playlist id".into()))?;
        let json = self
            .weapi_post(
                "/weapi/v6/playlist/detail",
                json!({ "id": pid, "n": 500, "s": 8 }),
            )
            .await?;
        let pl = json
            .get("playlist")
            .ok_or_else(|| ApiError::Parse("no playlist".into()))?;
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
            track_count: pl.get("trackCount").and_then(|c| c.as_u64()).unwrap_or(0) as u32,
            creator_id: pl
                .pointer("/creator/userId")
                .and_then(|v| v.as_i64())
                .map(|n| n.to_string())
                .unwrap_or_default(),
            special_type: pl.get("specialType").and_then(|c| c.as_u64()).unwrap_or(0) as u32,
        };
        let subscribed = pl
            .get("subscribed")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let creator_id = playlist.creator_id.clone();
        let mut tracks = parse_playlist_tracks(&json);
        apply_privileges(&mut tracks, &json);
        if tracks.is_empty() {
            // Some responses only have trackIds — fetch song detail
            if let Some(ids) = pl.get("trackIds").and_then(|t| t.as_array()).map(|arr| {
                arr.iter()
                    .filter_map(|x| x.get("id").and_then(|i| i.as_i64()))
                    .take(100)
                    .collect::<Vec<_>>()
            }) {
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

    pub async fn songs_detail(&self, ids: &[i64]) -> Result<Vec<Track>, ApiError> {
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
        let mut tracks: Vec<Track> = songs.iter().filter_map(parse_song_value).collect();
        apply_privileges(&mut tracks, &json);
        Ok(tracks)
    }

    pub async fn search_songs(
        &self,
        keyword: &str,
        limit: u32,
        offset: u32,
    ) -> Result<Vec<Track>, ApiError> {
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
        &self,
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

    pub async fn fm_get(&self) -> Result<Vec<Track>, ApiError> {
        let json = self.weapi_post("/weapi/v1/radio/get", json!({})).await?;
        let data = json.get("data").and_then(|d| d.as_array());
        Ok(data
            .map(|arr| arr.iter().filter_map(parse_song_value).collect())
            .unwrap_or_default())
    }

    pub async fn fm_trash(&self, song_id: &str) -> Result<(), ApiError> {
        let id: i64 = song_id
            .parse()
            .map_err(|_| ApiError::Parse("bad id".into()))?;
        let _ = self
            .weapi_post(
                "/weapi/radio/trash/add",
                json!({ "alg": "IT5O-FCAbrogbokb", "songId": id, "time": 25 }),
            )
            .await?;
        Ok(())
    }

    pub async fn user_playlists(&self, uid: &str) -> Result<Vec<PlaylistCard>, ApiError> {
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
                                p.get("coverImgUrl").and_then(|u| u.as_str()).unwrap_or(""),
                            ),
                            track_count: p.get("trackCount").and_then(|c| c.as_u64()).unwrap_or(0)
                                as u32,
                            creator_id: p
                                .pointer("/creator/userId")
                                .and_then(|v| v.as_i64())
                                .map(|n| n.to_string())
                                .unwrap_or_default(),
                            special_type: p.get("specialType").and_then(|c| c.as_u64()).unwrap_or(0)
                                as u32,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    /// Subscribe / unsubscribe a playlist.
    /// Official weapi uses separate paths — not a `t` body flag.
    pub async fn playlist_subscribe(
        &self,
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
        &self,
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
    pub async fn playlist_create(&self, name: &str) -> Result<PlaylistCard, ApiError> {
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
        &self,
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
    pub async fn record_recent_songs(&self, limit: u32) -> Result<Vec<Track>, ApiError> {
        let limit = limit.clamp(1, 100);
        let json = self
            .weapi_post("/weapi/play-record/song/list", json!({ "limit": limit }))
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
    pub async fn record_recent_playlists(&self, limit: u32) -> Result<Vec<PlaylistCard>, ApiError> {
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
    pub async fn liked_ids(&self, uid: &str) -> Result<Vec<String>, ApiError> {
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
    pub async fn set_like(&self, track_id: &str, like: bool) -> Result<(), ApiError> {
        let id: i64 = track_id
            .parse()
            .map_err(|_| ApiError::Parse("bad track id".into()))?;
        // Official clients put alg/trackId/like/time on the query string as well as body.
        let path = format!("/weapi/radio/like?alg=itembased&trackId={id}&like={like}&time=25");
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
        &self,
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
        &self,
        limit: u32,
        offset: u32,
    ) -> Result<crate::models::CloudPage, ApiError> {
        let json = self
            .weapi_post(
                "/weapi/v1/cloud/get",
                json!({ "limit": limit, "offset": offset }),
            )
            .await?;
        let has_more = json
            .get("hasMore")
            .and_then(|h| h.as_bool())
            .unwrap_or(false);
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

    pub async fn resolve_official_url(&self, track: &Track) -> Result<PlayUrl, ApiError> {
        let id: i64 = track
            .id
            .parse()
            .map_err(|_| ApiError::Parse("bad id".into()))?;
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
        let is_trial = item
            .get("freeTrialInfo")
            .is_some_and(|value| !value.is_null())
            || track.privilege == TrackPrivilege::Trial;
        Ok(PlayUrl {
            url: url.to_string(),
            quality: format!("{br}"),
            via: PlayVia::Official,
            message: if is_trial {
                Some("试听".into())
            } else {
                None
            },
        })
    }

    pub async fn song_lyric(&self, track_id: &str) -> Result<LyricPayload, ApiError> {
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

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrCheckResult {
    pub code: i64,
    pub message: String,
    pub logged_in: bool,
    pub cookie_names: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MembershipTier {
    None,
    Vip,
    Svip,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountProfile {
    pub user_id: String,
    pub nickname: String,
    pub avatar_url: String,
    pub background_url: String,
    pub signature: String,
    pub follows: u64,
    pub followeds: u64,
    pub event_count: u64,
    pub membership_tier: MembershipTier,
    pub vip_level: i64,
    pub vip_expire_at: Option<i64>,
}

fn number(value: Option<&Value>) -> i64 {
    value
        .and_then(|v| {
            v.as_i64()
                .or_else(|| v.as_u64().and_then(|n| i64::try_from(n).ok()))
                .or_else(|| v.as_str().and_then(|s| s.parse().ok()))
        })
        .unwrap_or(0)
}

fn package_is_active(package: Option<&Value>, now_ms: i64) -> bool {
    let Some(package) = package.filter(|value| value.is_object()) else {
        return false;
    };
    match package.get("rights").and_then(Value::as_bool) {
        Some(rights) => rights,
        None => number(package.get("expireTime")) > now_ms,
    }
}

fn package_level(package: Option<&Value>) -> i64 {
    package.map_or(0, |value| number(value.get("vipLevel")))
}

fn package_expiry(package: Option<&Value>) -> Option<i64> {
    let expiry = package.map_or(0, |value| number(value.get("expireTime")));
    (expiry > 0).then_some(expiry)
}

fn parse_account_profile(
    account: &Value,
    vip: Option<&Value>,
    now_ms: i64,
) -> Option<AccountProfile> {
    let profile = account.get("profile").filter(|value| value.is_object())?;
    let vip_data = vip
        .filter(|value| number(value.get("code")) == 200)
        .and_then(|value| value.get("data"))
        .filter(|value| value.is_object());
    let redplus = vip_data.and_then(|value| value.get("redplus"));
    let associator = vip_data.and_then(|value| value.get("associator"));
    let music_package = vip_data.and_then(|value| value.get("musicPackage"));

    let svip_active = package_is_active(redplus, now_ms);
    let vip_active = package_is_active(associator, now_ms)
        || package_is_active(music_package, now_ms)
        || (vip_data.is_none()
            && (number(profile.get("vipType")) > 0
                || number(account.pointer("/account/vipType")) > 0));
    let membership_tier = if svip_active {
        MembershipTier::Svip
    } else if vip_active {
        MembershipTier::Vip
    } else {
        MembershipTier::None
    };
    let primary_package = if svip_active {
        redplus
    } else if package_is_active(associator, now_ms) {
        associator
    } else {
        music_package
    };
    let vip_level = package_level(primary_package)
        .max(vip_data.map_or(0, |value| number(value.get("redVipLevel"))));

    Some(AccountProfile {
        user_id: number(profile.get("userId")).to_string(),
        nickname: profile
            .get("nickname")
            .and_then(Value::as_str)
            .unwrap_or("网易云用户")
            .to_string(),
        avatar_url: normalize_cover_url(
            profile
                .get("avatarUrl")
                .and_then(Value::as_str)
                .unwrap_or(""),
        ),
        background_url: normalize_cover_url(
            profile
                .get("backgroundUrl")
                .and_then(Value::as_str)
                .unwrap_or(""),
        ),
        signature: profile
            .get("signature")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        follows: number(profile.get("follows")).max(0) as u64,
        followeds: number(profile.get("followeds")).max(0) as u64,
        event_count: number(profile.get("eventCount")).max(0) as u64,
        membership_tier,
        vip_level,
        vip_expire_at: (membership_tier != MembershipTier::None)
            .then(|| package_expiry(primary_package))
            .flatten(),
    })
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
    let encoded = B64.encode(digest).replace('/', "_").replace('+', "-");
    B64.encode(format!("{device_id} {encoded}"))
}

#[cfg(test)]
mod account_profile_tests {
    use super::*;

    #[test]
    fn redplus_rights_are_reported_as_svip() {
        let account = json!({
            "profile": {
                "userId": 163,
                "nickname": "黑胶听众",
                "avatarUrl": "https://example.com/avatar.jpg",
                "signature": "让唱针落在今晚。",
                "vipType": 11
            }
        });
        let vip = json!({
            "code": 200,
            "data": {
                "redplus": {
                    "rights": true,
                    "vipLevel": 7,
                    "expireTime": 1_900_000_000_000_i64
                },
                "associator": {
                    "rights": true,
                    "vipLevel": 7,
                    "expireTime": 1_900_000_000_000_i64
                }
            }
        });

        let profile = parse_account_profile(&account, Some(&vip), 1_800_000_000_000)
            .expect("profile should parse");

        assert_eq!(profile.membership_tier, MembershipTier::Svip);
        assert_eq!(profile.vip_level, 7);
        assert_eq!(profile.vip_expire_at, Some(1_900_000_000_000));
    }

    #[test]
    fn account_vip_type_is_a_safe_fallback_when_vip_endpoint_is_unavailable() {
        let account = json!({
            "profile": {
                "userId": 163,
                "nickname": "黑胶听众",
                "avatarUrl": "",
                "vipType": 11
            }
        });

        let profile =
            parse_account_profile(&account, None, 1_800_000_000_000).expect("profile should parse");

        assert_eq!(profile.membership_tier, MembershipTier::Vip);
    }

    #[test]
    fn inactive_packages_do_not_reuse_a_stale_account_vip_type() {
        let account = json!({
            "profile": {
                "userId": 163,
                "nickname": "黑胶听众",
                "avatarUrl": "",
                "vipType": 11
            }
        });
        let vip = json!({
            "code": 200,
            "data": {
                "redplus": { "rights": false, "expireTime": 1_700_000_000_000_i64 },
                "associator": { "rights": false, "expireTime": 1_700_000_000_000_i64 },
                "musicPackage": { "rights": false, "expireTime": 1_700_000_000_000_i64 }
            }
        });

        let profile = parse_account_profile(&account, Some(&vip), 1_800_000_000_000)
            .expect("profile should parse");

        assert_eq!(profile.membership_tier, MembershipTier::None);
        assert_eq!(profile.vip_expire_at, None);
    }

    #[test]
    fn business_error_from_vip_endpoint_uses_account_fallback() {
        let account = json!({
            "profile": {
                "userId": 163,
                "nickname": "黑胶听众",
                "avatarUrl": "",
                "vipType": 11
            }
        });
        let vip = json!({ "code": 301, "data": {} });

        let profile = parse_account_profile(&account, Some(&vip), 1_800_000_000_000)
            .expect("profile should parse");

        assert_eq!(profile.membership_tier, MembershipTier::Vip);
    }
}
