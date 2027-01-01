"""Measure one local French recognizer on matched WAV/TXT pairs. No network or transcript logs."""

import argparse
import json
import os
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai-worker"))


def words(text):
    return re.findall(r"[^\W_]+", text.casefold())


def distance(reference, prediction):
    row = list(range(len(prediction) + 1))
    for j, word in enumerate(reference, 1):
        next_row = [j]
        for k, token in enumerate(prediction, 1):
            next_row.append(min(row[k - 1] + (word != token), next_row[-1] + 1, row[k] + 1))
        row = next_row
    return row[-1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="Local model directory")
    parser.add_argument(
        "corpus", type=Path, help="French clips (up to 30 s) with matching UTF-8 .txt"
    )
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()
    if args.threads < 1 or args.limit is not None and args.limit < 1:
        parser.error("Expected positive thread and file counts")
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["OMP_NUM_THREADS"] = str(args.threads)
    os.environ["OPENBLAS_NUM_THREADS"] = "1"

    from faster_whisper import WhisperModel
    from faster_whisper.audio import decode_audio
    from onnx_speech import OnnxSpeech, is_onnx, ready, words_from_result

    folder = args.model.resolve()
    files = sorted(args.corpus.glob("*.wav"))[: args.limit]
    if not ready(folder) or not files:
        parser.error("A local model and WAV/TXT file pairs are required")
    onnx = is_onnx(folder)
    started = time.monotonic()
    if onnx:
        engine = OnnxSpeech(folder, args.threads)
    else:
        engine = WhisperModel(
            str(folder),
            device="cpu",
            compute_type="int8",
            cpu_threads=args.threads,
            local_files_only=True,
        )
    startup = time.monotonic() - started
    elapsed = duration = 0.0
    timed = errors = total = 0
    for path in files:
        reference = words(path.with_suffix(".txt").read_text(encoding="utf-8-sig"))
        audio = decode_audio(str(path))
        seconds = len(audio) / 16000
        if not (0 < seconds <= 30 and reference):
            parser.error(f"Invalid duration or reference: {path.name}")
        started = time.monotonic()
        if onnx:
            item = engine.aligned.recognize(audio, language=None if engine.auto_only else "fr")
            text = item.text
            aligned = bool(words_from_result(item, 0, seconds))
        else:
            result = list(
                engine.transcribe(
                    audio,
                    language="fr",
                    beam_size=5,
                    word_timestamps=True,
                    vad_filter=False,
                    condition_on_previous_text=False,
                )[0]
            )
            text = " ".join(x.text for x in result)
            aligned = any(x.words for x in result)
        elapsed += time.monotonic() - started
        duration += seconds
        timed += int(aligned)
        errors += distance(reference, words(text))
        total += len(reference)
    print(
        json.dumps(
            {
                "model": folder.name,
                "threads": args.threads,
                "clips": len(files),
                "audio_s": round(duration, 3),
                "init_s": round(startup, 3),
                "decode_s": round(elapsed, 3),
                "speed_x": round(duration / elapsed, 2),
                "words": total,
                "errors": errors,
                "wer_percent": round(100 * errors / total, 2),
                "clips_with_times": timed,
            }
        )
    )


if __name__ == "__main__":
    main()
