"""Integrity checks for the packaged, offline Clips sound effects."""

import hashlib
import json
import sys
import unittest
import wave
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import clip_bank
from clip_media import RATE, SAMPLES


class EffectBank(unittest.TestCase):
    def test_sources_and_catalogue(self):
        manifest = json.loads((clip_bank.ASSETS / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["sampleRate"], RATE)
        credits = (clip_bank.ASSETS / "CREDITS.txt").read_text(encoding="utf-8")
        self.assertTrue((clip_bank.ASSETS / "CC0-1.0.txt").is_file())
        bank = clip_bank.library()
        self.assertEqual(set(bank), {f.stem for f in clip_bank.ASSETS.glob("*.wav")})
        self.assertEqual(
            {a["category"] for a in bank.values()},
            {"reaction", "transition", "impact", "interface", "game", "foley", "atmosphere"},
        )
        self.assertEqual(len(bank), len({a["name"] for a in bank.values()}))
        for key in bank:
            with self.subTest(key=key):
                self.assertRegex(key, r"^fx_[a-z0-9_]+$")
                info = manifest["effects"][key]
                self.assertTrue(info["file"])
                source = manifest["sources"][info["source"]]
                if info["source"] == "synth":
                    self.assertEqual(source["creator"], "Rikai")
                else:
                    self.assertEqual(source["license"], "CC0-1.0")
                    self.assertIn(source["url"], credits)
                    self.assertRegex(source["archive_sha256"], r"^[a-f0-9]{64}$")
        for key in ("Pop", "session", "../manifest.json", "fx_missing", "fx_sub_drop.wav"):
            self.assertIsNone(clip_bank.audio_path(key))

    def test_waveforms_match_timeline_and_have_no_duplicates(self):
        hashes = set()
        scores = clip_bank.library(music=True)
        self.assertEqual(len(scores), 4)
        self.assertEqual(set(scores), {"score_" + f.stem for f in clip_bank.MUSIC.glob("*.wav")})
        for key, item in (clip_bank.library() | scores).items():
            with self.subTest(key=key), wave.open(str(clip_bank.audio_path(key)), "rb") as wav:
                self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getframerate()), (1, 2, RATE))
                frames = wav.getnframes()
                pcm = wav.readframes(frames)
                self.assertEqual(len(pcm), frames * 2)
                digest = hashlib.sha256(pcm).digest()
                self.assertNotIn(digest, hashes)
                hashes.add(digest)
                self.assertEqual(item["frames"], (frames + SAMPLES - 1) // SAMPLES)
                self.assertEqual(item["duration"], frames / RATE)
                self.assertTrue(item["kind"] == "fx" and item["audio"])
                samples = np.abs(np.frombuffer(pcm, dtype="<i2").astype(np.int32))
                self.assertEqual((samples[0], samples[-1]), (0, 0))
                self.assertGreater(samples.max(), 1000)
                self.assertLess(samples.max(), 24576)
                active = np.flatnonzero(samples > samples.max() * 0.01)
                self.assertLess(active[0], RATE * 0.025)
                self.assertLess(frames - active[-1], RATE * 0.025)
                width = RATE // 50
                blocks = np.pad(samples, (0, -frames % width)).reshape(-1, width)
                self.assertEqual(item["peaks"], np.round(blocks.max(axis=1) / 128, 2).tolist())
