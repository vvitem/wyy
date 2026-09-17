use crate::models::{PlayUrl, PlayerSnapshot, Track};
use crate::unblock::{self, ProviderHealthSnapshot, QqCredentialStatus, UnblockConfig};
use crate::AppState;
use std::{
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::State;
use tokio::time::timeout;

// User-initiated playback must never feel like a network job. The unblock
// engine keeps its wider background budget for prefetch/probes, while clicks
// share one small budget across the entire skip search.
const INTERACTIVE_PLAY_BUDGET: Duration = Duration::from_secs(7);
const RECOVERY_PLAY_BUDGET: Duration = Duration::from_secs(6);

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
    if !state.unblock.report_playback_failure(&url, error).await {
        return Ok(None);
    }

    // Clone under the player lock and release it before any network work. The
    // frontend verifies that the failing URL is still current before applying
    // this result, so a concurrent manual track change cannot be overwritten.
    let track = {
        let player = state.player.lock().await;
        player.queue.get(player.index).cloned()
    };
    let Some(track) = track else {
        return Ok(None);
    };

    match timeout(
        RECOVERY_PLAY_BUDGET,
        unblock::resolve_play_url(&state.client, &state.unblock, &track),
    )
    .await
    {
        Ok(result) => result.map(Some),
        Err(_) => Err(format!(
            "恢复播放超过 {} 秒，已停止等待",
            RECOVERY_PLAY_BUDGET.as_secs()
        )),
    }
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
    let started = Instant::now();
    let mut last_error = None;

    // Keep the existing automatic-skip semantics, but all candidates now share
    // a single interactive budget. A long all-gray queue can no longer make one
    // click wait for every provider on every song.
    for offset in 0..attempts {
        let Some(remaining) = INTERACTIVE_PLAY_BUDGET.checked_sub(started.elapsed()) else {
            last_error = Some(format!(
                "查找可播放音源超过 {} 秒，已停止等待",
                INTERACTIVE_PLAY_BUDGET.as_secs()
            ));
            break;
        };
        if remaining.is_zero() {
            break;
        }

        let index = (start_index + offset) % effective_queue.len();
        let candidate = effective_queue[index].clone();
        match timeout(
            remaining,
            unblock::resolve_play_url(&state.client, &state.unblock, &candidate),
        )
        .await
        {
            Ok(Ok(url)) => {
                let mut player = state.player.lock().await;
                player.play_track(candidate, effective_queue.clone(), Some(url.via.clone()));
                return Ok((player.snapshot(), url));
            }
            Ok(Err(error)) => {
                last_error = Some(error);
                if !skip_failures {
                    break;
                }
            }
            Err(_) => {
                last_error = Some(format!(
                    "查找可播放音源超过 {} 秒，已停止等待",
                    INTERACTIVE_PLAY_BUDGET.as_secs()
                ));
                break;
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
