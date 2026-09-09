use super::ApiError;
use reqwest::header::HeaderMap;
use std::collections::HashMap;
use std::path::Path;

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
            // Skip empty / deleted cookies.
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
            // Expiry / delete.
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
                // MUSIC_U is ASCII; if to_str fails, still try lossy bytes.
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
}
