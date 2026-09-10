use std::path::{Path, PathBuf};

const MAX_MEDIA_BYTES: u64 = 64 * 1024 * 1024;
pub(crate) const ACTUAL_DURATION_TOLERANCE_MS: u64 = 5_000;

#[derive(Debug, Clone, Copy)]
struct BoxView<'a> {
    kind: [u8; 4],
    payload: &'a [u8],
    next_offset: usize,
}

fn read_u32(data: &[u8], offset: usize) -> Option<u32> {
    let bytes: [u8; 4] = data.get(offset..offset + 4)?.try_into().ok()?;
    Some(u32::from_be_bytes(bytes))
}

fn read_u64(data: &[u8], offset: usize) -> Option<u64> {
    let bytes: [u8; 8] = data.get(offset..offset + 8)?.try_into().ok()?;
    Some(u64::from_be_bytes(bytes))
}

fn next_box(data: &[u8], offset: usize) -> Option<BoxView<'_>> {
    let size32 = read_u32(data, offset)? as u64;
    let kind: [u8; 4] = data.get(offset + 4..offset + 8)?.try_into().ok()?;
    let (header_len, box_len) = match size32 {
        0 => (8_u64, data.len().checked_sub(offset)? as u64),
        1 => (16_u64, read_u64(data, offset + 8)?),
        value => (8_u64, value),
    };
    if box_len < header_len {
        return None;
    }
    let end = (offset as u64).checked_add(box_len)?;
    if end > data.len() as u64 || end > usize::MAX as u64 {
        return None;
    }
    let payload_start = (offset as u64).checked_add(header_len)? as usize;
    Some(BoxView {
        kind,
        payload: &data[payload_start..end as usize],
        next_offset: end as usize,
    })
}

fn find_box<'a>(data: &'a [u8], target: &[u8; 4]) -> Option<&'a [u8]> {
    let mut offset = 0;
    while let Some(view) = next_box(data, offset) {
        if &view.kind == target {
            return Some(view.payload);
        }
        if view.next_offset <= offset {
            break;
        }
        offset = view.next_offset;
    }
    None
}

fn timescale_duration_ms(payload: &[u8]) -> Option<u64> {
    let version = *payload.first()?;
    let (timescale_offset, duration_offset, duration_len) = match version {
        0 => (12, 16, 4),
        1 => (20, 24, 8),
        _ => return None,
    };
    let timescale = read_u32(payload, timescale_offset)? as u64;
    if timescale == 0 {
        return None;
    }
    let duration = if duration_len == 4 {
        read_u32(payload, duration_offset)? as u64
    } else {
        read_u64(payload, duration_offset)?
    };
    if duration == 0 {
        return None;
    }
    let scaled = (duration as u128)
        .checked_mul(1_000)?
        .checked_add((timescale / 2) as u128)?
        / timescale as u128;
    u64::try_from(scaled).ok()
}

fn track_duration_ms(moov: &[u8]) -> Option<u64> {
    let mut offset = 0;
    while let Some(view) = next_box(moov, offset) {
        if &view.kind == b"trak" {
            if let Some(mdia) = find_box(view.payload, b"mdia") {
                if let Some(mdhd) = find_box(mdia, b"mdhd") {
                    if let Some(duration_ms) = timescale_duration_ms(mdhd) {
                        return Some(duration_ms);
                    }
                }
            }
        }
        if view.next_offset <= offset {
            break;
        }
        offset = view.next_offset;
    }
    None
}

fn sidx_duration_ms(payload: &[u8]) -> Option<u64> {
    let version = *payload.first()?;
    let timescale = read_u32(payload, 8)? as u64;
    if timescale == 0 {
        return None;
    }
    let reference_header = match version {
        0 => 20,
        1 => 28,
        _ => return None,
    };
    let reference_count = u16::from_be_bytes(
        payload
            .get(reference_header + 2..reference_header + 4)?
            .try_into()
            .ok()?,
    ) as usize;
    let mut offset = reference_header + 4;
    let mut total_duration = 0_u128;
    for _ in 0..reference_count {
        let duration = read_u32(payload, offset + 4)? as u128;
        total_duration = total_duration.checked_add(duration)?;
        offset = offset.checked_add(12)?;
    }
    if total_duration == 0 {
        return None;
    }
    let millis = total_duration
        .checked_mul(1_000)?
        .checked_add((timescale / 2) as u128)?
        / timescale as u128;
    u64::try_from(millis).ok()
}

pub(crate) fn m4a_duration_ms(data: &[u8]) -> Option<u64> {
    if let Some(moov) = find_box(data, b"moov") {
        if let Some(duration_ms) = track_duration_ms(moov) {
            return Some(duration_ms);
        }
        if let Some(mvhd) = find_box(moov, b"mvhd") {
            if let Some(duration_ms) = timescale_duration_ms(mvhd) {
                return Some(duration_ms);
            }
        }
    }
    find_box(data, b"sidx").and_then(sidx_duration_ms)
}

fn media_cache_dir() -> PathBuf {
    dirs::cache_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("wyyyy")
        .join("media")
}

fn bilivideo_asset_path(url: &str) -> Option<PathBuf> {
    let (_, encoded_path) = url.split_once("localhost/")?;
    let decoded_path = urlencoding::decode(encoded_path).ok()?;
    let path = PathBuf::from(decoded_path.as_ref());
    let valid_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with("bilivideo-") && name.ends_with(".m4a"));
    if path.parent() == Some(media_cache_dir().as_path()) && valid_name {
        Some(path)
    } else {
        None
    }
}

async fn remove_asset(path: &Path) {
    let _ = tokio::fs::remove_file(path).await;
}

