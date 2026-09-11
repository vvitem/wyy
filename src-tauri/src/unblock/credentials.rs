use serde::Serialize;
use std::sync::{OnceLock, RwLock};

const QQ_ENV: &str = "WYYYY_QQ_COOKIE";
const MIGU_ENV: &str = "WYYYY_MIGU_COOKIE";
#[cfg(any(target_os = "macos", target_os = "windows"))]
const KEYRING_SERVICE: &str = "com.item.wyyyy";
#[cfg(any(target_os = "macos", target_os = "windows"))]
const QQ_KEYRING_ACCOUNT: &str = "qq-music-session";
#[cfg(any(target_os = "macos", target_os = "windows"))]
const MIGU_KEYRING_ACCOUNT: &str = "migu-music-session";

#[derive(Debug, Default)]
struct CredentialState {
    value: Option<String>,
    persisted: bool,
}

static QQ_COOKIE: OnceLock<RwLock<CredentialState>> = OnceLock::new();
static MIGU_COOKIE: OnceLock<RwLock<CredentialState>> = OnceLock::new();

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

fn normalized_qq_cookie(raw: &str) -> Option<String> {
    let value = raw.trim();
    if value.is_empty() {
        return None;
    }
    cookie_field(value, "uin")?;
    cookie_field(value, "qqmusic_key").or_else(|| cookie_field(value, "qm_keyst"))?;
    Some(value.to_string())
}

