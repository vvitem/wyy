use super::engine::UnblockConfig;
use super::{bilivideo, direct, qq, ytdlp};
use crate::models::Track;

#[derive(Debug, Clone)]
pub(crate) struct ResolvedSource {
    pub(crate) url: String,
    pub(crate) source: &'static str,
    pub(crate) quality: String,
    pub(crate) confidence: Option<f64>,
    pub(crate) duration_ms: Option<u64>,
}

pub(crate) async fn resolve_source(
    http: &reqwest::Client,
    source: &str,
    track: &Track,
    config: &UnblockConfig,
) -> Result<Option<ResolvedSource>, String> {
    match source {
        "bodian" => direct::bodian(http, track, config.high_confidence_only).await,
        "kugou" => direct::kugou(http, track, config.high_confidence_only).await,
        "qq" => qq::resolve(http, track, config.high_confidence_only).await,
        "ytdlp" => ytdlp::resolve(track).await,
        "bilivideo" => bilivideo::resolve(http, track).await,
        "pyncmd" => direct::pyncmd(http, track).await,
        "kuwo" => direct::kuwo(http, track, config.high_confidence_only).await,
        "custom" => direct::custom(http, track, config).await,
        _ => Ok(None),
    }
}
