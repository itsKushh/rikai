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
    pub(super) error: String,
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
        "text/javascript; charset=utf-8" => ["tournament/locales.js","tournament/controls.js","tournament/engine.js","tournament/tournament.js","tournament/editor.js","tournament/pdf-lib.min.js"],
        "font/ttf" => ["inter/Inter.ttf"],
        "image/svg+xml" => ["nucleo/trophy.svg","nucleo/calendar-days.svg","nucleo/gift.svg","nucleo/stopwatch.svg","nucleo/users.svg","nucleo/sliders-3-vertical.svg","nucleo/plus.svg","nucleo/duplicate.svg","nucleo/import.svg","nucleo/download.svg","nucleo/pencil.svg","nucleo/media-play.svg","nucleo/arrow.svg","nucleo/trash.svg","nucleo/chevron-left.svg","nucleo/chevron-right.svg","nucleo/chevron-down.svg","nucleo/xmark.svg","nucleo/check.svg","nucleo/magnifier.svg","nucleo/dots-vertical.svg"],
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
