"""Spotify account playback, with native-browser OAuth and PKCE for the desktop client."""

import base64
import hashlib
import io
import hmac
import re
import secrets
import threading
import time
from urllib.parse import urlencode, urlsplit

import requests

TOKEN = "https://accounts.spotify.com/api/token"
PLAYER = "https://api.spotify.com/v1/me/player/currently-playing"
PROFILE = "https://api.spotify.com/v1/me"
SCOPE = "user-read-currently-playing user-read-private"


class Spotify:
    def __init__(self, client, refresh, vault, playback, status, http=requests, *, profile=None):
        self.client, self.refresh, self.vault = client, refresh, vault
        self.playback, self.status, self.http = playback, status, http
        self.access, self.expires, self.pending = "", 0, None
        self.lock = threading.RLock()
        self.wake = threading.Event()
        self.generation = 0
        self.art_colors = {}
        self.queue = self.queue_token = self.new_session = None
        self.queue_due = self.queue_backoff = 0
        self.queue_busy = False
        self.recheck = None
        self.current = None
        self.pending_color = None
        self.color_running = False
        self.profile = profile
        self.profile_due = 0

    def begin(self, client, redirect, *, queue=False):
        if not re.fullmatch(r"[a-fA-F0-9]{32}", client):
            raise ValueError("Client ID Spotify invalide")
        state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(64)
        digest = hashlib.sha256(verifier.encode()).digest()
        challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
        with self.lock:
            self.pending = (state, verifier, client, redirect, time.monotonic() + 600)
        return "https://accounts.spotify.com/authorize?" + urlencode(
            dict(
                client_id=client,
                response_type="code",
                scope=SCOPE + (" user-read-playback-state" if queue else ""),
                redirect_uri=redirect,
                code_challenge_method="S256",
                code_challenge=challenge,
                state=state,
            )
        )

    def callback(self, query):
        with self.lock:
            pending = self.pending
            nonce = query.get("state", "")
            if (
                not pending
                or pending[4] < time.monotonic()
                or not hmac.compare_digest(nonce.encode(), pending[0].encode())
            ):
                raise ValueError("Retour Spotify expiré ou non reconnu")
            self.pending = None
            generation = self.generation
        if not query.get("code") or query.get("error"):
            self.status("Connexion Spotify annulée", None)
            raise ValueError("Connexion Spotify annulée")
        with self.http.post(
            TOKEN,
            data=dict(
                grant_type="authorization_code",
                code=query["code"],
                code_verifier=pending[1],
                client_id=pending[2],
                redirect_uri=pending[3],
            ),
            timeout=(5, 15),
        ) as r:
            if not r.ok:
                self.status("Connexion Spotify refusée", None)
                raise ValueError("Connexion Spotify refusée")
            data = r.json()
        with self.lock:
            if generation != self.generation:
                raise ValueError("Connexion Spotify annulée")
            access, refresh = data["access_token"], data["refresh_token"]
            self.vault(pending[2], refresh)
            self.client, self.refresh, self.access = pending[2], refresh, access
            self.expires = time.monotonic() + data["expires_in"] - 30
            self.generation += 1
            self.profile_due = self.queue_due = self.queue_backoff = 0
            self.current = None
            if self.profile:
                self.profile("")
            if self.new_session:
                self.new_session()
            self.status("", True)
            self.wake.set()

    def disconnect(self, message=""):
        with self.lock:
            self.vault(self.client, "")
            self.refresh, self.access, self.pending = "", "", None
            self.pending_color = None
            self.generation += 1
            self.profile_due = self.queue_due = self.queue_backoff = 0
            self.current = None
            if self.profile:
                self.profile("")
            self.status(message, False)
            self.wake.set()

    def read_profile(self, generation, access):
        # A slow profile request must never delay the playback poll.
        retry = float("inf")
        name = ""
        try:
            with self.http.get(PROFILE, headers={"Authorization": "Bearer " + access}, timeout=(3, 5)) as response:
                if response.ok:
                    value = response.json().get("display_name")
                    if isinstance(value, str):
                        name = " ".join(re.sub(r"[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]", " ", value).split())[:128]
                elif response.status_code != 403:
                    retry = time.monotonic() + retry_after(response, 30)
        except (requests.RequestException, OSError, ValueError, AttributeError):
            retry = time.monotonic() + 30
        with self.lock:
            if generation == self.generation:
                self.profile_due = retry
                self.profile(name)

    def read_queue(self, generation, access, identity, token):
        # Queue is a hint. Never announce a track for a different playback or account.
        next_track, status, delay = None, "error", 15
        try:
            with self.http.get(PROFILE + "/player/queue", headers={"Authorization": "Bearer " + access},
                               timeout=(3, 5)) as r:
                if r.status_code == 403:
                    status, delay = "scope", float("inf")
                elif r.status_code == 429:
                    status, delay = "limited", retry_after(r, 60)
                elif r.ok:
                    payload = r.json()
                    if (payload.get("currently_playing") or {}).get("uri") == identity:
                        status = "empty"
                        item = (payload.get("queue") or [None])[0]
                        if item and item.get("type") == "track" and item.get("name"):
                            images = (item.get("album") or {}).get("images") or []
                            next_track = dict(title=item["name"], artist=", ".join(a["name"] for a in item["artists"]),
                                              art=images[-1]["url"] if images else "")
                            status = "ready"
                    else:
                        delay = 2
        except (requests.RequestException, OSError, ValueError, KeyError, TypeError, AttributeError):
            pass
        with self.lock:
            self.queue_busy = False
            if generation != self.generation:
                return
            self.queue_due = time.monotonic() + delay
            if status in ("scope", "limited"):
                self.queue_backoff = self.queue_due
            self.queue(identity, token, next_track, status)

    def poll(self):
        self.recheck = None
        with self.lock:
            generation, client, refresh = self.generation, self.client, self.refresh
            access = self.access if time.monotonic() < self.expires else ""
        if not refresh:
            return 60
        if not access:
            with self.http.post(
                TOKEN,
                data=dict(
                    grant_type="refresh_token", client_id=client, refresh_token=refresh
                ),
                timeout=(5, 12),
            ) as r:
                with self.lock:
                    if generation != self.generation:
                        return 1
                    if (
                        r.status_code == 400
                        and r.json().get("error") == "invalid_grant"
                    ):
                        self.disconnect("Session expirée. Reconnectez Spotify.")
                        return 60
                    if not r.ok:
                        self.status("Renouvellement Spotify différé", True)
                        return retry_after(r, 30)
                    data = r.json()
                    if (
                        data.get("refresh_token")
                        and data["refresh_token"] != self.refresh
                    ):
                        self.vault(client, data["refresh_token"])
                        self.refresh = data["refresh_token"]
                    self.access = access = data["access_token"]
                    self.expires = time.monotonic() + data["expires_in"] - 30
        with self.http.get(
            PLAYER,
            headers={"Authorization": "Bearer " + access},
            params={"additional_types": "track,episode"},
            timeout=(5, 12),
        ) as r:
            with self.lock:
                if generation != self.generation:
                    return 1
                if r.status_code == 401:
                    self.access = ""
                    self.status("Renouvellement Spotify différé", True)
                    return 6
                if r.status_code == 403:
                    self.status(
                        "Compte refusé. Vérifiez les utilisateurs autorisés dans Spotify.",
                        True,
                    )
                    return 60
                if r.status_code == 429:
                    self.status("Quota Spotify atteint. Reprise différée.", True)
                    return retry_after(r, 60)
                if r.status_code not in (200, 204):
                    self.status(
                        "Spotify indisponible. Nouvelle tentative en cours.", True
                    )
                    return 20
                if self.profile and time.monotonic() >= self.profile_due:
                    self.profile_due = float("inf")
                    threading.Thread(target=self.read_profile, args=(generation, access), daemon=True).start()
                result = r.json() if r.status_code == 200 else {}
                item = result.get("item")
                self.status("", True)
                if not item:
                    self.current = self.pending_color = None
                    self.playback("idle", "", None, 0)
                    return 6
                images = (
                    (item.get("album") or {}).get("images") or item.get("images") or []
                )
                art = (
                    min(images, key=lambda x: abs((x.get("width") or 300) - 300))
                    if images
                    else {}
                )
                identity = item.get("uri") or item.get("id") or item.get("name", "")
                artists = [a["name"] for a in item.get("artists", [])]
                artist = ", ".join(artists)
                if not item.get("uri") and item.get("type") == "track" and item.get("id"):
                    identity = "spotify:track:" + item["id"]
                art_url = art.get("url") or ""
                play = "playing" if result.get("is_playing") else "paused"
                progress = max(0, (result.get("progress_ms") or 0) / 1000)
                tint, palette = self.art_colors.get(art_url, ("#67706c", []))
                track = {
                    "title": item.get("name") or "",
                    "artist": artist or (item.get("show") or {}).get("name", ""),
                    "art": art_url,
                    "url": (item.get("external_urls") or {}).get("spotify", ""),
                    "tint": tint, "palette": palette,
                    "spotify": True,
                    # Internal matching data, stripped before sending either view.
                    "_canvas": (
                        artists[0] if artists else "",
                        (item.get("album") or {}).get("name", ""),
                        item.get("duration_ms"),
                        (item.get("linked_from") or {}).get("id"),
                    ),
                }
                self.current = (generation, play, identity, track, progress)
                self.playback(play, identity, track, progress)
                remaining = (item.get("duration_ms") or 0) / 1000 - progress
                self.recheck = (max(.5, min(1.35, remaining + .1)) if remaining > 0 else 1.35) if play == "playing" else 2
                if self.queue and not self.queue_busy and time.monotonic() >= self.queue_backoff:
                    token = self.queue(identity)
                    if token is None:
                        self.queue_token = None
                    elif token != self.queue_token or time.monotonic() >= self.queue_due:
                        self.queue_token = token
                        self.queue_busy = True
                        threading.Thread(target=self.read_queue, args=(generation, access, identity, token), daemon=True).start()
                if art_url and art_url not in self.art_colors:
                    self.pending_color = art_url
                    if not self.color_running:
                        self.color_running = True
                        threading.Thread(target=self.sample_colors, daemon=True).start()
        return 2 if play == "playing" else 4

    def sample_colors(self):
        # One decoder, at most one waiting image. Only the current track may
        # receive a tint, including after a skip, pause or account change.
        while True:
            with self.lock:
                url, self.pending_color = self.pending_color, None
                if not url:
                    self.color_running = False
                    return
            tint, palette = cover_color(url, self.http)
            with self.lock:
                if self.pending_color == url:
                    self.pending_color = None
                if len(self.art_colors) >= 24 and url not in self.art_colors:
                    self.art_colors.pop(next(iter(self.art_colors)))
                self.art_colors[url] = tint, palette
                if self.current:
                    generation, play, identity, track, progress = self.current
                    if generation == self.generation and track["art"] == url:
                        self.playback(play, identity, {**track, "tint": tint, "palette": palette}, progress, artwork_only=True)

    def run(self):
        while True:
            self.wake.clear()
            try:
                delay = self.poll()
                if self.recheck is not None:
                    delay = self.recheck
            except (requests.RequestException, OSError, ValueError, KeyError, TypeError, AttributeError):
                self.status("Spotify indisponible. Nouvelle tentative en cours.", None)
                delay = 4
            self.wake.wait(delay)


