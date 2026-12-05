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
from music_service import Music, Server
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

    def test_release_contains_publisher_client_without_environment_setup(self):
        with patch.dict("os.environ", {"RIKAI_SPOTIFY_CLIENT_ID": ""}):
            music = Music(self.folder)
        self.assertRegex(music.publisher_client, r"^[0-9a-f]{32}$")
        self.assertEqual(music.spotify.client, music.publisher_client)

    def test_one_click_uses_publisher_identity_and_registered_callback(self):
        # A previous installation can keep an already authorized legacy session.
        # All new authorizations, including after logout, use the publisher app.
        self.music.vault("b" * 32, "legacy-refresh")
        saved = self.folder / "widget.json"
        saved.write_text(
            json.dumps({**json.loads(saved.read_text()), "client": "b" * 32})
        )
        with patch.dict("os.environ", {"RIKAI_SPOTIFY_CLIENT_ID": "a" * 32}):
            music = Music(self.folder, cipher=lambda data, _: data)
        self.assertTrue(music.account)
        self.assertEqual(music.spotify.client, "b" * 32)
        music.spotify.disconnect()
        self.assertNotIn("client", json.loads(saved.read_text()))
        srv = Server(music, 0)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        origin = "http://" + srv.host
        editor = {"X-Rikai-Editor": music.edit_key, "Origin": origin}
        with patch("music_service.webbrowser.open", return_value=True) as launch:
            for body in ({}, {"client": "c" * 32}):
                self.assertTrue(
                    requests.post(origin + "/api/login", headers=editor, json=body).ok
                )
                q = parse_qs(urlsplit(launch.call_args.args[0]).query)
                self.assertEqual(q["client_id"], ["a" * 32])
                self.assertEqual(q["redirect_uri"], [origin + "/"])
                self.assertEqual(q["code_challenge_method"], ["S256"])
            music.publisher_client = ""
            self.assertEqual(
                requests.post(
                    origin + "/api/login", headers=editor, json={}
                ).status_code,
                400,
            )
            self.assertEqual(launch.call_count, 2)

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
        self.assertFalse(m.snapshot(-1, False)["visible"])
        m.demo("idle")
        self.assertTrue(m.snapshot(-1, False)["visible"])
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
                self.endpoint, self.headers = url, kwargs["headers"]
                return self.response

        m = self.music
        http = Http()
        sp = m.spotify
        sp.http = http
        cb = "http://127.0.0.1:43821/"
        query = parse_qs(urlsplit(sp.begin("a" * 32, cb)).query)
        self.assertEqual(query["scope"], ["user-read-currently-playing"])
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
        self.assertEqual(sp.poll(), 6)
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
        m.vault("b" * 32, "sensitive-refresh-token")
        self.assertNotIn(b"sensitive-refresh-token", m.connection.read_bytes())
        self.assertEqual(Music(self.folder).spotify.refresh, "sensitive-refresh-token")
