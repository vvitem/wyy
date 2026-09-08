//! Sync cookies via reqwest's Jar (headers alone often omit Set-Cookie).

use crate::api::CookieBag;
use reqwest::cookie::{CookieStore, Jar};
use reqwest::Url;
use std::sync::Arc;

pub fn new_jar() -> Arc<Jar> {
    Arc::new(Jar::default())
}

/// Pull cookies for music.163.com / interface.music.163.com into our map.
/// Returns true when the bag changed.
pub fn sync_jar_into_bag(jar: &Jar, bag: &mut CookieBag) -> bool {
    let mut dirty = false;
    for host in [
        "https://music.163.com/",
        "https://interface.music.163.com/",
    ] {
        let Ok(url) = Url::parse(host) else {
            continue;
        };
        if let Some(header) = jar.cookies(&url) {
            if let Ok(s) = header.to_str() {
                for part in s.split(';') {
                    let part = part.trim();
                    if part.is_empty() {
                        continue;
                    }
                    dirty |= bag.merge_set_cookie_line(part);
                }
            }
        }
    }
    dirty
}

/// Seed the jar from a persisted bag (app restart).
pub fn seed_jar_from_bag(jar: &Jar, bag: &CookieBag) {
    let Ok(url) = Url::parse("https://music.163.com/") else {
        return;
    };
    for (k, v) in &bag.cookies {
        if v.is_empty() {
            continue;
        }
        let line = format!("{k}={v}; Domain=.music.163.com; Path=/");
        jar.add_cookie_str(&line, &url);
    }
}
