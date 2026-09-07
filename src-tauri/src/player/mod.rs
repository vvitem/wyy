use crate::models::{PlayVia, PlayerSnapshot, RepeatMode, Track};

#[derive(Debug, Default)]
pub struct PlayerState {
    pub queue: Vec<Track>,
    pub index: usize,
    pub playing: bool,
    pub position_ms: u64,
    pub shuffle: bool,
    pub repeat: RepeatMode,
    pub via: Option<PlayVia>,
}

impl PlayerState {
    pub fn snapshot(&self) -> PlayerSnapshot {
        PlayerSnapshot {
            current: self.queue.get(self.index).cloned(),
            playing: self.playing,
            position_ms: self.position_ms,
            shuffle: self.shuffle,
            repeat: self.repeat,
            queue_len: self.queue.len(),
            via: self.via.clone(),
        }
    }

    pub fn play_track(&mut self, track: Track, queue: Vec<Track>, via: Option<PlayVia>) {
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
        self.position_ms = 0;
        self.via = via;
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
            RepeatMode::One => {}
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
        self.position_ms = 0;
        self.playing = true;
        self.via = None;
    }

    /// Replace the queue while keeping the currently playing track (by id).
    /// Used to append FM batches without restarting playback.
    pub fn set_queue_keep_current(&mut self, queue: Vec<Track>) {
        if queue.is_empty() {
            return;
        }
        let current_id = self.queue.get(self.index).map(|t| t.id.clone());
        self.queue = queue;
        if let Some(id) = current_id {
            if let Some(i) = self.queue.iter().position(|t| t.id == id) {
                self.index = i;
                return;
            }
        }
        self.index = self.index.min(self.queue.len().saturating_sub(1));
    }

    pub fn previous(&mut self) {
        if self.queue.is_empty() {
            return;
        }
        if self.position_ms > 3_000 {
            self.position_ms = 0;
            return;
        }
        self.index = if self.index == 0 {
            self.queue.len() - 1
        } else {
            self.index - 1
        };
        self.position_ms = 0;
        self.playing = true;
        self.via = None;
    }

    pub fn jump(&mut self, index: usize) {
        if index >= self.queue.len() {
            return;
        }
        self.index = index;
        self.position_ms = 0;
        self.playing = true;
        self.via = None;
    }

    pub fn cycle_repeat(&mut self) {
        self.repeat = match self.repeat {
            RepeatMode::Off => RepeatMode::All,
            RepeatMode::All => RepeatMode::One,
            RepeatMode::One => RepeatMode::Off,
        };
    }
}
