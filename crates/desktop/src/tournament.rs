use super::*;
use std::borrow::Cow;
use std::rc::Rc;
use wry::http::{Request, Response};

pub(super) const URL: &str = "http://rikai.localhost/tournament/index.html";

#[derive(Default)]
pub(super) struct TournamentEditor {
    pub(super) surface: Option<Rc<music::Surface>>,
    pub(super) opening: bool,
    pub(super) path: String,
    pub(super) form: Form,
    pub(super) fields: HashMap<String, Field>,
    pub(super) choice: Option<String>,
    pub(super) error: String,
    pub(super) panel: Option<Panel>,
    pub(super) last_panel: Option<Panel>,
    pub(super) focus_panel: bool,
    serial: u64,
    voice: Option<Voice>,
    dock_open: bool,
    meter_active: bool,
}

// WebView2 maps the private protocol to a stable origin. All assets are compiled
// into the executable, including the PDF exporter, with no server or open port.
pub(super) fn asset(_: wry::WebViewId, request: Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    macro_rules! assets {
        ($($mime:literal => [$($path:literal),+]),+ $(,)?) => {
            match request.uri().path() {
                $($(concat!("/", $path) => Some(($mime, include_bytes!(concat!("../../../assets/", $path)).as_slice())),)+)+
                _ => None,
            }
        };
    }
    let file = assets! {
        "text/html; charset=utf-8" => ["tournament/index.html"],
        "text/css; charset=utf-8" => ["tournament/controls.css","tournament/tournament.css"],
        "text/javascript; charset=utf-8" => ["tournament/locales.js","tournament/controls.js","tournament/engine.js","tournament/tournament.js","tournament/editor.js","tournament/voice-dock.js","tournament/form.js","tournament/voice.js","tournament/pdf-lib.min.js"],
        "font/ttf" => ["inter/Inter.ttf"],
        "image/svg+xml" => ["nucleo/microphone-2.svg","nucleo/trophy.svg","nucleo/calendar-days.svg","nucleo/gift.svg","nucleo/stopwatch.svg","nucleo/users.svg","nucleo/sliders-3-vertical.svg","nucleo/plus.svg","nucleo/duplicate.svg","nucleo/import.svg","nucleo/download.svg","nucleo/pencil.svg","nucleo/media-play.svg","nucleo/arrow.svg","nucleo/trash.svg","nucleo/chevron-left.svg","nucleo/chevron-right.svg","nucleo/chevron-down.svg","nucleo/xmark.svg","nucleo/check.svg","nucleo/magnifier.svg","nucleo/dots-vertical.svg"],
    };
    let allowed = request.method() == "GET" && request.uri().host() == Some("localhost");
    let (status, mime, body) = match file.filter(|_| allowed) {
        Some((mime, bytes)) => (200, mime, bytes),
        None => (404, "text/plain", &[][..]),
    };
    Response::builder()
        .status(status)
        .header("Content-Type", mime)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .body(Cow::Borrowed(body))
        .unwrap()
}

#[derive(Default, serde::Deserialize)]
pub(super) struct Form {
    pub id: u64,
    pub title: String,
    pub nodes: Vec<Node>,
    pub error: String,
    pub submit: String,
    pub remove: bool,
}
#[derive(serde::Deserialize)]
pub(super) struct OptionLabel {
    pub v: String,
    pub label: String,
}
#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub(super) enum Node {
    Text {
        label: String,
        muted: bool,
    },
    Field {
        key: String,
        label: String,
        value: String,
        disabled: bool,
    },
    Choice {
        key: String,
        label: String,
        value: String,
        items: Vec<OptionLabel>,
        disabled: bool,
    },
    Toggle {
        key: String,
        label: String,
        checked: bool,
        disabled: bool,
    },
    Action {
        key: String,
        label: String,
        selected: bool,
    },
    Group {
        columns: usize,
        children: Vec<Node>,
    },
}
impl Form {
    fn initialize(&self, cx: &mut Context<Desk>) -> HashMap<String, Field> {
        fn walk(nodes: &[Node], out: &mut HashMap<String, Field>, cx: &mut Context<Desk>) {
            for node in nodes {
                match node {
                    Node::Field {
                        key,
                        value,
                        disabled: false,
                        ..
                    } => {
                        let f = field(cx);
                        f.update(cx, |f, cx| f.emplace(value, cx));
                        out.insert(key.clone(), f);
                    }
                    Node::Group { children, .. } => walk(children, out, cx),
                    _ => {}
                }
            }
        }
        let mut fields = HashMap::new();
        walk(&self.nodes, &mut fields, cx);
        fields
    }
}
#[derive(Clone, Copy, PartialEq)]
pub(super) enum Panel {
    Form,
    New,
}

