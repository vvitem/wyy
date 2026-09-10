use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Emitter, Manager, Runtime,
};

const TRAY_ID: &str = "wyyyy-tray";

fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn emit_playback_action<R: Runtime>(app: &AppHandle<R>, action: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit("desktop://playback-action", action);
    }
}

fn emit_open_mini_player<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit("desktop://open-mini-player", ());
    }
}

pub fn setup_tray<R: Runtime>(app: &mut App<R>) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "tray-show", "显示主窗口", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "tray-toggle", "播放 / 暂停", true, None::<&str>)?;
    let previous = MenuItem::with_id(app, "tray-previous", "上一首", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "tray-next", "下一首", true, None::<&str>)?;
    let mute = MenuItem::with_id(app, "tray-mute", "静音 / 恢复", true, None::<&str>)?;
    let volume_down = MenuItem::with_id(app, "tray-volume-down", "音量 -", true, None::<&str>)?;
    let volume_up = MenuItem::with_id(app, "tray-volume-up", "音量 +", true, None::<&str>)?;
    let mini = MenuItem::with_id(app, "tray-mini", "迷你播放器", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "tray-quit", "退出 WYYYY", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &show,
            &toggle,
            &previous,
            &next,
            &mute,
            &volume_down,
            &volume_up,
            &mini,
            &separator,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("WYYYY");
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder
        .on_menu_event(|app, event| {
            if event.id() == "tray-show" {
                show_main_window(app);
            } else if event.id() == "tray-toggle" {
                emit_playback_action(app, "toggle");
            } else if event.id() == "tray-previous" {
                emit_playback_action(app, "previous");
            } else if event.id() == "tray-next" {
                emit_playback_action(app, "next");
            } else if event.id() == "tray-mute" {
                emit_playback_action(app, "mute");
            } else if event.id() == "tray-volume-down" {
                emit_playback_action(app, "volume-down");
            } else if event.id() == "tray-volume-up" {
                emit_playback_action(app, "volume-up");
            } else if event.id() == "tray-mini" {
                emit_open_mini_player(app);
            } else if event.id() == "tray-quit" {
                app.exit(0);
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}
