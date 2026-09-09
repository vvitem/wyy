use crate::api::{AccountProfile, QrCheckResult};
use crate::auth;
use crate::models::{
    CloudPage, HomeFeed, PlayUrl, PlayerSnapshot, PlaylistCard, PlaylistDetail, Track,
};
use crate::unblock;
use crate::AppState;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn get_home_feed(state: State<'_, Arc<AppState>>) -> Result<HomeFeed, String> {
    let mut client = state.client.lock().await;
    client.home_feed().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_playlist_detail(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<PlaylistDetail, String> {
    let mut client = state.client.lock().await;
    client.playlist_detail(&id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn search_songs(
    state: State<'_, Arc<AppState>>,
    keyword: String,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<Vec<Track>, String> {
    let mut client = state.client.lock().await;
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
    let mut client = state.client.lock().await;
    client
        .search_playlists(&keyword, limit.unwrap_or(24), offset.unwrap_or(0))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn fm_get(state: State<'_, Arc<AppState>>) -> Result<Vec<Track>, String> {
    let mut client = state.client.lock().await;
    client.fm_get().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn fm_trash(state: State<'_, Arc<AppState>>, track_id: String) -> Result<(), String> {
    let mut client = state.client.lock().await;
    client.fm_trash(&track_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_user_playlists(
    state: State<'_, Arc<AppState>>,
    uid: String,
) -> Result<Vec<PlaylistCard>, String> {
    let mut client = state.client.lock().await;
    client.user_playlists(&uid).await.map_err(|e| e.to_string())
}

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
    let mut client = state.client.lock().await;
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
    let mut client = state.client.lock().await;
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
    let mut client = state.client.lock().await;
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
    let mut client = state.client.lock().await;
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

#[tauri::command]
pub async fn get_songs_detail(
    state: State<'_, Arc<AppState>>,
    ids: Vec<String>,
) -> Result<Vec<Track>, String> {
    let parsed: Vec<i64> = ids.iter().filter_map(|id| id.parse().ok()).collect();
    if parsed.is_empty() {
        return Ok(vec![]);
    }
    let mut client = state.client.lock().await;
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
pub async fn get_cloud_songs(
    state: State<'_, Arc<AppState>>,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<CloudPage, String> {
    let mut client = state.client.lock().await;
    client
        .cloud_songs(limit.unwrap_or(50), offset.unwrap_or(0))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn resolve_play_url(
    state: State<'_, Arc<AppState>>,
    track: Track,
) -> Result<PlayUrl, String> {
    let mut client = state.client.lock().await;
    unblock::resolve_play_url(&mut client, &track).await
}

#[tauri::command]
pub async fn player_snapshot(state: State<'_, Arc<AppState>>) -> Result<PlayerSnapshot, String> {
    Ok(state.player.lock().await.snapshot())
}

#[tauri::command]
pub async fn player_play_track(
    state: State<'_, Arc<AppState>>,
    track: Track,
    queue: Vec<Track>,
) -> Result<(PlayerSnapshot, PlayUrl), String> {
    let url = {
        let mut client = state.client.lock().await;
        unblock::resolve_play_url(&mut client, &track).await?
    };
    let mut player = state.player.lock().await;
    player.play_track(track, queue, Some(url.via.clone()));
    Ok((player.snapshot(), url))
}

#[tauri::command]
pub async fn player_toggle(state: State<'_, Arc<AppState>>) -> Result<PlayerSnapshot, String> {
    let mut player = state.player.lock().await;
    player.toggle();
    Ok(player.snapshot())
}

#[tauri::command]
pub async fn player_next(state: State<'_, Arc<AppState>>) -> Result<PlayerSnapshot, String> {
    let mut player = state.player.lock().await;
    player.next();
    Ok(player.snapshot())
}

#[tauri::command]
pub async fn player_previous(state: State<'_, Arc<AppState>>) -> Result<PlayerSnapshot, String> {
    let mut player = state.player.lock().await;
    player.previous();
    Ok(player.snapshot())
}

#[tauri::command]
pub async fn player_set_shuffle(
    state: State<'_, Arc<AppState>>,
    shuffle: bool,
) -> Result<PlayerSnapshot, String> {
    let mut player = state.player.lock().await;
    player.set_shuffle(shuffle);
    Ok(player.snapshot())
}

#[tauri::command]
pub async fn player_cycle_repeat(
    state: State<'_, Arc<AppState>>,
) -> Result<PlayerSnapshot, String> {
    let mut player = state.player.lock().await;
    player.cycle_repeat();
    Ok(player.snapshot())
}

#[tauri::command]
pub async fn player_jump_queue(
    state: State<'_, Arc<AppState>>,
    index: usize,
) -> Result<PlayerSnapshot, String> {
    let mut player = state.player.lock().await;
    player.jump(index);
    Ok(player.snapshot())
}

#[tauri::command]
pub async fn player_queue(state: State<'_, Arc<AppState>>) -> Result<Vec<Track>, String> {
    Ok(state.player.lock().await.queue.clone())
}

#[tauri::command]
pub async fn player_set_queue(
    state: State<'_, Arc<AppState>>,
    queue: Vec<Track>,
) -> Result<PlayerSnapshot, String> {
    let mut player = state.player.lock().await;
    player.set_queue_keep_current(queue);
    Ok(player.snapshot())
}

#[tauri::command]
pub async fn get_song_lyric(
    state: State<'_, Arc<AppState>>,
    track_id: String,
) -> Result<crate::models::LyricPayload, String> {
    let mut client = state.client.lock().await;
    client
        .song_lyric(&track_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_liked_ids(
    state: State<'_, Arc<AppState>>,
    uid: String,
) -> Result<Vec<String>, String> {
    let mut client = state.client.lock().await;
    client.liked_ids(&uid).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_record_recent_songs(
    state: State<'_, Arc<AppState>>,
    limit: Option<u32>,
) -> Result<Vec<Track>, String> {
    let mut client = state.client.lock().await;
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
    let mut client = state.client.lock().await;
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
    let mut client = state.client.lock().await;
    client
        .set_like(&track_id, like)
        .await
        .map_err(|e| e.to_string())?;
    Ok(LikeResult {
        track_id,
        liked: like,
    })
}

#[tauri::command]
pub async fn get_song_comments(
    state: State<'_, Arc<AppState>>,
    track_id: String,
    limit: Option<u32>,
    offset: Option<u32>,
) -> Result<crate::models::CommentPage, String> {
    let mut client = state.client.lock().await;
    client
        .song_comments(&track_id, limit.unwrap_or(20), offset.unwrap_or(0))
        .await
        .map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QrStart {
    pub unikey: String,
    pub qr_url: String,
    pub qr_svg: String,
}

#[tauri::command]
pub async fn auth_qr_start(state: State<'_, Arc<AppState>>) -> Result<QrStart, String> {
    let mut client = state.client.lock().await;
    let unikey = client.qr_unikey().await.map_err(|e| e.to_string())?;
    let qr_url = auth::qr_login_url(&unikey);
    let qr_svg = auth::qr_svg(&unikey)?;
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
    let mut client = state.client.lock().await;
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
    let mut client = state.client.lock().await;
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
    let mut client = state.client.lock().await;
    client.clear_session().map_err(|e| e.to_string())
}
