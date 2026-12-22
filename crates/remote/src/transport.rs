use crate::{host::*, platform, protocol::*};
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, prelude::BASE64_STANDARD};
use rustls::{ServerConfig, ServerConnection, StreamOwned, pki_types::PrivatePkcs8KeyDer};
use serde_json::{Value, json};
use std::{
    io::{ErrorKind, Read, Write},
    net::{TcpListener, TcpStream},
    sync::Arc,
    thread,
    time::{Duration, Instant},
};
type Wire = StreamOwned<ServerConnection, TcpStream>;
const SESSION_TIMEOUT: Duration = Duration::from_secs(7);

pub(crate) fn tls(vault: &Vault) -> Result<Arc<ServerConfig>> {
    Ok(Arc::new(
        ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_protocol_versions(&[&rustls::version::TLS13])?
            .with_no_client_auth()
            .with_single_cert(
                vec![vault.cert.clone().into()],
                PrivatePkcs8KeyDer::from(vault.key.clone()).into(),
            )?,
    ))
}
fn advertise(addr: std::net::IpAddr, pin: &str) -> Result<mdns_sd::ServiceDaemon> {
    use mdns_sd::*;
    let name = format!("Rikai-{}", &pin[..12]);
    let info = ServiceInfo::new(
        "_rikai._tcp.local.",
        &name,
        &format!("{name}.local."),
        addr,
        PORT,
        None,
    )?;
    let mdns = ServiceDaemon::new()?;
    mdns.disable_interface(IfKind::All)?;
    mdns.enable_interface(IfKind::Addr(addr))?;
    mdns.register(info)?;
    Ok(mdns)
}
pub(crate) fn listen(
    listener: TcpListener,
    shared: Shared,
    config: Arc<ServerConfig>,
    pin: String,
) {
    let hotkey = shared.lock().unwrap().settings.hotkey;
    let Ok(_guard) = platform::Hotkey::register(hotkey) else {
        let mut s = shared.lock().unwrap();
        s.stop();
        s.status.error = Some("Raccourci indisponible");
        return;
    };
    let mdns = listener
        .local_addr()
        .ok()
        .and_then(|a| advertise(a.ip(), &pin).ok());
    let mut worker: Option<thread::JoinHandle<()>> = None;
    let mut last = Instant::now();
    let mut attempts = std::collections::VecDeque::new();
    loop {
        {
            let mut s = shared.lock().unwrap();
            if platform::Hotkey::pressed() {
                s.stop()
            }
            if !s.status.running {
                break;
            }
            s.expire();
            if last.elapsed() >= Duration::from_secs(1) {
                last = Instant::now();
                let displays = platform::monitors();
                if displays != s.status.monitors {
                    s.disconnect();
                    s.status.monitors = displays;
                    s.status.allowed.clear();
                    s.status.error = Some("Configuration des écrans modifiée");
                }
                if !platform::unlocked() {
                    s.stop();
                    s.status.error = Some("Session Windows verrouillée");
                    break;
                }
            }
        }
        if let Ok((socket, peer)) = listener.accept()
            && let std::net::IpAddr::V4(ip) = peer.ip()
            && ip.is_private()
            && worker.as_ref().is_none_or(|w| w.is_finished())
        {
            attempts.retain(|t: &Instant| t.elapsed() < Duration::from_secs(30));
            if attempts.len() < 10 {
                attempts.push_back(Instant::now());
                let Ok(shutdown) = socket.try_clone() else {
                    continue;
                };
                shared.lock().unwrap().socket = Some(shutdown);
                let shared = shared.clone();
                let config = config.clone();
                worker = Some(thread::spawn(move || {
                    let _ = run(socket, config, &shared);
                    let mut s = shared.lock().unwrap();
                    s.disconnect();
                }));
            }
        }
        thread::sleep(Duration::from_millis(15));
    }
    drop(listener);
    if let Some(mdns) = mdns {
        let _ = mdns.shutdown();
    }
    if let Some(w) = worker {
        let _ = w.join();
    }
}

