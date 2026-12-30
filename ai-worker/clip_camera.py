"""Locate a fixed facecam and adjacent stream overlays. All coordinates are source-relative."""

import math
from pathlib import Path

import av
import numpy as np

MODEL = Path(__file__).with_name("clip_models") / "yunet.onnx"
SIZE = 640
ANALYSIS_SIZE = 1152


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


def scan(model, image):
    """Use the whole field for large faces and native-resolution side tiles for small ones."""
    h, w = image.shape[:2]
    stride = max(1, math.ceil(max(w, h) / SIZE))
    small = image[::stride, ::stride]
    detections = [
        (score, x * stride, y * stride, fw * stride, fh * stride)
        for score, x, y, fw, fh in faces(model, small)
    ]
    if stride > 1:
        right, bottom = max(0, w - SIZE), max(0, h - SIZE)
        tiles = [(0, 0), (right, bottom)]
        if min(right, bottom) > 24:
            tiles.extend([(0, bottom), (right, 0)])
        for x0, y0 in tiles:
            for score, x, y, fw, fh in faces(model, image[y0 : y0 + SIZE, x0 : x0 + SIZE]):
                detections.append((score, x + x0, y + y0, fw, fh))
    unique = []
    for face in sorted(detections, reverse=True):
        if not any(nearby(face, old) for old in unique):
            unique.append(face)
    return unique[:8]


def tracks(detections, w, h):
    # A moving character should not win over a small, persistent camera.
    accepted = []
    for face in sorted((f for group in detections for f in group), reverse=True):
        if any(nearby(face, old[1]) for old in accepted):
            continue
        hits = [next((f for f in group if nearby(f, face)), None) for group in detections]
        group = [f for f in hits if f is not None]
        if len(group) < math.ceil(len(detections) * 0.55):
            continue
        median = tuple(map(float, np.median(group, axis=0)))
        score, x, y, fw, fh = median
        peripheral = x / w < 0.34 or x / w > 0.66 or y / h < 0.26 or y / h > 0.74
        candidate = peripheral and fh < 0.39 * h and fw < 0.36 * w and score >= 0.8
        drift = np.median([math.hypot(f[1] - x, f[2] - y) for f in group]) / fh
        rank = len(group) / len(detections) + score - 0.65 * float(drift)
        accepted.append((candidate, median, rank))
    return sorted(accepted, key=lambda a: (a[0], a[2]), reverse=True)


def edge_map(samples, axis):
    """Persistent straight colour discontinuities, even on a moving background."""
    votes = None
    for sample in samples:
        diff = np.abs(np.diff(sample, axis=axis)).max(axis=2)
        # A step should stand out from texture immediately on both sides.
        clutter = (np.roll(diff, 3, axis) + np.roll(diff, -3, axis)) * 0.35
        score = np.clip((diff - clutter - 4) / 37, 0, 1)
        if votes is None:
            votes = score
        else:
            votes += score
    return votes / len(samples)


def edge_candidates(edges, center, cross, face_size, cross_size, sign, reach):
    """Pick separated peaks on one side. Include a screen edge for flush overlays."""
    limit = edges.shape[1] + 1
    strip = edges[max(0, int(cross - 0.54 * cross_size)) : int(cross + 0.54 * cross_size) + 1]
    strength = strip.mean(axis=0)
    distance = sign * (np.arange(1, limit) - center)
    valid = (distance >= 0.54 * face_size) & (distance <= reach)
    priority = np.where(valid, strength, 0)
    candidates = []
    for _ in range(7):
        i = int(priority.argmax())
        if priority[i] < 0.14:
            break
        candidates.append(i + 1)
        priority[max(i - 2, 0) : i + 3] = 0
    boundary = 0 if sign < 0 else limit
    if 0.45 * face_size <= abs(center - boundary) <= reach:
        candidates.append(boundary)
    return candidates


