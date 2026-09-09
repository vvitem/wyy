from pathlib import Path

path = Path("src-tauri/src/api/mod.rs")
text = path.read_text()

text = text.replace("mod jar;\nmod session;", "mod session;", 1)
text = text.replace(
    "use jar::{new_jar, seed_jar_from_bag, sync_jar_into_bag};\n",
    "",
    1,
)
text = text.replace(
    "use session::CookieBag;",
    "use parking_lot::{Mutex, RwLock};\nuse session::{new_jar, seed_jar_from_bag, CookieBag, SessionState};",
    1,
)

start_marker = "pub struct NeteaseClient {"
end_marker = "    pub async fn qr_unikey(&mut self) -> Result<String, ApiError> {"
if text.count(start_marker) != 1 or text.count(end_marker) != 1:
    raise SystemExit("NeteaseClient core anchors are not unique")

start = text.index(start_marker)
end = text.index(end_marker, start)

replacement = r'''struct Transport {
    http: reqwest::Client,
    jar: Arc<Jar>,
}

impl Transport {
    fn new(cookies: &CookieBag) -> Self {
        let jar = new_jar();
        seed_jar_from_bag(&jar, cookies);
        let http = reqwest::Client::builder()
            .user_agent(UA)
            .cookie_provider(jar.clone())
            .http1_only()
            .redirect(reqwest::redirect::Policy::limited(5))
            .build()
            .expect("http client");
        Self { http, jar }
    }
}

pub struct NeteaseClient {
    transport: RwLock<Transport>,
    session: Mutex<SessionState>,
}

impl NeteaseClient {
    pub fn new(cookie_path: PathBuf) -> Self {
        let session = SessionState::new(cookie_path);
        let transport = Transport::new(&session.cookie_snapshot());
        Self {
            transport: RwLock::new(transport),
            session: Mutex::new(session),
        }
    }

    fn transport_snapshot(&self) -> (reqwest::Client, Arc<Jar>) {
        let transport = self.transport.read();
        (transport.http.clone(), transport.jar.clone())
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

    pub fn clear_session(&mut self) -> Result<(), ApiError> {
        let cookies = {
            let mut session = self.session.lock();
            session.clear()?;
            session.cookie_snapshot()
        };
        *self.transport.write() = Transport::new(&cookies);
        Ok(())
    }

    /// Inject web-client cookie flags NetEase expects before QR / weapi calls.
    fn ensure_client_cookies(&self) {
        let jar = { self.transport.read().jar.clone() };
        self.session.lock().ensure_client_cookies(&jar);
    }

    /// Anonymous device registration — required before QR login on many accounts (avoids 8821).
    pub async fn ensure_anonymous(&self) -> Result<(), ApiError> {
        self.ensure_client_cookies();
        if self.session.lock().contains_cookie("MUSIC_A") || self.logged_in() {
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

        let (http, jar) = self.transport_snapshot();
        let res = http
            .post(&url)
            .headers(self.base_headers())
            .body(form)
            .send()
            .await
            .map_err(|e| ApiError::Network(e.to_string()))?;

        let headers = res.headers().clone();
        let set_cookie_count = headers
            .get_all(reqwest::header::SET_COOKIE)
            .iter()
            .count();
        let json: Value = res
            .json()
            .await
            .map_err(|e| ApiError::Parse(e.to_string()))?;
        let response_cookie = json.get("cookie").and_then(|c| c.as_str());
        self.session
            .lock()
            .merge_response(&headers, &jar, response_cookie);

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

    async fn eapi_post(&self, api_path: &str, body: Value) -> Result<Value, ApiError> {
        let params = eapi_encrypt(api_path, &body);
        let form = format!("params={}", urlencoding::encode(&params));
        let path = api_path.trim_start_matches("/api/");
        let url = format!("https://interface.music.163.com/eapi/{path}");
        let (http, jar) = self.transport_snapshot();
        let res = http
            .post(&url)
            .headers(self.base_headers())
            .body(form)
            .send()
            .await
            .map_err(|e| ApiError::Network(e.to_string()))?;
        let headers = res.headers().clone();
        let json: Value = res
            .json()
            .await
            .map_err(|e| ApiError::Parse(e.to_string()))?;
        let response_cookie = json.get("cookie").and_then(|c| c.as_str());
        self.session
            .lock()
            .merge_response(&headers, &jar, response_cookie);
        Ok(json)
    }

'''

text = text[:start] + replacement + text[end:]

replacements = {
    "!self.cookies.is_logged_in()": "!self.logged_in()",
    "let logged_in = self.cookies.is_logged_in();": "let logged_in = self.logged_in();",
    "self.cookies.names()": "self.cookie_names()",
    'json!({ "csrf_token": self.cookies.csrf() })': 'json!({ "csrf_token": self.csrf() })',
}
for old, new in replacements.items():
    text = text.replace(old, new)

if "self.cookies" in text or "self.http" in text or "self.jar" in text:
    raise SystemExit("direct mutable client fields remain after refactor")

path.write_text(text)