#[derive(Default)]
pub(crate) struct Lines(Vec<u8>);
impl Lines {
    pub fn read(&mut self, stream: &mut impl Read) -> Result<Option<Vec<u8>>> {
        if !self.0.contains(&b'\n') {
            let mut buf = [0; 4096];
            match stream.read(&mut buf) {
                Ok(0) => bail!("EOF"),
                Ok(n) => self.0.extend_from_slice(&buf[..n]),
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                    return Ok(None);
                }
                Err(e) => return Err(e.into()),
            }
        }
        if let Some(i) = self.0.iter().position(|v| *v == b'\n') {
            ensure!(i > 0 && i <= MAX_LINE);
            return Ok(Some(self.0.drain(..=i).collect()));
        }
        ensure!(self.0.len() <= MAX_LINE);
        Ok(None)
    }
}
fn send(wire: &mut Wire, value: Value) -> Result<()> {
    let mut line = serde_json::to_vec(&value)?;
    line.push(b'\n');
    wire.write_all(&line)?;
    wire.flush()?;
    Ok(())
}
// Once paired, keep reading control packets even when a large frame fills the
// socket. rustls retains the unsent part of each record across WouldBlock.
fn enqueue(wire: &mut Wire, value: Value) -> Result<()> {
    let mut line = serde_json::to_vec(&value)?;
    line.push(b'\n');
    wire.conn.writer().write_all(&line)?;
    Ok(())
}

