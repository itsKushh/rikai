use crate::{Monitor, Settings, host::hash, platform};
use std::{
    collections::HashMap,
    sync::mpsc::{self, Receiver, SyncSender},
    thread,
    time::{Duration, Instant},
};
type Frame = anyhow::Result<Vec<u8>>;
type Job = (Monitor, u16, u8);
struct Worker {
    tx: SyncSender<Job>,
    rx: Receiver<(String, Frame)>,
    thread: thread::JoinHandle<()>,
}
impl Worker {
    fn new() -> Self {
        let (tx, jobs) = mpsc::sync_channel::<Job>(1);
        let (results, rx) = mpsc::sync_channel(1);
        let thread = thread::spawn(move || {
            while let Ok((m, width, q)) = jobs.recv() {
                let result = platform::capture(&m, width, q);
                if results.send((m.id, result)).is_err() {
                    break;
                }
            }
        });
        Self { tx, rx, thread }
    }
    fn stop(self) {
        drop(self.tx);
        drop(self.rx);
        let _ = self.thread.join();
    }
}
pub(crate) struct Video {
    worker: Option<Worker>,
    screens: Vec<Monitor>,
    cursor: usize,
    next: Instant,
    width: u16,
    busy: bool,
    waiting: bool,
    slow: bool,
    previous: HashMap<String, String>,
}
impl Drop for Video {
    fn drop(&mut self) {
        if let Some(w) = self.worker.take() {
            w.stop()
        }
    }
}
impl Video {
    pub fn new() -> Self {
        Self {
            worker: None,
            screens: vec![],
            cursor: 0,
            next: Instant::now(),
            width: 0,
            busy: false,
            waiting: false,
            slow: false,
            previous: HashMap::new(),
        }
    }
    pub fn watch(&mut self, screens: Vec<Monitor>, width: u16) {
        if let Some(w) = self.worker.take() {
            w.stop()
        }
        self.screens = screens;
        self.cursor = 0;
        self.next = Instant::now();
        self.width = width.clamp(240, 2560);
        self.waiting = false;
        self.busy = false;
        self.previous.clear();
        if !self.screens.is_empty() {
            self.worker = Some(Worker::new())
        }
    }
    pub fn ready(&mut self) {
        self.waiting = false
    }
    pub fn latency(&mut self, rtt: u128) {
        self.slow = rtt > 100
    }
    pub fn poll(&mut self, settings: Settings) -> Option<(String, Frame)> {
        let w = self.worker.as_ref()?;
        let (mut width, mut fps, mbps, mut quality) = settings.limits();
        if settings.profile == 0 && self.slow {
            width = 800;
            fps = 12;
            quality = 54
        }
        if self.screens.len() > 1 {
            width = width.min(800)
        }
        if let Ok((id, result)) = w.rx.try_recv() {
            self.busy = false;
            if let Ok(bytes) = &result {
                let digest = hash(bytes);
                if self.previous.get(&id) == Some(&digest) {
                    self.next = self.next.max(Instant::now() + Duration::from_millis(55));
                    return None;
                }
                self.previous.insert(id.clone(), digest);
                self.next = self.next.max(
                    Instant::now()
                        + Duration::from_micros(bytes.len() as u64 * 11 / u64::from(mbps)),
                );
                self.waiting = true;
            }
            return Some((id, result));
        }
        if !self.waiting && !self.busy && Instant::now() >= self.next {
            let m = self.screens[self.cursor].clone();
            self.cursor = (self.cursor + 1) % self.screens.len();
            self.busy = w.tx.try_send((m, width.min(self.width), quality)).is_ok();
            self.next = Instant::now() + Duration::from_micros(1_000_000 / u64::from(fps));
        }
        None
    }
}
