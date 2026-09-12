use crate::models::{PlayUrl, PlayerSnapshot, Track};
use crate::unblock::{self, ProviderHealthSnapshot, QqCredentialStatus, UnblockConfig};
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
pub async fn get_unblock_health(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<ProviderHealthSnapshot>, String> {
    Ok(state.unblock.health_snapshot().await)
}

#[tauri::command]
pub async fn report_unblock_playback_failure(
    state: State<'_, Arc<AppState>>,
    url: String,
    error: String,
) -> Result<bool, String> {
    Ok(state.unblock.report_playback_failure(&url, error).await)
}

#[tauri::command]
pub async fn recover_unblock_playback_failure(
    state: State<'_, Arc<AppState>>,
    url: String,
    error: String,
) -> Result<Option<PlayUrl>, String> {
    // Capture the player track before consuming the URL attribution. If the
    // user advances while recovery is running, we must not return a URL for a
    // stale track and let the frontend race it against the newer play request.
    let track = {
        let player = state.player.lock().await;
        player.queue.get(player.index).cloned()
    };
    let Some(track) = track else {
        return Ok(None);
    };

    if !state.unblock.report_playback_failure(&url, error).await {
        return Ok(None);
    }

    let recovered = unblock::resolve_play_url(&state.client, &state.unblock, &track).await?;

    // Network resolution can take seconds. Re-check the authoritative player
    // state before returning so a manual next/previous/play cannot be
    // overwritten by an older recovery response.
    let still_current = {
        let player = state.player.lock().await;
        player
            .queue
            .get(player.index)
            .is_some_and(|current| current.id == track.id)
    };
    if !still_current {
        return Ok(None);
    }

    Ok(Some(recovered))
}

#[tauri::command]
pub async fn get_qq_credential_status() -> Result<QqCredentialStatus, String> {
    Ok(unblock::qq_credential_status())
}

#[tauri::command]
pub async fn set_qq_music_cookie(cookie: String) -> Result<QqCredentialStatus, String> {
    unblock::set_qq_cookie(&cookie)
}

#[tauri::command]
pub async fn clear_qq_music_cookie() -> Result<QqCredentialStatus, String> {
    unblock::clear_qq_cookie()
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
    let mut effective_queue = if queue.is_empty() {
        vec![track.clone()]
    } else {
        queue
    };
    let start_index = effective_queue
        .iter()
        .position(|candidate| candidate.id == track.id)
        .unwrap_or_else(|| {
            effective_queue.insert(0, track.clone());
            0
        });
    let skip_failures = state.unblock.should_skip_failures().await;
    let attempts = if skip_failures {
        effective_queue.len()
    } else {
        1
    };
    let mut last_error = None;

    // Resolve at most one complete queue cycle. This mirrors Kumone's automatic
    // advance behavior without allowing an all-gray queue to recurse forever.
    for offset in 0..attempts {
        let index = (start_index + offset) % effective_queue.len();
        let candidate = effective_queue[index].clone();
        match unblock::resolve_play_url(&state.client, &state.unblock, &candidate).await {
            Ok(url) => {
                let mut player = state.player.lock().await;
                player.play_track(candidate, effective_queue.clone(), Some(url.via.clone()));
                return Ok((player.snapshot(), url));
            }
            Err(error) => {
                last_error = Some(error);
                if !skip_failures {
                    break;
                }
            }
        }
    }

    let mut player = state.player.lock().await;
    player.playing = false;
    player.via = None;
    Err(last_error.unwrap_or_else(|| "当前队列没有可播放歌曲".into()))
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
