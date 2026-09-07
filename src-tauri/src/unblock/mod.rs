//! Gray-track unblocking pipeline (P0).
//!
//! Official URL first; on failure try pluggable third-party matchers.

use crate::api::{ApiError, NeteaseClient};
use crate::models::{PlayUrl, Track, TrackPrivilege};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum UnblockError {
    #[error("no matching source for “{0}”")]
    NoMatch(String),
    #[error("all sources failed")]
    AllFailed,
}

pub trait UnblockSource: Send + Sync {
    fn name(&self) -> &'static str;
    fn resolve(&self, track: &Track) -> Result<PlayUrl, UnblockError>;
}

/// Placeholder matcher until Kuwo/Kugou/pyncmd are wired.
/// Returns a clear error — never invents a fake playable URL for real NetEase ids.
pub struct StubSource;

impl UnblockSource for StubSource {
    fn name(&self) -> &'static str {
        "stub"
    }

    fn resolve(&self, track: &Track) -> Result<PlayUrl, UnblockError> {
        Err(UnblockError::NoMatch(track.name.clone()))
    }
}

pub struct UnblockService {
    sources: Vec<Box<dyn UnblockSource>>,
}

impl Default for UnblockService {
    fn default() -> Self {
        Self {
            sources: vec![Box::new(StubSource)],
        }
    }
}

impl UnblockService {
    pub fn resolve(&self, track: &Track) -> Result<PlayUrl, UnblockError> {
        let mut last = UnblockError::NoMatch(track.name.clone());
        for source in &self.sources {
            match source.resolve(track) {
                Ok(url) => return Ok(url),
                Err(e) => last = e,
            }
        }
        Err(last)
    }
}

pub async fn resolve_play_url(
    client: &mut NeteaseClient,
    track: &Track,
) -> Result<PlayUrl, String> {
    match client.resolve_official_url(track).await {
        Ok(url) => Ok(url),
        Err(ApiError::NotPlayable) => {
            if track.privilege == TrackPrivilege::Gray {
                UnblockService::default()
                    .resolve(track)
                    .map_err(|e| format!("灰歌暂无法解锁：{e}"))
            } else {
                Err("当前歌曲暂无可用音源".into())
            }
        }
        Err(e) => {
            if track.privilege == TrackPrivilege::Gray {
                UnblockService::default()
                    .resolve(track)
                    .map_err(|err| format!("{e}；解锁失败：{err}"))
            } else {
                Err(e.to_string())
            }
        }
    }
}
