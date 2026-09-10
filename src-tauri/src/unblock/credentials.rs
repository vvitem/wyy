use serde::Serialize;
use std::sync::{OnceLock, RwLock};

const QQ_ENV: &str = "WYYYY_QQ_COOKIE";
#[cfg(any(target_os = "macos", target_os = "windows"))]
const KEYRING_SERVICE: &str = "com.item.wyyyy";
#[cfg(any(target_os = "macos", target_os = "windows"))]
const KEYRING_ACCOUNT: &str = "qq-music-session";

static QQ_COOKIE: OnceLock<RwLock<Option<String>>> = OnceLock::new();

fn normalized_cookie(raw: &str) -> Option<String> {
    let value = raw.trim();
    if value.is_empty() || !value.contains('=') {
        None
    } else {
        Some(value.to_string())
    }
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

fn initial_cookie() -> Option<String> {
    std::env::var(QQ_ENV)
        .ok()
        .and_then(|value| normalized_cookie(&value))
        .or_else(load_persisted_cookie)
}

fn cookie_slot() -> &'static RwLock<Option<String>> {
    QQ_COOKIE.get_or_init(|| RwLock::new(initial_cookie()))
}

pub(crate) fn qq_cookie() -> Option<String> {
    cookie_slot().read().ok().and_then(|value| value.clone())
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
    cookie.split(';').find_map(|part| {
        let (key, value) = part.trim().split_once('=')?;
        if key.trim().eq_ignore_ascii_case("uin") && !value.trim().is_empty() {
            let raw = value.trim().trim_start_matches('o');
            if raw.is_empty() {
                None
            } else if raw.len() <= 4 {
                Some(raw.to_string())
            } else {
                Some(format!("***{}", &raw[raw.len() - 4..]))
            }
        } else {
            None
        }
    })
}

pub fn qq_credential_status() -> QqCredentialStatus {
    let cookie = qq_cookie();
    QqCredentialStatus {
        configured: cookie.is_some(),
        persisted: cfg!(any(target_os = "macos", target_os = "windows")),
        account_hint: cookie.as_deref().and_then(account_hint),
    }
}

pub fn set_qq_cookie(raw: &str) -> Result<QqCredentialStatus, String> {
    let cookie = normalized_cookie(raw).ok_or_else(|| "QQ Cookie 格式无效".to_string())?;
    let persisted = persist_cookie(&cookie)?;
    *cookie_slot()
        .write()
        .map_err(|_| "QQ Cookie 状态锁异常".to_string())? = Some(cookie.clone());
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
        .map_err(|_| "QQ Cookie 状态锁异常".to_string())? = None;
    Ok(qq_credential_status())
}

#[cfg(test)]
mod tests {
    use super::{account_hint, normalized_cookie};

    #[test]
    fn rejects_empty_or_non_cookie_values() {
        assert!(normalized_cookie("").is_none());
        assert!(normalized_cookie("not-a-cookie").is_none());
    }

    #[test]
    fn masks_qq_account_hint() {
        assert_eq!(
            account_hint("uin=o12345678; qqmusic_key=secret"),
            Some("***5678".into())
        );
    }
}
