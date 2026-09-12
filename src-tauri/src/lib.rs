//! WYYYY — Tauri backend entry.

mod api;
#[cfg(desktop)]
mod app_updates;
mod auth;
mod commands;
mod crypto;
#[cfg(desktop)]
mod desktop;
mod models;
mod player;
mod session_security;
mod unblock;

use api::NeteaseClient;
use player::PlayerState;
use std::path::PathBuf;
use std::sync::Arc;
#[cfg(desktop)]
use tauri::Manager;
use tokio::sync::Mutex;

pub struct AppState {
    pub player: Mutex<PlayerState>,
    pub client: NeteaseClient,
    pub unblock: unblock::UnblockRuntime,
}

fn cookie_path() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("wyyyy")
        .join("cookies.json")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let cookie_path = cookie_path();
    if let Err(error) = session_security::prepare_cookie_path(&cookie_path) {
        eprintln!("[wyyyy] failed to harden cookie storage: {error}");
    }

    let state = Arc::new(AppState {
        player: Mutex::new(PlayerState::default()),
        client: NeteaseClient::new(cookie_path),
        unblock: unblock::UnblockRuntime::default(),
    });
    let health_probe_state = Arc::clone(&state);

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .setup(move |app| {
            let probe_state = Arc::clone(&health_probe_state);
            let _health_probe = tauri::async_runtime::spawn(async move {
                probe_state.unblock.health_probe_loop().await;
            });

            #[cfg(desktop)]
            {
                app.handle()
                    .plugin(tauri_plugin_global_shortcut::Builder::new().build())?;
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
                app.manage(app_updates::PendingUpdate::default());
                desktop::setup_tray(app)?;
            }
            Ok(())
        })
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            commands::get_home_feed,
            commands::get_playlist_detail,
            commands::search_songs,
            commands::search_playlists,
            commands::fm_get,
            commands::fm_trash,
            commands::get_user_playlists,
            commands::set_playlist_subscribe,
            commands::create_playlist,
            commands::rename_playlist,
            commands::playlist_tracks_manipulate,
            commands::get_songs_detail,
            commands::get_cloud_songs,
            commands::resolve_play_url,
            commands::set_unblock_config,
            commands::get_unblock_health,
            commands::report_unblock_playback_failure,
            commands::recover_unblock_playback_failure,
            commands::get_qq_credential_status,
            commands::set_qq_music_cookie,
            commands::clear_qq_music_cookie,
            commands::player_snapshot,
            commands::player_play_track,
            commands::player_toggle,
            commands::player_next,
            commands::player_previous,
            commands::player_set_shuffle,
            commands::player_cycle_repeat,
            commands::player_jump_queue,
            commands::player_queue,
            commands::player_set_queue,
            commands::get_song_lyric,
            commands::get_liked_ids,
            commands::get_record_recent_songs,
            commands::get_record_recent_playlists,
            commands::set_song_like,
            commands::get_song_comments,
            commands::auth_qr_start,
            commands::auth_qr_poll,
            commands::auth_status,
            commands::auth_logout,
            #[cfg(desktop)]
            app_updates::check_for_update,
            #[cfg(desktop)]
            app_updates::download_update,
            #[cfg(desktop)]
            app_updates::install_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
