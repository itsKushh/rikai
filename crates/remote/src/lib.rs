#![cfg(any(windows, test))]
//! In-process LAN service. No listener or capture until the owner enables it.
mod protocol;
pub use protocol::{Monitor, Rights};

mod transport;

#[cfg(all(windows, not(test)))]
mod platform;
#[cfg(test)]
#[path = "fixture.rs"]
mod platform;
mod video;

mod host;

pub use host::*;
#[cfg(test)]
mod tests;
