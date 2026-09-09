use crate::models::{PlayVia, PlayerSnapshot, RepeatMode, Track};
use rand::seq::SliceRandom;

#[derive(Debug, Default)]
pub struct PlayerState {
    pub queue: Vec<Track>,
    pub index: usize,
    pub playing: bool,
    pub shuffle: bool,
    pub repeat: RepeatMode,
    pub via: Option<PlayVia>,
    /// Remaining indices to play while shuffle is on (excludes current).
    shuffle_bag: Vec<usize>,
    /// Played indices for previous() while shuffle is on.
    shuffle_history: Vec<usize>,
}

impl PlayerState {
    pub fn snapshot(&self) -> PlayerSnapshot {
        PlayerSnapshot {
            current: self.queue.get(self.index).cloned(),
            playing: self.playing,
            // Playback time belongs to the singleton HTMLAudioElement in the frontend.
            // Keep this compatibility field until PlayerSnapshot is versioned/trimmed.
            position_ms: 0,
            shuffle: self.shuffle,
            repeat: self.repeat,
            queue_len: self.queue.len(),
            via: self.via.clone(),
        }
    }

    fn rebuild_shuffle_bag(&mut self) {
        self.shuffle_bag.clear();
        if !self.shuffle || self.queue.len() <= 1 {
            return;
        }
        self.shuffle_bag = (0..self.queue.len()).filter(|&i| i != self.index).collect();
        self.shuffle_bag.shuffle(&mut rand::thread_rng());
    }

    pub fn set_shuffle(&mut self, shuffle: bool) {
        self.shuffle = shuffle;
        if shuffle {
            self.rebuild_shuffle_bag();
        } else {
            self.shuffle_bag.clear();
            self.shuffle_history.clear();
        }
    }

    pub fn play_track(&mut self, track: Track, queue: Vec<Track>, via: Option<PlayVia>) {
        let prev_id = self.queue.get(self.index).map(|t| t.id.clone());
        if queue.is_empty() {
            self.queue = vec![track.clone()];
            self.index = 0;
        } else {
            self.queue = queue;
            self.index = self
                .queue
                .iter()
                .position(|t| t.id == track.id)
                .unwrap_or(0);
        }
        self.playing = true;
        self.via = via;

        // Reloading the already-selected track (e.g. resolve URL after next)
        // must keep the shuffle bag/history intact.
        if prev_id.as_ref() != Some(&track.id) {
            self.shuffle_history.clear();
            self.rebuild_shuffle_bag();
        }
    }

    pub fn toggle(&mut self) {
        if self.queue.is_empty() {
            return;
        }
        self.playing = !self.playing;
    }

    pub fn next(&mut self) {
        if self.queue.is_empty() {
            return;
        }

        match self.repeat {
            RepeatMode::One => {
                // Restart current track; ignore shuffle.
            }
            _ if self.shuffle => {
                if self.queue.len() == 1 {
                    // Only one track — restart it.
                } else {
                    if self.shuffle_bag.is_empty() {
                        if matches!(self.repeat, RepeatMode::Off) {
                            // One full shuffle cycle finished.
                            self.playing = false;
                            return;
                        }
                        self.rebuild_shuffle_bag();
                    }
                    if let Some(next_idx) = self.shuffle_bag.pop() {
                        self.shuffle_history.push(self.index);
                        self.index = next_idx;
                    }
                }
            }
            RepeatMode::All => {
                self.index = (self.index + 1) % self.queue.len();
            }
            RepeatMode::Off => {
                if self.index + 1 < self.queue.len() {
                    self.index += 1;
                } else {
                    self.playing = false;
                    return;
                }
            }
        }
        self.playing = true;
        self.via = None;
    }

    /// Replace the queue while keeping the currently playing track (by id).
    /// Used to append FM batches without restarting playback.
    ///
    /// If the current track is absent from `queue`, it is prepended so the first
    /// `next()` advances into the new list instead of restarting / skipping oddly.
    pub fn set_queue_keep_current(&mut self, queue: Vec<Track>) {
        if queue.is_empty() {
            return;
        }
        let current = self.queue.get(self.index).cloned();
        if let Some(cur) = current {
            if let Some(i) = queue.iter().position(|t| t.id == cur.id) {
                self.queue = queue;
                self.index = i;
            } else {
                let mut q = Vec::with_capacity(queue.len() + 1);
                q.push(cur);
                q.extend(queue);
                self.queue = q;
                self.index = 0;
            }
        } else {
            self.queue = queue;
            self.index = 0;
        }
        // Queue membership changed — rebuild remaining shuffle picks.
        self.rebuild_shuffle_bag();
    }

