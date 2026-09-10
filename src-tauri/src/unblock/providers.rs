use super::engine::UnblockConfig;
use super::{bilivideo, direct, media_duration, qq, ytdlp};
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

async fn resolve_bilivideo(
    http: &reqwest::Client,
    track: &Track,
    validate_audio: bool,
) -> Result<Option<ResolvedSource>, String> {
    let Some(mut resolved) = bilivideo::resolve(http, track).await? else {
        return Ok(None);
    };
    if !validate_audio {
        return Ok(Some(resolved));
    }

    let stale_cache_hit = resolved.source == "Bilibili Video · 缓存";
    match media_duration::validate_bilivideo_asset_duration(&resolved.url, track.duration_ms).await
    {
        Ok(actual_duration_ms) => {
            resolved.duration_ms = Some(actual_duration_ms);
            Ok(Some(resolved))
        }
        Err(first_error) if stale_cache_hit => {
            // The validator deletes an invalid cached file. Retry once so an old
            // corrupt cache does not force the user to wait for a provider cooldown.
            let Some(mut refreshed) = bilivideo::resolve(http, track).await? else {
                return Err(first_error);
            };
            let actual_duration_ms = media_duration::validate_bilivideo_asset_duration(
                &refreshed.url,
                track.duration_ms,
            )
            .await?;
            refreshed.duration_ms = Some(actual_duration_ms);
            Ok(Some(refreshed))
        }
        Err(error) => Err(error),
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
                Duration::from_secs(14),
                resolve_bilivideo(http, track, config.validate_audio),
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
