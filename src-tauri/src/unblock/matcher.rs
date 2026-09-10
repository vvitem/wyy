use crate::models::Track;

pub(crate) fn normalize(value: &str) -> String {
    value
        .chars()
        .filter(|ch| ch.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

pub(crate) fn text_score(left: &str, right: &str) -> f64 {
    let left = normalize(left);
    let right = normalize(right);
    if left.is_empty() || right.is_empty() {
        return 0.0;
    }
    if left == right {
        return 1.0;
    }
    if left.len().min(right.len()) >= 3 && (left.contains(&right) || right.contains(&left)) {
        return 0.85;
    }
    0.0
}

fn artist_score(expected: &[String], candidate: &[String]) -> f64 {
    expected
        .iter()
        .flat_map(|left| candidate.iter().map(move |right| text_score(left, right)))
        .fold(0.0, f64::max)
}

pub(crate) fn duration_score(expected: u64, candidate: Option<u64>) -> f64 {
    let Some(candidate) = candidate else {
        return 0.0;
    };
    let delta = expected.abs_diff(candidate);
    match delta {
        0..=5_000 => 1.0,
        5_001..=8_000 => 0.6,
        _ => 0.0,
    }
}

pub(crate) fn candidate_score(
    track: &Track,
    name: &str,
    artists: &[String],
    album: &str,
    duration_ms: Option<u64>,
) -> f64 {
    text_score(&track.name, name) * 0.35
        + artist_score(&track.artists, artists) * 0.35
        + text_score(&track.album, album) * 0.10
        + duration_score(track.duration_ms, duration_ms) * 0.20
}

pub(crate) fn accepted_candidate(
    track: &Track,
    name: &str,
    artists: &[String],
    album: &str,
    duration_ms: Option<u64>,
    high_confidence_only: bool,
) -> Option<f64> {
    let title = text_score(&track.name, name);
    let artist = artist_score(&track.artists, artists);
    if !name.is_empty() && title < 0.85 {
        return None;
    }
    if !artists.is_empty() && artist < 0.85 {
        return None;
    }
    if duration_ms.is_some() && duration_score(track.duration_ms, duration_ms) <= 0.0 {
        return None;
    }
    let score = candidate_score(track, name, artists, album, duration_ms);
    let threshold = if high_confidence_only { 0.90 } else { 0.75 };
    (score + 1e-9 >= threshold).then_some(score)
}

#[cfg(test)]
mod tests {
    use super::{accepted_candidate, duration_score, text_score};
    use crate::models::{Track, TrackPrivilege};

    fn track() -> Track {
        Track {
            id: "1".into(),
            name: "Example Song".into(),
            artists: vec!["Example Artist".into()],
            album: "Example Album".into(),
            cover_url: String::new(),
            duration_ms: 200_000,
            privilege: TrackPrivilege::Gray,
            source_hint: None,
        }
    }

    #[test]
    fn normalized_text_match_is_case_and_space_insensitive() {
        assert_eq!(text_score("Example Song", "example-song"), 1.0);
    }

    #[test]
    fn duration_over_eight_seconds_is_rejected() {
        assert_eq!(duration_score(200_000, Some(208_001)), 0.0);
        assert!(accepted_candidate(
            &track(),
            "Example Song",
            &["Example Artist".into()],
            "Example Album",
            Some(208_001),
            false,
        )
        .is_none());
    }

    #[test]
    fn exact_title_artist_and_close_duration_pass() {
        assert!(accepted_candidate(
            &track(),
            "Example Song",
            &["Example Artist".into()],
            "",
            Some(204_000),
            true,
        )
        .is_some());
    }

    #[test]
    fn wrong_artist_is_rejected() {
        assert!(accepted_candidate(
            &track(),
            "Example Song",
            &["Different Artist".into()],
            "Example Album",
            Some(200_000),
            true,
        )
        .is_none());
    }
}
