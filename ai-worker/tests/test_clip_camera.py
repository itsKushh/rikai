"""Offline behavior of the camera detector and import pipeline."""

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import clip_camera as cam
from clip_service import Studio


class Camera(unittest.TestCase):
    def test_bundled_detector_cpu(self):
        image = np.zeros((360, 640, 3), dtype=np.uint8)
        self.assertEqual(cam.faces(cam.detector(), image), [])

    def test_static_face_needs_persistence_and_peripheral_position(self):
        image = np.zeros((360, 640, 3), dtype=np.uint8)
        image[10:115, 6:176] = 170
        image[:, 214:] = 255
        batch = [image] * 7
        face = (0.94, 91, 66, 46, 55)
        self.assertIsNone(cam.estimate(batch, [[face]] * 3 + [[]] * 4))
        center = (0.99, 300, 150, 44, 55)
        self.assertFalse(cam.estimate(batch, [[center]] * 7)["webcam"])
        framed = cam.estimate(batch, [[center, face]] * 6 + [[]])
        self.assertTrue(framed["webcam"])
        np.testing.assert_allclose(framed["rect"], [6 / 640, 10 / 360, 170 / 640, 105 / 360])

    def test_facecam_edges_with_attached_banner_and_moving_game(self):
        # The supplied face locations isolate the geometric step from inference.
        rng = np.random.default_rng(42)
        for x, y, w, h in ((498, 281, 142, 79), (0, 0, 124, 70), (24, 135, 150, 108), (443, 170, 104, 104)):
            samples = []
            for _ in range(5):
                frame = rng.integers(25, 190, (360, 640, 3), dtype=np.uint8)
                frame[y : y + h, x : x + w] = rng.integers(18, 76, (h, w, 3), dtype=np.uint8)
                if y:
                    frame[y - 31 : y - 2, x : x + w + 16] = 11
                    frame[y - 23 : y - 9, x + 5 : x + w : 4] = 224
                samples.append(frame)
            face = (0.92, x + 0.61 * w, y + 0.49 * h, h * 0.42, h * 0.51)
            result = cam.estimate(samples, [[face]] * 5)
            self.assertTrue(result["panel"])
            np.testing.assert_allclose(np.array(result["rect"]) * [640, 360, 640, 360], [x, y, w, h], atol=3)
            if y:
                self.assertTrue(result["avoid"])
                self.assertLess(result["avoid"][0][1], y / 360)

    def test_reanalysis_does_not_replace_a_good_result_on_miss_or_cancel(self):
        with tempfile.TemporaryDirectory() as tmp, Studio(tmp) as studio:
            key = "1" * 24
            folder = Path(tmp) / key
            folder.mkdir()
            studio.library[key] = {"kind": "video", "frames": 48}
            result = {"webcam": True, "panel": True, "rect": [0.1, 0.4, 0.22, 0.21]}
            with patch("clip_camera.analyze", return_value=result):
                self.assertEqual(studio.reframe(key, lambda v: None)["framing"], result)
            with patch("clip_camera.analyze", return_value=None):
                self.assertIsNone(studio.reframe(key, lambda v: None)["framing"])
            with (
                patch("clip_camera.analyze", side_effect=ValueError("cancel")),
                self.assertRaisesRegex(ValueError, "cancel"),
            ):
                studio.reframe(key, lambda v: None)
            self.assertEqual(studio.library[key]["framing"], result)
            with Studio(tmp) as reopened:
                self.assertEqual(reopened.library[key]["framing"], result)

    def test_both_import_routes_analyze_normalized_source(self):
        with tempfile.TemporaryDirectory() as tmp, Studio(tmp) as studio:
            local = Path(tmp) / "source.mp4"
            local.touch()
            framing = {"webcam": True, "rect": [0, 0, 0.35, 0.3]}

            def prepare(paths, folder, start, duration, live, progress):
                progress(1)
                return {"kind": "video", "frames": 48}

            def analyze(path, frames, progress):
                self.assertEqual(path.name, "video.mp4")
                self.assertEqual(frames, 48)
                progress(0.5)
                return framing

            with (
                patch("clip_media.resolve_link", return_value=("Link", ["example"], False, 0, None)),
                patch("clip_media.prepare", prepare),
                patch("clip_camera.analyze", analyze),
            ):
                for url in ("", "https://clips.twitch.tv/Example"):
                    values = []
                    result = studio.ingest("Clip", url, 0, 3, None if url else local, values.append)
                    self.assertEqual(result["framing"], framing)
                    self.assertEqual(values, sorted(values))
                    self.assertEqual(values[-1], 1)
                    self.assertAlmostEqual(values[-2], 0.95)
