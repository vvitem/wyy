use super::ApiError;
use reqwest::cookie::{CookieStore, Jar};
use reqwest::header::HeaderMap;
use reqwest::Url;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

#[cfg(any(target_os = "macos", target_os = "windows"))]
const KEYRING_SERVICE: &str = "com.item.wyyyy";
#[cfg(any(target_os = "macos", target_os = "windows"))]
const KEYRING_ACCOUNT: &str = "netease-session";
const FILE_FALLBACK_MARKER_SUFFIX: &str = ".file-fallback";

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
        std::fs::write(path, raw).map_err(|e| ApiError::Io(e.to_string()))?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))
                .map_err(|e| ApiError::Io(e.to_string()))?;
        }

        Ok(())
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

    fn has_secure_cookies(&self) -> bool {
        self.cookies.keys().any(|name| !is_public_cookie(name))
    }

    fn split_for_persistence(&self) -> (Self, Self) {
        let mut secure = Self::default();
        let mut public = Self::default();

        for (name, value) in &self.cookies {
            let target = if is_public_cookie(name) {
                &mut public.cookies
            } else {
                &mut secure.cookies
            };
            target.insert(name.clone(), value.clone());
        }

        (secure, public)
    }

    fn merge_bag(&mut self, other: &Self) {
        self.cookies.extend(other.cookies.clone());
    }
}

fn is_public_cookie(name: &str) -> bool {
    matches!(name, "os" | "appver" | "channel")
}

fn file_fallback_marker_path(cookie_path: &Path) -> PathBuf {
    let mut marker = cookie_path.as_os_str().to_os_string();
    marker.push(FILE_FALLBACK_MARKER_SUFFIX);
    PathBuf::from(marker)
}

fn write_file_fallback_marker(cookie_path: &Path) -> Result<(), ApiError> {
    let marker = file_fallback_marker_path(cookie_path);
    std::fs::write(marker, b"file-authoritative").map_err(|e| ApiError::Io(e.to_string()))
}

fn clear_file_fallback_marker(cookie_path: &Path) -> Result<(), ApiError> {
    let marker = file_fallback_marker_path(cookie_path);
    match std::fs::remove_file(marker) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(ApiError::Io(error.to_string())),
    }
}

