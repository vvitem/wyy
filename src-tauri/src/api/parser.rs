//! Pure response parsing and normalization helpers.

use crate::models::{LyricLine, PlaylistCard, SongComment, Track, TrackPrivilege};
use serde_json::Value;
use std::collections::HashMap;

pub(super) fn parse_lrc(raw: &str) -> Vec<LyricLine> {
    let mut lines = Vec::new();
    for line in raw.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        // [mm:ss.xx] or [mm:ss.xxx] text — may have multiple tags
        let mut rest = line;
        let mut times = Vec::new();
        while rest.starts_with('[') {
            let Some(end) = rest.find(']') else { break };
            let tag = &rest[1..end];
            rest = &rest[end + 1..];
            if let Some(ms) = parse_lrc_time(tag) {
                times.push(ms);
            }
        }
        let text = rest.trim().to_string();
        if text.is_empty() && times.is_empty() {
            continue;
        }
        for time_ms in times {
            lines.push(LyricLine {
                time_ms,
                text: text.clone(),
            });
        }
    }
    lines.sort_by_key(|l| l.time_ms);
    lines
}

pub(super) fn parse_lrc_time(tag: &str) -> Option<u64> {
    // mm:ss.xx or mm:ss
    let mut parts = tag.split(':');
    let mins: f64 = parts.next()?.parse().ok()?;
    let secs: f64 = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some(((mins * 60.0 + secs) * 1000.0).round() as u64)
}

pub(super) fn parse_recommend_songs(json: &Value) -> Vec<Track> {
    let songs = json
        .pointer("/data/dailySongs")
        .or_else(|| json.get("recommend"))
        .or_else(|| json.pointer("/data/songs"))
        .and_then(|v| v.as_array());
    let Some(songs) = songs else {
        return Vec::new();
    };
    songs.iter().filter_map(parse_song_value).collect()
}

pub(super) fn parse_playlist_tracks(json: &Value) -> Vec<Track> {
    let tracks = json
        .pointer("/playlist/tracks")
        .or_else(|| json.pointer("/playlist/trackIds"))
        .and_then(|v| v.as_array());
    let Some(tracks) = tracks else {
        return Vec::new();
    };
    // trackIds only have id — skip those
    tracks.iter().filter_map(parse_song_value).collect()
}

pub(super) fn apply_privileges(tracks: &mut [Track], json: &Value) {
    let Some(privileges) = json.get("privileges").and_then(Value::as_array) else {
        return;
    };
    let privilege_by_id: HashMap<String, TrackPrivilege> = privileges
        .iter()
        .filter_map(|value| {
            let id = json_id(value)?;
            Some((id, map_privilege(Some(value))))
        })
        .collect();
    for track in tracks {
        if let Some(privilege) = privilege_by_id.get(&track.id) {
            track.privilege = *privilege;
        }
    }
}

pub(super) fn json_id(v: &Value) -> Option<String> {
    let id = v.get("id")?;
    id.as_i64()
        .map(|n| n.to_string())
        .or_else(|| id.as_u64().map(|n| n.to_string()))
        .or_else(|| id.as_str().map(|s| s.to_string()))
}

pub(super) fn parse_comment(v: &Value, is_hot: bool) -> Option<SongComment> {
    let user = v.get("user")?;
    let id = v
        .get("commentId")
        .or_else(|| v.get("commentid"))
        .and_then(|x| {
            x.as_i64()
                .map(|n| n.to_string())
                .or_else(|| x.as_u64().map(|n| n.to_string()))
                .or_else(|| x.as_str().map(|s| s.to_string()))
        })?;
    let content = v.get("content")?.as_str()?.to_string();
    Some(SongComment {
        id,
        content,
        time_ms: v.get("time").and_then(|t| t.as_u64()).unwrap_or(0),
        liked_count: v.get("likedCount").and_then(|c| c.as_u64()).unwrap_or(0) as u32,
        user_id: user
            .get("userId")
            .and_then(|u| u.as_i64())
            .map(|n| n.to_string())
            .unwrap_or_default(),
        nickname: user
            .get("nickname")
            .and_then(|n| n.as_str())
            .unwrap_or("网易云用户")
            .to_string(),
        avatar_url: normalize_cover_url(
            user.get("avatarUrl").and_then(|a| a.as_str()).unwrap_or(""),
        ),
        is_hot,
    })
}