fn normalized_migu_cookie(raw: &str) -> Option<String> {
    let value = raw.trim();
    if value.is_empty() {
        return None;
    }
    let value = cookie_field(value, "aversionid").unwrap_or(value).trim();
    if value.is_empty()
        || value.len() > 512
        || value.chars().any(|ch| ch.is_control() || ch == ';')
    {
        return None;
    }
    Some(value.to_string())
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn load_persisted(account: &str, normalize: fn(&str) -> Option<String>) -> Option<String> {
    let entry = keyring::v1::Entry::new(KEYRING_SERVICE, account).ok()?;
    entry.get_password().ok().and_then(|value| normalize(&value))
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn load_persisted(_account: &str, _normalize: fn(&str) -> Option<String>) -> Option<String> {
    None
}

fn initial_qq_state() -> CredentialState {
    if let Some(value) = std::env::var(QQ_ENV)
        .ok()
        .and_then(|value| normalized_qq_cookie(&value))
    {
        return CredentialState {
            value: Some(value),
            persisted: false,
        };
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    if let Some(value) = load_persisted(QQ_KEYRING_ACCOUNT, normalized_qq_cookie) {
        return CredentialState {
            value: Some(value),
            persisted: true,
        };
    }
    CredentialState::default()
}

fn initial_migu_state() -> CredentialState {
    if let Some(value) = std::env::var(MIGU_ENV)
        .ok()
        .and_then(|value| normalized_migu_cookie(&value))
    {
        return CredentialState {
            value: Some(value),
            persisted: false,
        };
    }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    if let Some(value) = load_persisted(MIGU_KEYRING_ACCOUNT, normalized_migu_cookie) {
        return CredentialState {
            value: Some(value),
            persisted: true,
        };
    }
    CredentialState::default()
}

fn qq_slot() -> &'static RwLock<CredentialState> {
    QQ_COOKIE.get_or_init(|| RwLock::new(initial_qq_state()))
}

fn migu_slot() -> &'static RwLock<CredentialState> {
    MIGU_COOKIE.get_or_init(|| RwLock::new(initial_migu_state()))
}

pub(crate) fn qq_cookie() -> Option<String> {
    qq_slot().read().ok().and_then(|state| state.value.clone())
}

pub(crate) fn migu_cookie() -> Option<String> {
    migu_slot().read().ok().and_then(|state| state.value.clone())
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn persist(account: &str, value: &str) -> Result<bool, String> {
    let entry = keyring::v1::Entry::new(KEYRING_SERVICE, account)
        .map_err(|error| format!("credential store: {error}"))?;
    entry
        .set_password(value)
        .map_err(|error| format!("credential store: {error}"))?;
    Ok(true)
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn persist(_account: &str, _value: &str) -> Result<bool, String> {
    Ok(false)
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn delete_persisted(account: &str) -> Result<(), String> {
    let entry = keyring::v1::Entry::new(KEYRING_SERVICE, account)
        .map_err(|error| format!("credential store: {error}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::v1::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!("credential store: {error}")),
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn delete_persisted(_account: &str) -> Result<(), String> {
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QqCredentialStatus {
    pub configured: bool,
    pub persisted: bool,
    pub account_hint: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MiguCredentialStatus {
    pub configured: bool,
    pub persisted: bool,
    pub credential_hint: Option<String>,
}

fn qq_account_hint(cookie: &str) -> Option<String> {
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

fn masked_hint(value: &str) -> Option<String> {
    if value.is_empty() {
        None
    } else if value.len() <= 4 {
        Some("****".into())
    } else {
        Some(format!("***{}", &value[value.len() - 4..]))
    }
}

pub fn qq_credential_status() -> QqCredentialStatus {
    let Ok(state) = qq_slot().read() else {
        return QqCredentialStatus {
            configured: false,
            persisted: false,
            account_hint: None,
        };
    };
    QqCredentialStatus {
        configured: state.value.is_some(),
        persisted: state.persisted,
        account_hint: state.value.as_deref().and_then(qq_account_hint),
    }
}

pub fn migu_credential_status() -> MiguCredentialStatus {
    let Ok(state) = migu_slot().read() else {
        return MiguCredentialStatus {
            configured: false,
            persisted: false,
            credential_hint: None,
        };
    };
    MiguCredentialStatus {
        configured: state.value.is_some(),
        persisted: state.persisted,
        credential_hint: state.value.as_deref().and_then(masked_hint),
    }
}

pub fn set_qq_cookie(raw: &str) -> Result<QqCredentialStatus, String> {
    let cookie = normalized_qq_cookie(raw)
        .ok_or_else(|| "QQ Cookie 缺少 uin 或 qqmusic_key/qm_keyst 登录字段".to_string())?;
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let persisted = persist(QQ_KEYRING_ACCOUNT, &cookie)?;
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let persisted = persist("qq-music-session", &cookie)?;
    let mut state = qq_slot()
        .write()
        .map_err(|_| "QQ Cookie 状态锁异常".to_string())?;
    state.value = Some(cookie.clone());
    state.persisted = persisted;
    Ok(QqCredentialStatus {
        configured: true,
        persisted,
        account_hint: qq_account_hint(&cookie),
    })
}

pub fn set_migu_cookie(raw: &str) -> Result<MiguCredentialStatus, String> {
    let cookie = normalized_migu_cookie(raw)
        .ok_or_else(|| "咪咕凭据无效，请粘贴 aversionid 值或 aversionid=...".to_string())?;
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let persisted = persist(MIGU_KEYRING_ACCOUNT, &cookie)?;
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let persisted = persist("migu-music-session", &cookie)?;
    let mut state = migu_slot()
        .write()
        .map_err(|_| "咪咕凭据状态锁异常".to_string())?;
    state.value = Some(cookie.clone());
    state.persisted = persisted;
    Ok(MiguCredentialStatus {
        configured: true,
        persisted,
        credential_hint: masked_hint(&cookie),
    })
}

pub fn clear_qq_cookie() -> Result<QqCredentialStatus, String> {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    delete_persisted(QQ_KEYRING_ACCOUNT)?;
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    delete_persisted("qq-music-session")?;
    *qq_slot()
        .write()
        .map_err(|_| "QQ Cookie 状态锁异常".to_string())? = CredentialState::default();
    Ok(qq_credential_status())
}

pub fn clear_migu_cookie() -> Result<MiguCredentialStatus, String> {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    delete_persisted(MIGU_KEYRING_ACCOUNT)?;
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    delete_persisted("migu-music-session")?;
    *migu_slot()
        .write()
        .map_err(|_| "咪咕凭据状态锁异常".to_string())? = CredentialState::default();
    Ok(migu_credential_status())
}

#[cfg(test)]
mod tests {
    use super::{masked_hint, normalized_migu_cookie, normalized_qq_cookie, qq_account_hint};

    #[test]
    fn rejects_incomplete_qq_cookie_values() {
        assert!(normalized_qq_cookie("").is_none());
        assert!(normalized_qq_cookie("not-a-cookie").is_none());
        assert!(normalized_qq_cookie("foo=bar").is_none());
        assert!(normalized_qq_cookie("uin=o12345678").is_none());
    }

    #[test]
    fn accepts_qq_login_cookie_keys() {
        assert!(normalized_qq_cookie("uin=o12345678; qqmusic_key=secret").is_some());
        assert!(normalized_qq_cookie("uin=12345678; qm_keyst=secret").is_some());
    }

    #[test]
    fn masks_qq_account_hint() {
        assert_eq!(
            qq_account_hint("uin=o12345678; qqmusic_key=secret"),
            Some("***5678".into())
        );
    }

    #[test]
    fn accepts_migu_aversionid_value_or_cookie_form() {
        assert_eq!(normalized_migu_cookie("abc12345"), Some("abc12345".into()));
        assert_eq!(
            normalized_migu_cookie("aversionid=abc12345"),
            Some("abc12345".into())
        );
        assert!(normalized_migu_cookie("").is_none());
        assert!(normalized_migu_cookie("abc;bad").is_none());
    }

    #[test]
    fn masks_migu_credential_hint() {
        assert_eq!(masked_hint("abc12345"), Some("***2345".into()));
    }
}
