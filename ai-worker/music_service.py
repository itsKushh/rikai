"""Local Rikai music editor and read-only OBS source. No AI runtime is loaded."""

import ctypes
from ctypes import wintypes
from functools import cache
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit
import webbrowser

import requests

from parent_pipe import command_lines
from spotify import Spotify

ASSETS = Path(__file__).with_name("music_assets")
APP_ASSETS = (
    Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1])) / "assets"
)
DEMO = [
    dict(title="Lisière", artist="Sillage", art="/asset/cover1.jpg", tint="#a48cca"),
    dict(
        title="Clair de Terre",
        artist="Atlas nocturne",
        art="/asset/cover2.jpg",
        tint="#6b8eb2",
    ),
    dict(
        title="Après minuit",
        artist="Vega Ensemble",
        art="/asset/cover0.jpg",
        tint="#a27f58",
    ),
]
LAYOUTS = ["Classique", "Compact", "Affiche", "Superposé", "Décalé", "Cassette", "Windows XP", "CMD", "Discord", "Ultra minimaliste"]
COVERS = ("Pochette", "Canvas", "Vinyle", "Aucune")
DEFAULT_COVERS = {"Superposé": "Vinyle", "Décalé": "Vinyle", "CMD": "Aucune", "Ultra minimaliste": "Aucune"}
OLD_LAYOUTS = {"Vinyle": "Superposé", "Vinyle décalé": "Décalé"}

DEFAULTS = dict(
    layout="Classique",
    covers={},
    canvasLookup=False,
    greeting="Bonne écoute !",
    minimalText="#f4f4f5",
    spin=True,
    direction="Horaire",
    tone="Sombre",
    font="Inter",
    size=21,
    artistSize=14,
    gap=6,
    glow=True,
    blur=True,
    indicator=True,
    dynamic=True,
    color="#73648c",
    enter="Glissement",
    exit="Fondu",
    change="Fondu",
    duration=380,
    hidePause=True,
    pauseDelay=3,
    onlyChange=False,
    showFor=8,
    idleTitle="Aucune musique",
    idleArtist="En attente de lecture",
    idleArt="",
    idleTint="#777789",
    idleMode="Afficher la carte",
)
MOTIONS = ["Fondu", "Glissement", "Échelle", "Aucune"]
PLAYBACK_LIFETIME = 15  # Several normal Spotify polls, including while paused.
CHOICES = dict(
    layout=LAYOUTS,
    greeting=["Bonne écoute !", "À l’antenne !", "Monte le son !"],
    direction=["Horaire", "Antihoraire"],
    tone=["Sombre", "Clair"],
    enter=["Dépliage", *MOTIONS],
    exit=["Retour en pochette", *MOTIONS],
    change=["Relève verticale", *MOTIONS],
    idleMode=["Afficher la carte", "Masquer la carte"],
)
LIMITS = dict(
    size=(14, 28),
    artistSize=(10, 18),
    gap=(0, 16),
    duration=(100, 1000),
    pauseDelay=(0, 30),
    showFor=(1, 60),
)
VISUAL = (
    "layout",
    "greeting",
    "minimalText",
    "spin",
    "direction",
    "tone",
    "font",
    "size",
    "artistSize",
    "gap",
    "glow",
    "blur",
    "indicator",
    "dynamic",
    "color",
    "enter",
    "exit",
    "change",
    "duration",
)


