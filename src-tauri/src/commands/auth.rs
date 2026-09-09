use crate::api::{AccountProfile, QrCheckResult};
use crate::auth as qr_auth;
use crate::AppState;
use std::sync::Arc;
use tauri::State;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QrStart {
    pub unikey: String,
    pub qr_url: String,
    pub qr_svg: String,
}

#[tauri::command]
pub async fn auth_qr_start(state: State<'_, Arc<AppState>>) -> Result<QrStart, String> {
    let client = &state.client;
    let unikey = client.qr_unikey().await.map_err(|e| e.to_string())?;
    let qr_url = qr_auth::qr_login_url(&unikey);
    let qr_svg = qr_auth::qr_svg(&unikey)?;
    Ok(QrStart {
        unikey,
        qr_url,
        qr_svg,
    })
}

#[tauri::command]
pub async fn auth_qr_poll(
    state: State<'_, Arc<AppState>>,
    unikey: String,
) -> Result<QrCheckResult, String> {
    let client = &state.client;
    client.qr_check(&unikey).await.map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub logged_in: bool,
    pub profile: Option<AccountProfile>,
}

#[tauri::command]
pub async fn auth_status(state: State<'_, Arc<AppState>>) -> Result<AuthStatus, String> {
    let client = &state.client;
    let logged_in = client.logged_in();
    let profile = if logged_in {
        client.account_profile().await.map_err(|e| e.to_string())?
    } else {
        None
    };
    Ok(AuthStatus { logged_in, profile })
}

#[tauri::command]
pub async fn auth_logout(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let client = &state.client;
    client.clear_session().map_err(|e| e.to_string())
}
