"""Estimate a stationary facecam locally. Retain the framing rectangle only."""

import math
from pathlib import Path

import av
import numpy as np

MODEL = Path(__file__).with_name("clip_models") / "yunet.onnx"
SIZE = 640


def detector():
    import onnxruntime as rt

    opts = rt.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    return rt.InferenceSession(str(MODEL), sess_options=opts, providers=["CPUExecutionProvider"])


def faces(model, pixels):
    """Decode YuNet's three classification, objectness and box heads on a padded image."""
    h, w = pixels.shape[:2]
    plane = np.zeros((1, 3, SIZE, SIZE), dtype=np.float32)
    plane[0, :, :h, :w] = pixels.transpose(2, 0, 1)
    names = [f"{key}_{step}" for key in ("cls", "obj", "bbox") for step in (8, 16, 32)]
    heads = model.run(names, {"input": plane})
    found = []
    for i, step in enumerate((8, 16, 32)):
        scores = np.sqrt(np.clip(heads[i] * heads[i + 3], 0, 1)).reshape(-1)
        for k in np.flatnonzero(scores > 0.77):
            dx, dy, dw, dh = heads[i + 6][0, k]
            row, col = divmod(int(k), SIZE // step)
            x, y = float((col + dx) * step), float((row + dy) * step)
            fw, fh = math.exp(dw) * step, math.exp(dh) * step
            if 0 < x < w and 0 < y < h and min(fw, fh) >= 10:
                found.append((float(scores[k]), x, y, fw, fh))
    best = []
    for face in sorted(found, reverse=True):
        if not any(nearby(face, old) for old in best):
            best.append(face)
    return best[:8]


def nearby(a, b):
    scale = max(a[4], b[4])
    return min(a[4], b[4]) > scale * 0.53 and math.hypot(a[1] - b[1], a[2] - b[2]) < max(10, scale * 0.8)


def estimate(samples, detections):
    h, w = samples[0].shape[:2]
    candidates = []
    for face in (f for group in detections for f in group):
        hits = [next((f for f in group if nearby(f, face)), None) for group in detections]
        group = [f for f in hits if f is not None]
        if len(group) < math.ceil(len(samples) * 0.55):
            continue
        score, x, y, fw, fh = map(float, np.median(group, axis=0))
        peripheral = x / w < 0.3 or x / w > 0.7 or y / h < 0.25 or y / h > 0.75
        webcam = peripheral and fh < 0.39 * h and fw < 0.36 * w and score >= 0.81
        candidates.append((webcam, len(group), score, x, y, fw, fh))
    if not candidates:
        return None
    webcam, _, _, x, y, fw, fh = max(candidates)
    # Look for persistent straight edges near the face rather than assuming a corner.
    # A missing border falls back to a crop around the face.
    gray = np.stack(samples).astype(np.float32).mean(axis=-1)

    def bounds(images, center, cross, size, span):
        limit = images.shape[2]
        strip = images[:, max(0, int(cross - span * 0.6)) : int(cross + span * 0.6) + 1]
        contrast = np.median(np.mean(np.abs(np.diff(strip, axis=2)), axis=1), axis=0)
        edges = []
        for sign in (-1, 1):
            coords = np.arange(1, limit)
            dist = (coords - center) * sign
            valid = (dist >= size * 0.57) & (dist < size * 1.65)
            margin = np.clip(center + sign * size, 0, limit)
            if np.any(valid):
                # Prefer an edge near the face over a high-contrast cut in the gameplay.
                weights = contrast / (1 + 2.5 * (dist / size - 1) ** 2)
                index = np.argmax(np.where(valid, weights, 0))
                if contrast[index] > max(18, 3 * np.median(contrast)):
                    margin = index + 1
            edges.append(margin / limit)
        return edges

    left, right = bounds(gray, x, y, max(fw * 1.68, fh * 1.25), fh)
    top, bottom = bounds(gray.transpose(0, 2, 1), y, x, fh, fw)
    return {
        "webcam": webcam,
        "face": [x / w, y / h],
        "rect": [float(n) for n in (left, top, right - left, bottom - top)],
    }


def analyze(path, frames, progress):
    """Bound analysis time independently of clip duration and source resolution."""
    try:
        model = detector()
        with av.open(str(path)) as video:
            stream = video.streams.video[0]
            ratio = SIZE / max(stream.width, stream.height)
            indices = np.unique(np.linspace(0, frames - 1, min(7, frames), dtype=int))
            samples = []
            detections = []
            for i, index in enumerate(indices):
                progress(i / len(indices))
                timestamp = int(index / 30 / stream.time_base)
                video.seek(timestamp, stream=stream, backward=True)
                frame = next(
                    (f for f in video.decode(stream) if f.pts is not None and f.pts >= timestamp), None
                )
                if frame is None:
                    continue
                data = frame.reformat(
                    width=round(stream.width * ratio), height=round(stream.height * ratio), format="bgr24"
                ).to_ndarray()
                samples.append(data)
                detections.append(faces(model, data))
            return estimate(samples, detections) if samples else None
    except ValueError as exc:
        if str(exc) == "cancel":
            raise
        return None
    except Exception:  # noqa: BLE001 - optional detection must not invalidate an otherwise usable import
        return None
