use super::*;
use raw_window_handle::{HasWindowHandle, WindowHandle};
use std::cell::{Cell, RefCell};
use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::process::{Child, Stdio};
use std::rc::Rc;
use wry::WebViewExtWindows;
use wry::{WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows};

fn folder() -> Result<PathBuf> {
    Ok(
        PathBuf::from(std::env::var_os("LOCALAPPDATA").context("Profil Windows introuvable")?)
            .join("Rikai/music"),
    )
}

pub(super) struct Service {
    child: Child,
    editor: String,
}

impl Drop for Service {
    fn drop(&mut self) {
        self.child.stdin.take();
        // The helper also watches the pipe if Windows terminates the parent abruptly.
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Service {
    fn start(clip_config: Option<Value>) -> Result<Self> {
        let mut command = crate::worker::command()?;
        let clips = clip_config.is_some();
        if let Some(config) = clip_config {
            command.env("RIKAI_CLIP_CONFIG", config.to_string());
        }
        let child = command
            .env("RIKAI_MUSIC_LOCALE", crate::i18n::code())
            .arg(if clips {
                "--clip-service"
            } else {
                "--music-service"
            })
            .arg(if clips {
                folder()?.with_file_name("clips")
            } else {
                folder()?
            })
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .context("Démarrage du service musical")?;
        let mut service = Self {
            child,
            editor: String::new(),
        };
        let stdout = service
            .child
            .stdout
            .take()
            .context("Service musical indisponible")?;
        let (tx, rx) = mpsc::sync_channel(1);
        thread::spawn(move || {
            let mut line = String::new();
            let ready = BufReader::new(stdout).read_line(&mut line).map(|_| line);
            let _ = tx.send(ready);
        });
        let response = rx
            .recv_timeout(Duration::from_secs(30))
            .context("Le service musical ne répond pas")??;
        let info: Value =
            serde_json::from_str(&response).context("Le service musical a quitté au démarrage")?;
        if let Some(error) = info["error"].as_str() {
            anyhow::bail!("{error}");
        }
        let url = info["editor"]
            .as_str()
            .context("Adresse de l’éditeur absente")?;
        let key = if clips {
            let (port, key) = url
                .strip_prefix("http://127.0.0.1:")
                .and_then(|u| u.split_once("/clips/"))
                .context("Adresse locale invalide")?;
            ensure!(port.parse::<u16>().is_ok());
            key.strip_suffix('/').context("Adresse locale invalide")?
        } else {
            url.strip_prefix("http://127.0.0.1:43821/edit/")
                .context("Adresse locale invalide")?
        };
        ensure!(
            key.len() >= 32
                && key
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')),
            "Adresse de l’éditeur invalide"
        );
        service.editor = url.to_owned();
        Ok(service)
    }
}

fn web_background(light: bool) -> wry::RGBA {
    let c = Palette::new(light).base;
    ((c >> 16) as u8, (c >> 8) as u8, c as u8, 255)
}

pub(super) struct Surface {
    web: WebView,
    events: async_channel::Sender<Event>,
    shown: Cell<bool>,
    ready: Rc<Cell<bool>>,
    bounds: Cell<Option<Bounds<Pixels>>>,
    keys: RefCell<[String; 2]>,
    palette: Cell<(bool, &'static str)>,
}

impl Surface {
    fn new(
        url: &str,
        light: bool,
        keys: [String; 2],
        tx: async_channel::Sender<Event>,
        parent: &WindowHandle<'_>,
    ) -> Result<Self> {
        let tournament = url == tournament::URL;
        let clips = url.contains("/clips/");
        let profile = if clips {
            folder()?.with_file_name("clips")
        } else if tournament {
            PathBuf::from(std::env::var_os("LOCALAPPDATA").context("Profil Windows introuvable")?)
                .join("Rikai/tournaments")
        } else {
            folder()?
        };
        let mut context = WebContext::new(Some(profile.join("WebView2")));
        let language = crate::i18n::code();
        let allowed = url.to_owned();
        let trusted = url.to_owned();
        let bindings = serde_json::to_string(&keys)?;
        let mut init = format!(
            "window.rikaiLocale='{language}';window.rikaiLight={light};window.rikaiKeys={bindings};"
        );
        use appearance::*;
        init.push_str(&format!(
            "window.rikaiProgress={{height:{BAR_HEIGHT},duration:{BAR_DURATION_MS}}};"
        ));
        if tournament {
            init.push_str(&format!("window.rikaiNativeForms=true;window.rikaiControls={{height:{CONTROL_HEIGHT},x:{CONTROL_PAD_X},y:{CONTROL_PAD_Y},radius:{CONTROL_RADIUS},text:{CONTROL_TEXT},icon:{CONTROL_ICON},gap:{CONTROL_GAP}}};"));
        }
        let events = tx.clone();
        let ready = Rc::new(Cell::new(false));
        let content_ready = ready.clone();
        let builder = WebViewBuilder::new_with_web_context(&mut context)
            .with_visible(false)
            .with_background_color(web_background(light))
            .with_focused(false)
            .with_devtools(false)
            .with_default_context_menus(false)
            .with_browser_accelerator_keys(false)
            .with_initialization_script(init)
            .with_ipc_handler(move |req| {
                if req.uri().to_string() != trusted {
                    return;
                }
                if tournament {
                    let event = match req.body().as_str() {
                        "editor-ready" => {
                            content_ready.set(true);
                            Event::EditorReady
                        }
                        msg if msg.starts_with("tournament-path:") && msg.len() < 500 => {
                            Event::Tournament(tournament::Event::Path(msg[16..].to_string()))
                        }
                        msg if msg.starts_with("tournament-dock:") && msg.len() < 1_048_576 => {
                            let Ok(action) = serde_json::from_str(&msg["tournament-dock:".len()..])
                            else {
                                return;
                            };
                            Event::Tournament(tournament::Event::Dock(action))
                        }
                        msg if msg.starts_with("tournament-form:") && msg.len() < 1_048_576 => {
                            let Ok(form) = serde_json::from_str(&msg[16..]) else {
                                return;
                            };
                            Event::Tournament(tournament::Event::Form(form))
                        }
                        msg if msg.starts_with("tournament-form-closed:") => {
                            let Ok(id) = msg[23..].parse() else {
                                return;
                            };
                            Event::Tournament(tournament::Event::FormClosed(id))
                        }
                        "tournament-new" => Event::Tournament(tournament::Event::New),
                        "tournament-prepare" => Event::MusicPrepareBackdrop,
                        msg if msg.len() <= 1_048_576 && msg.starts_with("tournament-voice:") => {
                            match serde_json::from_str(&msg["tournament-voice:".len()..]) {
                                Ok(v) => Event::Tournament(tournament::Event::Listen(v)),
                                Err(_) => return,
                            }
                        }
                        msg if msg.len() <= 1_048_576 && msg.starts_with("tournament-applied:") => {
                            match serde_json::from_str(&msg["tournament-applied:".len()..]) {
                                Ok(v) => Event::Tournament(tournament::Event::Applied(v)),
                                Err(_) => return,
                            }
                        }
                        code if code.starts_with("shortcut:") && code.len() <= 105 => {
                            Event::EditorShortcut(code[9..].to_owned())
                        }
                        _ => return,
                    };
                    let _ = tx.try_send(event);
                    return;
                }
                if clips {
                    if req.body() == "clips-ready" {
                        content_ready.set(true);
                        let _ = tx.try_send(Event::EditorReady);
                    }
                    return;
                }
                if req.body() == "music-ready" {
                    content_ready.set(true);
                    let _ = tx.try_send(Event::EditorReady);
                } else if req.body() == "music-prepare-dialog" {
                    let _ = tx.try_send(Event::MusicPrepareBackdrop);
                } else if req.body() == "fonts" {
                    let _ = tx.try_send(Event::MusicFonts);
                } else if let Some(name) = req.body().strip_prefix("music-dialog:") {
                    let overlay = match name {
                        "setup" => Some(Overlay::Setup),
                        "waiting" => Some(Overlay::Waiting),
                        "journal" => Some(Overlay::Journal),
                        "account" => Some(Overlay::Account),
                        "closed" => None,
                        _ => return,
                    };
                    let _ = tx.try_send(Event::MusicDialog(overlay));
                } else if let Some(payload) = req.body().strip_prefix("music-journal:") {
                    if let Ok(journal) = serde_json::from_str::<Journal>(payload) {
                        let _ = tx.try_send(Event::MusicJournal(journal));
                    }
                } else if let Some(coords) = req.body().strip_prefix("music-font:") {
                    if let Ok([x, y]) = serde_json::from_str::<[f32; 2]>(coords)
                        && x.is_finite()
                        && y.is_finite()
                    {
                        let _ =
                            tx.try_send(Event::MusicFontPicker(x.clamp(0., 1.), y.clamp(0., 1.)));
                    }
                } else if let Some(key) = req.body().strip_prefix("music-copy:/obs/") {
                    if (32..=80).contains(&key.len())
                        && key
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                    {
                        let _ = tx.try_send(Event::MusicCopy(format!(
                            "http://127.0.0.1:43821/obs/{key}"
                        )));
                    }
                } else if let Some(code) = req.body().strip_prefix("shortcut:")
                    && code.len() <= 96
                {
                    let _ = tx.try_send(Event::EditorShortcut(code.to_owned()));
                }
            })
            .with_navigation_handler(move |candidate| candidate == allowed)
            .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny);
        let builder = if tournament {
            builder.with_custom_protocol("rikai".into(), tournament::asset)
        } else {
            builder
        };
        let web = builder
            .with_url(url)
            .build_as_child(parent)
            .context("Ouverture de Microsoft Edge WebView2")?;
        Ok(Self {
            web,
            events,
            shown: Cell::new(false),
            ready,
            bounds: Cell::new(None),
            keys: RefCell::new(keys),
            palette: Cell::new((light, language)),
        })
    }

    pub(super) fn is_shown(&self) -> bool {
        self.shown.get()
    }

    pub(super) fn hide(&self) {
        if self.shown.replace(false) {
            let _ = self.web.evaluate_script("window.clipHidden?.()");
            let _ = self.web.set_visible(false);
            let _ = self.web.focus_parent();
        }
    }

    pub(super) fn anchor(&self, x: f32, y: f32) -> Option<Point<Pixels>> {
        let b = self.bounds.get()?;
        Some(point(
            b.origin.x + b.size.width * x,
            b.origin.y + b.size.height * y,
        ))
    }

    pub(super) fn pick_font(&self, name: Option<&str>) {
        if let Ok(value) = serde_json::to_string(&name) {
            let _ = self
                .web
                .evaluate_script(&format!("window.musicPickFont({value})"));
        }
    }

    pub(super) fn voice_dock(&self, session: u64, event: &str, data: Value) {
        let _ = self.web.evaluate_script(&format!(
            "VoiceDock.receive(...{})",
            json!([session, event, data])
        ));
    }
    pub(super) fn form_action(
        &self,
        id: u64,
        op: &str,
        key: &str,
        value: &str,
        fields: Value,
    ) -> Result<()> {
        self.web.evaluate_script(&format!(
            "TourUI.nativeFormAction(...{})",
            json!([id, op, key, value, fields])
        ))?;
        Ok(())
    }
    pub(super) fn tournament_library(&self) {
        let _ = self.web.evaluate_script("TourUI.showLibrary()");
    }

    pub(super) fn create_tournament(&self, name: &str) -> Result<()> {
        self.web.evaluate_script(&format!(
            "TourUI.createTournament({})",
            serde_json::to_string(name)?
        ))?;
        Ok(())
    }

    pub(super) fn apply_tournament_command(
        &self,
        session: u64,
        sequence: u64,
        command: &Value,
        revision: &Value,
    ) -> Result<()> {
        self.web.evaluate_script(&format!(
            "TourUI.applyVoice(...{})",
            json!([session, sequence, command, revision])
        ))?;
        Ok(())
    }

    pub(super) fn journal_closed(&self) {
        let _ = self.web.evaluate_script("window.musicJournalClosed?.()");
    }

    pub(super) fn authorize(&self, client: &str) -> Result<()> {
        self.web.evaluate_script(&format!(
            "window.musicAuthorize({})",
            serde_json::to_string(client)?
        ))?;
        Ok(())
    }

    pub(super) fn disconnect(&self) {
        let _ = self.web.evaluate_script("window.musicDisconnect()");
    }

    // GPUI cannot sample a separate child HWND in its backdrop shader. Capture
    // this local editor once when a native overlay opens, then composite it with
    // the real header and breadcrumb. No desktop capture or on-disk image.
    fn capture(&self, request: u64, cx: &Context<Desk>) -> Result<()> {
        let tx = self.events.clone();
        let renderer = cx.svg_renderer();
        let executor = cx.background_executor().clone();
        use webview2_com::{
            CapturePreviewCompletedHandler,
            Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
        };
        use windows::Win32::{
            System::Com::{STREAM_SEEK_END, STREAM_SEEK_SET},
            UI::Shell::SHCreateMemStream,
        };
        let stream = unsafe { SHCreateMemStream(None) }.context("Flux d’aperçu indisponible")?;
        let source = stream.clone();
        let done = CapturePreviewCompletedHandler::create(Box::new(move |status| {
            let bytes = (|| -> Result<Vec<u8>> {
                status?;
                let mut len = 0;
                unsafe {
                    source.Seek(0, STREAM_SEEK_END, Some(&mut len))?;
                }
                ensure!((1..=64 * 1024 * 1024).contains(&len));
                let mut data = vec![0; len as usize];
                let mut read = 0;
                unsafe {
                    source.Seek(0, STREAM_SEEK_SET, None)?;
                    source
                        .Read(data.as_mut_ptr().cast(), len as u32, Some(&mut read))
                        .ok()?;
                }
                ensure!(read as u64 == len);
                Ok(data)
            })();
            executor
                .spawn(async move {
                    let image = bytes.ok().and_then(|b| {
                        Image::from_bytes(ImageFormat::Png, b)
                            .to_image_data(renderer)
                            .ok()
                    });
                    let _ = tx.try_send(Event::MusicBackdrop(request, image));
                })
                .detach();
            Ok(())
        }));
        unsafe {
            self.web.controller().CoreWebView2()?.CapturePreview(
                COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                &stream,
                &done,
            )?;
        }
        Ok(())
    }

    fn place(&self, b: Bounds<Pixels>) {
        if self.bounds.replace(Some(b)) != Some(b) {
            let bounds = wry::Rect {
                position: wry::dpi::LogicalPosition::new(
                    f32::from(b.origin.x),
                    f32::from(b.origin.y),
                )
                .into(),
                size: wry::dpi::LogicalSize::new(f32::from(b.size.width), f32::from(b.size.height))
                    .into(),
            };
            let _ = self.web.set_bounds(bounds);
        }
        if self.ready.get() && !self.shown.replace(true) {
            let _ = self.web.set_visible(true);
        }
    }

    pub(super) fn refresh_fonts(&self, fonts: &[String]) {
        if let Ok(fonts) = serde_json::to_string(fonts) {
            let _ = self
                .web
                .evaluate_script(&format!("window.musicFontsReady?.({fonts})"));
        }
    }

    fn appearance(&self, light: bool, keys: [String; 2]) {
        if keys != *self.keys.borrow() {
            if let Ok(bindings) = serde_json::to_string(&keys) {
                let _ = self
                    .web
                    .evaluate_script(&format!("window.rikaiKeys={bindings}"));
            }
            *self.keys.borrow_mut() = keys;
        }
        let language = crate::i18n::code();
        if self.palette.replace((light, language)) != (light, language) {
            let _ = self.web.set_background_color(web_background(light));
            let _=self.web.evaluate_script(&format!("window.rikaiLight={light};window.rikaiLocale='{language}';window.musicAppearance?.({light},'{language}');window.applyTournamentTheme?.({light},'{language}')"));
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Overlay {
    Setup,
    Waiting,
    Account,
    Journal,
    Fonts(Point<Pixels>),
}

#[derive(serde::Deserialize)]
pub(super) struct JournalEntry {
    pub(super) seconds: u64,
    pub(super) title: String,
    pub(super) artist: String,
}

#[derive(Default, serde::Deserialize)]
pub(super) struct Journal {
    pub(super) demo: bool,
    pub(super) entries: Vec<JournalEntry>,
}

#[derive(Default)]
pub(super) struct ClipEditor {
    pub(super) service: Option<Service>,
    pub(super) surface: Option<Rc<Surface>>,
    pub(super) starting: bool,
    pub(super) active: bool,
    pub(super) restore: bool,
    config: Value,
    pub(super) error: String,
    opening: bool,
}

#[derive(Default)]
pub(super) struct Music {
    pub(super) service: Option<Service>,
    pub(super) surface: Option<Rc<Surface>>,
    pub(super) starting: bool,
    opening: bool,
    pub(super) overlay: Option<Overlay>,
    pub(super) focus_overlay: bool,
    pub(super) fonts: Arc<[String]>,
    pub(super) font_scroll: UniformListScrollHandle,
    pub(super) watching_journal: bool,
    pub(super) journal: Arc<Journal>,
    pub(super) journal_scroll: UniformListScrollHandle,
    pub(super) loading_fonts: bool,
    pub(super) announce_fonts: bool,
    covered: bool,
    backdrop_page: Option<Page>,
    capturing: bool,
    cached_bounds: Option<Bounds<Pixels>>,
    cached_at: Option<Instant>,
    pub(super) last_dialog: Option<Overlay>,
    swap_pending: bool,
    request: u64,
    pub(super) still: Option<Arc<RenderImage>>,
    pub(super) error: String,
}

impl Desk {
    fn editor_surface(&self) -> Option<&Rc<Surface>> {
        match self.workspace_page() {
            Page::Tournament => self.tournament.surface.as_ref(),
            Page::Music => self.music.surface.as_ref(),
            Page::Clips => self.clips.surface.as_ref(),
            _ => None,
        }
    }

    pub(super) fn prepare_editor_backdrop(&mut self, cx: &Context<Self>) {
        let Some(view) = self.editor_surface().cloned() else {
            return;
        };
        if !view.is_shown() || self.music.capturing {
            return;
        }
        let bounds = view.bounds.get();
        if self.music.cached_bounds == bounds
            && self.music.still.is_some()
            && self
                .music
                .cached_at
                .is_some_and(|t| t.elapsed() < Duration::from_millis(350))
        {
            return;
        }
        self.music.still = None;
        self.music.cached_bounds = bounds;
        self.music.cached_at = Some(Instant::now());
        self.music.request = self.music.request.wrapping_add(1);
        self.music.capturing = view.capture(self.music.request, cx).is_ok();
    }

    pub(super) fn cover_editor(
        &mut self,
        page: Page,
        covered: bool,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.music.backdrop_page.replace(page) != Some(page) {
            self.music.cached_bounds = None;
            self.music.cached_at = None;
            self.music.capturing = false;
            self.music.swap_pending = false;
            self.music.covered = false;
            self.music.request = self.music.request.wrapping_add(1);
            if let Some(still) = self.music.still.take() {
                let _ = w.drop_image(still);
            }
        }
        if self.music.covered != covered {
            self.music.covered = covered;
            if covered {
                self.prepare_editor_backdrop(cx);
            } else {
                self.music.request = self.music.request.wrapping_add(1);
                if let Some(still) = self.music.still.take() {
                    let _ = w.drop_image(still);
                }
                self.music.capturing = false;
                self.music.swap_pending = false;
            }
        }
        if covered
            && !self.music.capturing
            && !self.music.swap_pending
            && self.editor_surface().is_some_and(|v| v.is_shown())
        {
            self.music.swap_pending = true;
            let desk = cx.weak_entity();
            let request = self.music.request;
            // Present the decoded frame behind WebView2 first. Swap the HWND
            // on the next frame before starting the shared backdrop transition.
            w.on_next_frame(move |_, cx| {
                let _ = desk.update(cx, |s, cx| {
                    if s.music.covered && s.music.request == request {
                        if let Some(view) = s.editor_surface() {
                            view.hide();
                        }
                        s.music.swap_pending = false;
                        cx.notify();
                    }
                });
            });
        }
    }

    pub(super) fn receive_music_backdrop(&mut self, request: u64, image: Option<Arc<RenderImage>>) {
        if self.music.request == request {
            self.music.capturing = false;
            if image.is_some() {
                self.music.still = image;
            }
        }
    }
    pub(super) fn load_music_fonts(&mut self, cx: &Context<Self>) {
        if self.music.loading_fonts {
            return;
        }
        self.music.loading_fonts = true;
        let text = cx.text_system().clone();
        let tx = self.tx.clone();
        thread::spawn(move || {
            let mut names = text.all_font_names();
            names.sort_by_cached_key(|f| f.to_lowercase());
            names.dedup();
            // The first viewport is the only one needed for an instant opening.
            let first: Vec<_> = names
                .iter()
                .take(7)
                .map(|name| font(name.clone()))
                .collect();
            text.prewarm_fonts(&first);
            let _ = tx.send(Event::MusicFontCatalog(names.into()));
        });
    }

    // Forward compute preferences only. The WebView never receives the model path.
    fn clip_config(&self) -> Value {
        json!({
            "model": self.settings["whisper"].as_str().unwrap_or_default(),
            "device": self.settings["device"],
            "strict_cuda": self.settings["strict_cuda"],
            "gpu_duty": self.settings["gpu_duty"],
            "cpu_threads": self.settings["cpu_threads"],
        })
    }

    pub(super) fn start_clips(&mut self) {
        if self.clips.starting || self.clips.service.is_some() {
            return;
        }
        self.clips.starting = true;
        self.clips.error.clear();
        let tx = self.tx.clone();
        let config = self.clip_config();
        self.clips.config = config.clone();
        thread::spawn(move || {
            let _ = tx.send(Event::ClipService(Service::start(Some(config))));
        });
    }

    pub(super) fn start_music(&mut self) {
        if self.music.starting || self.music.service.is_some() {
            return;
        }
        self.music.starting = true;
        self.music.error.clear();
        let tx = self.tx.clone();
        thread::spawn(move || {
            let _ = tx.send(Event::MusicService(Service::start(None)));
        });
    }

    pub(super) fn check_music(&mut self, cx: &mut Context<Self>) {
        if self
            .clips
            .service
            .as_mut()
            .is_some_and(|s| s.child.try_wait().is_ok_and(|status| status.is_some()))
        {
            self.clips.surface = None;
            self.clips.service = None;
            self.clips.error = tr("Éditeur indisponible").to_owned();
            cx.notify();
        }
        if self.clips.service.is_some() {
            let config = self.clip_config();
            if self.clips.config != config
                && let Some(input) = self
                    .clips
                    .service
                    .as_mut()
                    .and_then(|s| s.child.stdin.as_mut())
                && writeln!(input, "{config}").is_ok()
            {
                self.clips.config = config;
                if let Some(view) = &self.clips.surface {
                    let _ = view.web.evaluate_script("window.clipComputeChanged?.()");
                }
            }
        }
        if self
            .music
            .service
            .as_mut()
            .is_some_and(|s| s.child.try_wait().is_ok_and(|status| status.is_some()))
        {
            self.music.overlay = None;
            self.music.still = None;
            self.music.surface = None;
            self.music.service = None;
            self.music.error = tr("Service musical indisponible").to_owned();
            cx.notify();
        }
    }

    pub(super) fn resume_music(&mut self) {
        if folder().is_ok_and(|p| p.join("widget.json").is_file()) {
            self.start_music()
        }
    }

    pub(super) fn editor_layout(
        &mut self,
        page: Page,
        w: &Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let keys = [
            self.key_for("record_key").to_owned(),
            self.key_for("clip_key").to_owned(),
        ];
        let light = cx.global::<Palette>().base == Palette::new(true).base;
        let tournament = page == Page::Tournament;
        let clips = page == Page::Clips;
        let (start_url, opening, error) = if clips {
            (
                self.clips.service.as_ref().map(|svc| svc.editor.clone()),
                self.clips.opening,
                &self.clips.error,
            )
        } else if tournament {
            (
                Some(tournament::URL.to_owned()),
                self.tournament.opening,
                &self.tournament.error,
            )
        } else {
            (
                self.music.service.as_ref().map(|svc| svc.editor.clone()),
                self.music.opening,
                &self.music.error,
            )
        };
        if self.editor_surface().is_none()
            && !opening
            && error.is_empty()
            && let Some(url) = start_url
        {
            match HasWindowHandle::window_handle(w) {
                Ok(handle) => {
                    let raw = handle.as_raw();
                    let (tx, events) = async_channel::unbounded();
                    // IPC and capture completion wake GPUI immediately, independently of
                    // the background job polling interval. The channel closes with the view.
                    cx.spawn(async move |desk, cx| {
                        while let Ok(event) = events.recv().await {
                            if desk
                                .update(cx, |s, cx| {
                                    if let Err(e) = s.apply(event, cx) {
                                        s.message = e.to_string();
                                    }
                                    cx.notify();
                                })
                                .is_err()
                            {
                                break;
                            }
                        }
                    })
                    .detach();
                    let bindings = keys.clone();
                    if clips {
                        self.clips.opening = true;
                    } else if tournament {
                        self.tournament.opening = true;
                    } else {
                        self.music.opening = true;
                    }
                    // WebView2 pumps Win32 messages during initialization. Run on the
                    // UI thread after GPUI has released the current frame and App.
                    cx.spawn(async move |desk, cx| {
                        if desk.upgrade().is_none() {
                            return;
                        }
                        // This foreground task runs on the thread of the live Desk window.
                        // Wry creates its own child HWND before pumping initialization messages.
                        let parent = unsafe { WindowHandle::borrow_raw(raw) };
                        let result = Surface::new(&url, light, bindings, tx, &parent);
                        let _ = desk.update(cx, move |s, cx| {
                            if clips {
                                s.clips.opening = false;
                                if s.clips
                                    .service
                                    .as_ref()
                                    .is_some_and(|svc| svc.editor == url)
                                {
                                    match result {
                                        Ok(view) => s.clips.surface = Some(Rc::new(view)),
                                        Err(e) => s.clips.error = e.to_string(),
                                    }
                                }
                                cx.notify();
                                return;
                            }
                            if tournament {
                                s.tournament.opening = false;
                                match result {
                                    Ok(surface) => s.tournament.surface = Some(Rc::new(surface)),
                                    Err(err) => s.tournament.error = format!("{err:#}"),
                                }
                                cx.notify();
                                return;
                            }
                            s.music.opening = false;
                            if s.music
                                .service
                                .as_ref()
                                .is_some_and(|svc| svc.editor == url)
                            {
                                match result {
                                    Ok(surface) => s.music.surface = Some(Rc::new(surface)),
                                    Err(error) => s.music.error = format!("{error:#}"),
                                }
                            }
                            cx.notify();
                        });
                    })
                    .detach();
                }
                Err(error) => {
                    if clips {
                        self.clips.error = error.to_string()
                    } else if tournament {
                        self.tournament.error = error.to_string()
                    } else {
                        self.music.error = error.to_string()
                    }
                }
            }
        }
        if let Some(surface) = self.editor_surface().cloned() {
            surface.appearance(light, keys);
            return div()
                .size_full()
                .bg(rgb(Palette::new(light).base))
                .child(
                    canvas(move |bounds, _, _| surface.place(bounds), |_, _, _, _| {}).size_full(),
                )
                .into_any_element();
        }
        let mut box_ = div()
            .size_full()
            .bg(rgb(Palette::new(light).base))
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap_3()
            .child(tr(if clips {
                "Clips"
            } else if tournament {
                "Tournois"
            } else {
                "Musique en direct"
            }));
        let error = if clips {
            &self.clips.error
        } else if tournament {
            &self.tournament.error
        } else {
            &self.music.error
        };
        if error.is_empty() {
            box_ = box_.child(tr("Ouverture du module…"));
        } else {
            box_ = box_
                .child(error.clone())
                .child(super::view::action("Réessayer", false, cx, move |s, _| {
                    if clips {
                        s.clips.error.clear();
                        s.start_clips();
                    } else if tournament {
                        s.tournament.error.clear();
                    } else {
                        s.music.error.clear();
                        s.start_music();
                    }
                    Ok(())
                }))
                .child(super::view::action(
                    "Installer WebView2",
                    false,
                    cx,
                    |_, cx| {
                        cx.open_url("https://developer.microsoft.com/microsoft-edge/webview2/");
                        Ok(())
                    },
                ));
        }
        box_.into_any_element()
    }
}