pub(super) enum Event {
    Path(String),
    Form(Form),
    FormClosed(u64),
    New,
    Listen(Value),
    Ready(u64, Control),
    Progress(u64, crate::worker::Progress),
    Applied(Value),
    Dock(DockAction),
    Finished(u64, Result<()>),
}

#[derive(serde::Deserialize)]
pub(super) struct DockAction {
    session: u64,
    #[serde(flatten)]
    action: DockCommand,
}

#[derive(serde::Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
enum DockCommand {
    Close,
    Finish,
    Models,
    Hold { sequence: u64 },
    Context { context: Value },
}

struct Voice {
    cancel: Arc<AtomicBool>,
    directory: PathBuf,
    control: Option<Control>,
    attenuation: Option<mpsc::Sender<()>>,
    draining: bool,
    awaiting: Option<u64>,
}

// Keep the helper tied to the live microphone, independently of any remaining
// model inference. A rapid restart waits for the previous mix to be restored.
fn attenuate_until_closed() -> mpsc::Sender<()> {
    use std::{
        os::windows::process::CommandExt,
        process::{Command, Stdio},
        sync::Mutex,
    };

    static MIXER: Mutex<()> = Mutex::new(());
    let (active, closed) = mpsc::channel();
    thread::spawn(move || {
        let _exclusive = MIXER.lock().unwrap_or_else(|e| e.into_inner());
        if !matches!(closed.try_recv(), Err(mpsc::TryRecvError::Empty)) {
            return;
        }
        let result = (|| -> std::io::Result<()> {
            let mut helper =
                Command::new(std::env::current_exe()?.with_file_name("rikai-audio.exe"))
                    .args(["attenuer", &std::process::id().to_string()])
                    .creation_flags(0x08000000) // CREATE_NO_WINDOW
                    .stdin(Stdio::piped())
                    .spawn()?;
            let _ = closed.recv();
            // Child::wait closes stdin, triggering the fade back to the original levels.
            if !helper.wait()?.success() {
                return Err(std::io::Error::other("Mélangeur audio indisponible"));
            }
            Ok(())
        })();
        if let Err(error) = result {
            tracing::warn!(%error, "Atténuation de la dictée indisponible");
        }
    });
    active
}

impl Desk {
    pub(super) fn close_tournament_overlay(&mut self) {
        if self.tournament.panel == Some(Panel::Form)
            && let Some(view) = &self.tournament.surface
        {
            let _ = view.form_action(self.tournament.form.id, "close", "", "", json!({}));
        }
        self.tournament.choice = None;
        if self.tournament.panel == Some(Panel::New) {
            self.send_dock("editorUnlocked", Value::Null);
        }
        self.tournament.panel = None;
    }

    fn send_dock(&self, event: &str, data: Value) {
        if self.tournament.dock_open
            && let Some(view) = &self.tournament.surface
        {
            view.voice_dock(self.tournament.serial, event, data);
        }
    }

    pub(super) fn close_tournament_voice(&mut self) {
        self.send_dock("close", Value::Null);
        self.tournament.dock_open = false;
        self.tournament.meter_active = false;
        if let Some(voice) = self.tournament.voice.take() {
            if let Some(control) = voice.control {
                control.stop();
            }
            voice.cancel.store(true, Ordering::Release);
        }
    }

    pub(super) fn submit_tournament_name(&mut self, cx: &mut Context<Self>) -> Result<()> {
        let name = self.tournament_name.read(cx).as_str().trim();
        if !name.is_empty() && name.encode_utf16().count() <= 100 {
            self.tournament
                .surface
                .as_ref()
                .context("Éditeur indisponible")?
                .create_tournament(name)?;
            self.close_tournament_overlay();
        }
        Ok(())
    }

    pub(super) fn tick_tournament_voice(&mut self) {
        if self.tournament.dock_open && self.workspace_page() != Page::Tournament {
            self.close_tournament_voice();
            return;
        }
        let Some(v) = &mut self.tournament.voice else {
            return;
        };
        let Some(control) = &v.control else { return };
        if v.draining || v.cancel.load(Ordering::Acquire) {
            v.attenuation = None;
        } else if control.ready() > 0 && v.attenuation.is_none() {
            v.attenuation = Some(attenuate_until_closed());
        }
        let peak = if v.draining {
            0.
        } else {
            control.levels().values().copied().fold(0., f32::max)
        };
        let level = if peak < 0.006 {
            0
        } else {
            (peak.clamp(0., 1.).sqrt() * 100.).round() as u8
        };
        if level > 0 || self.tournament.meter_active {
            self.send_dock("level", json!(level));
            self.tournament.meter_active = level > 0;
        }
    }

