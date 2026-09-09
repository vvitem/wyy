//! Tauri command boundary, grouped by product domain.

mod auth;
mod discovery;
mod library;
mod player;
mod playlist;

pub use auth::*;
pub use discovery::*;
pub use library::*;
pub use player::*;
pub use playlist::*;
