//! Gray-track / unavailable-track fallback pipeline.
//!
//! The runtime is split into provider adapters, strict metadata matching,
//! transport validation and credential handling so source availability can evolve
//! independently from playback state.

mod bilivideo;
mod credentials;
mod direct;
mod engine;
mod matcher;
mod media_duration;
mod providers;
mod qq;
mod validator;
mod ytdlp;

pub use credentials::{clear_qq_cookie, qq_credential_status, set_qq_cookie, QqCredentialStatus};
pub use engine::*;
