"""Device selection, fidelity and transactional export without GPU drivers on CI."""

import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import av
import numpy as np
import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import clip_compute
import clip_media as media
import clip_upscale as sr
from clip_compute import Compute
from clip_service import Studio


class ComputeTest(unittest.TestCase):
    def test_device_is_global_and_budget_is_bounded(self):
        self.assertEqual(
            Compute.read({"gpu": True, "strict_cuda": True, "gpu_duty": 10}), Compute()
        )
        self.assertEqual(
            Compute.read({"device": "cuda", "gpu_duty": 110}), Compute(True)
        )
        self.assertEqual(
            Compute.read(
                {"device": "cuda", "strict_cuda": True, "gpu_duty": 2, "cpu_threads": 1}
            ),
            Compute(True, True, 10, 1),
        )
        self.assertEqual(
            Compute.read({"device": "cuda", "gpu_duty": None}), Compute(True)
        )

    def test_require_the_actual_provider_on_hybrid_laptops(self):
        ort = Mock()
        ort.get_available_providers.return_value = [
            "DmlExecutionProvider",
            "CPUExecutionProvider",
        ]
        session = ort.InferenceSession.return_value
        session.get_providers.return_value = ["DmlExecutionProvider"]
        with patch("clip_compute.nvidia_adapter", return_value=2):
            gpu = Compute(True, True)
            self.assertEqual(
                clip_compute.new_session(ort, "file", gpu, True)[1], "DirectML"
            )
            self.assertEqual(
                ort.InferenceSession.call_args.kwargs["providers"],
                [("DmlExecutionProvider", {"device_id": 2})],
            )
            opts = ort.SessionOptions.return_value
            self.assertFalse(opts.enable_mem_pattern)
            self.assertEqual(opts.execution_mode, ort.ExecutionMode.ORT_SEQUENTIAL)
            opts.add_session_config_entry.assert_any_call(
                "session.disable_cpu_ep_fallback", "1"
            )
            session.disable_fallback.assert_called_once()
            session.get_providers.return_value = ["CPUExecutionProvider"]
            with self.assertRaisesRegex(ValueError, "gpu"):
                clip_compute.new_session(ort, "file", gpu, True)
        with (
            patch("clip_compute.nvidia_adapter", return_value=None),
            self.assertRaisesRegex(ValueError, "gpu"),
        ):
            clip_compute.gpu_provider(ort)
        ort.get_available_providers.return_value = ["CUDAExecutionProvider"]
        self.assertEqual(clip_compute.gpu_provider(ort)[0], "CUDAExecutionProvider")

    def test_retry_upscale_only_if_allowed(self):
        u = sr.Upscaler(".")
        args = {"model": "general", "w": 1, "h": 1, "_compute": Compute(True)}
        calls = []

        def load(key, gpu):
            calls.append(gpu)
            return gpu, "DirectML" if gpu else "CPU"

        def run(session, *args, **kwargs):
            if session:
                raise RuntimeError("VRAM")
            return np.zeros((4, 4, 4), dtype=np.uint8)

        with patch.object(u, "load", load), patch.object(sr, "enhance", run):
            self.assertEqual(len(u.process(args, bytes(4))), 64)
            self.assertEqual(u.backend["general"], "CPU")
            u.process(args, bytes(4))
            self.assertEqual(calls, [True, False, False])
            args["_compute"] = Compute(True, True)
            with self.assertRaisesRegex(ValueError, "gpu"):
                u.process(args, bytes(4))
            self.assertEqual(calls, [True, False, False, True])
            args["_compute"] = Compute()
            u.process(args, bytes(4))
            self.assertEqual(calls[-1], False)

    def test_gpu_tiling_matches_source_and_respects_budget(self):
        data = np.random.default_rng(42).integers(0, 256, (368, 385, 4), np.uint8)
        data[:, :, 3] = 128
        cancel = threading.Event()
        shapes = []

        def run(_, patch, model):
            shapes.append(patch.shape)
            return patch[:, :, :3].repeat(4, 0).repeat(4, 1)

        with (
            patch.object(sr, "infer", run),
            patch.object(cancel, "wait", return_value=False) as wait,
        ):
            out = sr.enhance(
                None,
                data,
                sr.MODELS["general"],
                cancel,
                gpu=True,
                duty=50,
                preserve=True,
            )
            np.testing.assert_array_equal(out, data.repeat(4, 0).repeat(4, 1))
            self.assertEqual(shapes, [(216, 225, 4)] * 4)
            self.assertEqual(wait.call_count, len(shapes))
            wait.return_value = True
            with self.assertRaisesRegex(ValueError, "cancel"):
                sr.enhance(None, data, sr.MODELS["general"], cancel, gpu=True, duty=10)

    def test_neutralize_colour_cast_without_erasing_fine_detail(self):
        for factor in (3, 4):
            source = np.full((30, 67, 4), [50, 80, 120, 255], np.uint8)
            prediction = np.full((30 * factor, 67 * factor, 3), [57, 78, 123], np.uint8)
            prediction[0::factor, 0::factor] += 8
            prediction[1::factor, 1::factor] -= 8
            corrected = sr.preserve_source(prediction, source, factor)
            np.testing.assert_array_equal(corrected[0, 0], [58, 88, 128])
            np.testing.assert_array_equal(corrected[1, 1], [42, 72, 112])
            np.testing.assert_array_equal(corrected.mean(axis=(0, 1)), [50, 80, 120])


class MovieTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "q.part"
        self.pcm = bytes(media.SAMPLES * 4)
        self.rgba = bytes([20, 86, 220, 255]) * (720 * 720)

    def movie(self, policy):
        return media.Movie(self.path, 720, 720, 1, self.pcm, policy)

    def test_cpu_and_missing_hardware(self):
        with patch.object(
            media, "nvenc_track", side_effect=ValueError("driver")
        ) as nvenc:
            self.movie(Compute()).close(False)
            nvenc.assert_not_called()
            with self.assertRaisesRegex(ValueError, "nvenc"):
                self.movie(Compute(True, True))
            self.assertFalse(self.path.exists())
            movie = self.movie(Compute(True))
            self.assertEqual(movie.encoder, "CPU")
            with self.assertRaisesRegex(ValueError, "format"):
                movie.append(0, self.rgba[:-1])
            movie.append(0, self.rgba)
            movie.close(True)
        with av.open(str(self.path.with_suffix(".mp4"))) as src:
            frame = next(src.decode(video=0))
            np.testing.assert_allclose(
                frame.to_ndarray(format="rgb24")[0, 0], [20, 86, 220], atol=4
            )

    def test_nvenc_settings_and_late_error(self):
        dst = Mock()
        stream = media.nvenc_track(dst, 1920, 1080, True)
        dst.add_stream.assert_called_once_with("h264_nvenc", rate=30)
        stream.codec_context.open.assert_called_once()
        self.assertEqual(stream.pix_fmt, "rgba")
        self.assertEqual(stream.options["cq"], "17")
        self.assertEqual(media.nvenc_track(dst, 1920, 1080, False).pix_fmt, "nv12")
        with patch.object(media, "nvenc_track", return_value=stream):
            stream.encode.side_effect = av.error.PermissionError(1, "driver")
            for strict, code in ((False, "retryEncoder"), (True, "nvenc")):
                movie = self.movie(Compute(True, strict))
                with self.assertRaisesRegex(ValueError, code):
                    movie.append(0, self.rgba)
                movie.close(False)
                self.assertFalse(list(self.root.iterdir()))

    def test_export_pins_desktop_selection_not_request(self):
        with Studio(self.root / "files", self.root) as studio:
            threading.Thread(target=studio.serve_forever, daemon=True).start()
            try:
                studio.configure({"device": "cpu"})
                headers = {"X-Rikai": "clip", "Origin": "http://" + studio.host}

                def post(name, data=b""):
                    return requests.post(
                        studio.url + name, data=data, headers=headers, timeout=5
                    )

                begin = post("begin?w=720&h=720&frames=1&device=cuda", self.pcm)
                self.assertEqual(begin.json()["encoder"], "CPU")
                studio.configure({"device": "cuda", "strict_cuda": True})
                with patch.object(
                    studio.upscale, "process", return_value=b""
                ) as process:
                    post("upscale?model=fast&_compute=cuda")
                    self.assertEqual(process.call_args.args[0]["_compute"], Compute())
                    post("abort")
                    post("upscale?model=fast&_compute=cpu")
                    self.assertEqual(
                        process.call_args.args[0]["_compute"], Compute(True, True)
                    )
                with patch.object(
                    media, "nvenc_track", side_effect=ValueError("nvenc")
                ):
                    blocked = post("begin?w=720&h=720&frames=1&retry=1", self.pcm)
                    self.assertEqual(blocked.json()["error"], "nvenc")
                self.assertFalse(list(self.root.glob("Rikai-*")))
            finally:
                studio.shutdown()