fn receive(wire: &mut Wire, lines: &mut Lines) -> Result<Option<Vec<u8>>> {
    if wire.conn.wants_read() {
        match wire.conn.read_tls(&mut wire.sock) {
            Ok(0) => bail!("EOF"),
            Ok(_) => {
                wire.conn.process_new_packets()?;
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => (),
            Err(e) => return Err(e.into()),
        }
    }
    lines.read(&mut wire.conn.reader())
}

fn drain(wire: &mut Wire, blocked: &mut Option<Instant>) -> Result<()> {
    while wire.conn.wants_write() {
        match wire.conn.write_tls(&mut wire.sock) {
            Ok(0) => bail!("EOF"),
            Ok(_) => *blocked = None,
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                let since = blocked.get_or_insert_with(Instant::now);
                ensure!(since.elapsed() < SESSION_TIMEOUT, "send stalled");
                break;
            }
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}
pub(crate) fn authenticate(shared: &Shared, h: Hello) -> Result<(Device, Option<String>, u64)> {
    h.validate()?;
    let request = random();
    {
        let mut s = shared.lock().unwrap();
        s.expire();
        ensure!(
            platform::unlocked()
                && s.status.running
                && s.status.active.is_none()
                && s.status.pending.is_none()
        );
        if h.secret.len() == 64 {
            let verifier = hash(h.secret.as_bytes());
            let mut devices = s.vault.devices.clone();
            let d = devices
                .iter_mut()
                .find(|d| d.verifier == verifier && !s.blocked.contains(&d.id))
                .context("unknown")?;
            d.last = now();
            let device = d.clone();
            s.save(devices)?;
            s.status.active = Some(device.id.clone());
            s.status.invite = None;
            return Ok((device, None, s.epoch));
        }
        ensure!(
            s.vault.devices.len() < 16
                && s.status
                    .invite
                    .as_ref()
                    .is_some_and(|p| hash(p.code.as_bytes()) == hash(h.secret.as_bytes()))
        );
        let invite = s.status.invite.take().unwrap();
        s.status.pending = Some(Request {
            id: request.clone(),
            name: h.name.clone(),
            platform: h.platform.clone(),
            expires: invite.expires.min(Instant::now() + Duration::from_secs(45)),
            decision: None,
        });
    }
    loop {
        thread::sleep(Duration::from_millis(40));
        let mut s = shared.lock().unwrap();
        s.expire();
        let req = s.status.pending.as_ref().context("expired")?;
        ensure!(req.id == request);
        let Some(accept) = req.decision else { continue };
        s.status.pending = None;
        let rights = accept.context("refused")?;
        ensure!(s.status.running && platform::unlocked());
        let token = random();
        let device = Device {
            id: random(),
            verifier: hash(token.as_bytes()),
            name: h.name,
            platform: h.platform,
            rights,
            last: now(),
        };
        let mut devices = s.vault.devices.clone();
        devices.push(device.clone());
        s.save(devices)?;
        s.status.active = Some(device.id.clone());
        return Ok((device, Some(token), s.epoch));
    }
}
pub(crate) fn run(socket: TcpStream, config: Arc<ServerConfig>, shared: &Shared) -> Result<()> {
    socket.set_nodelay(true)?;
    socket.set_read_timeout(Some(Duration::from_millis(200)))?;
    socket.set_write_timeout(Some(Duration::from_millis(650)))?;
    let mut wire = StreamOwned::new(ServerConnection::new(config)?, socket);
    let mut lines = Lines::default();
    let start = Instant::now();
    let hello = loop {
        ensure!(start.elapsed() < Duration::from_secs(5) && shared.lock().unwrap().status.running);
        if let Some(line) = lines.read(&mut wire)? {
            break serde_json::from_slice::<Hello>(&line)?;
        }
    };
    let Ok((device, token, epoch)) = authenticate(shared, hello) else {
        return send(&mut wire, json!({"event":"refused"}));
    };

    let rights = device.rights;
    let screens: Vec<_> = {
        let mut s = shared.lock().unwrap();
        s.status.error = None;
        s.status
            .monitors
            .iter()
            .filter(|m| rights.view && s.status.allowed.contains(&m.id))
            .cloned()
            .collect()
    };
    // Drop the input guard before joining the capture thread on any exit.
    let mut video = crate::video::Video::new();
    let mut input = Controller::new(platform::Native, random());
    send(
        &mut wire,
        json!({"event":"connected","version":1,"sid":input.sid,"token":token,"screens":screens,"rights":rights,"codec":"jpeg"}),
    )?;
    // A JPEG is capped at 2.8 MB, or 3.74 MB as Base64. Queue at most one
    // image plus bounded control traffic, never a backlog of video frames.
    wire.conn.set_buffer_limit(Some(4 * 1024 * 1024));
    wire.sock.set_nonblocking(true)?;
    let mut blocked = None;
    let mut watching = 0;
    let mut last = Instant::now();
    let mut budget = Instant::now();
    let mut count = 0;
    let mut ping = Instant::now();
    let mut nonce = 0;
    let mut waiting = false;
    loop {
        let settings = {
            let s = shared.lock().unwrap();
            ensure!(s.epoch == epoch && s.status.running);
            s.settings
        };
        ensure!(last.elapsed() < SESSION_TIMEOUT && platform::unlocked());
        let packet = receive(&mut wire, &mut lines)?;
        let idle = packet.is_none();
        if let Some(line) = packet {
            last = Instant::now();
            if budget.elapsed() >= Duration::from_secs(1) {
                count = 0;
                watching = 0;
                budget = last
            }
            count += 1;
            ensure!(count <= 600);
            let packet = serde_json::from_slice::<Packet>(&line)?;
            let cmd = {
                let s = shared.lock().unwrap();
                ensure!(s.epoch == epoch);
                input.accept(packet, rights, &screens)?
            };
            match cmd {
                Some(Command::Watch { ids, width }) => {
                    watching += 1;
                    ensure!(watching <= 12 && ids.len() <= 12 && (ids.is_empty() || rights.view));
                    ensure!(
                        ids.iter().collect::<std::collections::HashSet<_>>().len() == ids.len()
                    );
                    let selected = ids
                        .iter()
                        .map(|id| {
                            screens
                                .iter()
                                .find(|m| &m.id == id)
                                .cloned()
                                .context("monitor")
                        })
                        .collect::<Result<Vec<_>>>()?;
                    video.watch(selected, width);
                    shared
                        .lock()
                        .unwrap()
                        .status
                        .previews
                        .retain(|id, _| ids.contains(id));
                }
                Some(Command::Ready {}) => video.ready(),
                Some(Command::Ping {}) => enqueue(&mut wire, json!({"event":"pong"}))?,
                Some(Command::Pong { nonce: n }) if n == nonce && waiting => {
                    waiting = false;
                    let rtt = ping.elapsed().as_millis();
                    shared.lock().unwrap().status.latency = Some(rtt);
                    video.latency(rtt);
                }
                _ => (),
            }
        }
        if ping.elapsed() >= Duration::from_secs(2) {
            nonce += 1;
            ping = Instant::now();
            waiting = true;
            let latency = shared.lock().unwrap().status.latency;
            enqueue(
                &mut wire,
                json!({"event":"ping","nonce":nonce,"latency":latency}),
            )?
        }
        if !wire.conn.wants_write()
            && let Some((id, result)) = video.poll(settings)
        {
            let mut s = shared.lock().unwrap();
            ensure!(s.epoch == epoch && platform::unlocked());
            if let Ok(jpeg) = result {
                let jpeg = Arc::new(jpeg);
                s.status.previews.insert(id.clone(), jpeg.clone());
                drop(s);
                let encoded = BASE64_STANDARD.encode(jpeg.as_slice());
                enqueue(&mut wire, json!({"event":"frame","id":id,"data":encoded}))?
            } else {
                s.status.error = Some("Capture indisponible");
                s.status.previews.clear();
                drop(s);
                video.watch(vec![], 0);
                enqueue(&mut wire, json!({"event":"capture_error"}))?
            }
        }
        drain(&mut wire, &mut blocked)?;
        if let Some(since) = blocked
            && since.elapsed() > Duration::from_millis(100)
        {
            video.latency(since.elapsed().as_millis());
        }
        if idle {
            thread::sleep(Duration::from_millis(4));
        }
    }
}
