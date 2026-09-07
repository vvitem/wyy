use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    pub name: String,
    pub artists: Vec<String>,
    pub album: String,
    pub cover_url: String,
    pub duration_ms: u64,
    /// Official NetEase privilege: playable | trial | gray
    pub privilege: TrackPrivilege,
    pub source_hint: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TrackPrivilege {
    Playable,
    Trial,
    Gray,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistCard {
    pub id: String,
    pub name: String,
    pub cover_url: String,
    pub track_count: u32,
    /// Creator user id (empty when unknown).
    #[serde(default)]
    pub creator_id: String,
    /// NetEase specialType: 5 = liked songs.
    #[serde(default)]
    pub special_type: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeFeed {
    pub daily: Vec<Track>,
    pub playlists: Vec<PlaylistCard>,
    pub radar: Vec<Track>,
    /// "live" | "empty"
    #[serde(default = "default_source")]
    pub source: String,
}

fn default_source() -> String {
    "empty".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistDetail {
    pub playlist: PlaylistCard,
    pub tracks: Vec<Track>,
    #[serde(default)]
    pub subscribed: bool,
    #[serde(default)]
    pub creator_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudPage {
    pub tracks: Vec<Track>,
    pub has_more: bool,
    pub offset: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayUrl {
    pub url: String,
    pub quality: String,
    pub via: PlayVia,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PlayVia {
    Official,
    Unblock,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum RepeatMode {
    #[default]
    Off,
    All,
    One,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerSnapshot {
    pub current: Option<Track>,
    pub playing: bool,
    pub position_ms: u64,
    pub shuffle: bool,
    pub repeat: RepeatMode,
    pub queue_len: usize,
    pub via: Option<PlayVia>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub time_ms: u64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricPayload {
    pub track_id: String,
    pub lines: Vec<LyricLine>,
    pub translated: Vec<LyricLine>,
    pub raw: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SongComment {
    pub id: String,
    pub content: String,
    pub time_ms: u64,
    pub liked_count: u32,
    pub user_id: String,
    pub nickname: String,
    pub avatar_url: String,
    pub is_hot: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentPage {
    pub track_id: String,
    pub total: u64,
    pub has_more: bool,
    pub hot: Vec<SongComment>,
    pub comments: Vec<SongComment>,
}