def atomic(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        name = tmp.name
        try:
            tmp.write(data)
            tmp.flush()
            os.fsync(tmp.fileno())
        except BaseException:
            tmp.close()
            Path(name).unlink(missing_ok=True)
            raise
    try:
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def protect(data, encrypt):
    """Encrypt or decrypt the refresh credential for the current Windows user with DPAPI."""

    class Blob(ctypes.Structure):
        _fields_ = [("length", wintypes.DWORD), ("data", ctypes.c_void_p)]

    mem = ctypes.create_string_buffer(data)
    source, dest = Blob(len(data), ctypes.addressof(mem)), Blob()
    api = ctypes.WinDLL("crypt32", use_last_error=True)
    func = api.CryptProtectData if encrypt else api.CryptUnprotectData
    if not func(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(dest)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(dest.data, dest.length)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(dest.data))


def validated(values):
    result = {}
    for k, v in values.items():
        if k == "layout" and isinstance(v, str):
            v = OLD_LAYOUTS.get(v, v)
        valid = k in DEFAULTS and type(v) is type(DEFAULTS[k])
        if valid and k in CHOICES:
            valid = v in CHOICES[k]
        if valid and k in LIMITS:
            valid = LIMITS[k][0] <= v <= LIMITS[k][1]
        if valid and k == "covers":
            valid = all(name in LAYOUTS and mode in COVERS for name, mode in v.items())
        if valid and k in ("color", "idleTint", "minimalText"):
            valid = re.fullmatch("#[a-fA-F0-9]{6}", v)
        if valid and k == "idleArt":
            valid = not v or (
                len(v) < 500000
                and re.fullmatch(r"data:image/jpeg;base64,[A-Za-z0-9+/=]+", v)
            )
        if valid and k in ("font", "idleTitle", "idleArtist"):
            valid = len(v) <= 120 and "\x00" not in v
        if not valid:
            raise ValueError("Réglage invalide")
        result[k] = v
    return result


def lookup_canvas(track_id, title, artist):
    """Public Artwork API. Never reuse the Spotify session or follow a redirect."""
    try:
        with requests.get(
            "https://artwork.boidu.dev/canvas",
            params={"s": title, "a": artist},
            auth=lambda request: request,
            allow_redirects=False, timeout=(3, 5), stream=True,
        ) as response:
            if response.status_code == 429:
                return "limited", ""
            if response.status_code != 200:
                return "error", ""
            body = bytearray()
            for chunk in response.iter_content(4096):
                body.extend(chunk)
                if len(body) > 16384:
                    return "error", ""
            data = json.loads(body)
        if not isinstance(data, dict) or data.get("trackId") != track_id:
            return "missing", ""
        url = data.get("videoUrl")
        if url is None:
            return "missing", ""
        if isinstance(url, str) and re.fullmatch(
            r"https://canvaz\.scdn\.co/upload/[a-zA-Z0-9_/-]+\.cnvs\.mp4", url
        ):
            return "ready", url
    except (requests.RequestException, ValueError, OSError, RecursionError):
        pass
    return "error", ""


class Music:
    def __init__(self, folder, clock=time.monotonic, cipher=protect):
        self.folder, self.clock, self.cipher = folder, clock, cipher
        folder.mkdir(parents=True, exist_ok=True)
        self.cv = threading.Condition()
        self.settings = DEFAULTS.copy()
        language = os.environ.get("RIKAI_MUSIC_LOCALE", "fr")
        if language in ("en", "es", "ru", "ja", "zh"):
            i = ("en", "es", "ru", "ja", "zh").index(language)
            labels = json.loads(
                (ASSETS / "music-locales.json").read_text(encoding="utf-8")
            )
            for k in ("idleTitle", "idleArtist"):
                self.settings[k] = labels[self.settings[k]][i]
        self.client_file = folder / "spotify-client-id.txt"
        self.client = ""
        if self.client_file.is_file():
            saved_client = self.client_file.read_text(encoding="utf-8", errors="replace").strip()
            if re.fullmatch(r"[a-fA-F0-9]{32}", saved_client):
                self.client = saved_client.lower()
        self.read_key = secrets.token_urlsafe(30)
        path = folder / "widget.json"
        if path.exists():
            saved = json.loads(path.read_text(encoding="utf-8"))
            self.settings.update(validated(saved["settings"]))
            self.read_key = saved["source"]
        self.edit_key = secrets.token_urlsafe(36)
        self.save()
        self.account, self.message = False, ""
        self.rev, self.sequence, self.event = 1, 0, ""
        self.index, self.track, self.identity, self.play = (
            0,
            DEMO[0],
            "demo-0",
            "playing",
        )
        self.started, self.paused, self.visible, self.deadline = (
            clock(),
            clock(),
            True,
            None,
        )
        self.session_start = clock()
        self.journal = {False: [], True: []}
        self.last_logged = {False: None, True: None}
        self.journal_revision = 0
        self.listener = ""
        self.canvas_target = None
        self.canvas_state, self.canvas_url = "", ""
        self.canvas_busy = False
        self.canvas_cache = {}
        self.canvas_backoff = 0
        self.log_track()
        self.connection = self.folder / "spotify-session.bin"
        self.fresh_until = None
        refresh = ""
        if self.client and self.connection.exists():
            try:
                entry = json.loads(cipher(self.connection.read_bytes(), False))
                if entry["client"].lower() == self.client:
                    refresh = entry["refresh"]
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                self.message = "Session expirée. Reconnectez Spotify."
        self.spotify = Spotify(
            self.client, refresh, self.vault, self.set_play, self.status, profile=self.set_profile
        )
        if refresh:
            self.status("", True)
        with self.cv:
            self.schedule()

    def save(self):
        atomic(
            self.folder / "widget.json",
            json.dumps(
                dict(settings=self.settings, source=self.read_key),
                ensure_ascii=False,
            ).encode(),
        )

    def vault(self, client, refresh):
        if refresh:
            atomic(
                self.connection,
                self.cipher(
                    json.dumps(dict(client=client, refresh=refresh)).encode(), True
                ),
            )
        else:
            self.connection.unlink(missing_ok=True)

    def configure_client(self, value):
        if not isinstance(value, str) or not re.fullmatch(r"[a-fA-F0-9]{32}", value.strip()):
            raise ValueError("Client ID Spotify invalide")
        value = value.strip().lower()
        with self.spotify.lock:
            if self.account:
                raise ValueError("Déconnectez Spotify pour changer d’application.")
            if self.client == value:
                return
            self.spotify.disconnect()  # Invalidate outstanding callbacks for the previous app.
            atomic(self.client_file, value.encode("ascii"))
            self.client = self.spotify.client = value
            with self.cv:
                self.touch()

    def touch(self, event=None):
        self.rev += 1
        if event is not None:
            self.sequence += 1
            self.event = event
        self.cv.notify_all()

    def status(self, message, account):
        with self.cv:
            if self.message == message and (account is None or self.account == account):
                return
            self.message = message
            if account is not None and account != self.account:
                self.listener = ""
                self.journal[True].clear()
                self.last_logged[True] = None
                self.journal_revision += 1
                self.account = account
                self.fresh_until = None
                if account:
                    self.set_play("unknown", "", None)
                else:
                    self.set_play("playing", f"demo-{self.index}", DEMO[self.index])
            self.touch()

    def set_profile(self, name):
        with self.cv:
            if self.listener != name:
                self.listener = name
                self.touch()

    def log_track(self):
        if self.play == "idle":
            self.last_logged[self.account] = None
        if self.play != "playing" or not self.track or self.last_logged[self.account] == self.identity:
            return
        self.journal[self.account].append({
            "seconds": max(0, int(self.clock() - self.session_start)),
            "title": self.track.get("title", ""),
            "artist": self.track.get("artist", ""),
        })
        self.last_logged[self.account] = self.identity
        self.journal_revision += 1

    def set_play(self, play, identity, track, progress=0, *, artwork_only=False):
        with self.cv:
            if artwork_only:
                if not self.account or (play, identity) != (self.play, self.identity):
                    return
            elif self.account and play != "unknown":
                self.fresh_until = self.clock() + PLAYBACK_LIFETIME
            if (self.play, self.identity, self.track) == (play, identity, track):
                return
            changed = identity != self.identity
            if changed:
                self.started = self.clock() - progress
            if play == "paused" and self.play != "paused":
                self.paused = self.clock()
            self.play, self.identity, self.track = play, identity, track
            self.log_track()
            self.schedule("change" if changed and play != "idle" else "")

    def schedule(self, event=""):
        now, cfg = self.clock(), self.settings
        deadlines = []
        if self.play != "idle" and cfg["onlyChange"]:
            deadlines.append(self.started + cfg["showFor"])
        if self.play == "paused" and cfg["hidePause"]:
            deadlines.append(self.paused + cfg["pauseDelay"])
        self.deadline = min(deadlines) if deadlines else None
        visible = self.play != "unknown" and (
            (self.deadline is None or now < self.deadline)
            if self.play != "idle"
            else cfg["idleMode"] == "Afficher la carte"
        )
        if not visible:
            self.deadline = None
        if self.visible != visible:
            event = "in" if visible else "out"
        self.visible = visible
        self.sync_canvas()
        self.touch(event if event else None)

    def sync_canvas(self):
        # Called under cv. Old settings selecting Canvas only enabled the demo.
        cfg = self.settings
        track = self.track or {}
        target = None
        if not self.account or not cfg["canvasLookup"]:
            self.canvas_cache.clear()
        elif (
            self.visible
            and cfg["covers"].get(cfg["layout"]) == "Canvas"
            and track.get("spotify")
            and track.get("title")
            and track.get("artist")
        ):
            match = re.fullmatch(r"spotify:track:([a-zA-Z0-9]{22})", self.identity)
            if match:
                target = (match[1], track["title"], track["artist"])
        if target == self.canvas_target:
            return
        self.canvas_target = target
        self.canvas_state, self.canvas_url = "", ""
        if not target:
            return
        if target[0] in self.canvas_cache:
            self.canvas_state, self.canvas_url = self.canvas_cache[target[0]]
        elif self.clock() < self.canvas_backoff:
            self.canvas_state = "limited"
        else:
            self.canvas_state = "loading"
            if not self.canvas_busy:
                self.canvas_busy = True
                threading.Thread(target=self.resolve_canvas, daemon=True).start()

    def resolve_canvas(self):
        # One request at a time. Rapid skips replace the pending track.
        while True:
            with self.cv:
                if self.canvas_state != "loading":
                    self.canvas_busy = False
                    return
                target = self.canvas_target
            state, url = lookup_canvas(*target)
            with self.cv:
                if state == "limited":
                    self.canvas_backoff = self.clock() + 60
                    if self.canvas_state != "loading":
                        continue
                elif target != self.canvas_target:
                    continue
                if state in ("ready", "missing"):
                    if len(self.canvas_cache) >= 64:
                        self.canvas_cache.pop(next(iter(self.canvas_cache)))
                    self.canvas_cache[target[0]] = state, url
                self.canvas_state, self.canvas_url = state, url
                self.touch()

    def change(self, patch):
        patch = validated(patch)
        with self.cv:
            old = self.settings
            self.settings = {**old, **patch}
            try:
                self.save()
            except OSError:
                self.settings = old
                raise
            self.schedule()

    def demo(self, action):
        with self.cv:
            if self.account:
                raise ValueError("Spotify est connecté")
            if action == "next":
                self.index = (self.index + 1) % len(DEMO)
            play = (
                "idle"
                if action == "idle"
                else "paused"
                if action == "play" and self.play == "playing"
                else "playing"
            )
            self.set_play(
                play,
                "" if play == "idle" else f"demo-{self.index}",
                None if play == "idle" else DEMO[self.index],
            )

    def snapshot(self, after, editor):
        limit = self.clock() + 12
        with self.cv:
            while True:
                now = self.clock()
                if self.fresh_until is not None and now >= self.fresh_until:
                    self.fresh_until = None
                    self.set_play("unknown", "", None)
                if self.deadline is not None and now >= self.deadline:
                    self.schedule()
                if after != self.rev or now >= limit:
                    break
                wake_at = min(limit, self.deadline or limit, self.fresh_until or limit)
                self.cv.wait(max(0.01, wake_at - now))
            cfg = self.settings
            track = self.track or dict(
                title=cfg["idleTitle"],
                artist=cfg["idleArtist"],
                art=cfg["idleArt"],
                tint=cfg["idleTint"],
            )
            frame = dict(
                rev=self.rev,
                sequence=self.sequence,
                build=music_build(),
                event=self.event,
                visible=self.visible,
                play=self.play,
                cfg={k: cfg[k] for k in VISUAL},
                track=track,
            )
            layout = cfg["layout"]
            if self.canvas_url:
                frame["track"] = {**track, "canvas": self.canvas_url}
            frame["cfg"]["cover"] = cfg["covers"].get(layout, DEFAULT_COVERS.get(layout, "Pochette"))
            if layout == "CMD":
                frame["cfg"]["listener"] = (self.listener or "Invité") if self.account else ("Camille" if editor else "")
            # The editor may simulate playback. An OBS source only receives confirmed data.
            if self.play == "unknown" or (not editor and not self.account):
                frame.update(
                    play="unknown", visible=False, event="",
                    track=dict(title="", artist="", art="", tint="#777789"),
                )
            if editor:
                frame.update(
                    settings=cfg,
                    canvasState=self.canvas_state,
                    account=self.account,
                    journalRevision=self.journal_revision,
                    clientConfigured=bool(self.client),
                    message=self.message,
                    source="/obs/" + self.read_key,
                )
            return frame


ICONS = set(
    "sliders-3-vertical xmark music-note media-play media-pause arrow shape-square text folder-open duplicate check chevron-down layout-sidebar clock-rotate-anticlockwise".split()
)
FILES = {
    "editor.css",
    "skins.css",
    "appearance.css",
    "color.js",
    "color.css",
    "canvas0.mp4",
    "canvas1.mp4",
    "canvas2.mp4",
    "widget.css",
    "widget.js",
    "editor.js",
    "viewer.js",
    "music-locales.json",
    "cover0.jpg",
    "cover1.jpg",
    "cover2.jpg",
}
@cache
def music_build():
    digest = hashlib.sha256()
    for name in sorted(p.name for p in ASSETS.iterdir() if p.suffix in {".html", ".js", ".css", ".json"}):
        digest.update((ASSETS / name).read_bytes())
    return digest.hexdigest()[:16]


CSP = (
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: https://i.scdn.co https://image-cdn-ak.spotifycdn.com https://image-cdn-fa.spotifycdn.com; "
    "media-src 'self' https://canvaz.scdn.co; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass  # The editor/source addresses and OAuth callback query are private.

    def output(self, code, body=b"", mime="text/plain; charset=utf-8", cache=False):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header(
            "Cache-Control", "private, max-age=3600" if cache else "no-store"
        )
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if body:
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def send_json(self, value, code=200):
        self.output(
            code, json.dumps(value, ensure_ascii=False).encode(), "application/json"
        )

    def local(self):
        return self.headers.get("Host") == self.server.host

    def editor(self):
        key = self.headers.get("X-Rikai-Editor", "")
        return key.isascii() and hmac.compare_digest(key, self.server.music.edit_key)

    def do_GET(self):
        if not self.local():
            return self.output(403)
        music = self.server.music
        target = urlsplit(self.path)
        path = target.path
        args = dict((k, v[0]) for k, v in parse_qs(target.query).items())
        if path == "/" and ("code" in args or "error" in args):
            try:
                music.spotify.callback(args)
                msg = "Spotify est connecté. Vous pouvez revenir dans Rikai."
            except (ValueError, KeyError, OSError):
                msg = "Connexion interrompue. Revenez dans Rikai pour réessayer."
            return self.output(200, msg.encode())
        if path == "/edit/" + music.edit_key or path == "/obs/" + music.read_key:
            page = "editor.html" if path.startswith("/edit/") else "overlay.html"
            return self.output(
                200, (ASSETS / page).read_bytes().replace(b"__MUSIC_BUILD__", music_build().encode()),
                "text/html; charset=utf-8"
            )
        if path == "/api/journal" and self.editor():
            with music.cv:
                journal = {
                    "revision": music.journal_revision,
                    "demo": not music.account,
                    "entries": list(reversed(music.journal[music.account])),
                }
            return self.send_json(journal)
        editor = path == "/api/state" and self.editor()
        if editor or path == "/obs/" + music.read_key + "/state":
            try:
                after = int(args.get("after", "-1"))
            except ValueError:
                return self.output(400)
            result = music.snapshot(after, editor)
            if result["rev"] == after:
                return self.output(204)
            return self.send_json(result)
        if path.startswith("/asset/"):
            name = path[7:]
            if name in FILES:
                file = ASSETS / name
            elif name == "Inter.ttf":
                file = APP_ASSETS / "inter" / name
            elif name.endswith(".svg") and name[:-4] in ICONS:
                file = APP_ASSETS / "nucleo" / name
            else:
                return self.output(404)
            return self.output(
                200,
                file.read_bytes(),
                {
                    ".js": "text/javascript",
                    ".css": "text/css",
                    ".svg": "image/svg+xml",
                    ".ttf": "font/ttf",
                    ".json": "application/json",
                    ".jpg": "image/jpeg",
                    ".mp4": "video/mp4",
                }[file.suffix],
                True,
            )
        self.output(404)

    def do_POST(self):
        origin = "http://" + self.server.host
        if (
            not self.local()
            or self.headers.get("Origin") != origin
            or not self.editor()
        ):
            return self.output(403)
        music = self.server.music
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if not 0 < n < 550000:
                return self.output(413)
            data = json.loads(self.rfile.read(n))
            if self.path == "/api/settings":
                music.change(data)
                return self.send_json(music.snapshot(-1, True))
            elif self.path == "/api/demo" and data["action"] in (
                "next",
                "play",
                "idle",
            ):
                music.demo(data["action"])
            elif self.path == "/api/login":
                with music.spotify.lock:
                    url = music.spotify.begin(music.client, origin + "/")
                if not webbrowser.open(url):
                    raise ValueError("Impossible d’ouvrir le navigateur")
            elif self.path == "/api/application":
                music.configure_client(data["client"])
                return self.send_json(music.snapshot(-1, True))
            elif self.path == "/api/dashboard":
                if not webbrowser.open("https://developer.spotify.com/dashboard"):
                    raise ValueError("Impossible d’ouvrir le navigateur")
            elif self.path == "/api/disconnect":
                music.spotify.disconnect()
            elif self.path == "/api/track":
                with music.cv:
                    url = (music.track or {}).get("url", "")
                if (
                    urlsplit(url).scheme == "https"
                    and urlsplit(url).hostname == "open.spotify.com"
                ):
                    webbrowser.open(url)
            else:
                return self.output(404)
        except (ValueError, AttributeError, TypeError, KeyError) as err:
            return self.send_json({"error": str(err)}, 400)
        except OSError:
            return self.send_json({"error": "Écriture des réglages impossible"}, 500)
        self.send_json({"ok": True})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = (
        False  # Never take another instance's callback port on Windows.
    )

    def __init__(self, music, port=43821):
        super().__init__(("127.0.0.1", port), Handler)
        self.music = music
        self.host = f"127.0.0.1:{self.server_port}"


def run(folder):
    try:
        music = Music(Path(folder))
        srv = Server(music)
    except OSError as err:
        print(json.dumps({"error": str(err)}), flush=True)
        return 1
    threading.Thread(target=music.spotify.run, daemon=True).start()
    stopping = threading.Event()

    def watch_parent():
        try:
            for _ in command_lines(stopping, interval=0.25):
                pass
        finally:
            srv.shutdown()

    threading.Thread(target=watch_parent, daemon=True).start()
    print(
        json.dumps({"editor": "http://" + srv.host + "/edit/" + music.edit_key}),
        flush=True,
    )
    try:
        srv.serve_forever()
    finally:
        stopping.set()
        srv.server_close()
    return 0
