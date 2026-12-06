import base64
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from music_service import Music, Server, PLAYBACK_LIFETIME
from spotify import PLAYER


class Response:
    def __init__(self, value=None, status=200, headers=None):
        self.value, self.status_code, self.headers = value, status, headers or {}
        self.ok = status < 400

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def json(self):
        return self.value


class MusicTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.now = 100.0
        self.music = Music(self.folder, lambda: self.now, lambda data, _: data)

    def test_scoped_source_and_persistence(self):
        srv = Server(self.music, 0)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        base = "http://" + srv.host
        editor = {"X-Rikai-Editor": self.music.edit_key, "Origin": base}
        source = "/obs/" + self.music.read_key
        self.assertEqual(requests.get(base + "/api/state").status_code, 404)
        self.assertEqual(
            requests.post(
                base + "/api/settings", headers={"Origin": base}, json={"glow": False}
            ).status_code,
            403,
        )
        self.assertEqual(
            requests.post(
                base + "/api/settings",
                headers={**editor, "Origin": "http://other.test"},
                json={"glow": False},
            ).status_code,
            403,
        )
        for endpoint in [
            "/edit/" + self.music.edit_key,
            source,
            "/asset/music-note.svg",
            "/asset/Inter.ttf",
            "/asset/cover1.jpg",
            "/asset/editor.js",
        ]:
            self.assertEqual(requests.get(base + endpoint).status_code, 200)
        journal = base + "/api/journal"
        self.assertEqual(requests.get(journal).status_code, 404)
        self.assertEqual(requests.get(journal, headers={"X-Rikai-Editor": self.music.read_key}).status_code, 404)
        entries = requests.get(journal, headers=editor).json()["entries"]
        self.assertEqual(entries[0]["title"], self.music.track["title"])
        result = requests.post(
            base + "/api/settings",
            headers=editor,
            json={"glow": False, "idleTitle": "À suivre"},
        ).json()
        self.assertFalse(result["settings"]["glow"])
        public = requests.get(base + source + "/state").json()
        self.assertNotIn("source", public)
        self.assertNotIn("client", public)
        self.assertNotIn("idleTitle", public["cfg"])
        again = Music(self.folder)
        self.assertEqual(again.read_key, self.music.read_key)
        self.assertNotEqual(again.edit_key, self.music.edit_key)
        self.assertEqual(again.settings["idleTitle"], "À suivre")

    def test_local_application_is_required_even_after_an_upgrade(self):
        self.music.vault("b" * 32, "legacy-refresh")
        saved = self.folder / "widget.json"
        saved.write_text(json.dumps({**json.loads(saved.read_text(encoding="utf-8")), "client": "b" * 32}), encoding="utf-8")
        music = Music(self.folder, cipher=lambda data, _: data)
        self.assertFalse(music.account)
        self.assertFalse(music.snapshot(-1, True)["clientConfigured"])
        self.assertNotIn("client", json.loads(saved.read_text(encoding="utf-8")))
        srv = Server(music, 0)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        origin = "http://" + srv.host
        editor = {"X-Rikai-Editor": music.edit_key, "Origin": origin}
        def post(path, body):
            return requests.post(origin + "/api/" + path, headers=editor, json=body)
        with patch("music_service.webbrowser.open", return_value=True) as launch:
            self.assertEqual(post("login", {"client": "b" * 32}).status_code, 400)
            self.assertEqual(post("application", {"client": "invalid"}).status_code, 400)
            launch.assert_not_called()
            self.assertTrue(post("application", {"client": "a" * 32}).json()["clientConfigured"])
            self.assertFalse(music.connection.exists())
            self.assertTrue(post("login", {}).ok)
            q = parse_qs(urlsplit(launch.call_args.args[0]).query)
            self.assertEqual(q["client_id"], ["a" * 32])
            self.assertEqual(q["redirect_uri"], [origin + "/"])
            self.assertEqual(q["code_challenge_method"], ["S256"])
            self.assertTrue(post("application", {"client": "c" * 32}).ok)
            self.assertIsNone(music.spotify.pending)
            self.assertEqual(Music(self.folder).client, "c" * 32)
        self.assertNotIn("clientConfigured", music.snapshot(-1, False))

    def test_obs_only_shows_confirmed_playback(self):
        m = self.music
        def public():
            return m.snapshot(-1, False)
        def hidden():
            frame = public()
            self.assertFalse(frame["visible"])
            self.assertEqual(frame["play"], "unknown")
            self.assertEqual(frame["track"]["title"], "")
        hidden()
        m.demo("next")
        self.assertEqual(m.snapshot(-1, True)["track"]["title"], "Clair de Terre")
        hidden()
        m.status("", True)
        hidden()
        track = {"title": "Titre réel"}
        m.set_play("playing", "id", track)
        self.assertTrue(public()["visible"])
        self.now += PLAYBACK_LIFETIME - 1
        m.set_play("playing", "id", track)  # The same track confirms freshness again.
        self.now += 2
        self.assertEqual(public()["track"], track)
        m.status("Quota Spotify atteint. Reprise différée.", True)
        self.now += PLAYBACK_LIFETIME
        m.set_play("playing", "id", track, artwork_only=True)
        hidden()
        m.set_play("playing", "id", track, artwork_only=True)
        hidden()
        m.set_play("playing", "id", track)
        self.assertEqual(public()["track"], track)
        m.set_play("idle", "", None)  # Confirmed silence still uses the user's idle setting.
        self.assertTrue(public()["visible"])
        m.spotify.disconnect()
        hidden()

    def test_legacy_cover_migration_and_per_layout_choices(self):
        m = self.music
        m.change({"layout": "Vinyle décalé"})
        self.assertEqual(m.snapshot(-1, True)["cfg"]["layout"], "Décalé")
        saved = self.folder / "widget.json"
        payload = json.loads(saved.read_text(encoding="utf-8"))
        payload["settings"]["layout"] = "Vinyle"
        payload["settings"].pop("covers")
        saved.write_text(json.dumps(payload), encoding="utf-8")
        m = Music(self.folder)
        self.assertEqual(m.snapshot(-1, True)["cfg"]["cover"], "Vinyle")
        self.assertEqual(m.read_key, self.music.read_key)
        m.change({"covers": {"Superposé": "Canvas", "Discord": "Aucune"}})
        m.change({"layout": "Discord"})
        self.assertEqual(m.snapshot(-1, True)["cfg"]["cover"], "Aucune")
        m.change({"layout": "Superposé"})
        self.assertEqual(Music(self.folder).snapshot(-1, True)["cfg"]["cover"], "Canvas")

    def test_stream_history_and_profile_are_scoped(self):
        m = self.music
        m.demo("play")
        m.demo("play")
        self.assertEqual(len(m.journal[False]), 1)
        m.status("", True)
        m.change({"layout": "CMD"})
        m.set_profile("Chloé")
        self.now += 3
        t = {"title": "Titre", "artist": "Artiste"}
        m.set_play("playing", "a", t)
        m.set_play("unknown", "", None)
        m.set_play("playing", "a", t)
        m.set_play("paused", "a", t)
        self.assertEqual(m.journal[True], [{"seconds": 3, **t}])
        self.assertEqual(m.snapshot(-1, False)["cfg"]["listener"], "Chloé")
        m.change({"layout": "Compact"})
        self.assertNotIn("listener", m.snapshot(-1, False)["cfg"])
        self.assertNotIn("journalRevision", m.snapshot(-1, False))
        m.status("", False)
        self.assertFalse(m.journal[True])
        self.assertEqual(m.listener, "")

    def test_timers_track_changes_and_idle(self):
        m = self.music
        m.change({"onlyChange": True, "showFor": 3, "pauseDelay": 1})
        m.demo("next")
        self.now += 2
        m.demo("play")
        m.demo("play")
        self.assertTrue(m.snapshot(-1, True)["visible"])
        self.now += 2
        self.assertFalse(m.snapshot(-1, True)["visible"])
        m.demo("next")
        self.assertEqual(m.event, "in")
        m.demo("play")
        self.now += 1.2
        self.assertFalse(m.snapshot(-1, True)["visible"])
        m.demo("idle")
        self.assertTrue(m.snapshot(-1, True)["visible"])
        m.change({"idleMode": "Masquer la carte"})
        self.assertFalse(m.visible)
        m.set_play("playing", "old", {"title": "Déjà en lecture"}, 35)
        self.assertFalse(m.visible)

    def test_pkce_account_refresh_and_quota(self):
        class Http:
            def post(self, url, data, timeout):
                if data["grant_type"] == "refresh_token":
                    return Response(
                        {
                            "access_token": "access2",
                            "expires_in": 3600,
                            "refresh_token": "rotated",
                        }
                    )
                self.params = data
                return Response(
                    {
                        "access_token": "access",
                        "refresh_token": "refresh",
                        "expires_in": 3600,
                    }
                )

            def get(self, url, **kwargs):
                if url != PLAYER:
                    return Response({"display_name": "Camille"})
                self.endpoint, self.headers = url, kwargs["headers"]
                return self.response

        m = self.music
        m.configure_client("a" * 32)
        http = Http()
        sp = m.spotify
        sp.http = http
        cb = "http://127.0.0.1:43821/"
        query = parse_qs(urlsplit(sp.begin("a" * 32, cb)).query)
        self.assertEqual(set(query["scope"][0].split()), {"user-read-currently-playing", "user-read-private"})
        self.assertEqual(query["code_challenge_method"], ["S256"])
        with self.assertRaises(ValueError):
            sp.callback({"code": "bad", "state": "wrong"})
        callback = {"code": "once", "state": query["state"][0]}
        sp.callback(callback)
        digest = hashlib.sha256(http.params["code_verifier"].encode()).digest()
        self.assertEqual(
            query["code_challenge"],
            [base64.urlsafe_b64encode(digest).decode().rstrip("=")],
        )
        with self.assertRaises(ValueError):
            sp.callback(callback)
        sp.expires = 0
        http.response = Response(
            {
                "is_playing": True,
                "item": {"id": "id", "name": "Track", "artists": [{"name": "Artist"}]},
            }
        )
        self.assertEqual(sp.poll(), 2)
        self.assertEqual(http.endpoint, PLAYER)
        self.assertEqual(http.headers["Authorization"], "Bearer access2")
        self.assertEqual(m.track["artist"], "Artist")
        self.assertEqual(
            Music(self.folder, cipher=lambda data, _: data).spotify.refresh, "rotated"
        )
        http.response = Response(status=429, headers={"Retry-After": "120"})
        self.assertEqual(sp.poll(), 120)
        http.response = Response(status=204)
        sp.poll()
        self.assertEqual(m.play, "idle")
        sp.disconnect()
        self.assertFalse(m.connection.exists())
        self.assertFalse(m.account)

    @unittest.skipUnless(sys.platform == "win32", "Windows DPAPI")
    def test_windows_credential_encryption(self):
        m = Music(self.folder)
        m.configure_client("b" * 32)
        m.vault("b" * 32, "sensitive-refresh-token")
        self.assertNotIn(b"sensitive-refresh-token", m.connection.read_bytes())
        self.assertEqual(Music(self.folder).spotify.refresh, "sensitive-refresh-token")
