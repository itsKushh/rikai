import itertools
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import live
import models
import onnx_speech as speech
import processing


def example():
    return SimpleNamespace(
        text="L'équipe arrive.",
        tokens=[" L", "'", "équi", "pe", " ar", "rive", "."],
        timestamps=[0.1] * 4 + [0.45] * 3,
        end_timestamps=[0.41] * 4 + [0.9] * 3,
        logprobs=[-0.05] * 7,
        language="fr",
    )


class Speech(unittest.TestCase):
    def setUp(self):
        self.engine = speech.OnnxSpeech.__new__(speech.OnnxSpeech)
        self.engine.engine = Mock()
        self.engine.aligned = Mock()
        self.engine.aligned.recognize.return_value = example()
        self.engine.auto_only = False
        self.audio = np.ones(64000, dtype=np.float32)

    def test_silence_and_long_speech(self):
        silent = np.zeros(48000, dtype=np.float32)
        self.assertEqual(self.engine.decode(silent, None), ([], None))
        self.engine.aligned.recognize.assert_not_called()
        audio = np.ones(16000 * 80, dtype=np.float32)
        with patch(
            "faster_whisper.vad.get_speech_timestamps",
            return_value=[{"start": 16000, "end": 610000}, {"start": 609800, "end": len(audio)}],
        ):
            windows = list(speech.intervals(audio, True))
        self.assertEqual(windows[0][0], 16000)
        self.assertEqual(windows[-1][-1], len(audio))
        self.assertTrue(all(b - a <= speech.MAX_SECONDS * 16000 for a, b in windows))
        self.assertTrue(all(x[1] == y[0] for x, y in itertools.pairwise(windows)))

    def test_offsets_confidence_and_speaker_assignment(self):
        with patch("onnx_speech.intervals", return_value=[(16000, 40000)]):
            parts = processing.decode_block(
                self.engine, self.audio, "fr", lambda _: None, glossary="équipe"
            )
        self.assertEqual([w.word for w in parts[0].words], ["L'équipe", " arrive."])
        attributed = list(
            processing.align(
                parts[0],
                "track.wav",
                None,
                [
                    {"start_ms": 10100, "end_ms": 10440, "label": "Alice"},
                    {"start_ms": 10440, "end_ms": 11000, "label": "Marc"},
                ],
                9000,
            )
        )
        self.assertEqual(
            [(i["speaker"], i["start_ms"], i["end_ms"]) for i in attributed],
            [("Alice", 10100, 10410), ("Marc", 10450, 10900)],
        )
        self.assertAlmostEqual(attributed[0]["confidence"], 0.951229, places=5)

    def test_unavailable_alignment_never_invents_word_times(self):
        self.engine.aligned.recognize.return_value.timestamps = None
        parts, source = self.engine.decode(self.audio, None, vad=False)
        self.assertEqual(source, "fr")
        self.assertEqual(parts, [speech.Segment(0, 4, "L'équipe arrive.", [])])
        self.assertIsNone(next(iter(processing.align(parts[0], "test", None, [], 0)))["confidence"])

    def test_live_and_dictation(self):
        self.engine.engine.recognize.return_value = "Format double"
        cfg = {"source": "fr", "duty": 100, "hotwords": "Equipe", "glossary": "Obi"}
        parts, source = live.decode(
            self.engine, self.audio, cfg, True, vad=False, word_alignment=False
        )
        self.assertEqual(parts[0].text, "Format double")
        self.engine.aligned.recognize.assert_not_called()
        self.engine.auto_only = True
        cfg["source"] = None
        parts, source = live.decode(self.engine, self.audio, cfg, True, vad=False)
        self.assertEqual(source, "fr")
        self.assertEqual(len(parts[0].words), 2)
        self.assertEqual(self.engine.aligned.recognize.call_args.kwargs, {})

    def test_live_speech_recovery_with_speaker_detection(self):
        config = {"source": "fr"}
        spans = [(1.0, 2.2, 1)]
        text, words, language = live.recover_speech(self.engine, self.audio, config, spans)
        self.assertEqual((text, language), ("L'équipe arrive.", "fr"))
        self.assertAlmostEqual(words[0][0], 0.98)
        for scores in [None, [-3.0] * 7]:
            self.engine.aligned.recognize.return_value.logprobs = scores
            self.assertIsNone(live.recover_speech(self.engine, self.audio, config, spans))

    def test_spaces_punctuation_and_unspaced_tokens(self):
        value = example()
        value.tokens[-1] = " ."
        self.assertEqual(
            [x.word for x in speech.words_from_result(value, 0, 1)], ["L'équipe", " arrive."]
        )
        value.text = "日本語"
        value.tokens = list(value.text)
        value.timestamps = [0.1, 0.3, 0.55]
        value.end_timestamps = [0.3, 0.55, 0.8]
        self.assertEqual([x.word for x in speech.words_from_result(value, 0, 1)], list(value.text))
        value.text = "異なる"
        self.assertEqual(speech.words_from_result(value, 0, 1), [])

    def test_separate_intervals_do_not_join_words_in_live_text(self):
        with patch("onnx_speech.intervals", return_value=[(0, 16000), (32000, 48000)]):
            parts, _ = self.engine.decode(self.audio, "fr")
        _, words, _ = live.decoded_text(parts, len(self.audio), False)
        self.assertEqual("".join(w[2] for w in words).strip(), "L'équipe arrive. L'équipe arrive.")

    def test_invalid_times_and_missing_scores(self):
        value = example()
        value.logprobs = None
        words = speech.words_from_result(value, 0, 1)
        self.assertIsNone(words[0].probability)
        self.assertIsNone(
            next(
                iter(processing.align(speech.Segment(0, 1, value.text, words), "a", "moi", [], 0))
            )["confidence"]
        )
        value.timestamps[0] = float("nan")
        self.assertEqual(speech.words_from_result(value, 0, 1), [])

    def test_catalogue_and_offline_resolution(self):
        rust = (Path(__file__).parents[2] / "crates/desktop/src/page.rs").read_text(
            encoding="utf-8"
        )
        for preset, (repo, revision, kind, required) in models.PACKAGES.items():
            if kind != "asr":
                continue
            with self.subTest(preset=preset), tempfile.TemporaryDirectory() as tmp:
                folder = Path(tmp) / kind / revision
                folder.mkdir(parents=True)
                self.assertIn(repo, rust)
                self.assertIn(preset, rust)
                self.assertRegex(revision, r"^[a-f0-9]{40}$")
                for name in required:
                    (folder / name).write_bytes(b"test")
                result = {"repo": repo, "revision": revision, "folder": "stale"}
                (folder / "rikai-install.json").write_text(
                    json.dumps(
                        {"preset": preset, "files": {n: 4 for n in required}, "result": result}
                    )
                )
                self.assertEqual(models.inventory(tmp)[preset]["folder"], str(folder))
                self.assertTrue(speech.ready(folder))
                (folder / "vocab.txt").unlink()
                self.assertNotIn(preset, models.inventory(tmp))
                with self.assertRaisesRegex(ValueError, "Autorisation"):
                    models.install({"cache": tmp, "preset": preset}, lambda *a, **k: None)

    def test_alignment_is_only_loaded_for_qwen_when_needed(self):
        with tempfile.TemporaryDirectory() as tmp, patch("onnx_asr.load_model") as loader:
            folder = Path(tmp)
            (folder / "config.json").write_text('{"model_type":"qwen3-asr"}')
            (folder / "encoder-model.int8.onnx").touch()
            engine = live.open_recognizer({"whisper": tmp, "device": "cuda"}, 2, Mock())
            self.assertIsInstance(engine, speech.OnnxSpeech)
            args, kw = loader.call_args
            self.assertEqual(args, ("qwen3-asr-timestamps",))
            self.assertEqual(kw["path"], folder.resolve())
            self.assertEqual(kw["sess_options"].intra_op_num_threads, 2)
            self.assertEqual(kw["providers"], ["CPUExecutionProvider"])
            with self.assertRaisesRegex(ValueError, "CPU"):
                processing.gpu_probe({"settings": {"whisper": tmp}}, Mock())