    pub(super) fn voice_is_listening(&self) -> bool {
        self.tournament
            .voice
            .as_ref()
            .is_some_and(|v| v.control.is_some() && !v.draining)
    }

    pub(super) fn tournament_event(&mut self, e: Event, cx: &mut Context<Self>) -> Result<()> {
        match e {
            Event::Form(form)
                if self.page == Page::Tournament
                    && matches!(self.tournament.panel, None | Some(Panel::Form)) =>
            {
                let fresh = self.tournament.panel != Some(Panel::Form);
                self.tournament.fields = form.initialize(cx);
                self.tournament.form = form;
                self.tournament.choice = None;
                self.tournament.panel = Some(Panel::Form);
                self.tournament.focus_panel = fresh;
            }
            Event::FormClosed(id)
                if self.tournament.form.id == id && self.tournament.panel == Some(Panel::Form) =>
            {
                self.tournament.panel = None;
                self.tournament.choice = None;
            }
            Event::Path(path) => self.tournament.path = path,
            Event::New | Event::Listen(_)
                if self.page != Page::Tournament
                    || self.tournament.panel.is_some()
                    || self.busy()
                    || self.release_was_open
                    || self.project_form.is_some() => {}
            Event::New => {
                self.tournament_name.update(cx, |v, cx| v.emplace("", cx));
                self.tournament.panel = Some(Panel::New);
                self.tournament.focus_panel = true;
            }
            Event::Listen(context) => {
                if self.tournament.dock_open {
                    return Ok(());
                }
                self.tournament.serial = self.tournament.serial.wrapping_add(1);
                self.tournament.dock_open = true;
                self.send_dock("open", json!(tr("Chargement du modèle de transcription")));
                let whisper = self.settings["whisper"]
                    .as_str()
                    .is_some_and(|p| PathBuf::from(p).join("model.bin").is_file());
                let gguf = self.settings["gguf"]
                    .as_str()
                    .is_some_and(|p| std::path::Path::new(p).is_file());
                if !whisper || !gguf {
                    let message = tr(match (whisper, gguf) {
                        (false, false) => {
                            "Choisissez un modèle de transcription et un modèle de résumé local."
                        }
                        (false, true) => "Choisissez d’abord un modèle de transcription.",
                        _ => "Choisissez un modèle de résumé local.",
                    });
                    self.send_dock("models", json!(message));
                } else if let Err(e) = self.start_tournament_voice(context) {
                    self.send_dock("error", json!(format!("{e:#}")));
                }
            }
            Event::Ready(id, ctl) if self.tournament.serial == id => {
                if let Some(v) = &mut self.tournament.voice {
                    v.control = Some(ctl);
                } else {
                    ctl.stop();
                }
            }
            Event::Progress(id, progress) if self.tournament.serial == id => {
                let Some(v) = &mut self.tournament.voice else {
                    return Ok(());
                };
                let draining = v.draining;
                if !draining && progress.live.is_none() && progress.stage != "Écoute en direct" {
                    self.send_dock("status", json!(crate::i18n::message(&progress.stage)));
                }
                if let Some(data) = progress.live {
                    if !draining {
                        if data["ready"].as_bool() == Some(true) {
                            self.send_dock("ready", Value::Null);
                        }
                        if let Some(text) = data["text"].as_str() {
                            self.send_dock("heard", json!(text));
                        }
                        if let Some(text) = data["thinking"].as_str() {
                            self.send_dock("thinking", json!(text));
                        }
                    }
                    if let Some(text) = data["feedback"].as_str() {
                        self.send_dock("feedback", json!(crate::i18n::message(text)));
                    }
                    if let Some(seq) = data["sequence"].as_u64()
                        && data["command"].is_object()
                    {
                        self.tournament.voice.as_mut().unwrap().awaiting = Some(seq);
                        self.tournament
                            .surface
                            .as_ref()
                            .context("Éditeur indisponible")?
                            .apply_tournament_command(
                                id,
                                seq,
                                &data["command"],
                                &data["revision"],
                            )?;
                    }
                }
            }
            Event::Dock(event)
                if self.tournament.dock_open && event.session == self.tournament.serial =>
            {
                match event.action {
                    DockCommand::Close => self.close_tournament_voice(),
                    DockCommand::Finish => {
                        if let Some(v) = &mut self.tournament.voice
                            && let Some(control) = &v.control
                        {
                            control.stop();
                            v.draining = true;
                            v.attenuation = None;
                            self.send_dock("finishing", json!(tr("Finalisation")));
                        } else {
                            self.close_tournament_voice();
                        }
                    }
                    DockCommand::Models if self.tournament.voice.is_none() => {
                        self.close_tournament_voice();
                        self.go(Page::Settings)?;
                        self.section = 0;
                    }
                    DockCommand::Hold { sequence } => {
                        if let Some(v) = &self.tournament.voice
                            && v.awaiting == Some(sequence)
                        {
                            std::fs::write(v.directory.join(format!("pending-{sequence}")), [])?;
                        }
                    }
                    DockCommand::Context { context } => {
                        if let Some(v) = &self.tournament.voice
                            && context.is_object()
                        {
                            let mut file = tempfile::NamedTempFile::new_in(&v.directory)?;
                            serde_json::to_writer(&mut file, &context)?;
                            file.persist(v.directory.join("editor-context.json"))?;
                        }
                    }
                    _ => {}
                }
            }
            Event::Applied(data) if data["session"].as_u64() == Some(self.tournament.serial) => {
                let Some(v) = &mut self.tournament.voice else {
                    return Ok(());
                };
                let Some(seq) = data["sequence"].as_u64() else {
                    return Ok(());
                };
                if v.awaiting != Some(seq) || !data["context"].is_object() {
                    return Ok(());
                }
                let mut file = tempfile::NamedTempFile::new_in(&v.directory)?;
                let mut context = data["context"].clone();
                if data["retry"].as_bool() == Some(true) {
                    context["retry"] = json!(true);
                }
                serde_json::to_writer(&mut file, &context)?;
                file.persist(v.directory.join(format!("applied-{seq}.json")))?;
                v.awaiting = None;
                if let Some(text) = data["feedback"].as_str().filter(|s| !s.is_empty()) {
                    self.send_dock("feedback", json!(text));
                }
            }
            Event::Finished(id, result)
                if self.tournament.serial == id && self.tournament.voice.take().is_some() =>
            {
                match result {
                    Ok(()) => self.send_dock("done", Value::Null),
                    Err(error) => {
                        self.send_dock("error", json!(format!("{error:#}")));
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn start_tournament_voice(&mut self, context: Value) -> Result<()> {
        let temp = tempfile::Builder::new()
            .prefix("rikai-tournoi-")
            .tempdir()?;
        let root = temp.path().to_path_buf();
        let audio = root.join("audio");
        let params = json!({"directory":audio,"settings":self.settings,"context":context});
        let selected = self
            .selected_inputs()
            .into_iter()
            .find(|i| matches!(i.source, Source::Microphone { .. }));
        let gain = selected
            .as_ref()
            .map(|i| self.gain_db(&i.source))
            .unwrap_or(0);
        let id = self.tournament.serial;
        let cancel = Arc::new(AtomicBool::new(false));
        self.tournament.voice = Some(Voice {
            cancel: cancel.clone(),
            directory: root,
            control: None,
            attenuation: None,
            draining: false,
            awaiting: None,
        });
        let tx = self.tx.clone();
        thread::spawn(move || {
            let result = (|| -> Result<()> {
                let input = match selected {
                    Some(input) => input,
                    None => audio_capture::default_microphone()?,
                };
                if cancel.load(Ordering::Acquire) {
                    return Ok(());
                }
                let ctl = Control::default();
                ctl.set_gain_db(&input.source, gain);
                let capture_ctl = ctl.clone();
                let stop = cancel.clone();
                let capture = thread::spawn(move || {
                    let result = audio_capture::record_live(&audio, vec![input], capture_ctl);
                    if result.is_err() {
                        stop.store(true, Ordering::Release);
                    }
                    result
                });
                let _ = tx.send(super::Event::Tournament(Event::Ready(id, ctl.clone())));
                let result =
                    crate::worker::run(0, "tournament_voice", params, cancel, |progress| {
                        let _ = tx.send(super::Event::Tournament(Event::Progress(id, progress)));
                    });
                ctl.stop();
                capture
                    .join()
                    .map_err(|_| anyhow::anyhow!("Capture interrompue"))??;
                result.map(|_| ())
            })();
            drop(temp);
            let _ = tx.send(super::Event::Tournament(Event::Finished(id, result)));
        });
        Ok(())
    }
}
