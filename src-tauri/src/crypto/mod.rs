//! NetEase weapi / eapi crypto (independent port of the public protocol).

mod eapi;
mod weapi;

pub use eapi::eapi_encrypt;
pub use weapi::weapi_encrypt;
