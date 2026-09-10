//! Gray-track / unavailable-track fallback pipeline.
//!
//! The runtime is split into a provider engine, strict metadata matcher and
//! transport validator so source availability can evolve without coupling it to
//! playback state.

mod engine;
mod matcher;
mod providers;
mod validator;

pub use engine::*;
