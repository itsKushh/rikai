"""Small deterministic tests without downloading the image models."""

import sys
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import clip_upscale as sr
import models


class UpscaleTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.engine = sr.Upscaler(tmp.name)
        folders = patch.object(
            self.engine, "roots", return_value=[self.engine.fallback]
        )
        folders.start()
        self.addCleanup(folders.stop)

    def test_explicit_download_and_exact_revision(self):
        self.assertFalse(any(m["ready"] for m in self.engine.catalogue().values()))
        for key, model in sr.MODELS.items():
            repo, rev, kind, entries = models.distribution("clips-" + key)
            self.assertEqual((model.repo, model.revision, "upscale"), (repo, rev, kind))
            self.assertIn(rev, entries[0].url)
            self.assertEqual(entries[0].digest, model.digest)
            with self.assertRaisesRegex(ValueError, "Autorisation"):
                self.engine.install(key, False, lambda n: None)

    def test_never_load_arbitrary_files_or_oversized_images(self):
        for key, w, h in [
            ("../../bad", 1, 1),
            ("general", 0, 3),
            ("plus", 1080, 1920),
            ("fast", 2, 3),
        ]:
            with self.assertRaisesRegex(ValueError, "format"):
                self.engine.process({"model": key, "w": w, "h": h}, bytes(4))
        with self.assertRaisesRegex(ValueError, "upscale"):
            self.engine.process({"model": "general", "w": 1, "h": 1}, bytes(4))

    def test_overlapping_tiles_preserve_edges_and_transparency(self):
        # Non-aligned dimensions exercise both the fixed and dynamic cases.
        h, w = 217, 243
        data = np.random.default_rng(59).integers(0, 256, (h, w, 4), dtype=np.uint8)
        data[:, :, 3] = 128
        for key in ("general", "anime", "plus", "fast"):
            model = sr.MODELS[key]

            def nearest(_session, image, model):
                if model is not sr.MODELS["general"]:
                    self.assertEqual(image.shape[:2], (model.tile, model.tile))
                return image[:, :, :3].repeat(model.scale, 0).repeat(model.scale, 1)

            with patch.object(sr, "infer", nearest):
                output = sr.enhance(None, data, model, self.engine.cancel)
            self.assertEqual(output.shape, (h * model.scale, w * model.scale, 4))
            np.testing.assert_array_equal(
                output, data.repeat(model.scale, 0).repeat(model.scale, 1)
            )

    def test_abort_before_next_tile(self):
        stop = threading.Event()
        stop.set()
        with self.assertRaisesRegex(ValueError, "cancel"):
            sr.enhance(None, np.ones((1, 1, 4), np.uint8), sr.MODELS["general"], stop)
