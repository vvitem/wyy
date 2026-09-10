use super::matcher::{normalize, text_score};
use super::providers::ResolvedSource;
use crate::models::Track;
use serde_json::Value;
use std::{io::ErrorKind, time::Duration};
use tokio::{process::Command, time::timeout};

const YTDLP_TIMEOUT: Duration = Duration::from_secs(18);
const YTDLP_PROBE_TIMEOUT: Duration = Duration::from_secs(1);

fn video_candidate_confidence(track: &Track, title: &str, uploader: &str) -> Option<f64> {
    let title_normalized = normalize(title);
    let track_normalized = normalize(&track.name);
    if track_normalized.is_empty() || !title_normalized.contains(&track_normalized) {
        return None;
    }

    let artist_in_title = track
        .artists
        .iter()
        .any(|artist| title_normalized.contains(&normalize(artist)));
    let artist_in_uploader = track
        .artists
        .iter()
        .any(|artist| text_score(artist, uploader) >= 0.85);
    if !artist_in_title && !artist_in_uploader {
        return None;
    }
    Some(if artist_in_title && artist_in_uploader {
        0.97
    } else {
        0.92
    })
}

pub(crate) async fn available() -> bool {
    match timeout(
        YTDLP_PROBE_TIMEOUT,
        Command::new("yt-dlp").arg("--version").output(),
    )
    .await
    {
        Ok(Ok(output)) => output.status.success(),
        _ => false,
    }
}

pub(crate) async fn resolve(track: &Track) -> Result<Option<ResolvedSource>, String> {
    let query = match track.artists.first() {
        Some(artist) => format!("{} {} official audio", track.name, artist),
        None => track.name.clone(),
    };

    let output = match timeout(
        YTDLP_TIMEOUT,
        Command::new("yt-dlp")
            .arg("--no-playlist")
            .arg("--skip-download")
            .arg("--dump-single-json")
            .arg("--no-warnings")
            .arg("-f")
            .arg("bestaudio")
            .arg(format!("ytsearch3:{query}"))
            .output(),
    )
    .await
    {
        Err(_) => return Err("yt-dlp 搜索超时".into()),
        Ok(Err(error)) if error.kind() == ErrorKind::NotFound => {
            return Err("yt-dlp 未安装或不在 PATH".into())
        }
        Ok(Err(error)) => return Err(format!("yt-dlp 启动失败：{error}")),
        Ok(Ok(output)) => output,
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("yt-dlp 解析失败：{}", stderr.trim()));
    }

    let value: Value = serde_json::from_slice(&output.stdout)
        .map_err(|error| format!("yt-dlp JSON 无法解析：{error}"))?;
    let candidates: Vec<&Value> = value
        .get("entries")
        .and_then(Value::as_array)
        .map(|entries| entries.iter().collect())
        .unwrap_or_else(|| vec![&value]);

    let mut best: Option<(String, f64, Option<u64>)> = None;
    for item in candidates.into_iter().take(3) {
        let title = item
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let uploader = item
            .get("artist")
            .or_else(|| item.get("uploader"))
            .or_else(|| item.get("channel"))
            .and_then(Value::as_str)
            .unwrap_or_default();
        let Some(confidence) = video_candidate_confidence(track, title, uploader) else {
            continue;
        };
        let duration_ms = item
            .get("duration")
            .and_then(Value::as_f64)
            .filter(|value| value.is_finite() && *value > 0.0)
            .map(|seconds| (seconds * 1000.0).round() as u64);
        if let Some(duration_ms) = duration_ms {
            if track.duration_ms.abs_diff(duration_ms) > 8_000 {
                continue;
            }
        }
        let Some(url) = item.get("url").and_then(Value::as_str) else {
            continue;
        };
        if !url.starts_with("http://") && !url.starts_with("https://") {
            continue;
        }
        if best
            .as_ref()
            .map(|candidate| confidence > candidate.1)
            .unwrap_or(true)
        {
            best = Some((url.to_string(), confidence, duration_ms));
        }
    }

    let Some((url, confidence, duration_ms)) = best else {
        return Ok(None);
    };
    Ok(Some(ResolvedSource {
        url,
        source: "YouTube / yt-dlp",
        quality: "ytdlp".into(),
        confidence: Some(confidence),
        duration_ms,
        prevalidated: false,
    }))
}

#[cfg(test)]
mod tests {
    use super::video_candidate_confidence;
    use crate::models::{Track, TrackPrivilege};

    fn track() -> Track {
        Track {
            id: "1".into(),
            name: "Example Song".into(),
            artists: vec!["Example Artist".into()],
            album: "Album".into(),
            cover_url: String::new(),
            duration_ms: 200_000,
            privilege: TrackPrivilege::Gray,
            source_hint: None,
        }
    }

    #[test]
    fn video_match_requires_title_and_artist_signal() {
        assert!(video_candidate_confidence(
            &track(),
            "Example Artist - Example Song (Official Audio)",
            "Example Artist"
        )
        .is_some());
        assert!(
            video_candidate_confidence(&track(), "Example Song cover", "Random Channel").is_none()
        );
    }
}
