"""Offline checks for the Clips worker and loopback API."""

import json
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import av
import numpy as np
import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import clip_media as media
from clip_service import Studio


class Clips(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.service = Studio(self.root, self.root)
        self.addCleanup(self.service.server_close)

    def test_links_use_only_supported_extractors(self):
        from yt_dlp import YoutubeDL

        seen = []

        def extract(ydl, url, download):
            self.assertFalse(download)
            seen.extend(ydl._ies.keys())
            return {
                "title": "VOD",
                "section_start": 50,
                "section_end": 56,
                "url": "https://video.googlevideo.com/sample",
            }

        with patch.object(YoutubeDL, "extract_info", extract):
            title, paths, live, start, end = media.resolve_link("https://www.youtube.com/clip/sample")
            self.assertEqual(paths, ["https://video.googlevideo.com/sample"])
            self.assertEqual((title, live, start, end), ("VOD", False, 50, 56))
            self.assertTrue(
                {
                    "Youtube",
                    "YoutubeClip",
                    "TwitchClips",
                    "TwitchStream",
                    "TwitchVod",
                    "Kick",
                    "KickClip",
                }.issubset(seen)
            )
            self.assertNotIn("Generic", seen)
        for link in (
            "http://twitch.tv/",
            "https://youtube.com.example.org",
            "https://localhost/",
            "https://u@youtube.com/",
            "file:///video",
        ):
            with self.assertRaisesRegex(ValueError, "link"):
                media.resolve_link(link)
        for data in ({"url": "https://localhost/"}, {"has_drm": True}, {"entries": []}):
            with (
                patch.object(YoutubeDL, "extract_info", return_value=data),
                self.assertRaisesRegex(ValueError, "access"),
            ):
                media.resolve_link("https://clips.twitch.tv/Example")

    def test_image_and_sound_import(self):
        png = self.root / "incoming.png"
        with av.open(str(png), "w", format="image2") as out:
            stream = out.add_stream("png", rate=1)
            stream.width = stream.height = 64
            stream.pix_fmt = "rgba"
            media.mux(
                out, stream, av.VideoFrame.from_ndarray(np.zeros((64, 64, 4), dtype=np.uint8), format="rgba")
            )
            media.mux(out, stream)
        info = self.service.ingest("test.png", "", 0, 180, png, lambda _: None)
        self.assertEqual((info["kind"], info["width"]), ("image", 64))
        self.assertTrue((self.root / info["id"] / "image.png").is_file())
        audio = self.root / "incoming.wav"
        media.save_audio(audio, np.zeros((96000, 2), dtype=np.int16))
        sound = self.service.ingest("test.wav", "", 0.2, 1, audio, lambda _: None)
        self.assertEqual((sound["frames"], len(sound["peaks"])), (30, 50))
        self.assertFalse(audio.exists())

    def test_cancel_and_invalid_ranges_do_not_publish(self):
        source = self.root / "incoming.wav"

        def cancel(_):
            raise ValueError("cancel")

        media.save_audio(source, np.zeros((4800, 2), dtype=np.int16))
        with self.assertRaisesRegex(ValueError, "cancel"):
            self.service.ingest("test.wav", "", 0, 0.1, source, cancel)
        self.assertFalse(source.exists())
        self.assertFalse(list(self.root.glob("*/info.json")))
        for start, duration, live in [(1, 3, True), (0, 181, False), (-1, 1, False)]:
            with self.assertRaisesRegex(ValueError, "range"):
                media.prepare([], self.root, start, duration, live, cancel)
        with self.assertRaisesRegex(ValueError, "range"):
            media.Movie(self.root / "x.part", 720, 1280, 2, b"")
        movie = media.Movie(self.root / "x.part", 720, 1280, 1, bytes(media.SAMPLES * 4))
        with self.assertRaisesRegex(ValueError, "order"):
            movie.append(1, b"")
        movie.close(False)
        self.assertFalse(list(self.root.glob("x.*")))

    def test_word_timing_uses_local_model_only(self):
        with self.assertRaisesRegex(ValueError, "model"):
            media.transcribe(self.root, "", lambda _: None)
        (self.root / "model.bin").touch()
        word = SimpleNamespace(start=0.5, end=1, word=" Bonjour")
        with patch("faster_whisper.WhisperModel") as factory:
            engine = factory.return_value
            engine.transcribe.return_value = (
                [SimpleNamespace(end=1, words=[word])],
                SimpleNamespace(duration=2),
            )
            self.assertEqual(
                media.transcribe(self.root, str(self.root), lambda _: None), [[15, 30, "Bonjour"]]
            )
            self.assertTrue(factory.call_args.kwargs["local_files_only"])
            self.assertTrue(engine.transcribe.call_args.kwargs["word_timestamps"])

    def test_onnx_word_and_missing_alignment_are_both_preserved(self):
        from onnx_speech import Segment, Word

        (self.root / "encoder-model.int8.onnx").touch()
        self.service.model = str(self.root)
        self.assertTrue(self.service.model_ready())
        media.save_audio(self.root / "audio.wav", np.zeros((96000, 2), dtype=np.int16))
        with patch("clip_media.OnnxSpeech") as factory:
            factory.return_value.decode.return_value = ([
                Segment(0.5, 1, "Bonjour", [Word(0.5, 1, " Bonjour", None)]),
                Segment(1.25, 1.8, "À demain", []),
            ], "fr")
            result = media.transcribe(self.root, self.service.model, lambda _: None)
            self.assertEqual(result, [[15, 30, "Bonjour"], [38, 54, "À demain"]])
            self.assertEqual(len(factory.return_value.decode.call_args.args[0]), 32000)

    def test_loopback_requires_token_origin_and_range(self):
        server = self.service
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        url = server.url
        origin = "http://" + server.host
        self.assertEqual(requests.get(origin + "/clips/other/session", timeout=3).status_code, 404)
        self.assertEqual(
            requests.get(url + "session", headers={"Host": "invalid"}, timeout=3).status_code, 403
        )
        self.assertEqual(requests.post(url + "save", json={}, timeout=3).status_code, 403)
        self.assertEqual(
            requests.post(
                url + "save",
                headers={"Origin": "https://other.invalid", "X-Rikai": "clip"},
                json={},
                timeout=3,
            ).status_code,
            403,
        )
        wav = url + "media/Pop/audio.wav"
        part = requests.get(wav, headers={"Range": "bytes=0-3"}, timeout=3)
        self.assertEqual((part.status_code, part.content), (206, b"RIFF"))
        self.assertEqual(requests.get(wav, headers={"Range": "bytes=999999-"}, timeout=3).status_code, 416)
        self.assertEqual(requests.get(url + "media/Pop/info.json", timeout=3).status_code, 404)

    def test_stdio_lifetime(self):
        with subprocess.Popen(
            [
                sys.executable,
                str(Path(__file__).resolve().parents[1] / "worker.py"),
                "--clip-service",
                str(self.root / "worker"),
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        ) as worker:
            try:
                line = worker.stdout.readline()
                url = json.loads(line)["editor"]
                self.assertIn("Pop", requests.get(url + "session", timeout=4).json()["library"])
                worker.communicate(timeout=10)
                self.assertEqual(worker.returncode, 0)
            finally:
                if worker.poll() is None:
                    worker.kill()
