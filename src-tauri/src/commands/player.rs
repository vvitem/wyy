use crate::models::{PlayUrl, PlayerSnapshot, Track};
use crate::unblock::{self, UnblockConfig};
use crate::AppState;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn resolve_play_url(
    state: State<'_, Arc<AppState>>,
    track: Track,
) -> Result<PlayUrl, String> {
    let client = &state.client;
    unblock::resolve_play_url(client, &state.unblock, &track).await
}

#[tauri::command]
pub async fn set_unblock_config(
    state: State<'_, Arc<AppState>>,
    config: UnblockConfig,
) -> Result<(), String> {
    state.unblock.set_config(config).await;
    Ok(())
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
        let client = &state.client;
        unblock::resolve_play_url(client, &state.unblock, &track).await?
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
