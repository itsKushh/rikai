import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit

import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from music_keys import validate
from music_service import Music, Server, validated
from music_studio import track_qr
from spotify import sample_palette


class StudioTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.now = 12.0
        self.m = Music(self.folder, lambda: self.now)
        self.m.status("", True)

    def play(self, i, offset=0, state="playing"):
        self.m.set_play(
            state,
            "spotify:track:" + str(i) * 22,
            {
                "spotify": True,
                "title": f"Title {i}",
                "artist": "Artist",
                "art": f"cover{i}",
                "_canvas": ("Artist", "Album", 240000, None),
            },
            offset,
        )

    def action(self, action, **data):
        self.m.studio_action(dict(action=action, **data), self.m.active.id)

    def test_isolated_sources_migration_and_revoke(self):
        m = self.m
        first = m.read_key
        self.play(1)
        self.action("duplicate", name="Live")
        second = m.read_key
        self.assertNotEqual(first, second)
        m.change(dict(layout="Cinématique", canvasDetails=True, onlyChange=True, showFor=1))
        self.now += 2
        a, b = [m.snapshot(-1, False, key) for key in (first, second)]
        self.assertTrue(a["visible"])
        self.assertFalse(b["visible"])
        self.assertEqual(a["cfg"]["layout"], "Classique")
        self.assertTrue(m.profiles[0].settings["canvasDetails"])
        for secret in [first, second, m.edit_key, m.canvas_key, "canvasDetails", "profiles", "keys", "_canvas"]:
            self.assertNotIn(secret, json.dumps(b))
        restored = Music(self.folder)
        self.assertEqual(restored.read_key, second)
        self.assertEqual(restored.profiles[0].key, first)
        self.assertEqual(restored.settings["layout"], "Cinématique")
        self.action("delete")
        self.assertIsNone(m.snapshot(-1, False, second))
        self.assertEqual(m.read_key, first)

    def test_cd_migration_and_material_settings(self):
        path = self.folder / "widget.json"
        saved = json.loads(path.read_text(encoding="utf-8"))
        old = "CD transparent"
        saved["settings"].update(layout=old, covers={old: "Pochette"}, positions={old: {"cover": {"x": 14}}})
        saved["variants"] = [old, "Décalé"]
        saved["settings"]["cinema"] = "Projection"
        saved["presets"] = {"Disc": {"layout": old}}
        path.write_text(json.dumps(saved), encoding="utf-8")
        restored = Music(self.folder)
        self.assertEqual(restored.read_key, self.m.read_key)
        self.assertEqual(restored.settings["layout"], "Décalé")
        self.assertEqual(restored.variants, ["Décalé"])
        self.assertNotIn("cinema", restored.settings)
        self.assertEqual(restored.presets["Disc"]["covers"], {"Décalé": "CD illustré"})
        self.assertEqual(restored.settings["covers"], {"Décalé": "CD illustré"})
        self.assertEqual(restored.settings["positions"], {"Décalé": {"cover": {"x": 14}}})
        restored.change(dict(covers={"Radio FM": "CD miroir"}, radioGrain=0))
        self.assertEqual(Music(self.folder).settings["covers"]["Radio FM"], "CD miroir")
        for bad in [dict(radioGrain=101), dict(glassDepth=-1), dict(islandDelay=1), dict(cinema="unknown")]:
            with self.assertRaises(ValueError):
                validated(bad)

    def test_http_separation_no_profile_leak(self):
        m = self.m
        srv = Server(m, 0)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        origin = "http://" + srv.host
        headers = {"Origin": origin, "X-Rikai-Editor": m.edit_key, "X-Rikai-Profile": m.active.id}
        self.action("create", name="Test")
        self.assertEqual(
            requests.post(origin + "/api/settings", headers=headers, json={"size": 28}).status_code, 400
        )
        for profile in m.profiles:
            url = origin + "/obs/" + profile.key
            self.assertEqual(requests.get(url).status_code, 200)
            self.assertNotIn("selected", requests.get(url + "/state").json())
            self.assertEqual(
                requests.post(
                    origin + "/api/studio",
                    headers={"Origin": origin, "X-Rikai-Editor": profile.key},
                    json={"action": "delete"},
                ).status_code,
                403,
            )

    def test_preset_does_not_grant_canvas_consent(self):
        self.action(
            "import",
            name="My preset",
            settings={"layout": "HUD Gaming", "canvasLookup": True, "canvasLocal": True},
        )
        self.action("apply", preset="My preset")
        self.assertEqual(self.m.settings["layout"], "HUD Gaming")
        self.assertFalse(self.m.settings["canvasLocal"])
        self.assertFalse(self.m.settings["canvasLookup"])
        self.assertFalse((self.folder / "rikai-canvas.js").exists())
        with self.assertRaises(ValueError):
            self.action("create", name="Principal")

    def test_clock_seek_pause_resume_loop_and_timeout(self):
        m = self.m
        self.play(1, 100)
        seq = m.sequence
        self.now += 2
        self.assertAlmostEqual(m.snapshot(-1, False)["elapsed"], 102)
        self.play(1, 157)
        self.assertEqual(m.sequence, seq)
        self.play(1, 157, "paused")
        self.now += 5
        self.assertEqual(m.snapshot(-1, False)["elapsed"], 157)
        self.play(1, 157)
        self.assertTrue(m.visible)
        self.play(1, 239)
        self.play(1, 0)
        self.assertEqual(m.event, "change")
        self.now += 16
        frame = m.snapshot(-1, False)
        self.assertEqual(frame["play"], "unknown")
        self.assertFalse(frame["visible"])
        self.assertEqual(frame["track"]["title"], "")

    def test_only_confirmed_tracks_history_in_memory(self):
        m = self.m
        for i in range(1, 6):
            self.play(i)
        self.assertNotIn("history", m.snapshot(-1, False))
        m.change(dict(history=True, historyDelay=0, historyFor=3))
        for i in [4, 3, 2]:
            self.assertEqual(m.snapshot(-1, False)["history"]["art"], "cover" + str(i))
            self.now += 3
        self.assertNotIn("history", m.snapshot(-1, False))
        self.assertNotIn("cover4", (self.folder / "widget.json").read_text())
        m.status("", False)
        self.assertFalse(m.recent)
        self.assertNotIn("history", m.snapshot(-1, False))

    def test_qr_is_timed_and_does_not_follow_stale_track(self):
        self.play(3, 5)
        self.m.change(dict(qr=True, qrDelay=6, qrFor=3))
        self.assertNotIn("qr", self.m.snapshot(-1, False))
        self.now += 2
        qr = self.m.snapshot(-1, False)["qr"]
        self.assertEqual(qr, track_qr("3" * 22))
        self.assertTrue(qr.startswith("data:image/png;base64,"))
        self.play(4)
        self.assertNotIn("qr", self.m.snapshot(-1, False))
        self.play(4, 10)
        self.assertNotIn("qr", self.m.snapshot(-1, False))

    def test_queue_opt_in_scope_no_stale_announce(self):
        m = self.m
        sp = m.spotify
        scopes = lambda flag: parse_qs(urlsplit(sp.begin("a" * 32, "http://127.0.0.1/", queue=flag)).query)[
            "scope"
        ][0].split()
        self.assertNotIn("user-read-playback-state", scopes(False))
        self.assertIn("user-read-playback-state", scopes(True))
        self.play(1, 232)
        self.assertIsNone(m.update_queue(m.identity))
        m.change(dict(queue=True))
        token = m.update_queue(m.identity)
        self.play(2, 231)
        self.play(1, 231)
        m.update_queue(m.identity, token, dict(title="Stale"), "ready")
        self.assertIsNone(m.snapshot(-1, False).get("next"))
        sp.http = Mock()
        response = sp.http.get.return_value.__enter__ = Mock()
        sp.http.get.return_value.__exit__ = Mock(return_value=False)
        response.return_value.json.return_value = {
            "currently_playing": {"uri": m.identity},
            "queue": [dict(type="track", name="Next", artists=[dict(name="Singer")])],
        }
        sp.read_queue(sp.generation, "access", m.identity, m.update_queue(m.identity))
        self.assertEqual(m.snapshot(-1, False)["next"]["artist"], "Singer")
        response.return_value.status_code = 403
        sp.read_queue(sp.generation, "access", m.identity, m.update_queue(m.identity))
        self.assertIsNone(m.snapshot(-1, False).get("next"))
        self.assertEqual(m.queue_status, "scope")

    def test_source_activity_is_private_temporary_and_per_profile(self):
        m = self.m
        first = m.read_key
        self.assertFalse(m.snapshot(-1, True)["sourceConnected"])
        self.assertIsNone(m.snapshot(-1, False, "invalid"))
        obs = m.snapshot(-1, False, first)
        self.assertNotIn("sourceConnected", obs)
        self.assertNotIn("historyCount", obs)
        self.assertTrue(m.snapshot(-1, True)["sourceConnected"])
        self.now += 12
        self.assertEqual(m.snapshot(-1, False, first)["rev"], obs["rev"])
        self.now += 7
        self.assertTrue(m.snapshot(-1, True)["sourceConnected"])
        self.action("duplicate", name="Live")
        self.assertFalse(m.snapshot(-1, True)["sourceConnected"])
        self.assertNotIn("source_until", (self.folder / "widget.json").read_text())
        m.snapshot(-1, False, m.read_key)
        self.now += 19
        self.assertFalse(m.snapshot(-1, True)["sourceConnected"])

    def test_last_ten_seconds_own_the_slot_even_over_qr(self):
        m = self.m
        m.change(dict(queue=True, queueFor=10, qr=True, qrDelay=225, qrFor=30))
        self.play(1, 229)
        token = m.update_queue(m.identity)
        m.update_queue(m.identity, token, dict(title="Next"), "ready")
        self.assertNotIn("next", m.snapshot(-1, False))
        self.assertIn("qr", m.snapshot(-1, False))
        self.now += 1
        frame = m.snapshot(-1, False)
        self.assertNotIn("qr", frame)
        self.assertTrue(frame["visible"])
        self.assertEqual(frame["mode"], "full")
        self.assertEqual(frame["next"]["title"], "Next")
        m.change(dict(onlyChange=True, keepMini=True))
        self.assertEqual(m.snapshot(-1, False)["mode"], "full")
        self.assertIn("next", m.snapshot(-1, False))
        self.now += 10
        self.assertNotIn("next", m.snapshot(-1, False))
        self.assertEqual(m.snapshot(-1, False)["mode"], "mini")

    def test_late_queue_and_history_wake_only_with_data(self):
        m = self.m
        m.change(dict(queue=True, queueFor=10, history=True, historyDelay=10, historyFor=3,
                      onlyChange=True, showFor=5))
        self.play(1, 11)
        self.assertFalse(m.visible)
        self.play(2, 9)
        self.assertFalse(m.visible)
        self.now += 1
        self.assertEqual(m.snapshot(-1, False)["history"]["title"], "Title 1")
        self.assertTrue(m.visible)
        self.now += 3
        self.assertFalse(m.snapshot(-1, False)["visible"])
        self.play(2, 231)
        self.assertFalse(m.visible)
        token = m.update_queue(m.identity)
        m.update_queue(m.identity, token, None, "empty")
        self.assertFalse(m.visible)
        m.update_queue(m.identity, token, dict(title="Late"), "ready")
        self.assertEqual(m.snapshot(-1, False)["next"]["title"], "Late")
        self.play(2, 233, "paused")
        self.assertNotIn("next", m.snapshot(-1, False))
        self.play(2, 233)
        self.assertTrue(m.visible)
        self.play(2, 100)
        self.assertFalse(m.visible)
        self.play(2, 231)
        m.shortcut("toggle")
        self.assertFalse(m.visible)
        self.assertNotIn("next", m.snapshot(-1, False))
        self.play(3, 232)
        self.assertIsNone(m.next_track)
        self.assertNotEqual(m.queue_status, "ready")

    def test_queue_requires_the_current_recording_and_survives_relinking(self):
        m = self.m
        self.play(1, 235)
        m.change(dict(queue=True))
        sp = m.spotify
        response = Mock(status_code=200, ok=True)
        sp.http = Mock()
        sp.http.get.return_value.__enter__ = Mock(return_value=response)
        sp.http.get.return_value.__exit__ = Mock(return_value=False)
        token = m.update_queue(m.identity)
        for current, valid in [
            (dict(id="1"*22), True),
            (dict(uri="spotify:track:"+"2"*22), False),
            (dict(uri="spotify:track:"+"2"*22, linked_from=dict(id="1"*22)), True),
            (None, False),
        ]:
            response.json.return_value = dict(currently_playing=current, queue=[dict(type="track", name="Next")])
            sp.read_queue(sp.generation, "access", m.identity, token)
            self.assertEqual("next" in m.snapshot(-1, False), valid)
        response.status_code = 403
        sp.read_queue(sp.generation, "access", m.identity, token)
        m.change(dict(queue=False))
        m.change(dict(queue=True))
        self.assertEqual(m.snapshot(-1, True)["queueStatus"], "scope")

    def test_adaptive_periodic_and_manual(self):
        m = self.m
        m.change(dict(adaptive=True, compactAt=8, miniAt=30))
        for t, mode in [(0, "full"), (12, "compact"), (105, "mini"), (234, "full")]:
            self.play(4, t)
            self.assertEqual(m.snapshot(-1, False)["mode"], mode)
        m.change(dict(adaptive=False, periodic=True, interval=2, showFor=10, atEnd=True))
        for t, visible in [(0, True), (11, False), (121, True), (131, False), (233, True)]:
            self.play(4, t)
            self.assertEqual(m.visible, visible)
        m.shortcut("toggle")
        self.assertFalse(m.visible)
        m.shortcut("show")
        self.assertTrue(m.visible)

    def test_shortcut_actions_and_validation(self):
        self.play(2)
        self.assertEqual(self.m.shortcut("title"), "Title 2")
        self.action("variants", variants=["Polaroïd", "Radio FM"])
        self.m.shortcut("variant")
        self.assertEqual(self.m.settings["layout"], "Polaroïd")
        self.m.shortcut("canvas")
        self.assertEqual(self.m.settings["covers"]["Polaroïd"], "Canvas")
        self.assertFalse(self.m.settings["canvasLookup"])
        self.action("bindings", bindings=["ctrl-shift-k"])
        with self.assertRaises(ValueError):
            self.action("keys", keys={"show": "Ctrl+Shift+K"})
        self.assertEqual(validate({"show": "Ctrl+Shift+F9"}), {"show": "Ctrl+Shift+F9"})
        for keys in (
            {"show": "Alt+F4"},
            {"unknown": "Ctrl+F1"},
            {"show": "A"},
            {"toggle": "Ctrl+K", "show": "Ctrl+K"},
        ):
            with self.assertRaises(ValueError):
                validate(keys)

    def test_studio_transitions_and_legacy_curves(self):
        motion = {
            "change.title": {"duration": 800},
            "exit.history@Échelle": {"easing": "Bézier", "mx": 42, "my": 78, "tx": 15, "ty": 28},
            "enter.qr@Liquid": {"delay": 90, "direction": "Haut"},
            "enter.progress@Focus": {"blur": 7},
        }
        self.m.change(
            dict(
                motion=motion,
                enter="Morphing",
                exit="Flip 3D",
                qrEnter="Liquid",
                queueStyle="Pilule",
                historyStyle="Verre",
                qrPlace="Au-dessus",
                progressStyle="Contour de la pochette",
                progressThickness=5,
                progressRound=False,
            )
        )
        restored = Music(self.folder)
        cfg = restored.snapshot(-1, False, restored.read_key)["cfg"]
        self.assertEqual(cfg["motion"], motion)
        self.assertEqual(cfg["historyStyle"], "Verre")
        self.assertEqual(cfg["exit"], "Flip 3D")
        self.assertFalse(cfg["progressRound"])

    def test_anchor_and_broadcast_settings_survive_reopening(self):
        placement = {"widget": dict(x=14, y=0, scale=88, anchorX=50, anchorY=0)}
        settings = dict(
            layout="Compact", positions={"Compact": placement}, queue=True,
            queueStyle="Intégré", queuePlace="Au-dessus", queueOpacity=55,
            queueBlur=8, queueRadius=7, queueCustom=True, queueColor="#345678",
            historyPlace="Gauche", historyWidth=185, historyExit="Depuis le widget",
            queueEnter="Depuis le widget", qrSize=72, progressTrack=18,
            motion={"exit.history@Depuis le widget": dict(duration=760)},
        )
        self.m.change(settings)
        restored = Music(self.folder)
        cfg = restored.snapshot(-1, False, restored.read_key)["cfg"]
        for key, value in settings.items():
            self.assertEqual(cfg[key], placement if key == "positions" else value)
        self.assertEqual(cfg["historyOpacity"], 100)

    def test_malformed_overrides(self):
        for config in [
            dict(positions={"Classique": {"title": {"scale": -1}}}),
            dict(motion={"enter.title": {"delay": -3}}),
            dict(motion={"exit.other": {}}),
            dict(motion={"exit.title@Focus": {"mx": -5}}),
            dict(motion={"enter.progress@invalid": {}}),
            dict(motion={"change.qr@Glissement": {}}),
            dict(positions={"Compact": {"widget": {"anchorX": 101}}}),
            dict(positions={"Compact": {"panel": {"anchorY": 50}}}),
            dict(motion={"enter.qr@Depuis le widget": {}}),
            dict(queueColor="red"),
            dict(historyPlace="Centre"),
            dict(historyOpacity=110),
            dict(qrSize=0),
            dict(progressThickness=0),
            dict(filmBlur=1000),
            dict(artX=False),
            dict(grid=0),
        ]:
            with self.assertRaises(ValueError):
                validated(config)

    def test_palette_swatches_are_distinct(self):
        import numpy as np

        sample = np.array([[[255, 0, 0], [237, 8, 2]], [[2, 190, 20], [0, 9, 230]]], dtype=np.uint8)
        tint, colors = sample_palette(sample)
        self.assertEqual(len(set(colors)), 3)
        self.assertRegex(tint, r"^#[0-9a-f]{6}$")
