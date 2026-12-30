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
import music_studio as studio
import music_keys

from parent_pipe import command_lines
from spotify import AUTH_TIMEOUT, Spotify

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
COVERS = ("Pochette", "Canvas", "Vinyle", "CD illustré", "CD miroir", "Aucune")
DEFAULT_COVERS = {"Cinématique": "Aucune", "Superposé": "Vinyle", "Décalé": "Vinyle", "CMD": "Aucune", "Ultra minimaliste": "Aucune"}
OLD_LAYOUTS = {"Vinyle": "Superposé", "Vinyle décalé": "Décalé"}

DEFAULTS = dict(
    layout="Classique",
    covers={},
    canvasLookup=False,
    canvasDetails=False,
    canvasLocal=False,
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
LAYOUTS.extend(studio.LAYOUTS)
for phase in ("enter", "exit", "change"):
    CHOICES[phase].extend(studio.MOTIONS)
CHOICES.update(studio.CHOICES)
LIMITS.update(studio.LIMITS)
DEFAULTS.update(studio.DEFAULTS)
VISUAL = (*studio.DEFAULTS,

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
    # The former standalone CD player is now the offset player with a CD sleeve.
    # Migrate profiles and imported presets without touching their OBS keys.
    if not isinstance(values, dict) or not isinstance(values.get("covers", {}), dict):
        raise ValueError("Réglage invalide")
    values = values.copy()
    # Preview builds had a scene selector. All cinematic profiles now use titles.
    if values.get("cinema") in ("Générique", "Pellicule 35 mm", "Projection", "Bannière"):
        del values["cinema"]
    retired = "CD transparent"
    if values.get("layout") == retired:
        values["layout"] = "Décalé"
        values["covers"] = {**values.get("covers", {}), "Décalé": "CD illustré"}
    for key in ("covers", "positions"):
        if isinstance(values.get(key), dict) and retired in values[key]:
            entries = values[key].copy()
            old = entries.pop(retired)
            entries.setdefault("Décalé", "CD illustré" if key == "covers" else old)
            values[key] = entries
    result = {}
    for k, v in values.items():
        if k == "layout" and isinstance(v, str):
            v = OLD_LAYOUTS.get(v, v)
        valid = k in DEFAULTS and type(v) is type(DEFAULTS[k])
        if valid and k in CHOICES:
            valid = v in CHOICES[k]
        if valid and k in LIMITS:
            valid = LIMITS[k][0] <= v <= LIMITS[k][1]
        if valid and k == "positions":
            valid = studio.valid_positions(v, LAYOUTS)
        if valid and k == "motion":
            valid = studio.valid_motion(v)
        if valid and k == "covers":
            valid = all(name in LAYOUTS and mode in COVERS for name, mode in v.items())
        if valid and k in (
            "color", "idleTint", "minimalText", "progressColor",
            "queueColor", "queueText", "historyColor", "historyText",
        ):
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


CANVAS_URL = re.compile(r"https://canvaz\.scdn\.co/upload/[a-zA-Z0-9_/-]+(?:\.cnvs)?\.mp4")
CANVAS_ORIGINS = {"https://xpui.app.spotify.com", "https://open.spotify.com"}
TRACK_URI = re.compile(r"spotify:track:([a-zA-Z0-9]{22})")


def canvas_queries(title, artist, primary, album, seconds):
    """Keep Spotify's display strings untouched. Limit fallback requests per song."""
    details = {}
    if album:
        details["al"] = album
    if seconds:
        details["d"] = seconds
    simple = re.sub(
        r"\s*[\[(](?:feat\.?|ft\.?|featuring|with)\s+[^\])]+[\])]", "", title, flags=re.I
    ).strip()
    candidates = [
        (title, primary, details),
        (title, primary, {}),
        (simple or title, primary, details),
        (title, artist, {}),
    ]
    seen = []
    for query in candidates:
        if query not in seen:
            seen.append(query)
            yield query


def lookup_canvas(track_id, title, artist, *, details=None, linked=None):
    """Public Artwork API. Never reuse the Spotify session or follow a redirect."""
    try:
        with requests.get(
            "https://artwork.boidu.dev/canvas",
            params={"s": title, "a": artist, **(details or {})},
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
        if not isinstance(data, dict):
            return "error", ""
        # Only Spotify can establish equivalence between regional editions.
        found = data.get("trackId")
        if found != track_id and not (linked and found == linked):
            return "mismatch", ""
        url = data.get("videoUrl")
        if url is None:
            return "missing", ""
        if isinstance(url, str) and CANVAS_URL.fullmatch(url):
            return "ready", url
    except (requests.RequestException, ValueError, OSError, RecursionError):
        pass
    return "error", ""


class Music:
    def __init__(self, folder, clock=time.monotonic, cipher=protect):
        self.folder, self.clock, self.cipher = folder, clock, cipher
        folder.mkdir(parents=True, exist_ok=True)
        self.cv = threading.Condition()
        self.active = studio.Profile("Principal", DEFAULTS.copy())
        self.profiles = [self.active]
        self.keys, self.conflicts, self.presets = {}, [], {}
        self.variants = []
        self.registry = music_keys.Registry(self)
        self.reserved = set()
        self.recent = []
        self.previous_track = None
        self.resumed = -1e9
        self.anchor = self.last_sync = clock()
        self.offset = 0
        self.next_track, self.queue_status = None, ""
        self.queue_access, self.access_until = "", None
        self.queue_generation = 0
        self.queue_requested = False
        language = os.environ.get("RIKAI_MUSIC_LOCALE", "fr")
        self.caption = {k:k for k in ("À suivre", "Précédemment")}
        if language in ("en", "es", "ru", "ja", "zh"):
            i = ("en", "es", "ru", "ja", "zh").index(language)
            labels = json.loads(
                (ASSETS / "music-locales.json").read_text(encoding="utf-8")
            )
            self.caption = {k:labels.get(k, [k]*5)[i] for k in self.caption}
            for k in ("idleTitle", "idleArtist"):
                self.settings[k] = labels[self.settings[k]][i]
        self.client_file = folder / "spotify-client-id.txt"
        self.client = ""
        if self.client_file.is_file():
            saved_client = self.client_file.read_text(encoding="utf-8", errors="replace").strip()
            if re.fullmatch(r"[a-fA-F0-9]{32}", saved_client):
                self.client = saved_client.lower()
        self.base = self.settings.copy()
        self.canvas_key = secrets.token_urlsafe(32)
        path = folder / "widget.json"
        if path.exists():
            saved = json.loads(path.read_text(encoding="utf-8"))
            self.settings.update(validated(saved["settings"]))
            self.active.key = saved["source"]
            self.active.name = saved.get("name", self.active.name)
            self.active.id = saved.get("id", self.active.id)
            for item in saved.get("others", []):
                self.profiles.append(studio.Profile(item["name"], {**self.base, **validated(item["settings"])},
                                                    item["source"], item["id"]))
            self.active = next((p for p in self.profiles if p.id == saved.get("selected")), self.active)
            self.keys = music_keys.validate(saved.get("keys", {}))
            variants = ("Décalé" if v == "CD transparent" else v for v in saved.get("variants", []))
            self.variants = list(dict.fromkeys(v for v in variants if v in LAYOUTS))
            self.presets = {k: validated(v) for k, v in saved.get("presets", {}).items()}
            key = saved.get("canvasKey")
            if isinstance(key, str) and re.fullmatch(r"[a-zA-Z0-9_-]{43}", key):
                self.canvas_key = key
        self.edit_key = secrets.token_urlsafe(36)
        self.save()
        self.account, self.message = False, ""
        self.rev = 1
        self.index, self.track, self.identity, self.play = (
            0,
            DEMO[0],
            "demo-0",
            "playing",
        )
        self.started, self.paused, self.deadline = (
            clock(),
            clock(),
            None,
        )
        self.session_start = clock()
        self.journal = {False: [], True: []}
        self.last_logged = {False: None, True: None}
        self.journal_revision = 0
        self.listener = ""
        self.canvas_target = self.local_uri = None
        self.canvas_state, self.canvas_url = "", ""
        self.canvas_busy = False
        self.canvas_cache = {}
        self.canvas_backoff = self.canvas_retry = 0
        self.canvas_failures = 0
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
        self.spotify.queue = self.update_queue
        self.spotify.queue_access = self.set_queue_access
        self.spotify.new_session = self.reset_listener
        if refresh:
            self.status("", True)
        with self.cv:
            self.schedule()

    @property
    def settings(self):
        return self.active.settings

    @property
    def read_key(self):
        return self.active.key

    @property
    def visible(self):
        return self.active.visible

    @property
    def event(self):
        return self.active.event

    @property
    def sequence(self):
        return self.active.sequence

    def source(self, key):
        with self.cv:
            return next((p for p in self.profiles if p.key == key), None)

    def save(self):
        if self.settings["canvasLocal"]:
            # Prepare an extension for manual installation. Never modify Spotify.
            path = self.folder / "rikai-canvas.js"
            script = (ASSETS / "rikai-canvas.js").read_bytes()
            script = script.replace(b"__CANVAS_KEY__", self.canvas_key.encode("ascii"))
            if not path.exists() or path.read_bytes() != script:
                atomic(path, script)
        atomic(
            self.folder / "widget.json",
            json.dumps(
                dict(settings=self.profiles[0].settings, source=self.profiles[0].key, canvasKey=self.canvas_key,
                     id=self.profiles[0].id, name=self.profiles[0].name, selected=self.active.id,
                     others=[dict(name=p.name, settings=p.settings, source=p.key, id=p.id) for p in self.profiles[1:]],
                     presets=self.presets, variants=self.variants, keys=self.keys),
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

    def touch(self):
        self.rev += 1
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
                self.previous_track = None
                self.queue_status = ""
                self.recent.clear()
                self.account = account
                if not account:
                    self.queue_access, self.access_until = "", None
                self.fresh_until = None
                if account:
                    self.set_play("unknown", "", None)
                else:
                    self.set_play("playing", f"demo-{self.index}", DEMO[self.index])
            self.touch()

    def reset_listener(self):
        # A second authorization can select a different account.
        with self.cv:
            if self.account:
                self.recent.clear()
                self.previous_track = None
                self.journal[True].clear()
                self.last_logged[True] = None
                self.journal_revision += 1
                self.fresh_until = None
                self.queue_status = ""
                self.set_play("unknown", "", None)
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
            now = self.clock()
            changed = identity != self.identity
            if (self.play, self.identity, self.track) == (play, identity, track):
                if self.canvas_retry and now >= self.canvas_retry:
                    self.sync_canvas()
                    self.touch()
                if (artwork_only or not self.account or not track
                        or (abs(self.elapsed() - progress) < .65 and (play != "playing" or now - self.last_sync < 10))):
                    return
            loop = (not changed and not artwork_only and self.total() > 5
                    and self.elapsed() >= self.total() - 3 and progress < 3)
            if not artwork_only:
                if not self.account and not changed:
                    progress = self.elapsed()
                self.offset, self.anchor, self.last_sync = progress, now, now
            if changed or loop:
                self.started = now - progress
                self.resumed = -1e9
                self.invalidate_queue()
                for p in self.profiles:
                    p.recalled = -1e9
            elif self.play == "paused" and play == "playing":
                self.resumed = now
            if play == "paused" and (changed or self.play != "paused"):
                self.paused = now
            self.play, self.identity, self.track = play, identity, track
            if play == "playing" and track:
                if self.previous_track and self.previous_track[0] != identity:
                    self.recent = [self.previous_track[1], *self.recent[:2]]
                self.previous_track = identity, {k: track.get(k, "") for k in ("title", "artist", "art")}
            self.log_track()
            self.schedule("change" if (changed or loop) and play != "idle" else "")

    def total(self):
        if not self.account:
            return 180 if self.track else 0
        ms = (self.track or {}).get("_canvas", (None, None, None))[2]
        return ms / 1000 if type(ms) is int and ms > 0 else 0

    def elapsed(self):
        return self.offset + (self.clock() - self.anchor if self.play == "playing" else 0)

    def schedule(self, event="", target=None):
        now, elapsed = self.clock(), self.elapsed()
        deadlines = []
        can_share = not self.account or bool(TRACK_URI.fullmatch(self.identity))
        for p in self.profiles:
            deadlines.extend(p.plan(
                now, self.play, elapsed, self.total(), self.paused, self.resumed,
                event if target is None or p is target else "",
                queue_ready=not self.account or self.next_track is not None,
                history_count=len(self.recent), can_share=can_share,
            ))
        self.deadline = min(deadlines, default=None)
        if self.queue_requested and not self.queue_enabled():
            self.invalidate_queue()
        self.queue_requested = self.queue_enabled()
        self.sync_canvas()
        self.touch()

    def queue_enabled(self):
        return any(p.settings["queue"] for p in self.profiles)

    def set_queue_access(self, state, *, refreshed=False):
        with self.cv:
            # Refreshes from an older token must not finish an open consent flow.
            if refreshed and self.queue_access in ("pending", "failed", "denied"):
                return
            timeout = {"pending": AUTH_TIMEOUT, "verifying": 35}.get(state)
            self.access_until = self.clock() + timeout if timeout else None
            if self.queue_access != state:
                self.queue_access = state
                self.touch()

    def invalidate_queue(self):
        self.next_track = None
        if self.queue_status not in ("scope", "limited"):
            self.queue_status = ""
        self.queue_generation += 1

    def update_queue(self, identity, token=None, result=None, status=""):
        with self.cv:
            # Permission and rate limits apply to the session, even if a skip
            # occurred during the request. Track data remains generation-bound.
            if status in ("scope", "limited"):
                if status == "scope" and self.queue_access not in ("pending", "failed"):
                    self.set_queue_access("denied" if self.queue_access in ("granted", "verifying", "denied")
                                          else "missing")
                if self.queue_status != status:
                    self.next_track, self.queue_status = None, status
                    self.schedule()
                return None
            if not self.queue_enabled() or identity != self.identity or not TRACK_URI.fullmatch(identity):
                return None
            if token is None:
                # One opt-in permission check, then refresh near the announcement.
                window = max(p.settings["queueFor"] for p in self.profiles if p.settings["queue"])
                if self.queue_status in ("ready", "empty") and self.total() - self.elapsed() > window + 8:
                    return None
                return self.queue_generation
            if token == self.queue_generation and status in ("ready", "empty") and self.queue_access != "pending":
                self.set_queue_access("granted")
            if token == self.queue_generation and (result, status) != (self.next_track, self.queue_status):
                self.next_track, self.queue_status = result, status
                # A late response can land inside the announcement window.
                self.schedule()

    def canvas_track_id(self):
        if (
            self.account and (self.track or {}).get("spotify")
            and any(p.wants_canvas() for p in self.profiles)
        ):
            match = TRACK_URI.fullmatch(self.identity)
            if match:
                return match[1]
        return None

    def local_canvas(self, data):
        with self.cv:
            if not self.settings["canvasLocal"] or not self.canvas_track_id() or not isinstance(data, dict):
                return 204
            if data.get("uri") != self.identity or self.canvas_state == "local":
                return 204
            if "url" not in data:
                return 202
            url = data["url"]
            if not isinstance(url, str) or not CANVAS_URL.fullmatch(url):
                return 400
            self.canvas_target = None
            self.canvas_retry = 0
            self.canvas_state, self.canvas_url = "local", url
            self.local_uri = self.identity
            self.touch()
            return 204

    def sync_canvas(self):
        # Called under cv. Neither source is enabled by selecting the demo.
        cfg = self.settings
        track_id = self.canvas_track_id()
        track = self.track or {}
        target = None
        if not self.account or not cfg["canvasLookup"]:
            self.canvas_cache.clear()
        if self.canvas_state == "local":
            if cfg["canvasLocal"] and track_id and self.local_uri == self.identity:
                return
            self.canvas_state, self.canvas_url = "", ""
            self.local_uri = None
        if track_id and cfg["canvasLookup"] and track.get("title") and track.get("artist"):
            primary, album, duration, linked = track.get("_canvas", ("", "", None, None))
            seconds = round(duration / 1000) if type(duration) is int and duration > 0 else None
            if not cfg["canvasDetails"]:
                album = seconds = None
            if not isinstance(linked, str) or not re.fullmatch(r"[a-zA-Z0-9]{22}", linked):
                linked = None
            target = (
                track_id, track["title"], track["artist"],
                primary or track["artist"], album, seconds, linked,
            )
        now = self.clock()
        if target == self.canvas_target:
            if not self.canvas_retry or now < self.canvas_retry:
                return
        else:
            self.canvas_failures = 0
        self.canvas_retry = 0
        self.canvas_target = target
        self.canvas_state, self.canvas_url = "", ""
        if not target:
            return
        cached = self.canvas_cache.get(target)
        if cached and now < cached[2]:
            self.canvas_state, self.canvas_url, self.canvas_retry = cached
        elif now < self.canvas_backoff:
            self.canvas_state = "limited"
            self.canvas_retry = self.canvas_backoff
        else:
            self.canvas_state = "loading"
            if not self.canvas_busy:
                self.canvas_busy = True
                threading.Thread(target=self.resolve_canvas, daemon=True).start()

    def resolve_canvas(self):
        # One request at a time. Recheck consent and playback between fallbacks.
        while True:
            with self.cv:
                if self.canvas_state != "loading":
                    self.canvas_busy = False
                    return
                target = self.canvas_target
            track_id, title, artist, primary, album, seconds, linked = target
            state, url = "", ""
            for name, performer, details in canvas_queries(title, artist, primary, album, seconds):
                with self.cv:
                    if target is not self.canvas_target:
                        break
                state, url = lookup_canvas(track_id, name, performer, details=details, linked=linked)
                if state != "mismatch":
                    break
            with self.cv:
                now = self.clock()
                if state == "limited":
                    self.canvas_backoff = now + 60
                    if self.canvas_state != "loading":
                        continue
                    self.canvas_retry = self.canvas_backoff
                elif target is not self.canvas_target:
                    continue
                elif state == "error":
                    self.canvas_failures += 1
                    self.canvas_retry = now + (10, 30, 120, 600)[min(3, self.canvas_failures - 1)]
                else:
                    self.canvas_failures = 0
                    self.canvas_retry = now + (3600 if state == "ready" else 600)
                    if len(self.canvas_cache) >= 64 and target not in self.canvas_cache:
                        self.canvas_cache.pop(next(iter(self.canvas_cache)))
                    self.canvas_cache[target] = state, url, self.canvas_retry
                self.canvas_state, self.canvas_url = state, url
                self.touch()

    def change(self, patch, selected=None):
        patch = validated(patch)
        with self.cv:
            if selected and self.active.id != selected:
                raise ValueError("Profil modifié")
            old = [p.settings for p in self.profiles]
            shared = {k: patch[k] for k in studio.CONSENT if k in patch}
            for p in self.profiles:
                p.settings = {**p.settings, **(patch if p is self.active else shared)}
            try:
                self.save()
            except OSError:
                for p, settings in zip(self.profiles, old):
                    p.settings = settings
                raise
            self.schedule()

    def studio_action(self, data, selected):
        with self.cv:
            p = self.active
            if p.id != selected:
                raise ValueError("Profil modifié")
            action = data["action"]
            name = " ".join(data.get("name", "").split())
            if action in ("create", "duplicate", "rename", "savePreset", "renamePreset", "import"):
                existing = [*studio.PRESETS, *self.presets] if action in ("savePreset", "renamePreset", "import") else [
                    a.name for a in self.profiles if a != p or action != "rename"]
                if not 1 <= len(name) <= 48 or name.casefold() in {v.casefold() for v in existing}:
                    raise ValueError("Nom invalide ou déjà utilisé")
            if action == "bindings":
                keys = data["bindings"]
                if not isinstance(keys, list) or not all(isinstance(k, str) for k in keys):
                    raise ValueError("Raccourci invalide")
                self.reserved = {key.lower() for key in keys}
                self.registry.changed.set()
                return
            if action == "apply":
                key = data["preset"]
                cfg = self.presets[key] if key in self.presets else {**self.base, **studio.PRESETS[key]}
                self.change({k: v for k, v in cfg.items() if k not in studio.CONSENT and not k.startswith("idle")})
                p.last_preset = key
                return
            old = self.profiles[:], p, p.name, self.presets.copy(), self.keys, self.variants
            if action in ("create", "duplicate"):
                if len(self.profiles) >= 20:
                    raise ValueError("Limite de profils atteinte")
                cfg = p.settings.copy() if action == "duplicate" else {**self.base, **{k: p.settings[k] for k in studio.CONSENT}}
                self.active = studio.Profile(name, cfg)
                self.profiles.append(self.active)
            elif action == "select":
                self.active = next((a for a in self.profiles if a.id == data["id"]), p)
            elif action == "rename":
                p.name = name
            elif action == "delete" and len(self.profiles) > 1:
                self.profiles.remove(p)
                self.active = self.profiles[0]
            elif action in ("savePreset", "import") and len(self.presets) < 40:
                config = p.settings if action == "savePreset" else validated(data["settings"])
                self.presets[name] = {k: v for k, v in config.items() if k not in studio.CONSENT and not k.startswith("idle")}
            elif action in ("deletePreset", "renamePreset"):
                values = self.presets.pop(data["preset"])
                if action == "renamePreset":
                    self.presets[name] = values
            elif action == "keys":
                keys = music_keys.validate(data["keys"])
                if any(combo.lower().replace("+", "-") in self.reserved and self.keys.get(k) != combo
                       for k, combo in keys.items()):
                    raise ValueError("Combinaison indisponible")
                self.keys = keys
            elif action == "variants" and isinstance(data["variants"], list) and all(v in LAYOUTS for v in data["variants"]):
                self.variants = list(dict.fromkeys(data["variants"]))
            else:
                raise ValueError("Action invalide")
            try:
                self.save()
            except OSError:
                self.profiles, self.active, p.name, self.presets, self.keys, self.variants = old
                raise
            if action == "keys":
                self.registry.changed.set()
            self.schedule()

    def shortcut(self, action):
        with self.cv:
            p, c = self.active, self.settings
            if action in ("title", "link"):
                return (self.track or {}).get("title" if action == "title" else "url")
            if action == "canvas":
                covers = c["covers"].copy()
                layout = c["layout"]
                cover = covers.get(layout, DEFAULT_COVERS.get(layout, "Pochette"))
                current = (cover, c["background"])
                # Toggle both surfaces and restore the previous look, including vinyl.
                before, after = p.canvas_switch.get(layout, (None, None))
                if after == current:
                    target = before
                elif "Canvas" in current:
                    target = ("Pochette" if cover == "Canvas" else cover,
                              "Pochette" if c["background"] == "Canvas" else c["background"])
                else:
                    target = ("Canvas", c["background"])
                covers[layout], background = target
                self.change(dict(covers=covers, background=background))
                p.canvas_switch[layout] = current, target
            elif action == "variant":
                options = self.variants or LAYOUTS
                index = options.index(c["layout"]) + 1 if c["layout"] in options else 0
                self.change(dict(layout=options[index % len(options)]))
            elif action == "preset":
                names = list(self.presets or studio.PRESETS)
                index = names.index(p.last_preset) + 1 if p.last_preset in names else 0
                self.studio_action(dict(action="apply", preset=names[index % len(names)]), p.id)
            elif action in ("toggle", "show", "replay"):
                p.manual = not p.visible if action == "toggle" else None
                p.recalled = self.clock() if action != "toggle" else -1e9
                self.schedule("in" if action != "toggle" else "", p)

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

    def snapshot(self, after, editor, source=None):
        limit = self.clock() + 12
        with self.cv:
            # One lease per profile, renewed by the existing source poll. No
            # extra heartbeat and no revision churn on every viewer request.
            if source and not editor:
                profile = self.source(source)
                if profile is None:
                    return None
                if not profile.source_until:
                    self.touch()
                profile.source_until = self.clock() + 18
            while True:
                now = self.clock()
                if self.access_until is not None and now >= self.access_until:
                    self.set_queue_access("failed")
                if editor and 0 < self.active.source_until <= now:
                    self.active.source_until = 0
                    self.touch()
                if self.fresh_until is not None and now >= self.fresh_until:
                    self.fresh_until = None
                    self.set_play("unknown", "", None)
                if self.deadline is not None and now >= self.deadline:
                    self.schedule()
                if after != self.rev or now >= limit:
                    break
                wake_at = min(limit, self.deadline or limit, self.fresh_until or limit, self.access_until or limit)
                if editor and self.active.source_until:
                    wake_at = min(wake_at, self.active.source_until)
                self.cv.wait(max(0.01, wake_at - now))
            p = self.source(source) if source else self.active
            if p is None:
                return None
            cfg = p.settings
            track = self.track or dict(
                title=cfg["idleTitle"],
                artist=cfg["idleArtist"],
                art=cfg["idleArt"],
                tint=cfg["idleTint"],
            )
            track = {k: v for k, v in track.items() if k != "_canvas"}
            frame = dict(
                rev=self.rev,
                sequence=p.sequence,
                build=music_build(),
                event=p.event,
                visible=p.visible, mode=p.mode, elapsed=self.elapsed(), total=self.total(),
                play=self.play,
                cfg={k: cfg[k] for k in VISUAL},
                track=track,
            )
            layout = cfg["layout"]
            frame["cfg"]["positions"] = cfg["positions"].get(layout, {})
            if self.canvas_url and p.wants_canvas():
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
            elif p.visible and self.track:
                match = TRACK_URI.fullmatch(self.identity)
                if p.qr and (match or not self.account):
                    frame["qr"] = studio.track_qr(match[1] if match else "")
                if p.next_up:
                    frame["next"] = self.next_track if self.account else DEMO[(self.index + 1) % len(DEMO)]
                if 0 <= p.history_index < len(self.recent):
                    frame["history"] = self.recent[p.history_index]
                if frame.get("next") or frame.get("history"):
                    frame["label"] = self.caption["À suivre" if frame.get("next") else "Précédemment"]
            if editor:
                frame.update(
                    profiles=[dict(name=a.name, id=a.id) for a in self.profiles], selected=p.id,
                    presets=list(self.presets), gallery={k: v["layout"] for k, v in studio.PRESETS.items()},
                    keys=self.keys, variants=self.variants, conflicts=self.conflicts, queueStatus=self.queue_status,
                    settings=cfg, sourceConnected=p.source_until > now, queueAccess=self.queue_access,
                    historyCount=len(self.recent),
                    canvasState=self.canvas_state,
                    account=self.account,
                    journalRevision=self.journal_revision,
                    clientConfigured=bool(self.client),
                    message=self.message,
                    source="/obs/" + self.read_key,
                )
            return frame


ICONS = set(
    "plus trash pencil bookmark applications stopwatch import download sliders-3-vertical xmark music-note media-play media-pause arrow shape-square text folder-open duplicate check chevron-down layout-sidebar clock-rotate-anticlockwise".split()
)
FILES = {
    "layers.js", "layers.css", "curves.js",
    "materials.css", "materials.js", "studio.css", "studio.js", "controls.js", "controls.css",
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
    "editor.js", "common.js",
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
                permission = music.spotify.callback(args)
                msg = {
                    "granted": "Accès à la file d’attente autorisé. Vous pouvez revenir dans Rikai.",
                    "verifying": "Spotify est connecté. Revenez dans Rikai pour vérifier l’accès à la file d’attente.",
                }.get(permission, "Spotify est connecté. Vous pouvez revenir dans Rikai.")
            except (ValueError, KeyError, TypeError, AttributeError, OSError):
                msg = "Connexion interrompue. Revenez dans Rikai pour réessayer."
            return self.output(200, msg.encode())
        source = path.split("/")[2] if path.startswith("/obs/") else ""
        overlay = "/obs/" + source
        if path == "/edit/" + music.edit_key or (path in (overlay, overlay + "/") and music.source(source)):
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
        if editor or (path == "/obs/" + source + "/state" and music.source(source)):
            try:
                after = int(args.get("after", "-1"))
            except ValueError:
                return self.output(400)
            result = music.snapshot(after, editor, source)
            if result is None:
                return self.output(404)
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

    def canvas_request(self, preflight=False):
        origin = self.headers.get("Origin")
        if not self.local() or origin not in CANVAS_ORIGINS:
            return self.output(403)
        music = self.server.music
        status = 204
        if not preflight:
            key = self.headers.get("X-Rikai-Canvas", "")
            if not key.isascii() or not hmac.compare_digest(key, music.canvas_key):
                return self.output(403)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 1024:
                    return self.output(413)
                status = music.local_canvas(json.loads(self.rfile.read(size)))
            except (ValueError, RecursionError):
                return self.output(400)
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", origin)
        self.send_header("Access-Control-Allow-Methods", "POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Rikai-Canvas")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_OPTIONS(self):
        if self.path == "/api/canvas":
            return self.canvas_request(preflight=True)
        self.output(403)

    def do_POST(self):
        if self.path == "/api/canvas":
            return self.canvas_request()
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
            if not isinstance(data, dict):
                return self.output(400)
            selected = self.headers.get("X-Rikai-Profile")
            if self.path == "/api/preview":
                with music.cv:
                    match = TRACK_URI.fullmatch(music.identity)
                    if data["action"] == "qr":
                        return self.send_json(dict(qr=studio.track_qr(match[1] if match else "")))
                    if data["action"] == "history":
                        return self.send_json(dict(history=music.recent[0] if music.recent else DEMO[1]))
                    if data["action"] == "queue":
                        return self.send_json(dict(next=music.next_track or DEMO[2]))
                return self.output(400)
            if self.path == "/api/studio":
                music.studio_action(data, selected)
                return self.send_json(music.snapshot(-1, True))
            if self.path == "/api/settings":
                music.change(data, selected)
                return self.send_json(music.snapshot(-1, True))
            elif self.path == "/api/demo" and data["action"] in (
                "next",
                "play",
                "idle",
            ):
                music.demo(data["action"])
            elif self.path == "/api/login":
                with music.spotify.lock:
                    with music.cv:
                        if data.get("queue") and (not music.account or selected != music.active.id
                                                  or not music.settings["queue"]):
                            raise ValueError("Réglage invalide")
                        url = music.spotify.begin(music.client, origin + "/", queue=music.queue_enabled())
                        attempt = music.spotify.login_attempt
                try:
                    if not webbrowser.open(url):
                        raise ValueError("Impossible d’ouvrir le navigateur")
                except (ValueError, OSError, webbrowser.Error):
                    music.spotify.cancel_login(attempt)
                    raise ValueError("Impossible d’ouvrir le navigateur") from None
                if data.get("queue"):
                    return self.send_json(music.snapshot(-1, True))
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
        except (ValueError, AttributeError, TypeError, KeyError, RecursionError) as err:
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

    threading.Thread(target=music.registry.run, args=(stopping,), daemon=True).start()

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
