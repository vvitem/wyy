use crate::models::PlaylistCard;
use crate::AppState;
use std::sync::Arc;
use tauri::State;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscribeResult {
    pub playlist_id: String,
    pub subscribed: bool,
}

#[tauri::command]
pub async fn set_playlist_subscribe(
    state: State<'_, Arc<AppState>>,
    playlist_id: String,
    subscribe: bool,
) -> Result<SubscribeResult, String> {
    let client = &state.client;
    client
        .playlist_subscribe(&playlist_id, subscribe)
        .await
        .map_err(|e| e.to_string())?;
    Ok(SubscribeResult {
        playlist_id,
        subscribed: subscribe,
    })
}

#[tauri::command]
pub async fn create_playlist(
    state: State<'_, Arc<AppState>>,
    name: String,
) -> Result<PlaylistCard, String> {
    let client = &state.client;
    client
        .playlist_create(&name)
        .await
        .map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamePlaylistResult {
    pub playlist_id: String,
    pub name: String,
}

#[tauri::command]
pub async fn rename_playlist(
    state: State<'_, Arc<AppState>>,
    playlist_id: String,
    name: String,
) -> Result<RenamePlaylistResult, String> {
    let client = &state.client;
    client
        .playlist_update_name(&playlist_id, &name)
        .await
        .map_err(|e| e.to_string())?;
    Ok(RenamePlaylistResult {
        playlist_id,
        name: name.trim().to_string(),
    })
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManipulateTracksResult {
    pub playlist_id: String,
    pub op: String,
    pub track_ids: Vec<String>,
}

#[tauri::command]
pub async fn playlist_tracks_manipulate(
    state: State<'_, Arc<AppState>>,
    op: String,
    playlist_id: String,
    track_ids: Vec<String>,
) -> Result<ManipulateTracksResult, String> {
    let client = &state.client;
    client
        .playlist_tracks_manipulate(&op, &playlist_id, &track_ids)
        .await
        .map_err(|e| e.to_string())?;
    Ok(ManipulateTracksResult {
        playlist_id,
        op,
        track_ids,
    })
}
