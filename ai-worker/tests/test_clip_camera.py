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