fn secure_store_supported() -> bool {
    cfg!(any(target_os = "macos", target_os = "windows"))
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn secure_entry() -> Result<keyring::v1::Entry, ApiError> {
    keyring::v1::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
        .map_err(|error| ApiError::Io(format!("credential store: {error}")))
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn load_secure_bag() -> Result<Option<CookieBag>, ApiError> {
    let entry = secure_entry()?;
    match entry.get_password() {
        Ok(raw) => serde_json::from_str(&raw)
            .map(Some)
            .map_err(|error| ApiError::Parse(format!("credential store payload: {error}"))),
        Err(keyring::v1::Error::NoEntry) => Ok(None),
        Err(error) => Err(ApiError::Io(format!("credential store: {error}"))),
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn load_secure_bag() -> Result<Option<CookieBag>, ApiError> {
    Ok(None)
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn save_secure_bag(bag: &CookieBag) -> Result<(), ApiError> {
    let raw = serde_json::to_string(bag).map_err(|error| ApiError::Parse(error.to_string()))?;
    secure_entry()?
        .set_password(&raw)
        .map_err(|error| ApiError::Io(format!("credential store: {error}")))
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn save_secure_bag(_bag: &CookieBag) -> Result<(), ApiError> {
    Ok(())
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn delete_secure_bag() -> Result<(), ApiError> {
    let entry = secure_entry()?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::v1::Error::NoEntry) => Ok(()),
        Err(error) => Err(ApiError::Io(format!("credential store: {error}"))),
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn delete_secure_bag() -> Result<(), ApiError> {
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum StartupPlan {
    FileFallback,
    SecureStore,
    MigrateFile,
    PublicOnly,
}

fn startup_plan(
    file_fallback_marker: bool,
    secure_entry_present: bool,
    file_has_secure_cookies: bool,
) -> StartupPlan {
    if file_fallback_marker {
        StartupPlan::FileFallback
    } else if secure_entry_present {
        StartupPlan::SecureStore
    } else if file_has_secure_cookies {
        StartupPlan::MigrateFile
    } else {
        StartupPlan::PublicOnly
    }
}

fn recover_file_fallback(cookie_path: &Path, file_bag: &CookieBag) {
    let (secure, public) = file_bag.split_for_persistence();
    let result = if secure.cookies.is_empty() {
        delete_secure_bag()
    } else {
        save_secure_bag(&secure)
    };

    match result {
        Ok(()) => {
            if let Err(error) = public.save(cookie_path) {
                eprintln!("failed to sanitize session fallback file: {error}");
                return;
            }
            if let Err(error) = clear_file_fallback_marker(cookie_path) {
                eprintln!("failed to clear session fallback marker: {error}");
            }
        }
        Err(error) => {
            eprintln!("native credential store still unavailable; keeping file fallback: {error}");
        }
    }
}

fn load_persisted_cookies(cookie_path: &Path) -> CookieBag {
    let file_bag = CookieBag::load(cookie_path);
    if !secure_store_supported() {
        return file_bag;
    }

    let marker_exists = file_fallback_marker_path(cookie_path).exists();
    if marker_exists {
        recover_file_fallback(cookie_path, &file_bag);
        return file_bag;
    }

    let secure_bag = match load_secure_bag() {
        Ok(value) => value,
        Err(error) => {
            eprintln!("failed to read native credential store; using file session state: {error}");
            if file_bag.has_secure_cookies() {
                let _ = write_file_fallback_marker(cookie_path);
            }
            return file_bag;
        }
    };

    match startup_plan(false, secure_bag.is_some(), file_bag.has_secure_cookies()) {
        StartupPlan::SecureStore => {
            let (_, public) = file_bag.split_for_persistence();
            let mut merged = public.clone();
            if let Some(secure) = secure_bag {
                merged.merge_bag(&secure);
            }
            if file_bag.has_secure_cookies() {
                if let Err(error) = public.save(cookie_path) {
                    eprintln!("failed to remove migrated secrets from cookie file: {error}");
                }
            }
            merged
        }
        StartupPlan::MigrateFile => {
            let (secure, public) = file_bag.split_for_persistence();
            match save_secure_bag(&secure) {
                Ok(()) => {
                    if let Err(error) = public.save(cookie_path) {
                        eprintln!("failed to sanitize migrated cookie file: {error}");
                    }
                    let _ = clear_file_fallback_marker(cookie_path);
                }
                Err(error) => {
                    eprintln!("failed to migrate session into native credential store: {error}");
                    let _ = write_file_fallback_marker(cookie_path);
                }
            }
            file_bag
        }
        StartupPlan::FileFallback | StartupPlan::PublicOnly => file_bag,
    }
}

fn persist_cookie_bag(cookie_path: &Path, bag: &CookieBag) -> Result<(), ApiError> {
    if !secure_store_supported() {
        return bag.save(cookie_path);
    }

    let (secure, public) = bag.split_for_persistence();
    let secure_result = if secure.cookies.is_empty() {
        delete_secure_bag()
    } else {
        save_secure_bag(&secure)
    };

    match secure_result {
        Ok(()) => {
            public.save(cookie_path)?;
            clear_file_fallback_marker(cookie_path)
        }
        Err(error) => {
            eprintln!(
                "native credential store write failed; using protected file fallback: {error}"
            );
            bag.save(cookie_path)?;
            write_file_fallback_marker(cookie_path)
        }
    }
}

fn clear_persisted_session(cookie_path: &Path) -> Result<(), ApiError> {
    let empty = CookieBag::default();
    empty.save(cookie_path)?;

    if !secure_store_supported() {
        return Ok(());
    }

    match delete_secure_bag() {
        Ok(()) => clear_file_fallback_marker(cookie_path),
        Err(error) => {
            eprintln!(
                "native credential cleanup failed; persisting logout via file marker: {error}"
            );
            write_file_fallback_marker(cookie_path)
        }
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
    generation: u64,
}

impl SessionState {
    pub fn new(cookie_path: PathBuf) -> Self {
        Self {
            cookies: load_persisted_cookies(&cookie_path),
            cookie_path,
            dirty: false,
            generation: 0,
        }
    }

    pub fn cookie_snapshot(&self) -> CookieBag {
        self.cookies.clone()
    }

    pub fn generation(&self) -> u64 {
        self.generation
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

    pub fn merge_response(
        &mut self,
        generation: u64,
        headers: &HeaderMap,
        jar: &Jar,
        cookie: Option<&str>,
    ) -> bool {
        if generation != self.generation {
            return false;
        }

        self.dirty |= self.cookies.merge_from_headers(headers);
        self.dirty |= sync_jar_into_bag(jar, &mut self.cookies);

        if let Some(cookie) = cookie {
            self.dirty |= self.cookies.merge_cookie_string(cookie);
            feed_cookie_string_to_jar(jar, cookie);
            self.dirty |= sync_jar_into_bag(jar, &mut self.cookies);
        }

        self.flush_if_dirty();
        true
    }

    pub fn save_now(&mut self) -> Result<(), ApiError> {
        persist_cookie_bag(&self.cookie_path, &self.cookies)?;
        self.dirty = false;
        Ok(())
    }

    pub fn clear(&mut self) -> Result<(), ApiError> {
        self.generation = self.generation.wrapping_add(1);
        self.cookies = CookieBag::default();
        self.dirty = false;
        clear_persisted_session(&self.cookie_path)
    }

    fn flush_if_dirty(&mut self) {
        if !self.dirty {
            return;
        }
        match persist_cookie_bag(&self.cookie_path, &self.cookies) {
            Ok(()) => self.dirty = false,
            Err(error) => {
                eprintln!("failed to persist session state; will retry: {error}");
            }
        }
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
    fn persistence_split_keeps_only_client_metadata_in_file() {
        let mut bag = CookieBag::default();
        bag.cookies.insert("os".into(), "pc".into());
        bag.cookies.insert("appver".into(), "3.1.7".into());
        bag.cookies.insert("channel".into(), "netease".into());
        bag.cookies.insert("MUSIC_U".into(), "token".into());
        bag.cookies.insert("__csrf".into(), "csrf".into());

        let (secure, public) = bag.split_for_persistence();
        assert_eq!(public.cookies.len(), 3);
        assert_eq!(
            secure.cookies.get("MUSIC_U").map(String::as_str),
            Some("token")
        );
        assert_eq!(
            secure.cookies.get("__csrf").map(String::as_str),
            Some("csrf")
        );
        assert!(!public.cookies.contains_key("MUSIC_U"));
    }

    #[test]
    fn startup_plan_prefers_file_when_fallback_marker_exists() {
        assert_eq!(startup_plan(true, true, true), StartupPlan::FileFallback);
        assert_eq!(startup_plan(true, false, false), StartupPlan::FileFallback);
    }

    #[test]
    fn startup_plan_prefers_secure_store_over_legacy_file_secrets() {
        assert_eq!(startup_plan(false, true, true), StartupPlan::SecureStore);
        assert_eq!(startup_plan(false, true, false), StartupPlan::SecureStore);
    }

    #[test]
    fn startup_plan_migrates_legacy_file_when_secure_entry_is_missing() {
        assert_eq!(startup_plan(false, false, true), StartupPlan::MigrateFile);
        assert_eq!(startup_plan(false, false, false), StartupPlan::PublicOnly);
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

    #[test]
    fn failed_flush_keeps_session_dirty_for_retry() {
        let root = std::env::temp_dir().join(format!(
            "wyyyy-session-flush-test-{}-{}",
            std::process::id(),
            rand::random::<u64>()
        ));
        std::fs::create_dir_all(&root).expect("create test root");
        let blocked_parent = root.join("not-a-directory");
        std::fs::write(&blocked_parent, b"block").expect("create blocking file");

        let mut session = SessionState::new(blocked_parent.join("cookies.json"));
        session
            .cookies
            .cookies
            .insert("MUSIC_U".into(), "token".into());
        session.dirty = true;
        session.flush_if_dirty();

        assert!(session.dirty, "failed persistence must remain retryable");
        let _ = std::fs::remove_file(blocked_parent);
        let _ = std::fs::remove_dir(root);
    }

    #[test]
    fn clear_invalidates_in_flight_response_generation() {
        let path = std::env::temp_dir().join(format!(
            "wyyyy-session-generation-test-{}-{}.json",
            std::process::id(),
            rand::random::<u64>()
        ));
        let mut session = SessionState::new(path.clone());
        let generation = session.generation();
        session.clear().expect("clear session");

        assert_ne!(generation, session.generation());
        let headers = HeaderMap::new();
        let jar = new_jar();
        assert!(!session.merge_response(generation, &headers, &jar, None));

        let _ = std::fs::remove_file(path.clone());
        let _ = std::fs::remove_file(file_fallback_marker_path(&path));
    }
}
