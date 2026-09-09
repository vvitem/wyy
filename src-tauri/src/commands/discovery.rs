use crate::models::{HomeFeed, PlaylistCard, PlaylistDetail, Track};
use crate::AppState;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn get_home_feed(state: State<'_, Arc<AppState>>) -> Result<HomeFeed, String> {
    let client = &state.client;
    client.home_feed().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_playlist_detail(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<PlaylistDetail, String> {
    let client = &state.client;
    client.playlist_detail(&id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn search_songs(
    state: State<'_, Arc<AppState>>,
    keyword: String,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<Track>, String> {
    let client = &state.client;
    client
        .search_songs(&keyword, limit.unwrap_or(30), offset.unwrap_or(0))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn search_playlists(
    state: State<'_, Arc<AppState>>,
    keyword: String,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<PlaylistCard>, String> {
    let client = &state.client;
    client
        .search_playlists(&keyword, limit.unwrap_or(24), offset.unwrap_or(0))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn fm_get(state: State<'_, Arc<AppState>>) -> Result<Vec<Track>, String> {
    let client = &state.client;
    client.fm_get().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn fm_trash(state: State<'_, Arc<AppState>>, track_id: String) -> Result<(), String> {
    let client = &state.client;
    client.fm_trash(&track_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_songs_detail(
    state: State<'_, Arc<AppState>>,
    ids: Vec<String>,
) -> Result<Vec<Track>, String> {
    let parsed: Vec<i64> = ids.iter().filter_map(|id| id.parse().ok()).collect();
    if parsed.is_empty() {
        return Ok(vec![]);
    }
    let client = &state.client;
    let mut out = Vec::with_capacity(parsed.len());
    for chunk in parsed.chunks(200) {
        let part = client
            .songs_detail(chunk)
            .await
            .map_err(|e| e.to_string())?;
        out.extend(part);
    }
    Ok(out)
}

#[tauri::command]
pub async fn get_song_lyric(
    state: State<'_, Arc<AppState>>,
    track_id: String,
) -> Result<crate::models::LyricPayload, String> {
    let client = &state.client;
    client
        .song_lyric(&track_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_song_comments(
    state: State<'_, Arc<AppState>>,
    track_id: String,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<crate::models::CommentPage, String> {
    let client = &state.client;
    client
        .song_comments(&track_id, limit.unwrap_or(20), offset.unwrap_or(0))
        .await
        .map_err(|e| e.to_string())
}
