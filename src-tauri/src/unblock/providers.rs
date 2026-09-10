use super::engine::UnblockConfig;
use super::{bilivideo, direct, qq, ytdlp};
use crate::models::Track;
use std::{future::Future, time::Duration};
use tokio::time::timeout;

#[derive(Debug, Clone)]
pub(crate) struct ResolvedSource {
    pub(crate) url: String,
    pub(crate) source: &'static str,
    pub(crate) quality: String,
    pub(crate) confidence: Option<f64>,
    pub(crate) duration_ms: Option<u64>,
    /// True when the adapter already validated and materialized the payload.
    pub(crate) prevalidated: bool,
}

async fn with_budget<F>(
    source: &str,
    budget: Duration,
    future: F,
) -> Result<Option<ResolvedSource>, String>
where
    F: Future<Output = Result<Option<ResolvedSource>, String>>,
{
    match timeout(budget, future).await {
        Ok(result) => result,
        Err(_) => Err(format!("{source} 解析超时（{} 秒）", budget.as_secs())),
    }
}

pub(crate) async fn resolve_source(
    http: &reqwest::Client,
    source: &str,
    track: &Track,
    config: &UnblockConfig,
) -> Result<Option<ResolvedSource>, String> {
    match source {
        "bodian" => {
            with_budget(
                "波点音乐",
                Duration::from_secs(5),
                direct::bodian(http, track, config.high_confidence_only),
            )
            .await
        }
        "kugou" => {
            with_budget(
                "酷狗音乐",
                Duration::from_secs(5),
                direct::kugou(http, track, config.high_confidence_only),
            )
            .await
        }
        "qq" => {
            with_budget(
                "QQ 音乐",
                Duration::from_secs(6),
                qq::resolve(http, track, config.high_confidence_only),
            )
            .await
        }
        "ytdlp" => with_budget("yt-dlp", Duration::from_secs(12), ytdlp::resolve(track)).await,
        "bilivideo" => {
            with_budget(
                "BiliVideo",
                Duration::from_secs(12),
                bilivideo::resolve(http, track),
            )
            .await
        }
        "pyncmd" => {
            with_budget(
                "pyncmd",
                Duration::from_secs(5),
                direct::pyncmd(http, track),
            )
            .await
        }
        "kuwo" => {
            with_budget(
                "酷我音乐",
                Duration::from_secs(5),
                direct::kuwo(http, track, config.high_confidence_only),
            )
            .await
        }
        "custom" => {
            with_budget(
                "自定义音源",
                Duration::from_secs(5),
                direct::custom(http, track, config),
            )
            .await
        }
        _ => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::with_budget;
    use std::time::Duration;

    #[tokio::test]
    async fn provider_budget_cancels_slow_resolution() {
        let result = with_budget("test", Duration::from_millis(5), async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            Ok(None)
        })
        .await;

        assert!(result.unwrap_err().contains("解析超时"));
    }
}