def retry_after(response, default):
    try:
        return max(1, int(response.headers.get("Retry-After", default)))
    except ValueError:
        return default


def cover_color(url, http):
    """Sample an album once for its tint."""
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.hostname not in (
        "i.scdn.co",
        "image-cdn-ak.spotifycdn.com",
        "image-cdn-fa.spotifycdn.com",
    ):
        return "#67706c", []
    try:
        import av

        with http.get(url, stream=True, allow_redirects=False, timeout=(3, 5)) as r:
            if r.status_code != 200:
                return "#67706c", []
            buf = io.BytesIO()
            for chunk in r.iter_content(16384):
                buf.write(chunk)
                if buf.tell() > 2 * 1024 * 1024:
                    return "#67706c", []
        buf.seek(0)
        with av.open(buf, format="image2pipe") as media:
            frame = next(media.decode(video=0))
            pixels = frame.reformat(width=16, height=16, format="rgb24").to_ndarray()
        return sample_palette(pixels)
    except (ImportError, OSError, ValueError, RuntimeError, StopIteration, requests.RequestException):
        return "#67706c", []

def sample_palette(pixels):
    """Reuse the 16x16 tint sample. Rank distinct chromatic clusters by area and saturation."""
    from collections import Counter

    def color(rgb):
        return "#" + "".join(f"{round(float(v)):02x}" for v in rgb)

    counts = Counter(tuple(int(component) // 32 * 32 + 16 for component in rgb)
                     for rgb in pixels.reshape(-1, 3))
    ranked = sorted(counts, key=lambda rgb: counts[rgb] ** .5 * (24 + max(rgb) - min(rgb)), reverse=True)
    colors = []
    for rgb in ranked:
        if all(sum((a-b)**2 for a, b in zip(rgb, other)) > 75**2 for other in colors):
            colors.append(rgb)
            if len(colors) == 4:
                break
    return color(pixels.mean(axis=(0, 1))), [color(rgb) for rgb in colors]
