use serde::Serialize;
use std::sync::{OnceLock, RwLock};

const QQ_ENV: &str = "WYYYY_QQ_COOKIE";
#[cfg(any(target_os = "macos", target_os = "windows"))]
const KEYRING_SERVICE: &str = "com.item.wyyyy";
#[cfg(any(target_os = "macos", target_os = "windows"))]
const KEYRING_ACCOUNT: &str = "qq-music-session";

#[derive(Debug, Default)]
struct QqCookieState {
    cookie: Option<String>,
    persisted: bool,
}

static QQ_COOKIE: OnceLock<RwLock<QqCookieState>> = OnceLock::new();

fn cookie_field<'a>(cookie: &'a str, name: &str) -> Option<&'a str> {
    cookie.split(';').find_map(|part| {
        let (key, value) = part.trim().split_once('=')?;
        if key.trim().eq_ignore_ascii_case(name) && !value.trim().is_empty() {
            Some(value.trim())
        } else {
            None
        }
    })
}

fn normalized_cookie(raw: &str) -> Option<String> {
    let value = raw.trim();
    if value.is_empty() {
        return None;
    }
    cookie_field(value, "uin")?;
    cookie_field(value, "qqmusic_key").or_else(|| cookie_field(value, "qm_keyst"))?;
    Some(value.to_string())
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn load_persisted_cookie() -> Option<String> {
    let entry = keyring::v1::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT).ok()?;
    entry
        .get_password()
        .ok()
        .and_then(|value| normalized_cookie(&value))
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn load_persisted_cookie() -> Option<String> {
    None
}

fn initial_state() -> QqCookieState {
    if let Some(cookie) = std::env::var(QQ_ENV)
        .ok()
        .and_then(|value| normalized_cookie(&value))
    {
        return QqCookieState {
            cookie: Some(cookie),
            persisted: false,
        };
    }
    if let Some(cookie) = load_persisted_cookie() {
        return QqCookieState {
            cookie: Some(cookie),
            persisted: true,
        };
    }
    QqCookieState::default()
}

fn cookie_slot() -> &'static RwLock<QqCookieState> {
    QQ_COOKIE.get_or_init(|| RwLock::new(initial_state()))
}

pub(crate) fn qq_cookie() -> Option<String> {
    cookie_slot()
        .read()
        .ok()
        .and_then(|state| state.cookie.clone())
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn persist_cookie(value: &str) -> Result<bool, String> {
    let entry = keyring::v1::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
        .map_err(|error| format!("credential store: {error}"))?;
    entry
        .set_password(value)
        .map_err(|error| format!("credential store: {error}"))?;
    Ok(true)
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn persist_cookie(_value: &str) -> Result<bool, String> {
    Ok(false)
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn delete_persisted_cookie() -> Result<(), String> {
    let entry = keyring::v1::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
        .map_err(|error| format!("credential store: {error}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::v1::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!("credential store: {error}")),
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn delete_persisted_cookie() -> Result<(), String> {
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QqCredentialStatus {
    pub configured: bool,
    pub persisted: bool,
    pub account_hint: Option<String>,
}

fn account_hint(cookie: &str) -> Option<String> {
    let value = cookie_field(cookie, "uin")?;
    let raw = value.trim_start_matches('o');
    if raw.is_empty() {
        None
    } else if raw.len() <= 4 {
        Some(raw.to_string())
    } else {
        Some(format!("***{}", &raw[raw.len() - 4..]))
    }
}

pub fn qq_credential_status() -> QqCredentialStatus {
    let Ok(state) = cookie_slot().read() else {
        return QqCredentialStatus {
            configured: false,
            persisted: false,
            account_hint: None,
        };
    };
    QqCredentialStatus {
        configured: state.cookie.is_some(),
        persisted: state.persisted,
        account_hint: state.cookie.as_deref().and_then(account_hint),
    }
}

pub fn set_qq_cookie(raw: &str) -> Result<QqCredentialStatus, String> {
    let cookie = normalized_cookie(raw)
        .ok_or_else(|| "QQ Cookie 缺少 uin 或 qqmusic_key/qm_keyst 登录字段".to_string())?;
    let persisted = persist_cookie(&cookie)?;
    let mut state = cookie_slot()
        .write()
        .map_err(|_| "QQ Cookie 状态锁异常".to_string())?;
    state.cookie = Some(cookie.clone());
    state.persisted = persisted;
    Ok(QqCredentialStatus {
        configured: true,
        persisted,
        account_hint: account_hint(&cookie),
    })
}

pub fn clear_qq_cookie() -> Result<QqCredentialStatus, String> {
    delete_persisted_cookie()?;
    *cookie_slot()
        .write()
        .map_err(|_| "QQ Cookie 状态锁异常".to_string())? = QqCookieState::default();
    Ok(qq_credential_status())
}

#[cfg(test)]
mod tests {
    use super::{account_hint, normalized_cookie};

    #[test]
    fn rejects_incomplete_cookie_values() {
        assert!(normalized_cookie("").is_none());
        assert!(normalized_cookie("not-a-cookie").is_none());
        assert!(normalized_cookie("foo=bar").is_none());
        assert!(normalized_cookie("uin=o12345678").is_none());
    }

    #[test]
    fn accepts_qq_login_cookie_keys() {
        assert!(normalized_cookie("uin=o12345678; qqmusic_key=secret").is_some());
        assert!(normalized_cookie("uin=12345678; qm_keyst=secret").is_some());
    }

    #[test]
    fn masks_qq_account_hint() {
        assert_eq!(
            account_hint("uin=o12345678; qqmusic_key=secret"),
            Some("***5678".into())
        );
    }
}
