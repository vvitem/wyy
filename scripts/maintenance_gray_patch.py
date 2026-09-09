from pathlib import Path


def replace_once(path: str, old: str, new: str) -> None:
    file = Path(path)
    text = file.read_text(encoding="utf-8")
    count = text.count(old)
    if count != 1:
        raise RuntimeError(f"{path}: expected one match, found {count}: {old[:80]!r}")
    file.write_text(text.replace(old, new, 1), encoding="utf-8")


replace_once(
    "src-tauri/src/api/mod.rs",
    "use parser::{\n    json_id, normalize_cover_url, parse_comment, parse_lrc, parse_personalized,\n",
    "use parser::{\n    apply_privileges, json_id, normalize_cover_url, parse_comment, parse_lrc, parse_personalized,\n",
)

replace_once(
    "src-tauri/src/api/mod.rs",
    "        let mut daily = if logged_in {\n            parse_recommend_songs(&recommend)\n        } else {\n            Vec::new()\n        };\n        if daily.is_empty() {",
    "        let mut daily = if logged_in {\n            parse_recommend_songs(&recommend)\n        } else {\n            Vec::new()\n        };\n        apply_privileges(&mut daily, &recommend);\n        if daily.is_empty() {",
)

replace_once(
    "src-tauri/src/api/mod.rs",
    "        let mut tracks = parse_playlist_tracks(&json);\n        if tracks.is_empty() {",
    "        let mut tracks = parse_playlist_tracks(&json);\n        apply_privileges(&mut tracks, &json);\n        if tracks.is_empty() {",
)

replace_once(
    "src-tauri/src/api/mod.rs",
    "        let songs = json\n            .get(\"songs\")\n            .and_then(|s| s.as_array())\n            .cloned()\n            .unwrap_or_default();\n        Ok(songs.iter().filter_map(parse_song_value).collect())",
    "        let songs = json\n            .get(\"songs\")\n            .and_then(|s| s.as_array())\n            .cloned()\n            .unwrap_or_default();\n        let mut tracks: Vec<Track> = songs.iter().filter_map(parse_song_value).collect();\n        apply_privileges(&mut tracks, &json);\n        Ok(tracks)",
)

replace_once(
    "src-tauri/src/api/mod.rs",
    "    pub async fn resolve_official_url(&self, track: &Track) -> Result<PlayUrl, ApiError> {\n        if track.privilege == TrackPrivilege::Gray {\n            return Err(ApiError::NotPlayable);\n        }\n\n        let id: i64 = track",
    "    pub async fn resolve_official_url(&self, track: &Track) -> Result<PlayUrl, ApiError> {\n        let id: i64 = track",
)

replace_once(
    "src-tauri/src/api/mod.rs",
    "        let br = item.get(\"br\").and_then(|b| b.as_i64()).unwrap_or(0);\n        Ok(PlayUrl {\n            url: url.to_string(),\n            quality: format!(\"{br}\"),\n            via: PlayVia::Official,\n            message: if track.privilege == TrackPrivilege::Trial {",
    "        let br = item.get(\"br\").and_then(|b| b.as_i64()).unwrap_or(0);\n        let is_trial = item\n            .get(\"freeTrialInfo\")\n            .is_some_and(|value| !value.is_null())\n            || track.privilege == TrackPrivilege::Trial;\n        Ok(PlayUrl {\n            url: url.to_string(),\n            quality: format!(\"{br}\"),\n            via: PlayVia::Official,\n            message: if is_trial {",
)

replace_once(
    "src-tauri/src/unblock/mod.rs",
    "        Ok(url) if config.enabled && track.privilege == TrackPrivilege::Trial => {",
    "        Ok(url)\n            if config.enabled\n                && (track.privilege == TrackPrivilege::Trial\n                    || url.message.as_deref() == Some(\"试听\")) =>\n        {",
)

replace_once(
    "src/App.tsx",
    "      setRecentSongs(pushRecentSong(track));\n\n      try {\n        const cached = urlCacheRef.current.get(track.id);",
    "\n      try {\n        const cached = urlCacheRef.current.get(track.id);\n        let resolvedTrack = track;",
)

replace_once(
    "src/App.tsx",
    "          setSnapshot(played);\n          setAudioUrl(url.url);\n          setDurationMs(played.current?.durationMs || track.durationMs || 0);\n        }\n        prefetchNextUrl(list, track.id);\n        return true;",
    "          setSnapshot(played);\n          setAudioUrl(url.url);\n          resolvedTrack = played.current ?? track;\n          setDurationMs(resolvedTrack.durationMs || 0);\n        }\n        setRecentSongs(pushRecentSong(resolvedTrack));\n        if (resolvedTrack.id !== track.id) {\n          setToast(`已跳过不可播放歌曲 · ${resolvedTrack.name}`);\n        }\n        prefetchNextUrl(list, resolvedTrack.id);\n        return true;",
)

replace_once(
    "src/App.tsx",
    "        const { snapshot: next, url } = await playTrack(track, list);\n        if (gen !== playGenRef.current) return;\n        setSnapshot(next);\n        const playUrl = cached || url.url;",
    "        const { snapshot: next, url } = await playTrack(track, list);\n        if (gen !== playGenRef.current) return;\n        const resolvedTrack = next.current ?? track;\n        setSnapshot(next);\n        const playUrl = cached || url.url;",
)

replace_once(
    "src/App.tsx",
    "        setDurationMs(track.durationMs || 0);\n        setQueue(list.length ? list : [track]);\n        queueRef.current = list.length ? list : [track];\n        setRecentSongs(pushRecentSong(track));\n        if (url.message) setToast(url.message);\n        else if (url.via === \"unblock\") setToast(`已解锁 · ${track.name}`);\n        await refreshQueue();\n        prefetchNextUrl(list.length ? list : [track], track.id);",
    "        setDurationMs(resolvedTrack.durationMs || 0);\n        setQueue(list.length ? list : [resolvedTrack]);\n        queueRef.current = list.length ? list : [resolvedTrack];\n        setRecentSongs(pushRecentSong(resolvedTrack));\n        if (resolvedTrack.id !== track.id) {\n          setToast(`已跳过不可播放歌曲 · ${resolvedTrack.name}`);\n        } else if (url.message) setToast(url.message);\n        else if (url.via === \"unblock\") setToast(`已解锁 · ${resolvedTrack.name}`);\n        await refreshQueue();\n        prefetchNextUrl(list.length ? list : [resolvedTrack], resolvedTrack.id);",
)

replace_once(
    "src/features/SettingsView.tsx",
    "              <p>官方音源优先；灰歌失败后通过自定义 resolver 高置信度匹配并缓存结果。</p>",
    "              <p>官方音源优先；失败后按 pyncmd → 酷狗 → 酷我 → 自定义 Resolver 回退，并缓存可信结果。</p>",
)

replace_once(
    "src/features/SettingsView.tsx",
    "              <p>未配置 resolver 时仍保留官方播放与失败处理。</p>",
    "              <p>默认已启用 pyncmd、酷狗和酷我，自定义 Resolver 作为最后可选回退。</p>",
)

Path("scripts/maintenance_gray_patch.py").unlink()
