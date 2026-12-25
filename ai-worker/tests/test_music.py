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
from music_service import Music, Server, PLAYBACK_LIFETIME, lookup_canvas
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

    @patch("music_service.requests.get")
    def test_canvas_requires_matching_id_and_spotify_video(self, get):
        track_id = "a" * 22
        url = "https://canvaz.scdn.co/upload/artist/a/video/one.cnvs.mp4"
        response = get.return_value.__enter__.return_value
        response.status_code = 200
        for result, expected in [
            ({"trackId": track_id, "videoUrl": url}, ("ready", url)),
            ({"trackId": "b" * 22, "videoUrl": url}, ("mismatch", "")),
            ({"trackId": track_id, "videoUrl": None}, ("missing", "")),
            ({"trackId": track_id, "videoUrl": url.replace(".co/", ".co.example/")}, ("error", "")),
        ]:
            data = json.dumps(result).encode()
            response.iter_content.return_value = [data[:10], data[10:]]
            self.assertEqual(lookup_canvas(track_id, "Titre", "Artiste"), expected)
        params = get.call_args.kwargs
        self.assertEqual(params["params"], {"s": "Titre", "a": "Artiste"})
        self.assertFalse(params["allow_redirects"])
        self.assertNotIn("headers", params)
        response.status_code = 429
        self.assertEqual(lookup_canvas(track_id, "Titre", "Artiste"), ("limited", ""))
        get.side_effect = requests.Timeout()
        self.assertEqual(lookup_canvas(track_id, "Titre", "Artiste"), ("error", ""))

    @patch("music_service.lookup_canvas")
    def test_canvas_opt_in_skip_cache_and_disable(self, lookup):
        m = self.music
        started, release = threading.Event(), threading.Event()
        def find(track_id, title, artist, **kwargs):
            started.set()
            release.wait(3)
            return "ready", f"https://canvaz.scdn.co/upload/artist/a/video/{title}.cnvs.mp4"
        lookup.side_effect = find
        def play(letter):
            m.set_play("playing", "spotify:track:" + letter * 22,
                       {"title": letter, "artist": "Artist", "spotify": True})
        m.change({"covers": {"Classique": "Canvas"}})
        m.status("", True)
        play("a")
        lookup.assert_not_called()
        m.change({"canvasLookup": True})
        self.assertTrue(started.wait(2))
        play("b")
        play("c")
        self.assertNotIn("canvas", m.snapshot(-1, False)["track"])
        seq = m.sequence
        release.set()
        with m.cv:
            self.assertTrue(m.cv.wait_for(lambda: m.canvas_state == "ready", timeout=3))
        self.assertEqual([c.args[1] for c in lookup.call_args_list], ["a", "c"])
        self.assertEqual(m.sequence, seq)
        public = m.snapshot(-1, False)
        self.assertNotIn("canvasLookup", public["cfg"])
        self.assertNotIn("canvasState", public)
        self.assertTrue(public["track"]["canvas"].endswith("/c.cnvs.mp4"))
        self.assertEqual(public["track"], m.snapshot(-1, True)["track"])
        m.change({"layout": "Compact"})
        self.assertNotIn("canvas", m.snapshot(-1, False)["track"])
        m.change({"layout": "Classique"})
        self.assertEqual(m.snapshot(-1, False)["track"], public["track"])
        m.change({"canvasLookup": False})
        self.assertNotIn("canvas", m.snapshot(-1, True)["track"])
        self.assertFalse(m.canvas_cache)
        self.assertEqual(lookup.call_count, 2)

    @patch("music_service.requests.get")
    def test_canvas_multi_artist_specific_edition_and_relink(self, get):
        m = self.music
        m.status("", True)
        m.change({"covers": {"Classique": "Canvas"}, "canvasLookup": True})
        uri = "spotify:track:" + "x" * 22
        track = {"title": "Titre (feat. Guest)", "artist": "Artist, Guest", "spotify": True,
                 "_canvas": ("Artist", "Album", 184900, "r" * 22)}
        url = "https://canvaz.scdn.co/upload/artist/a/video/one.mp4"
        response = get.return_value.__enter__.return_value
        response.status_code = 200
        response.iter_content.side_effect = [
            [json.dumps({"trackId": "b" * 22, "videoUrl": url}).encode()],
            [b'{"error":"No matching tracks found"}'],
            [b'{"error":"No matching tracks found"}'],
            [json.dumps({"trackId": "r" * 22, "videoUrl": url}).encode()],
        ]
        m.set_play("playing", uri, track)
        with m.cv:
            self.assertTrue(m.cv.wait_for(lambda: m.canvas_state == "mismatch", timeout=2))
        self.assertNotIn("canvas", m.snapshot(-1, False)["track"])
        self.assertEqual([call.kwargs["params"] for call in get.call_args_list], [
            {"s": track["title"], "a": "Artist"},
            {"s": "Titre", "a": "Artist"},
            {"s": track["title"], "a": track["artist"]},
        ])
        m.change({"canvasDetails": True})
        with m.cv:
            self.assertTrue(m.cv.wait_for(lambda: m.canvas_state == "ready", timeout=2))
        self.assertEqual(get.call_args.kwargs["params"],
                         {"s": track["title"], "a": "Artist", "al": "Album", "d": 185})
        for editor in (False, True):
            frame = m.snapshot(-1, editor)
            self.assertEqual(frame["track"]["canvas"], url)
            self.assertEqual(frame["track"]["artist"], track["artist"])
            self.assertNotIn("_canvas", frame["track"])
            self.assertNotIn("canvasDetails", frame["cfg"])

    @patch("music_service.lookup_canvas")
    def test_canvas_retries_on_poll_without_replaying_transition(self, lookup):
        m = self.music
        m.status("", True)
        m.change({"covers": {"Classique": "Canvas"}, "canvasLookup": True})
        song = ("playing", "spotify:track:" + "a" * 22, dict(title="A", artist="X", spotify=True))
        lookup.side_effect = [("error", ""), ("limited", ""), ("missing", ""),
                              ("ready", "https://canvaz.scdn.co/upload/video/a.cnvs.mp4")]
        m.set_play(*song)
        seq = m.sequence
        for count, (state, wait) in enumerate([("error", 10), ("limited", 60), ("missing", 600)], 1):
            with m.cv:
                self.assertTrue(m.cv.wait_for(lambda: m.canvas_state == state, timeout=2))
            self.now += wait - 1
            m.set_play(*song)
            self.assertEqual(lookup.call_count, count)
            self.now += 1
            m.set_play(*song)
        with m.cv:
            self.assertTrue(m.cv.wait_for(lambda: m.canvas_state == "ready", timeout=2))
        self.assertEqual(m.sequence, seq)
        self.assertEqual(lookup.call_count, 4)

    @patch("music_service.lookup_canvas")
    def test_canvas_opt_out_cancels_remaining_queries(self, lookup):
        m = self.music
        m.status("", True)
        m.change({"covers": {"Classique": "Canvas"}, "canvasLookup": True})
        def disable(*args, **kwargs):
            m.change({"canvasLookup": False})
            return "mismatch", ""
        lookup.side_effect = disable
        m.set_play("playing", "spotify:track:" + "a" * 22, {
            "title": "A (feat. B)", "artist": "X, B", "spotify": True,
            "_canvas": ("X", "Album", 160000, None),
        })
        with m.cv:
            self.assertTrue(m.cv.wait_for(lambda: not m.canvas_busy, timeout=2))
        self.assertEqual(lookup.call_count, 1)
        self.assertFalse(m.canvas_cache)
        self.assertIsNone(m.canvas_target)

    def test_local_canvas_extension_is_scoped_to_the_current_track(self):
        m = self.music
        script = self.folder / "rikai-canvas.js"
        self.assertFalse(script.exists())
        m.status("", True)
        m.change({"covers": {"Classique": "Canvas"}, "canvasLocal": True})
        uri = "spotify:track:" + "a" * 22
        track = dict(title="Titre", artist="Artiste", spotify=True)
        m.set_play("playing", uri, track)
        self.assertIn(m.canvas_key, script.read_text(encoding="utf-8"))
        self.assertEqual(Music(self.folder).canvas_key, m.canvas_key)
        self.assertNotIn(m.canvas_key, json.dumps(m.snapshot(-1, True)))
        srv = Server(m, 0)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        base = "http://" + srv.host
        endpoint = base + "/api/canvas"
        origin = "https://xpui.app.spotify.com"
        headers = {"X-Rikai-Canvas": m.canvas_key, "Origin": origin}
        self.assertEqual(requests.get(base + "/asset/rikai-canvas.js").status_code, 404)
        self.assertEqual(requests.get(base + "/api/state", headers=headers).status_code, 404)
        self.assertEqual(requests.post(base + "/api/settings", headers=headers, json={}).status_code, 403)
        preflight = requests.options(endpoint, headers={"Origin": origin})
        self.assertEqual(preflight.headers["Access-Control-Allow-Origin"], origin)
        url = "https://canvaz.scdn.co/upload/artist/a/video/one.cnvs.mp4"
        clip = {"uri": uri, "url": url}
        for change in [{"Origin": "https://unrelated.test"}, {"X-Rikai-Canvas": m.read_key},
                       {"X-Rikai-Canvas": m.edit_key}]:
            self.assertEqual(requests.post(endpoint, headers={**headers, **change}, json=clip).status_code, 403)
        def submit(**data):
            return requests.post(endpoint, headers=headers, json=data).status_code
        self.assertEqual(submit(uri=uri), 202)
        self.assertEqual(submit(uri=uri, url=url.replace(".co/", ".co.example/")), 400)
        self.assertEqual(submit(uri=uri, url="http://127.0.0.1/"), 400)
        self.assertEqual(submit(uri=uri.replace("a" * 22, "b" * 22), url=url), 204)
        self.assertNotIn("canvas", m.snapshot(-1, False)["track"])
        self.assertEqual(submit(**clip), 204)
        self.assertEqual(submit(uri=uri), 204)
        self.assertEqual(m.snapshot(-1, False)["track"]["canvas"], url)
        m.set_play("paused", uri, track)
        self.assertEqual(m.snapshot(-1, True)["track"]["canvas"], url)
        m.set_play("playing", "spotify:track:" + "b" * 22, track)
        self.assertEqual(submit(**clip), 204)
        self.assertNotIn("canvas", m.snapshot(-1, False)["track"])
        m.change({"canvasLocal": False})
        m.set_play("playing", uri, track)
        self.assertEqual(submit(**clip), 204)
        self.assertNotIn("canvas", m.snapshot(-1, False)["track"])

    @patch("music_service.lookup_canvas")
    def test_local_canvas_wins_over_pending_external_result(self, lookup):
        m = self.music
        m.status("", True)
        m.change({"covers": {"Classique": "Canvas"}, "canvasLocal": True, "canvasLookup": True})
        uri = "spotify:track:" + "x" * 22
        url = "https://canvaz.scdn.co/upload/artist/a/video/one.cnvs.mp4"
        def resolve(*args, **kwargs):
            m.local_canvas({"uri": uri, "url": url})
            return "missing", ""
        lookup.side_effect = resolve
        m.set_play("playing", uri, dict(title="Titre", artist="Artiste", spotify=True))
        with m.cv:
            self.assertTrue(m.cv.wait_for(lambda: not m.canvas_busy, timeout=2))
        self.assertEqual(m.canvas_state, "local")
        self.assertEqual(m.snapshot(-1, False)["track"]["canvas"], url)
        m.change({"canvasLookup": False})
        self.assertEqual(m.snapshot(-1, False)["track"]["canvas"], url)
        m.change({"canvasLocal": False})
        self.assertNotIn("canvas", m.snapshot(-1, False)["track"])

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

    def test_queue_consent_and_access_are_session_scoped(self):
        m = self.music
        m.configure_client("a" * 32)
        m.status("", True)
        m.change(dict(queue=True))
        sp = m.spotify

        def state():
            return m.snapshot(-1, True)["queueAccess"]

        def begin():
            url = sp.begin(m.client, "http://127.0.0.1/", queue=True)
            self.assertEqual(state(), "pending")
            return dict(code="test", state=parse_qs(urlsplit(url).query)["state"][0])

        self.assertNotIn("queueAccess", m.snapshot(-1, False))
        old = begin()
        current = begin()
        with self.assertRaises(ValueError):
            sp.callback(old)
        self.assertEqual(state(), "pending")
        with self.assertRaises(ValueError):
            sp.callback(dict(state=current["state"], error="access_denied"))
        self.assertEqual(state(), "failed")
        begin()
        self.now += 601
        self.assertEqual(state(), "failed")
        begin()
        sp.cancel_login(sp.login_attempt)
        self.assertEqual(state(), "failed")
        data = dict(access_token="access", refresh_token="refresh", expires_in=3600)
        with patch.object(sp.http, "post") as post:
            post.return_value = Response({**data, "scope": "user-read-currently-playing"})
            with self.assertRaises(ValueError):
                sp.callback(begin())
            self.assertEqual(state(), "failed")
            self.assertFalse(m.connection.exists())
            post.return_value = Response(data)
            sp.callback(begin())
            self.assertEqual(state(), "verifying")
            m.set_play("playing", "spotify:track:" + "a" * 22, dict(title="Current"))
            token = m.update_queue(m.identity)
            m.update_queue(m.identity, token, None, "empty")
            self.assertEqual(state(), "granted")
            m.update_queue(m.identity, token, None, "limited")
            self.assertEqual(state(), "granted")
            m.update_queue(m.identity, token, None, "scope")
            self.assertEqual(state(), "denied")
            post.return_value = Response({**data, "scope": "user-read-playback-state"})
            sp.callback(begin())
            self.assertEqual(state(), "granted")
            m.set_play("idle", "", None)
            self.assertEqual(state(), "granted")
            sp.disconnect()
            self.assertEqual(state(), "")

    def test_spotify_poll_to_obs_without_canvas(self):
        class Http:
            def get(self, url, **kwargs):
                if url == PLAYER:
                    return Response(dict(
                        is_playing=True, progress_ms=229000,
                        item=dict(id="a" * 22, type="track", name="Current", duration_ms=240000,
                                  linked_from=dict(id="b" * 22)),
                    ))
                if url == "https://api.spotify.com/v1/me/player/queue":
                    return Response(dict(
                        currently_playing=dict(uri="spotify:track:" + "b" * 22),
                        queue=[dict(type="track", name="Upcoming", artists=[dict(name="Artist")])],
                    ))
                raise AssertionError("Unexpected Spotify request")

        m = self.music
        m.status("", True)
        m.change(dict(queue=True, queueFor=10, history=True, historyDelay=0))
        m.set_play("playing", "spotify:track:" + "c" * 22, dict(title="Previous"))
        sp = m.spotify
        sp.http, sp.refresh, sp.access = Http(), "refresh", "access"
        sp.expires = sp.profile_due = float("inf")
        self.assertEqual(sp.poll(), 2)
        with m.cv:
            self.assertTrue(m.cv.wait_for(lambda: m.queue_status == "ready", timeout=2))
        self.assertNotIn("next", m.snapshot(-1, False, m.read_key))
        self.now += 1
        frame = m.snapshot(-1, False, m.read_key)
        self.assertEqual(frame["next"]["title"], "Upcoming")
        self.assertEqual(frame["total"] - frame["elapsed"], 10)
        self.assertEqual([entry["title"] for entry in m.journal[True]], ["Previous", "Current"])
        self.assertEqual([item["title"] for item in m.recent], ["Previous"])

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
        http.response = Response({"is_playing": True, "item": {
            "id": "x" * 22, "type": "track", "name": "Titre",
            "artists": [{"name": "Artist, Jr."}, {"name": "Guest"}],
            "album": {"name": "Album"}, "duration_ms": 184900,
            "linked_from": {"id": "r" * 22},
        }})
        self.assertEqual(sp.poll(), 2)
        self.assertEqual(m.identity, "spotify:track:" + "x" * 22)
        self.assertEqual(m.track["_canvas"], ("Artist, Jr.", "Album", 184900, "r" * 22))
        self.assertEqual(m.snapshot(-1, False)["track"]["artist"], "Artist, Jr., Guest")
        self.assertNotIn("_canvas", m.snapshot(-1, False)["track"])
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
