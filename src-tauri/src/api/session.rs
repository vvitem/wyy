use super::ApiError;
use reqwest::cookie::{CookieStore, Jar};
use reqwest::header::HeaderMap;
use reqwest::Url;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub(super) struct CookieBag {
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
        self.cookies.get("__csrf").cloned().unwrap_or_default()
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
        for value in headers.get_all(reqwest::header::SET_COOKIE) {
            if let Ok(s) = value.to_str() {
                dirty |= self.merge_set_cookie_line(s);
            } else {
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

pub(super) fn new_jar() -> Arc<Jar> {
    Arc::new(Jar::default())
}

pub(super) fn sync_jar_into_bag(jar: &Jar, bag: &mut CookieBag) -> bool {
    let mut dirty = false;
    for host in ["https://music.163.com/", "https://interface.music.163.com/"] {
        let Ok(url) = Url::parse(host) else {
            continue;
        };
        if let Some(header) = jar.cookies(&url) {
            if let Ok(s) = header.to_str() {
                for part in s.split(';') {
                    let part = part.trim();
                    if part.is_empty() {
                        continue;
                    }
                    dirty |= bag.merge_set_cookie_line(part);
                }
            }
        }
    }
    dirty
}

pub(super) fn seed_jar_from_bag(jar: &Jar, bag: &CookieBag) {
    let Ok(url) = Url::parse("https://music.163.com/") else {
        return;
    };
    for (k, v) in &bag.cookies {
        if v.is_empty() {
            continue;
        }
        let line = format!("{k}={v}; Domain=.music.163.com; Path=/");
        jar.add_cookie_str(&line, &url);
    }
}

fn feed_cookie_string_to_jar(jar: &Jar, cookie: &str) {
    let Ok(url) = Url::parse("https://music.163.com/") else {
        return;
    };
    for part in cookie.split(';') {
        let part = part.trim();
        if part.contains('=') {
            jar.add_cookie_str(&format!("{part}; Domain=.music.163.com; Path=/"), &url);
        }
    }
}

pub(super) struct SessionState {
    cookies: CookieBag,
    cookie_path: PathBuf,
    dirty: bool,
}

impl SessionState {
    pub fn new(cookie_path: PathBuf) -> Self {
        Self {
            cookies: CookieBag::load(&cookie_path),
            cookie_path,
            dirty: false,
        }
    }

    pub fn cookie_snapshot(&self) -> CookieBag {
        self.cookies.clone()
    }

    pub fn logged_in(&self) -> bool {
        self.cookies.is_logged_in()
    }

    pub fn contains_cookie(&self, name: &str) -> bool {
        self.cookies
            .cookies
            .get(name)
            .map(|value| !value.is_empty())
            .unwrap_or(false)
    }

    pub fn csrf(&self) -> String {
        self.cookies.csrf()
    }

    pub fn cookie_names(&self) -> Vec<String> {
        self.cookies.names()
    }

    pub fn ensure_client_cookies(&mut self, jar: &Jar) {
        let before = self.cookies.cookies.len();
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
        self.dirty |= self.cookies.cookies.len() != before;
        seed_jar_from_bag(jar, &self.cookies);
    }

    pub fn merge_response(&mut self, headers: &HeaderMap, jar: &Jar, cookie: Option<&str>) {
        self.dirty |= self.cookies.merge_from_headers(headers);
        self.dirty |= sync_jar_into_bag(jar, &mut self.cookies);

        if let Some(cookie) = cookie {
            self.dirty |= self.cookies.merge_cookie_string(cookie);
            feed_cookie_string_to_jar(jar, cookie);
            self.dirty |= sync_jar_into_bag(jar, &mut self.cookies);
        }

        self.flush_if_dirty();
    }

    pub fn save_now(&mut self) -> Result<(), ApiError> {
        self.cookies.save(&self.cookie_path)?;
        self.dirty = false;
        Ok(())
    }

    pub fn clear(&mut self) -> Result<(), ApiError> {
        self.cookies = CookieBag::default();
        self.dirty = false;
        self.cookies.save(&self.cookie_path)
    }

    fn flush_if_dirty(&mut self) {
        if !self.dirty {
            return;
        }
        let _ = self.cookies.save(&self.cookie_path);
        self.dirty = false;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn music_u_controls_login_state() {
        let mut bag = CookieBag::default();
        assert!(!bag.is_logged_in());

        assert!(bag.merge_set_cookie_line("MUSIC_U=session-token; Path=/"));
        assert!(bag.is_logged_in());
        assert!(!bag.merge_set_cookie_line("MUSIC_U=session-token; Path=/"));

        assert!(bag.merge_set_cookie_line("MUSIC_U=; Path=/"));
        assert!(!bag.is_logged_in());
    }

    #[test]
    fn cookie_string_ignores_attributes() {
        let mut bag = CookieBag::default();
        assert!(bag.merge_cookie_string(
            "MUSIC_U=token; Path=/; Domain=.music.163.com; HttpOnly; Secure; __csrf=csrf-token",
        ));

        assert_eq!(
            bag.cookies.get("MUSIC_U").map(String::as_str),
            Some("token")
        );
        assert_eq!(bag.csrf(), "csrf-token");
        assert!(!bag.cookies.contains_key("Path"));
        assert!(!bag.cookies.contains_key("Domain"));
    }

    #[test]
    fn header_value_skips_empty_cookie_values() {
        let mut bag = CookieBag::default();
        bag.cookies.insert("MUSIC_U".into(), "token".into());
        bag.cookies.insert("empty".into(), String::new());
        bag.cookies.insert("quoted_empty".into(), "\"\"".into());

        let header = bag.header_value().expect("non-empty cookie header");
        assert!(header.contains("MUSIC_U=token"));
        assert!(!header.contains("empty="));
        assert!(!header.contains("quoted_empty="));
    }

    #[test]
    fn session_seeds_required_client_cookies() {
        let path = std::env::temp_dir().join(format!(
            "wyyyy-session-test-{}-{}.json",
            std::process::id(),
            rand::random::<u64>()
        ));
        let mut session = SessionState::new(path.clone());
        let jar = new_jar();
        session.ensure_client_cookies(&jar);

        assert!(session.contains_cookie("os"));
        assert!(session.contains_cookie("appver"));
        assert!(session.contains_cookie("channel"));

        let _ = std::fs::remove_file(path);
    }
}