def support(edges, positions, start, stop):
    """Score only the part of a line forming the panel. Penalize lines crossing the entire scene."""
    limit = edges.shape[1] + 1
    columns = np.unique(positions)
    line = edges[:, np.clip(columns - 1, 0, limit - 2)]
    sums = np.pad(np.cumsum(line, axis=0), ((1, 0), (0, 0)))
    i = np.searchsorted(columns, positions)
    inside = (sums[stop, i] - sums[start, i]) / (stop - start)
    gap = np.maximum(3, (stop - start) // 5)
    before = np.maximum(0, start - gap)
    after = np.minimum(edges.shape[0], stop + gap)
    outside = (sums[start, i] - sums[before, i] + sums[after, i] - sums[stop, i]) / np.maximum(
        1, start - before + after - stop
    )
    border = (positions == 0) | (positions == limit)
    return np.where(border, 0.39, inside - 0.42 * outside)


def panel(horizontal, vertical, face):
    """Rank complete rectangles jointly instead of picking four unrelated gradients."""
    _, x, y, fw, fh = face
    h = vertical.shape[0]
    w = horizontal.shape[0]
    sides = []
    for sign in (-1, 1):
        sides.append(edge_candidates(vertical, x, y, fw, fh, sign, min(w * 0.43, fh * 4.8)))
        sides.append(edge_candidates(horizontal, y, x, fh, fw, sign, min(h * 0.49, fh * 3.1)))
    if not all(sides):
        return None
    left, top, right, bottom = (a.ravel() for a in np.meshgrid(*sides, indexing="ij"))
    width, height = right - left, bottom - top
    aspect = width / height
    valid = (
        (aspect >= 0.67)
        & (aspect <= 2.55)
        & (height >= 1.15 * fh)
        & (height <= min(4.4 * fh, h * 0.59))
        & (width <= w * 0.52)
    )
    if not valid.any():
        return None
    left, top, right, bottom, width, height, aspect = [
        a[valid] for a in (left, top, right, bottom, width, height, aspect)
    ]
    scores = np.stack(
        (
            support(vertical, left, top, bottom),
            support(vertical, right, top, bottom),
            support(horizontal, top, left, right),
            support(horizontal, bottom, left, right),
        )
    )
    # Wide and square facecams are common. Aspect and face position are soft priors.
    shape = np.minimum.reduce([np.abs(np.log(aspect / k)) for k in (16 / 9, 4 / 3, 1)])
    offset = np.abs((x - left) / width - 0.5) + np.abs((y - top) / height - 0.48)
    fit = (
        scores.mean(axis=0)
        + 0.32 * scores.min(axis=0)
        - 0.26 * offset
        - 0.23 * shape
        - 0.06 * abs(np.log(height / (fh * 2)))
    )
    # A follower bar flush with the webcam can have the same left/right
    # edges. Prefer the panel nearest the face when a divider runs through
    # the proposed crop. Use only edges spanning most of the inner panel.
    for divider in set(sides[1] + sides[3]):
        if not 0 < divider < h:
            continue
        crosses = (top + 4 < divider) & (bottom - 4 > divider)
        if not crosses.any():
            continue
        row = np.pad(np.cumsum(horizontal[:, divider - 1]), (1, 0))
        strength = (row[right] - row[left]) / width
        fit -= np.where(crosses, 0.36 * np.clip((strength - 0.38) / 0.35, 0, 1), 0)
    best = int(fit.argmax())
    if fit[best] < 0.28 or scores[:, best].min() < 0.105:
        return None
    return float(fit[best]), tuple(int(a[best]) for a in (left, top, right, bottom))


def overlay_zones(samples, rect):
    """Find fixed type or graphics near the camera against moving gameplay."""
    if len(samples) < 3:
        return []
    h, w = samples[0].shape[:2]
    x, y, r, b = rect
    # Short static clips provide no reliable motion mask.
    low = np.minimum.reduce(samples)
    high = np.maximum.reduce(samples)
    motion = (high - low).max(axis=2)
    if (motion > 27).mean() < 0.10:
        return []
    fixed = motion < 16
    edges = np.abs(np.diff(samples[0], axis=1)).max(axis=2) > 28
    fixed_edges = edges & fixed[:, 1:] & fixed[:, :-1]
    cell = max(4, round(w / 90))
    rows, cols = h // cell, (w - 1) // cell
    if min(rows, cols) < 2:
        return []
    density = fixed_edges[: rows * cell, : cols * cell].reshape(rows, cell, cols, cell).mean(axis=(1, 3))
    regions = []
    # Restrict the search to strips attached to the facecam, away from the crosshair.
    pad = cell * 2
    for x1, y1, x2, y2 in [
        (x - pad, y - (b - y) * 0.65, r + min(w * 0.09, (r - x) * 0.5), y - 2),
        (x - pad, b + 2, r + min(w * 0.09, (r - x) * 0.5), b + (b - y) * 0.55),
    ]:
        if x > w * 0.5:
            x1, x2 = x - min(w * 0.09, (r - x) * 0.5), r + pad
        yy, xx = np.nonzero(density > 0.033)
        ok = (
            ((xx + 0.5) * cell >= x1)
            & ((xx + 0.5) * cell < x2)
            & ((yy + 0.5) * cell >= y1)
            & ((yy + 0.5) * cell < y2)
        )
        xx, yy = xx[ok], yy[ok]
        # A continuous game border is not text. Require adjacent columns and
        # drop isolated lines before forming the exclusion rectangle.
        columns = np.unique(xx)
        nearby_cols = columns[:-1][np.diff(columns) == 1]
        keep = np.isin(xx, np.concatenate((nearby_cols, nearby_cols + 1)))
        xx, yy = xx[keep], yy[keep]
        if len(xx) < 4 or np.ptp(xx) < 2:
            continue
        l = max(0, (int(xx.min()) - 1) * cell)
        t = max(0, (int(yy.min()) - 1) * cell)
        end = min(w, (int(xx.max()) + 2) * cell)
        bottom = min(h, (int(yy.max()) + 2) * cell)
        # Extend beyond the letters only while the same static strip continues.
        # This includes the dark plate behind a label, even with trailing space.
        band = fixed[int(yy.min()) * cell : min(h, (int(yy.max()) + 1) * cell)].mean(axis=0)
        if x < w * 0.5:
            while end < min(w, r + 4 * cell) and band[end] > 0.76:
                end += 1
        else:
            while l > max(0, x - 4 * cell) and band[l - 1] > 0.76:
                l -= 1
        regions.append([l / w, t / h, (end - l) / w, (bottom - t) / h])
    return regions


def estimate(samples, detections):
    h, w = samples[0].shape[:2]
    candidates = tracks(detections, w, h)
    if not candidates:
        return None
    _, face, _ = candidates[0]
    best = None
    if candidates[0][0]:
        samples = [np.asarray(frame, dtype=np.int16) for frame in samples]
        vertical = edge_map(samples, 1)
        horizontal = edge_map(samples, 0).T
        for eligible, track, rank in candidates[:4]:
            if not eligible:
                continue
            result = panel(horizontal, vertical, track)
            if result:
                fit, rect = result
                if best is None or fit + 0.35 * rank > best[0]:
                    best = fit + 0.35 * rank, rect, track
    if best:
        _, (left, top, right, bottom), face = best
    else:
        _, x, y, fw, fh = face
        rx = max(fw * 1.68, fh * 1.25)
        left, right = max(0, round(x - rx)), min(w, round(x + rx))
        top, bottom = max(0, round(y - fh)), min(h, round(y + fh))
    webcam = bool(best or (candidates[0][0] and face[0] >= 0.88 and candidates[0][2] >= 1.50))
    return {
        "webcam": webcam,
        "panel": bool(best),
        "face": [face[1] / w, face[2] / h],
        "rect": [left / w, top / h, (right - left) / w, (bottom - top) / h],
        "avoid": overlay_zones(samples, (left, top, right, bottom)) if best else [],
    }


def analyze(path, frames, progress):
    """Bound analysis time independently of clip duration and source resolution."""
    try:
        model = detector()
        with av.open(str(path)) as video:
            stream = video.streams.video[0]
            ratio = min(1, ANALYSIS_SIZE / max(stream.width, stream.height))
            indices = np.unique(np.linspace(0, frames - 1, min(9, frames), dtype=int))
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
                detections.append(scan(model, data))
            return estimate(samples, detections) if samples else None
    except ValueError as exc:
        if str(exc) == "cancel":
            raise
        return None
    except Exception:  # noqa: BLE001 - optional detection must not invalidate an otherwise usable import
        return None
