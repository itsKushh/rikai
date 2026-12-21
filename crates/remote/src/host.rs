use crate::{platform, protocol::*, transport};
use anyhow::{Context, Result, ensure};
use ring::{
    digest,
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use std::{
    net::{Ipv4Addr, TcpListener},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub(crate) fn random() -> String {
    let mut buf = [0; 32];
    SystemRandom::new().fill(&mut buf).expect("OS RNG");
    hex(&buf)
}
pub(crate) fn hash(bytes: &[u8]) -> String {
    hex(digest::digest(&digest::SHA256, bytes).as_ref())
}
pub(crate) fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub rights: Rights,
    pub last: u64,
    pub(crate) verifier: String,
}
#[derive(Serialize, Deserialize, Clone)]
pub(crate) struct Vault {
    pub cert: Vec<u8>,
    pub key: Vec<u8>,
    pub devices: Vec<Device>,
}
impl Vault {
    pub fn generate() -> Result<Self> {
        let pair = rcgen::generate_simple_self_signed(vec!["rikai.local".into()])?;
        Ok(Self {
            cert: pair.cert.der().to_vec(),
            key: pair.signing_key.serialize_der(),
            devices: vec![],
        })
    }
    fn load(path: &Path) -> Result<Self> {
        if path.try_exists()? {
            Ok(serde_json::from_slice(&platform::protect(
                &std::fs::read(path)?,
                false,
            )?)?)
        } else {
            let v = Self::generate()?;
            v.save(path)?;
            Ok(v)
        }
    }
    pub fn save(&self, path: &Path) -> Result<()> {
        let bytes = platform::protect(&serde_json::to_vec(self)?, true)?;
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, bytes)?;
        std::fs::rename(tmp, path)?;
        Ok(())
    }
}
#[derive(Clone, Copy, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub profile: usize,
    pub width: u16,
    pub fps: u16,
    pub mbps: u16,
    pub hotkey: u32,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            profile: 0,
            width: 1280,
            fps: 24,
            mbps: 10,
            hotkey: 122,
        }
    }
}
impl Settings {
    pub(crate) fn limits(self) -> (u16, u16, u16, u8) {
        match self.profile {
            1 => (720, 10, 3, 52),
            2 => (1280, 24, 12, 70),
            3 => (1920, 30, 30, 87),
            4 => (960, 60, 20, 60),
            5 => (
                self.width.clamp(320, 2560),
                self.fps.clamp(1, 60),
                self.mbps.clamp(1, 60),
                76,
            ),
            _ => (1600, 30, 16, 75),
        }
    }
}
#[derive(Clone)]
pub struct Invitation {
    pub code: String,
    pub expires: Instant,
    pub payload: String,
}
impl Invitation {
    pub fn qr(&self) -> Result<Vec<u8>> {
        let qr = qrcode::QrCode::new(self.payload.as_bytes())?;
        let n = qr.width() + 8;
        let mut pixels = vec![255u8; n * n];
        for y in 4..n - 4 {
            for x in 4..n - 4 {
                if qr[(x - 4, y - 4)] == qrcode::Color::Dark {
                    pixels[y * n + x] = 0
                }
            }
        }
        // Render whole modules at a useful pixel size before GPUI texture filtering.
        let side = n * 6;
        let scaled: Vec<_> = (0..side * side)
            .map(|i| pixels[(i / side / 6) * n + i % side / 6])
            .collect();
        let mut bytes = vec![];
        let mut encoder = png::Encoder::new(&mut bytes, side as u32, side as u32);
        encoder.set_color(png::ColorType::Grayscale);
        encoder.write_header()?.write_image_data(&scaled)?;
        Ok(bytes)
    }
}
#[derive(Clone)]
pub struct Request {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub expires: Instant,
    pub(crate) decision: Option<Option<Rights>>,
}
#[derive(Clone, Default)]
pub struct Status {
    pub running: bool,
    pub active: Option<String>,
    pub pending: Option<Request>,
    pub invite: Option<Invitation>,
    pub latency: Option<u128>,
    pub monitors: Vec<Monitor>,
    pub allowed: Vec<String>,
    pub devices: Vec<Device>,
    pub error: Option<&'static str>,
    pub previews: std::collections::HashMap<String, Arc<Vec<u8>>>,
}
pub(crate) struct State {
    pub vault: Vault,
    pub path: PathBuf,
    pub status: Status,
    pub settings: Settings,
    pub epoch: u64,
    pub blocked: Vec<String>,
    pub socket: Option<std::net::TcpStream>,
}
pub(crate) type Shared = Arc<Mutex<State>>;
impl State {
    pub fn disconnect(&mut self) {
        if let Some(socket) = self.socket.take() {
            let _ = socket.shutdown(std::net::Shutdown::Both);
        }
        self.epoch += 1;
        self.status.active = None;
        self.status.pending = None;
        self.status.previews.clear();
        self.status.latency = None;
    }
    pub fn stop(&mut self) {
        self.disconnect();
        self.status.running = false;
        self.status.invite = None;
    }
    pub fn expire(&mut self) {
        let time = Instant::now();
        if self
            .status
            .invite
            .as_ref()
            .is_some_and(|p| time >= p.expires)
        {
            self.status.invite = None
        }
        if self
            .status
            .pending
            .as_ref()
            .is_some_and(|p| time >= p.expires)
        {
            self.status.pending = None
        }
    }
    pub fn save(&mut self, devices: Vec<Device>) -> Result<()> {
        let mut next = self.vault.clone();
        next.devices = devices;
        next.save(&self.path)
            .context("Enregistrement sécurisé impossible")?;
        self.status.devices = next.devices.clone();
        self.vault = next;
        Ok(())
    }
}
pub struct Service {
    pub(crate) state: Shared,
    pub addr: Ipv4Addr,
    pub fingerprint: String,
    pub(crate) thread: Option<thread::JoinHandle<()>>,
}
pub fn addresses() -> Vec<Ipv4Addr> {
    if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.ip() {
            std::net::IpAddr::V4(ip) if ip.is_private() => Some(ip),
            _ => None,
        })
        .collect()
}
pub const PORT: u16 = 43827;
impl Service {
    pub fn start(
        root: &Path,
        addr: Ipv4Addr,
        settings: Settings,
        displays: Option<&[String]>,
    ) -> Result<Self> {
        ensure!(
            addr.is_private() && addresses().contains(&addr),
            "Réseau local indisponible"
        );
        let path = root.join("remote.dpapi");
        let vault = Vault::load(&path)
            .map_err(|_| anyhow::anyhow!("Enregistrement sécurisé impossible"))?;
        let fingerprint = hash(&vault.cert);
        let tls = transport::tls(&vault)?;
        let listener = TcpListener::bind((addr, PORT)).context("Port de contrôle indisponible")?;
        listener.set_nonblocking(true)?;
        let monitors = platform::monitors();
        let allowed = monitors
            .iter()
            .filter(|m| displays.map_or(m.primary, |saved| saved.contains(&m.id)))
            .map(|m| m.id.clone())
            .collect();
        let status = Status {
            running: true,
            monitors,
            allowed,
            devices: vault.devices.clone(),
            ..Status::default()
        };
        let state = Arc::new(Mutex::new(State {
            status,
            vault,
            path,
            settings,
            epoch: 0,
            blocked: vec![],
            socket: None,
        }));
        let worker = state.clone();
        let pin = fingerprint.clone();
        let thread = thread::Builder::new()
            .name("rikai-lan".into())
            .spawn(move || transport::listen(listener, worker, tls, pin))?;
        let service = Self {
            state,
            addr,
            fingerprint,
            thread: Some(thread),
        };
        service.renew();
        Ok(service)
    }
    pub fn status(&self) -> Status {
        self.state.lock().unwrap().status.clone()
    }
    pub fn configure(&self, settings: Settings) {
        self.state.lock().unwrap().settings = settings
    }
    pub fn renew(&self) {
        let mut state = self.state.lock().unwrap();
        if state.status.active.is_some() || !state.status.running {
            return;
        }
        state.status.pending = None;
        let code = random()[..12].to_owned();
        let payload = format!("rikai1|{}|{}|{}", self.addr, self.fingerprint, code);
        state.status.invite = Some(Invitation {
            code,
            payload,
            expires: Instant::now() + Duration::from_secs(90),
        });
    }
    pub fn decide(&self, id: &str, grant: Option<Rights>) {
        let mut state = self.state.lock().unwrap();
        if let Some(req) = &mut state.status.pending
            && req.id == id
            && req.decision.is_none()
        {
            req.decision = Some(grant)
        }
    }
    pub fn interrupt(&self) {
        let mut state = self.state.lock().unwrap();
        if let Some(id) = state.status.active.clone() {
            state.blocked.push(id)
        }
        state.disconnect()
    }
    pub fn unblock(&self, id: &str) {
        self.state.lock().unwrap().blocked.retain(|v| v != id)
    }
    pub fn is_blocked(&self, id: &str) -> bool {
        self.state.lock().unwrap().blocked.iter().any(|v| v == id)
    }
    pub fn allow(&self, id: &str, allowed: bool) {
        let mut state = self.state.lock().unwrap();
        if state.status.active.is_some() {
            return;
        }
        state.status.allowed.retain(|v| v != id);
        if allowed {
            state.status.allowed.push(id.to_owned())
        }
    }
    pub fn update(&self, id: &str, name: Option<&str>, rights: Option<Rights>) -> Result<()> {
        let mut state = self.state.lock().unwrap();
        let mut devices = state.vault.devices.clone();
        if let Some(r) = rights {
            ensure!(state.status.active.is_none(), "Interrompez la session");
            let device = devices
                .iter_mut()
                .find(|d| d.id == id)
                .context("Appareil inconnu")?;
            if let Some(name) = name {
                ensure!(valid_name(name), "Nom invalide");
                device.name = name.trim().into()
            }
            device.rights = r;
        } else {
            if state.status.active.as_deref() == Some(id) {
                state.disconnect()
            }
            state.blocked.retain(|v| v != id);
            devices.retain(|d| d.id != id);
        }
        if let Err(error) = state.save(devices) {
            state.stop();
            return Err(error);
        }
        Ok(())
    }
}
impl Drop for Service {
    fn drop(&mut self) {
        self.state.lock().unwrap().stop();
        if let Some(handle) = self.thread.take() {
            let _ = handle.join();
        }
    }
}