pub(crate) async fn validate_bilivideo_asset_duration(
    url: &str,
    expected_duration_ms: u64,
) -> Result<u64, String> {
    let path = bilivideo_asset_path(url)
        .ok_or_else(|| "BiliVideo 本地媒体地址不在受信缓存目录".to_string())?;
    let metadata = tokio::fs::metadata(&path)
        .await
        .map_err(|error| format!("BiliVideo 本地媒体不存在：{error}"))?;
    if metadata.len() > MAX_MEDIA_BYTES {
        remove_asset(&path).await;
        return Err(format!(
            "BiliVideo 本地媒体超过 {} MiB 安全上限",
            MAX_MEDIA_BYTES / 1024 / 1024
        ));
    }
    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|error| format!("BiliVideo 本地媒体读取失败：{error}"))?;
    let actual_duration_ms = match m4a_duration_ms(&bytes) {
        Some(value) => value,
        None => {
            remove_asset(&path).await;
            return Err("BiliVideo 无法从 M4A 容器读取实际媒体时长".into());
        }
    };
    if expected_duration_ms > 0
        && expected_duration_ms.abs_diff(actual_duration_ms) > ACTUAL_DURATION_TOLERANCE_MS
    {
        remove_asset(&path).await;
        return Err(format!(
            "BiliVideo 实际媒体时长异常：{:.1}s，目标 {:.1}s（允许 ±{}s）",
            actual_duration_ms as f64 / 1_000.0,
            expected_duration_ms as f64 / 1_000.0,
            ACTUAL_DURATION_TOLERANCE_MS / 1_000
        ));
    }
    Ok(actual_duration_ms)
}

#[cfg(test)]
mod tests {
    use super::{m4a_duration_ms, timescale_duration_ms, ACTUAL_DURATION_TOLERANCE_MS};

    fn mp4_box(kind: &[u8; 4], payload: Vec<u8>) -> Vec<u8> {
        let size = 8 + payload.len();
        let mut output = Vec::with_capacity(size);
        output.extend_from_slice(&(size as u32).to_be_bytes());
        output.extend_from_slice(kind);
        output.extend_from_slice(&payload);
        output
    }

    fn mdhd_v0(timescale: u32, duration: u32) -> Vec<u8> {
        let mut payload = vec![0, 0, 0, 0];
        payload.extend_from_slice(&0_u32.to_be_bytes());
        payload.extend_from_slice(&0_u32.to_be_bytes());
        payload.extend_from_slice(&timescale.to_be_bytes());
        payload.extend_from_slice(&duration.to_be_bytes());
        payload.extend_from_slice(&0_u32.to_be_bytes());
        payload
    }

    fn mdhd_v1(timescale: u32, duration: u64) -> Vec<u8> {
        let mut payload = vec![1, 0, 0, 0];
        payload.extend_from_slice(&0_u64.to_be_bytes());
        payload.extend_from_slice(&0_u64.to_be_bytes());
        payload.extend_from_slice(&timescale.to_be_bytes());
        payload.extend_from_slice(&duration.to_be_bytes());
        payload.extend_from_slice(&0_u32.to_be_bytes());
        payload
    }

    fn sidx_v0(timescale: u32, durations: &[u32]) -> Vec<u8> {
        let mut payload = vec![0, 0, 0, 0];
        payload.extend_from_slice(&1_u32.to_be_bytes());
        payload.extend_from_slice(&timescale.to_be_bytes());
        payload.extend_from_slice(&0_u32.to_be_bytes());
        payload.extend_from_slice(&0_u32.to_be_bytes());
        payload.extend_from_slice(&0_u16.to_be_bytes());
        payload.extend_from_slice(&(durations.len() as u16).to_be_bytes());
        for duration in durations {
            payload.extend_from_slice(&1_000_u32.to_be_bytes());
            payload.extend_from_slice(&duration.to_be_bytes());
            payload.extend_from_slice(&0_u32.to_be_bytes());
        }
        payload
    }

    #[test]
    fn parses_version_zero_timescale_duration() {
        assert_eq!(
            timescale_duration_ms(&mdhd_v0(48_000, 9_600_000)),
            Some(200_000)
        );
    }

    #[test]
    fn parses_version_one_timescale_duration() {
        assert_eq!(
            timescale_duration_ms(&mdhd_v1(1_000, 200_250)),
            Some(200_250)
        );
    }

    #[test]
    fn reads_audio_track_duration_from_m4a_container() {
        let mdhd = mp4_box(b"mdhd", mdhd_v0(1_000, 200_000));
        let mdia = mp4_box(b"mdia", mdhd);
        let trak = mp4_box(b"trak", mdia);
        let moov = mp4_box(b"moov", trak);
        assert_eq!(m4a_duration_ms(&moov), Some(200_000));
    }

    #[test]
    fn skips_invalid_track_and_uses_later_audio_track() {
        let invalid_trak = mp4_box(b"trak", Vec::new());
        let mdhd = mp4_box(b"mdhd", mdhd_v0(1_000, 200_000));
        let valid_trak = mp4_box(b"trak", mp4_box(b"mdia", mdhd));
        let mut moov_payload = invalid_trak;
        moov_payload.extend_from_slice(&valid_trak);
        assert_eq!(
            m4a_duration_ms(&mp4_box(b"moov", moov_payload)),
            Some(200_000)
        );
    }

    #[test]
    fn reads_fragmented_duration_from_sidx() {
        let sidx = mp4_box(b"sidx", sidx_v0(1_000, &[80_000, 120_000]));
        assert_eq!(m4a_duration_ms(&sidx), Some(200_000));
    }

    #[test]
    fn malformed_container_has_no_duration() {
        assert_eq!(m4a_duration_ms(b"not-an-mp4"), None);
        assert_eq!(ACTUAL_DURATION_TOLERANCE_MS, 5_000);
    }
}
