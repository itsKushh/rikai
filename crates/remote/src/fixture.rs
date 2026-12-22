//! Test-only adapters. No desktop, key injection, permanent secrets or system shortcuts.
use crate::protocol::*;
use anyhow::Result;
pub fn protect(bytes: &[u8], _: bool) -> Result<Vec<u8>> {
    Ok(bytes.to_vec())
}
pub fn unlocked() -> bool {
    true
}
pub fn monitors() -> Vec<Monitor> {
    vec![]
}
pub fn capture(m: &Monitor, _: u16, _: u8) -> Result<Vec<u8>> {
    if m.id == "large" {
        return Ok(vec![42; 2_700_000]);
    }
    Ok(vec![1, 2, 3])
}
pub struct Hotkey;
impl Hotkey {
    pub fn register(_: u32) -> Result<Self> {
        Ok(Self)
    }
    pub fn pressed() -> bool {
        false
    }
}
pub struct Native;
impl Input for Native {
    fn switch(&mut self, _: Switch, _: bool) -> Result<()> {
        Ok(())
    }
    fn text(&mut self, _: &str) -> Result<()> {
        Ok(())
    }
    fn wheel(&mut self, _: i16, _: i16) -> Result<()> {
        Ok(())
    }
    fn volume(&mut self, _: u8) -> Result<()> {
        Ok(())
    }
    fn motion(&mut self, _: i32, _: i32, _: bool) -> Result<()> {
        Ok(())
    }
}