    pub fn previous(&mut self) {
        if self.queue.is_empty() {
            return;
        }
        // The frontend owns playback position and decides whether “previous” means
        // restart-current (>3s) or navigate to the previous queue item.
        if self.shuffle {
            if let Some(prev) = self.shuffle_history.pop() {
                self.shuffle_bag.push(self.index);
                self.index = prev;
            } else if self.queue.len() > 1 {
                // No history yet — pick any other track at random.
                let mut candidates: Vec<usize> =
                    (0..self.queue.len()).filter(|&i| i != self.index).collect();
                candidates.shuffle(&mut rand::thread_rng());
                if let Some(i) = candidates.pop() {
                    self.shuffle_bag.push(self.index);
                    self.index = i;
                }
            }
        } else {
            self.index = if self.index == 0 {
                self.queue.len() - 1
            } else {
                self.index - 1
            };
        }
        self.playing = true;
        self.via = None;
    }

    pub fn jump(&mut self, index: usize) {
        if index >= self.queue.len() {
            return;
        }
        if index != self.index {
            self.shuffle_history.clear();
        }
        self.index = index;
        self.playing = true;
        self.via = None;
        self.rebuild_shuffle_bag();
    }

    pub fn cycle_repeat(&mut self) {
        self.repeat = match self.repeat {
            RepeatMode::Off => RepeatMode::All,
            RepeatMode::All => RepeatMode::One,
            RepeatMode::One => RepeatMode::Off,
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::PlayVia;

    fn track(id: &str) -> Track {
        Track {
            id: id.into(),
            name: id.into(),
            artists: vec![],
            album: String::new(),
            cover_url: String::new(),
            duration_ms: 1_000,
            privilege: crate::models::TrackPrivilege::Playable,
            source_hint: None,
        }
    }

    #[test]
    fn shuffle_next_leaves_current_track() {
        let tracks: Vec<Track> = (0..8).map(|i| track(&i.to_string())).collect();
        let mut p = PlayerState::default();
        p.play_track(tracks[0].clone(), tracks, Some(PlayVia::Official));
        p.set_shuffle(true);

        let start = p.index;
        let mut seen = std::collections::HashSet::new();
        seen.insert(start);

        for _ in 0..7 {
            p.next();
            assert_ne!(p.index, start, "first hop must leave start track");
            assert!(
                seen.insert(p.index),
                "shuffle must not repeat within a cycle"
            );
            assert!(p.playing);
        }
    }

    #[test]
    fn shuffle_off_after_full_cycle_stops() {
        let tracks: Vec<Track> = (0..3).map(|i| track(&i.to_string())).collect();
        let mut p = PlayerState::default();
        p.play_track(tracks[0].clone(), tracks, None);
        p.set_shuffle(true);
        p.repeat = RepeatMode::Off;

        p.next();
        p.next();
        // Third next exhausts the bag under Repeat::Off
        p.next();
        assert!(!p.playing);
    }

    #[test]
    fn play_track_same_id_keeps_shuffle_bag() {
        let tracks: Vec<Track> = (0..5).map(|i| track(&i.to_string())).collect();
        let mut p = PlayerState::default();
        p.play_track(tracks[0].clone(), tracks.clone(), None);
        p.set_shuffle(true);
        p.next();
        let after_next = p.index;
        let bag_len = p.shuffle_bag.len();

        // Frontend reloads URL via play_track for the already-selected track.
        p.play_track(tracks[after_next].clone(), tracks, Some(PlayVia::Official));
        assert_eq!(p.index, after_next);
        assert_eq!(p.shuffle_bag.len(), bag_len);
    }

    #[test]
    fn set_queue_keep_current_prepends_missing_track() {
        let playlist: Vec<Track> = (0..5).map(|i| track(&format!("p{i}"))).collect();
        let fm: Vec<Track> = (0..3).map(|i| track(&format!("f{i}"))).collect();
        let mut p = PlayerState::default();
        p.play_track(playlist[2].clone(), playlist, None);
        assert_eq!(p.queue[p.index].id, "p2");

        p.set_queue_keep_current(fm);
        assert_eq!(p.queue[0].id, "p2");
        assert_eq!(p.index, 0);
        assert_eq!(p.queue.len(), 4);
        assert_eq!(p.queue[1].id, "f0");

        p.next();
        assert_eq!(p.queue[p.index].id, "f0");
        p.next();
        assert_eq!(p.queue[p.index].id, "f1");
    }

    #[test]
    fn set_queue_keep_current_finds_existing_track() {
        let tracks: Vec<Track> = (0..3).map(|i| track(&i.to_string())).collect();
        let mut p = PlayerState::default();
        p.play_track(tracks[1].clone(), tracks.clone(), None);
        let extended = vec![track("0"), track("1"), track("2"), track("3")];
        p.set_queue_keep_current(extended);
        assert_eq!(p.index, 1);
        assert_eq!(p.queue[p.index].id, "1");
        assert_eq!(p.queue.len(), 4);
    }

    #[test]
    fn snapshot_does_not_claim_backend_playback_progress() {
        let tracks = vec![track("0")];
        let mut p = PlayerState::default();
        p.play_track(tracks[0].clone(), tracks, None);

        assert_eq!(p.snapshot().position_ms, 0);
    }
}
