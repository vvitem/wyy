use crate::models::{CloudPage, PlaylistCard, Track};
use crate::AppState;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn get_user_playlists(
    state: State<'_, Arc<AppState>>,
    uid: String,
) -> Result<Vec<PlaylistCard>, String> {
    let client = &state.client;
    client.user_playlists(&uid).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_cloud_songs(
    state: State<'_, Arc<AppState>>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<CloudPage, String> {
    let client = &state.client;
    client
        .cloud_songs(limit.unwrap_or(50), offset.unwrap_or(0))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_liked_ids(
    state: State<'_, Arc<AppState>>,
    uid: String,
) -> Result<Vec<String>, String> {
    let client = &state.client;
    client.liked_ids(&uid).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_record_recent_songs(
    state: State<'_, Arc<AppState>>,
    limit: Option<u32>,
) -> Result<Vec<Track>, String> {
    let client = &state.client;
    client
        .record_recent_songs(limit.unwrap_or(100))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_record_recent_playlists(
    state: State<'_, Arc<AppState>>,
    limit: Option<u32>,
) -> Result<Vec<PlaylistCard>, String> {
    let client = &state.client;
    client
        .record_recent_playlists(limit.unwrap_or(100))
        .await
        .map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LikeResult {
    pub track_id: String,
    pub liked: bool,
}

#[tauri::command]
pub async fn set_song_like(
    state: State<'_, Arc<AppState>>,
    track_id: String,
    like: bool,
) -> Result<LikeResult, String> {
    let client = &state.client;
    client
        .set_like(&track_id, like)
        .await
        .map_err(|e| e.to_string())?;
    Ok(LikeResult {
        track_id,
        liked: like,
    })
}
