use super::*;
use std::borrow::Cow;
use std::rc::Rc;
use wry::http::{Request, Response};

pub(super) const URL: &str = "http://rikai.localhost/tournament/index.html";

#[derive(Default)]
pub(super) struct TournamentEditor {
    pub(super) surface: Option<Rc<music::Surface>>,
    pub(super) opening: bool,
    pub(super) dialog: bool,
    pub(super) path: String,
    pub(super) form: Form,
    pub(super) fields: HashMap<String, Field>,
    pub(super) choice: Option<String>,
    pub(super) proposal: Option<Value>,
    pub(super) error: String,
    pub(super) panel: Option<Panel>,
    pub(super) last_panel: Option<Panel>,
    pub(super) focus_panel: bool,
    serial: u64,
    voice: Option<Voice>,
    pub(super) transcript: String,
    pub(super) feedback: String,
    pub(super) state: String,
    pub(super) bars: [f32; 17],
    pub(super) missing_models: bool,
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
        "text/javascript; charset=utf-8" => ["tournament/locales.js","tournament/controls.js","tournament/engine.js","tournament/tournament.js","tournament/editor.js","tournament/form.js","tournament/voice.js","tournament/pdf-lib.min.js"],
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
    Voice,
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
    Propose(Value),
    Finished(u64, Result<()>),
}

struct Voice {
    cancel: Arc<AtomicBool>,
    directory: PathBuf,
    control: Option<Control>,
    draining: bool,
    awaiting: Option<u64>,
}

impl Desk {
    pub(super) fn close_tournament_overlay(&mut self) {
        if self.tournament.panel == Some(Panel::Form)
            && let Some(view) = &self.tournament.surface
        {
            let _ = view.form_action(self.tournament.form.id, "close", "", "", json!({}));
        }
        self.tournament.choice = None;
        self.tournament.proposal = None;
        self.tournament.panel = None;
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

    pub(super) fn tick_tournament_voice(&mut self, cx: &mut Context<Self>) {
        if let Some(control) = self
            .tournament
            .voice
            .as_ref()
            .and_then(|v| v.control.as_ref())
        {
            let peak = control.levels().values().copied().fold(0., f32::max);
            self.tournament.bars.rotate_left(1);
            *self.tournament.bars.last_mut().unwrap() = peak.clamp(0., 1.).sqrt();
            cx.notify();
        }
    }

    pub(super) fn decide_tournament_change(&mut self, accept: bool) -> Result<()> {
        if let Some(data) = self.tournament.proposal.as_ref() {
            self.tournament
                .surface
                .as_ref()
                .context("Éditeur indisponible")?
                .decide_voice(
                    self.tournament.serial,
                    data["sequence"].as_u64().unwrap_or_default(),
                    accept,
                )?;
            self.tournament.proposal = None;
        }
        Ok(())
    }

    pub(super) fn finish_tournament_voice(&mut self) {
        if let Some(v) = &mut self.tournament.voice
            && let Some(control) = &v.control
        {
            control.stop();
            v.draining = true;
            self.tournament.state = tr("Finalisation").into();
        } else {
            self.close_tournament_overlay();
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
                    || self.project_form.is_some()
                    || self.tournament.dialog => {}
            Event::New => {
                self.tournament_name.update(cx, |v, cx| v.emplace("", cx));
                self.tournament.panel = Some(Panel::New);
                self.tournament.focus_panel = true;
            }
            Event::Listen(context) => {
                self.tournament.panel = Some(Panel::Voice);
                self.tournament.focus_panel = true;
                self.tournament.transcript.clear();
                self.tournament.feedback.clear();
                self.tournament.bars.fill(0.);
                self.tournament.missing_models = false;
                self.tournament.state = tr("Chargement du modèle de transcription").into();
                let whisper = self.settings["whisper"]
                    .as_str()
                    .is_some_and(|p| PathBuf::from(p).join("model.bin").is_file());
                let gguf = self.settings["gguf"]
                    .as_str()
                    .is_some_and(|p| std::path::Path::new(p).is_file());
                if !whisper || !gguf {
                    self.tournament.missing_models = true;
                    self.tournament.state = tr(match (whisper, gguf) {
                        (false, false) => {
                            "Choisissez un modèle de transcription et un modèle de résumé local."
                        }
                        (false, true) => "Choisissez d’abord un modèle de transcription.",
                        _ => "Choisissez un modèle de résumé local.",
                    })
                    .into();
                } else if let Err(e) = self.start_tournament_voice(context) {
                    self.tournament.state = format!("{e:#}");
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
                if !v.draining {
                    self.tournament.state = crate::i18n::message(&progress.stage).to_string();
                }
                if let Some(data) = progress.live {
                    if let Some(text) = data["text"].as_str() {
                        self.tournament.transcript = text.to_owned();
                    }
                    if let Some(text) = data["feedback"].as_str() {
                        self.tournament.feedback = crate::i18n::message(text).to_string();
                    }
                    if let Some(seq) = data["sequence"].as_u64()
                        && data["command"].is_object()
                    {
                        v.awaiting = Some(seq);
                        self.tournament
                            .surface
                            .as_ref()
                            .context("Éditeur indisponible")?
                            .apply_tournament_command(id, seq, &data["command"])?;
                    }
                }
            }
            Event::Propose(data) if data["session"].as_u64() == Some(self.tournament.serial) => {
                if let Some(v) = &self.tournament.voice
                    && let Some(seq) = data["sequence"].as_u64()
                    && v.awaiting == Some(seq)
                {
                    std::fs::write(v.directory.join(format!("pending-{seq}")), [])?;
                    self.tournament.proposal = Some(data);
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
                serde_json::to_writer(&mut file, &data["context"])?;
                file.persist(v.directory.join(format!("applied-{seq}.json")))?;
                v.awaiting = None;
                self.tournament.feedback = data["feedback"].as_str().unwrap_or("").to_owned();
                self.refresh_tournament_backdrop(cx);
            }
            Event::Finished(id, result)
                if self.tournament.serial == id && self.tournament.voice.take().is_some() =>
            {
                match result {
                    Ok(()) => self.close_tournament_overlay(),
                    Err(error) => {
                        self.tournament.state = format!("{error:#}");
                        self.tournament.bars.fill(0.);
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
        let id = self.tournament.serial.wrapping_add(1);
        self.tournament.serial = id;
        let cancel = Arc::new(AtomicBool::new(false));
        self.tournament.voice = Some(Voice {
            cancel: cancel.clone(),
            directory: root,
            control: None,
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
