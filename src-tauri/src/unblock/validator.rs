use crate::models::Track;
use reqwest::header::{ACCEPT_ENCODING, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, RANGE};

const MIN_LONG_TRACK_BYTES: u64 = 128 * 1024;
const MIN_BYTES_PER_EXPECTED_SECOND: u64 = 1_500;
const MAX_DURATION_DELTA_MS: u64 = 8_000;

#[derive(Debug, Clone)]
pub(crate) struct AudioValidation {
    pub(crate) content_type: Option<String>,
    pub(crate) content_length: Option<u64>,
}

fn total_length_from_content_range(value: &str) -> Option<u64> {
    value
        .rsplit_once('/')
        .and_then(|(_, total)| total.parse::<u64>().ok())
}

fn header_total_length(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    headers
        .get(CONTENT_RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(total_length_from_content_range)
        .or_else(|| {
            headers
                .get(CONTENT_LENGTH)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse::<u64>().ok())
        })
}

fn content_type_allowed(value: &str) -> bool {
    let mime = value
        .split(';')
        .next()
        .unwrap_or(value)
        .trim()
        .to_ascii_lowercase();
    mime.starts_with("audio/")
        || mime.starts_with("video/")
        || matches!(
            mime.as_str(),
            "application/octet-stream"
                | "application/x-mpegurl"
                | "application/vnd.apple.mpegurl"
                | "binary/octet-stream"
        )
}

fn minimum_expected_bytes(track: &Track) -> u64 {
    let seconds = track.duration_ms / 1_000;
    if seconds < 30 {
        32 * 1024
    } else {
        MIN_LONG_TRACK_BYTES.max(seconds.saturating_mul(MIN_BYTES_PER_EXPECTED_SECOND))
    }
}

pub(crate) async fn validate_audio_url(
    http: &reqwest::Client,
    track: &Track,
    url: &str,
    candidate_duration_ms: Option<u64>,
) -> Result<AudioValidation, String> {
    if let Some(duration_ms) = candidate_duration_ms {
        let delta = track.duration_ms.abs_diff(duration_ms);
        if delta > MAX_DURATION_DELTA_MS {
            return Err(format!(
                "候选音频时长不匹配：目标 {}ms，候选 {}ms",
                track.duration_ms, duration_ms
            ));
        }
    }

    // A one-byte range request lets us validate the CDN response and obtain the
    // total object size from Content-Range without downloading the track twice.
    let response = http
        .get(url)
        .header(RANGE, "bytes=0-0")
        .header(ACCEPT_ENCODING, "identity")
        .send()
        .await
        .map_err(|error| format!("音频预验证请求失败：{error}"))?;

    if !response.status().is_success() {
        return Err(format!("音频预验证返回 HTTP {}", response.status()));
    }

    let headers = response.headers();
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string);
    if let Some(value) = content_type.as_deref() {
        if !content_type_allowed(value) {
            return Err(format!("音频预验证拒绝 Content-Type: {value}"));
        }
    }

    let content_length = header_total_length(headers);
    if let Some(bytes) = content_length {
        let minimum = minimum_expected_bytes(track);
        if bytes < minimum {
            return Err(format!(
                "音频体积异常：仅 {bytes} bytes，目标歌曲预计至少 {minimum} bytes"
            ));
        }
    }

    Ok(AudioValidation {
        content_type,
        content_length,
    })
}

#[cfg(test)]
mod tests {
    use super::{content_type_allowed, minimum_expected_bytes, total_length_from_content_range};
    use crate::models::{Track, TrackPrivilege};

    fn track(duration_ms: u64) -> Track {
        Track {
            id: "1".into(),
            name: "Example".into(),
            artists: vec!["Artist".into()],
            album: "Album".into(),
            cover_url: String::new(),
            duration_ms,
            privilege: TrackPrivilege::Gray,
            source_hint: None,
        }
    }

    #[test]
    fn content_range_reports_full_object_size() {
        assert_eq!(
            total_length_from_content_range("bytes 0-0/1234567"),
            Some(1_234_567)
        );
    }

    #[test]
    fn rejects_text_and_json_payloads() {
        assert!(!content_type_allowed("text/html; charset=utf-8"));
        assert!(!content_type_allowed("application/json"));
        assert!(content_type_allowed("audio/mpeg"));
        assert!(content_type_allowed("application/octet-stream"));
    }

    #[test]
    fn long_tracks_require_meaningful_payload_size() {
        assert!(minimum_expected_bytes(&track(277_000)) > 400_000);
    }
}
