"""Offline, pre-trimmed effects. No decoder or directory scan during startup."""

import json
from functools import cache
from pathlib import Path

from clip_media import RATE, SAMPLES

ASSETS = Path(__file__).with_name("clip_sounds")
MUSIC = ASSETS.with_name("clip_music")


@cache
def _catalog(music):
    root, group = (MUSIC, "scores") if music else (ASSETS, "effects")
    return json.loads((root / "manifest.json").read_text(encoding="utf-8"))[group]


def library(*, music=False):
    """Expose the editor's normal library schema without sending the attribution data."""
    return {
        key: {
            "name": item["name"],
            "fr": item.get("fr"),
            "kind": "fx",
            "category": item["category"],
            "audio": True,
            "frames": (item["samples"] + SAMPLES - 1) // SAMPLES,
            "duration": item["samples"] / RATE,
            "peaks": item["peaks"],
        }
        for key, item in _catalog(music).items()
    }


def audio_path(key):
    """Only serve known built-in IDs. User uploads must resolve in the project folder."""
    if key in _catalog(True):
        return MUSIC / (key.removeprefix("score_") + ".wav")
    if key not in _catalog(False):
        return None
    return ASSETS / f"{key}.wav"
