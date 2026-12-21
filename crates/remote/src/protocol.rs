use anyhow::{Result, bail, ensure};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

pub const MAX_LINE: usize = 8192;
#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
pub struct Rights {
    pub view: bool,
    pub mouse: bool,
    pub keyboard: bool,
    pub media: bool,
}
impl Default for Rights {
    fn default() -> Self {
        Self {
            view: true,
            mouse: true,
            keyboard: true,
            media: true,
        }
    }
}
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Monitor {
    pub id: String,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub dpi: u32,
    pub hz: u32,
    pub rotation: u32,
    pub primary: bool,
}
impl Monitor {
    pub fn point(&self, u: f64, v: f64) -> Result<(i32, i32)> {
        ensure!(
            (0.0..=1.0).contains(&u)
                && (0.0..=1.0).contains(&v)
                && self.width > 0
                && self.height > 0
        );
        Ok((
            self.x + ((self.width - 1) as f64 * u).round() as i32,
            self.y + ((self.height - 1) as f64 * v).round() as i32,
        ))
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Hello {
    pub version: u8,
    pub codec: String,
    pub platform: String,
    pub name: String,
    pub secret: String,
}
pub(crate) fn valid_name(name: &str) -> bool {
    (1..=40).contains(&name.trim().chars().count())
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || " ._()-’'".contains(c))
}
impl Hello {
    pub fn validate(&self) -> Result<()> {
        ensure!(
            self.version == 1
                && self.codec == "jpeg"
                && matches!(self.platform.as_str(), "Android" | "iOS")
                && valid_name(&self.name)
        );
        ensure!(
            matches!(self.secret.len(), 12 | 64)
                && self.secret.bytes().all(|c| c.is_ascii_hexdigit())
        );
        Ok(())
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Packet {
    pub sid: String,
    pub seq: u64,
    pub command: Command,
}
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Command {
    Move { dx: i16, dy: i16 },
    Point { id: String, u: f64, v: f64 },
    Button { button: u8, down: bool },
    Wheel { x: i16, y: i16 },
    Text { text: String },
    Key { key: u16, down: bool },
    Media { key: u16 },
    Volume { level: u8 },
    Watch { ids: Vec<String>, width: u16 },
    Ready {},
    Ping {},
    Pong { nonce: u64 },
    Release {},
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Switch {
    Mouse(u8),
    Key(u16),
}
pub(crate) trait Input {
    fn switch(&mut self, button: Switch, down: bool) -> Result<()>;
    fn motion(&mut self, x: i32, y: i32, absolute: bool) -> Result<()>;
    fn wheel(&mut self, x: i16, y: i16) -> Result<()>;
    fn text(&mut self, value: &str) -> Result<()>;
    fn volume(&mut self, level: u8) -> Result<()>;
}
pub(crate) struct Controller<T: Input> {
    pub sink: T,
    held: BTreeSet<Switch>,
    pub seq: u64,
    pub sid: String,
}
impl<T: Input> Drop for Controller<T> {
    fn drop(&mut self) {
        self.release();
    }
}
impl<T: Input> Controller<T> {
    pub fn new(sink: T, sid: String) -> Self {
        Self {
            sink,
            held: BTreeSet::new(),
            seq: 0,
            sid,
        }
    }
    pub fn release(&mut self) {
        for button in std::mem::take(&mut self.held) {
            let _ = self.sink.switch(button, false);
        }
    }
    fn press(&mut self, button: Switch, down: bool) -> Result<()> {
        if down {
            ensure!(self.held.len() < 16 || self.held.contains(&button));
            self.held.insert(button);
        } else if !self.held.contains(&button) {
            return Ok(());
        }
        self.sink.switch(button, down)?;
        if !down {
            self.held.remove(&button);
        }
        Ok(())
    }
    pub fn accept(
        &mut self,
        packet: Packet,
        r: Rights,
        screens: &[Monitor],
    ) -> Result<Option<Command>> {
        ensure!(packet.sid == self.sid && packet.seq == self.seq + 1);
        self.seq = packet.seq;
        match packet.command {
            Command::Move { dx, dy } if r.mouse => self.sink.motion(dx.into(), dy.into(), false)?,
            Command::Point { id, u, v } if r.mouse && r.view => {
                let Some(screen) = screens.iter().find(|m| m.id == id) else {
                    bail!("monitor")
                };
                let (x, y) = screen.point(u, v)?;
                self.sink.motion(x, y, true)?;
            }
            Command::Button { button, down } if r.mouse && button < 5 => {
                self.press(Switch::Mouse(button), down)?
            }
            Command::Wheel { x, y }
                if r.mouse && x.unsigned_abs() <= 2400 && y.unsigned_abs() <= 2400 =>
            {
                self.sink.wheel(x, y)?
            }
            Command::Text { text } if r.keyboard && text.len() <= 2048 && !text.contains('\0') => {
                self.sink.text(&text)?
            }
            Command::Key { key, down }
                if r.keyboard
                    && matches!(key,8|9|13|16..=18|27|32..=40|45|46|48..=57|65..=91|112..=123) =>
            {
                self.press(Switch::Key(key), down)?
            }
            Command::Media { key } if r.media && matches!(key, 173..=179) => {
                self.press(Switch::Key(key), true)?;
                self.press(Switch::Key(key), false)?;
            }
            Command::Volume { level } if r.media && level <= 100 => self.sink.volume(level)?,
            Command::Release {} => self.release(),
            c @ (Command::Watch { .. }
            | Command::Ready {}
            | Command::Ping {}
            | Command::Pong { .. }) => return Ok(Some(c)),
            _ => bail!("denied"),
        }
        Ok(None)
    }
}
