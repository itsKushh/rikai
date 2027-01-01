"""Offline speech adapters for 16 kHz Rikai tracks. Times stay relative to the input block."""

import json
import math
import os
import re
from dataclasses import dataclass
from pathlib import Path

RATE = 16000
# Cohere accepts up to 35 seconds. Leave room for VAD padding and use bounded
# windows for every architecture, including during continuous speech.
MAX_SECONDS = 28


def is_onnx(folder):
    return bool(folder) and (Path(folder) / "encoder-model.int8.onnx").is_file()


def ready(folder):
    return bool(folder) and (is_onnx(folder) or (Path(folder) / "model.bin").is_file())


@dataclass(frozen=True)
class Word:
    start: float
    end: float
    word: str
    probability: float | None


@dataclass(frozen=True)
class Segment:
    start: float
    end: float
    text: str
    words: list[Word]


def intervals(audio, vad):
    if vad:
        from faster_whisper.vad import get_speech_timestamps

        chunks = get_speech_timestamps(
            audio,
            min_silence_duration_ms=450,
            speech_pad_ms=200,
            max_speech_duration_s=MAX_SECONDS,
            min_speech_duration_ms=80,
        )
    else:
        chunks = [{"start": 0, "end": len(audio)}]
    limit = RATE * MAX_SECONDS
    previous = 0
    for chunk in chunks:
        start = max(chunk["start"], previous)
        end = min(chunk["end"], len(audio))
        # Avoid processing padding twice, including after a hard VAD split.
        for first in range(start, end, limit):
            last = min(first + limit, end)
            if last - first >= RATE // 10:
                yield first, last
        previous = end


def words_from_result(result, start, end):
    """Reassemble subwords while preserving spaces, punctuation and aligned CJK tokens."""
    tokens = result.tokens or []
    starts, ends = result.timestamps, result.end_timestamps
    if not tokens or starts is None or len(starts) != len(tokens):
        return []
    if ends is None:
        ends = starts[1:] + [end - start]
    if len(ends) != len(tokens):
        return []
    scores = result.logprobs
    if scores is None or len(scores) != len(tokens):
        scores = [None] * len(tokens)
    groups = []
    unspaced = bool(re.search(r"[\u3040-\u30ff\u3400-\u9fff]", result.text))
    # NeMo strips the whitespace before punctuation when joining BPE pieces.
    # Trust the final text for the spacing, while keeping the acoustic timestamps.
    transcript = result.text.strip()
    cursor = 0
    for token, a, b, score in zip(tokens, starts, ends, scores):
        if not math.isfinite(a) or not math.isfinite(b) or a < 0 or a > end - start + 0.1:
            return []
        piece = token.strip()
        if not piece:
            continue
        first = cursor
        while cursor < len(transcript) and transcript[cursor].isspace():
            cursor += 1
        if not transcript.startswith(piece, cursor):
            return []
        cursor += len(piece)
        token = transcript[first:cursor]
        if not groups or token[0].isspace() or (unspaced and a != groups[-1][0]):
            groups.append([a, b, token, []])
        else:
            group = groups[-1]
            group[1] = max(group[1], b)
            group[2] += token
        if score is not None and math.isfinite(score):
            groups[-1][3].append(score)
    if cursor != len(transcript):
        return []
    words = []
    for a, b, text, logs in groups:
        first = max(start + a, words[-1].start if words else start)
        if first >= end:
            return []
        last = min(end, max(first + 0.001, start + b, words[-1].end if words else start))
        probability = math.exp(min(0, sum(logs) / len(logs))) if logs else None
        words.append(Word(first, last, text, probability))
    return words


class OnnxSpeech:
    def __init__(self, folder, threads):
        import onnx_asr
        import onnxruntime as ort

        folder = Path(folder).resolve()
        kind = json.loads((folder / "config.json").read_text(encoding="utf-8"))["model_type"]
        types = {
            "cohere-transcribe-2": "cohere-transcribe-2",
            "qwen3-asr": "qwen3-asr-timestamps",
            "nemo-conformer-tdt": "nemo-conformer-tdt",
        }
        if kind not in types:
            raise ValueError("Format de transcription ONNX incompatible")
        self.auto_only = kind == "nemo-conformer-tdt"
        ort.disable_telemetry_events()
        options = ort.SessionOptions()
        options.intra_op_num_threads = threads or min(4, os.cpu_count() or 1)
        options.inter_op_num_threads = 1
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        # Passing an existing local directory and an explicit model type keeps
        # onnx-asr in offline mode. It never has to resolve a Hub repository.
        self.engine = onnx_asr.load_model(
            types[kind],
            path=folder,
            quantization="int8",
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        self.aligned = self.engine.with_timestamps()

    def decode(self, audio, language, *, aligned=True, vad=True, report=None):
        parts = []
        detected = language
        for first, last in intervals(audio, vad):
            data = audio[first:last]
            if not data.any():
                continue
            options = {} if self.auto_only or not language else {"language": language}
            start, end = first / RATE, last / RATE
            if aligned:
                result = self.aligned.recognize(data, **options)
                detected = detected or result.language
                text = result.text.strip()
                words = words_from_result(result, start, end)
                if words and parts:
                    w = words[0]
                    words[0] = Word(w.start, w.end, " " + w.word, w.probability)
            else:
                text = self.engine.recognize(data, **options).strip()
                words = []
            if text:
                # Missing alignment must not erase the transcript or invent
                # precise word timings. Keep the VAD bounds for this passage.
                parts.append(
                    Segment(
                        words[0].start if words else start,
                        words[-1].end if words else end,
                        text,
                        words,
                    )
                )
            if report:
                report(end)
        return parts, detected