pub(super) fn parse_playlist_card(p: &Value) -> Option<PlaylistCard> {
    Some(PlaylistCard {
        id: json_id(p)?,
        name: p
            .get("name")
            .and_then(|n| n.as_str())
            .unwrap_or("歌单")
            .to_string(),
        cover_url: normalize_cover_url(
            p.get("picUrl")
                .or_else(|| p.get("coverImgUrl"))
                .and_then(|u| u.as_str())
                .unwrap_or(""),
        ),
        track_count: p.get("trackCount").and_then(|c| c.as_u64()).unwrap_or(0) as u32,
        creator_id: p
            .pointer("/creator/userId")
            .and_then(|v| v.as_i64())
            .map(|n| n.to_string())
            .or_else(|| {
                p.get("userId")
                    .and_then(|v| v.as_i64())
                    .map(|n| n.to_string())
            })
            .unwrap_or_default(),
        special_type: p.get("specialType").and_then(|c| c.as_u64()).unwrap_or(0) as u32,
    })
}

pub(super) fn parse_recent_list_items(json: &Value) -> Option<&Vec<Value>> {
    json.pointer("/data/list")
        .or_else(|| json.get("list"))
        .and_then(|v| v.as_array())
}

pub(super) fn parse_recent_song_list(json: &Value) -> Vec<Track> {
    let Some(list) = parse_recent_list_items(json) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|item| {
            item.get("data")
                .and_then(parse_song_value)
                .or_else(|| parse_song_value(item))
        })
        .collect()
}

pub(super) fn parse_recent_playlist_list(json: &Value) -> Vec<PlaylistCard> {
    let Some(list) = parse_recent_list_items(json) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|item| {
            item.get("data")
                .and_then(parse_playlist_card)
                .or_else(|| parse_playlist_card(item))
        })
        .collect()
}

pub(super) fn parse_personalized(json: &Value) -> Vec<PlaylistCard> {
    let list = json
        .get("result")
        .or_else(|| json.get("playlists"))
        .and_then(|v| v.as_array());
    let Some(list) = list else {
        return Vec::new();
    };
    list.iter().filter_map(parse_playlist_card).collect()
}

pub(super) fn parse_recommend_resource(json: &Value) -> Vec<PlaylistCard> {
    let list = json.get("recommend").and_then(|v| v.as_array());
    let Some(list) = list else {
        return Vec::new();
    };
    list.iter().filter_map(parse_playlist_card).collect()
}

pub(super) fn parse_top_playlists(json: &Value) -> Vec<PlaylistCard> {
    let list = json.get("playlists").and_then(|v| v.as_array());
    let Some(list) = list else {
        return Vec::new();
    };
    list.iter().filter_map(parse_playlist_card).collect()
}

pub(super) fn normalize_cover_url(url: &str) -> String {
    let t = url.trim();
    if t.is_empty() {
        return String::new();
    }
    if let Some(rest) = t.strip_prefix("//") {
        return format!("https://{rest}");
    }
    if let Some(rest) = t.strip_prefix("http://") {
        return format!("https://{rest}");
    }
    t.to_string()
}

