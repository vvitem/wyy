use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
struct PendingUpdateInner {
    update: Option<Update>,
    bytes: Option<Vec<u8>>,
}

#[derive(Default)]
pub struct PendingUpdate(Mutex<PendingUpdateInner>);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMetadata {
    version: String,
    current_version: String,
    body: Option<String>,
    date: Option<String>,
    downloaded: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgress {
    downloaded: u64,
    content_length: Option<u64>,
    finished: bool,
}

fn configured_endpoint(endpoint: &str, channel: &str) -> Result<url::Url, String> {
    let endpoint = endpoint.trim();
    if endpoint.is_empty() {
        return Err("尚未配置更新源".into());
    }
    let channel = if channel.eq_ignore_ascii_case("beta") {
        "beta"
    } else {
        "stable"
    };
    let resolved = endpoint.replace("{channel}", channel);
    let url = url::Url::parse(&resolved).map_err(|error| format!("更新源地址无效：{error}"))?;
    if url.scheme() != "https" {
        return Err("生产更新源必须使用 HTTPS".into());
    }
    Ok(url)
}

fn metadata(update: &Update, downloaded: bool) -> UpdateMetadata {
    UpdateMetadata {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        body: update.body.clone(),
        date: update.date.map(|date| date.to_string()),
        downloaded,
    }
}

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
    endpoint: String,
    pubkey: String,
    channel: String,
) -> Result<Option<UpdateMetadata>, String> {
    let pubkey = pubkey.trim();
    if pubkey.is_empty() {
        return Err("尚未配置更新签名公钥".into());
    }
    let endpoint = configured_endpoint(&endpoint, &channel)?;

    let update = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|error| error.to_string())?
        .pubkey(pubkey)
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| format!("检查更新失败：{error}"))?;

    let result = update.as_ref().map(|update| metadata(update, false));
    let mut state = pending
        .0
        .lock()
        .map_err(|_| "更新状态锁已损坏".to_string())?;
    state.update = update;
    state.bytes = None;
    Ok(result)
}

#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<UpdateMetadata, String> {
    let update = {
        let mut state = pending
            .0
            .lock()
            .map_err(|_| "更新状态锁已损坏".to_string())?;
        state.bytes = None;
        state
            .update
            .take()
            .ok_or_else(|| "没有待下载的更新".to_string())?
    };

    let progress_app = app.clone();
    let finish_app = app.clone();
    let mut downloaded = 0_u64;
    let bytes = match update
        .download(
            move |chunk_length, content_length| {
                downloaded = downloaded.saturating_add(chunk_length as u64);
                let _ = progress_app.emit(
                    "updater://progress",
                    UpdateProgress {
                        downloaded,
                        content_length,
                        finished: false,
                    },
                );
            },
            move || {
                let _ = finish_app.emit(
                    "updater://progress",
                    UpdateProgress {
                        downloaded: 0,
                        content_length: None,
                        finished: true,
                    },
                );
            },
        )
        .await
    {
        Ok(bytes) => bytes,
        Err(error) => {
            let mut state = pending
                .0
                .lock()
                .map_err(|_| "更新状态锁已损坏".to_string())?;
            state.update = Some(update);
            return Err(format!("更新下载失败：{error}"));
        }
    };

    let result = metadata(&update, true);
    let mut state = pending
        .0
        .lock()
        .map_err(|_| "更新状态锁已损坏".to_string())?;
    state.update = Some(update);
    state.bytes = Some(bytes);
    Ok(result)
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<(), String> {
    let (update, bytes) = {
        let mut state = pending
            .0
            .lock()
            .map_err(|_| "更新状态锁已损坏".to_string())?;
        let update = state
            .update
            .take()
            .ok_or_else(|| "没有待安装的更新".to_string())?;
        let bytes = state
            .bytes
            .take()
            .ok_or_else(|| "请先下载更新".to_string())?;
        (update, bytes)
    };

    if let Err(error) = update.install(&bytes) {
        let mut state = pending
            .0
            .lock()
            .map_err(|_| "更新状态锁已损坏".to_string())?;
        state.update = Some(update);
        state.bytes = Some(bytes);
        return Err(format!("更新安装失败：{error}"));
    }

    // On Windows install() launches the installer and exits the process. On
    // macOS/Linux execution continues and we relaunch into the new version.
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::configured_endpoint;

    #[test]
    fn resolves_update_channel_placeholder() {
        let url = configured_endpoint("https://updates.example.com/{channel}/latest.json", "beta")
            .expect("valid endpoint");
        assert_eq!(url.as_str(), "https://updates.example.com/beta/latest.json");
    }

    #[test]
    fn rejects_insecure_update_endpoints() {
        assert!(configured_endpoint("http://updates.example.com/latest.json", "stable").is_err());
    }
}