pub(super) fn parse_song_value(v: &Value) -> Option<Track> {
    let id = v.get("id")?.as_i64()?.to_string();
    let name = v.get("name")?.as_str()?.to_string();
    let artists = v
        .get("ar")
        .or_else(|| v.get("artists"))
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.get("name").and_then(|n| n.as_str()).map(str::to_string))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let album = v
        .get("al")
        .or_else(|| v.get("album"))
        .and_then(|a| a.get("name"))
        .and_then(|n| n.as_str())
        .unwrap_or("")
        .to_string();
    let cover_url = normalize_cover_url(
        v.get("al")
            .or_else(|| v.get("album"))
            .and_then(|a| a.get("picUrl"))
            .and_then(|u| u.as_str())
            .unwrap_or(""),
    );
    let duration_ms = v
        .get("dt")
        .or_else(|| v.get("duration"))
        .and_then(|d| d.as_u64())
        .unwrap_or(0);
    let privilege = if v
        .get("noCopyrightRcmd")
        .is_some_and(|value| !value.is_null())
    {
        TrackPrivilege::Gray
    } else {
        map_privilege(v.get("privilege"))
    };
    Some(Track {
        id,
        name,
        artists,
        album,
        cover_url,
        duration_ms,
        privilege,
        source_hint: None,
    })
}

pub(super) fn map_privilege(p: Option<&Value>) -> TrackPrivilege {
    let Some(p) = p else {
        return TrackPrivilege::Playable;
    };
    let st = p.get("st").and_then(|v| v.as_i64()).unwrap_or(0);
    let pl = p.get("pl").and_then(|v| v.as_i64()).unwrap_or(1);
    let fee = p.get("fee").and_then(|v| v.as_i64()).unwrap_or(0);
    if st < 0 || pl == 0 {
        TrackPrivilege::Gray
    } else if fee == 1 || fee == 4 {
        TrackPrivilege::Trial
    } else {
        TrackPrivilege::Playable
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn cover_urls_are_https() {
        assert_eq!(
            normalize_cover_url("http://p1.music.126.net/a.jpg"),
            "https://p1.music.126.net/a.jpg"
        );
        assert_eq!(
            normalize_cover_url("//p1.music.126.net/a.jpg"),
            "https://p1.music.126.net/a.jpg"
        );
        assert_eq!(
            normalize_cover_url("https://p1.music.126.net/a.jpg"),
            "https://p1.music.126.net/a.jpg"
        );
    }

    #[test]
    fn lrc_parser_sorts_and_expands_timestamps() {
        let lines = parse_lrc("[00:02.00]later\n[00:01.00][00:03.00]multi");
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].time_ms, 1000);
        assert_eq!(lines[0].text, "multi");
        assert_eq!(lines[1].time_ms, 2000);
        assert_eq!(lines[2].time_ms, 3000);
    }

    #[test]
    fn privilege_mapping_keeps_gray_and_trial_semantics() {
        assert_eq!(
            map_privilege(Some(&json!({"st": -1, "pl": 1, "fee": 0}))),
            TrackPrivilege::Gray
        );
        assert_eq!(
            map_privilege(Some(&json!({"st": 0, "pl": 1, "fee": 1}))),
            TrackPrivilege::Trial
        );
        assert_eq!(map_privilege(None), TrackPrivilege::Playable);
    }

    #[test]
    fn parallel_privileges_override_embedded_track_default() {
        let song = json!({
            "id": 42,
            "name": "Unavailable",
            "ar": [{"name": "Artist"}],
            "al": {"name": "Album", "picUrl": ""},
            "dt": 180000
        });
        let mut tracks = vec![parse_song_value(&song).expect("track")];
        apply_privileges(
            &mut tracks,
            &json!({"privileges": [{"id": 42, "st": -1, "pl": 0, "fee": 0}]}),
        );
        assert_eq!(tracks[0].privilege, TrackPrivilege::Gray);
    }

    #[test]
    fn no_copyright_marker_is_gray_without_embedded_privilege() {
        let song = json!({
            "id": 43,
            "name": "Unavailable",
            "ar": [],
            "al": {"name": "", "picUrl": ""},
            "dt": 1000,
            "noCopyrightRcmd": {"type": 1}
        });
        assert_eq!(
            parse_song_value(&song).expect("track").privilege,
            TrackPrivilege::Gray
        );
    }
}
