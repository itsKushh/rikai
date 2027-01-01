"""Local, tiled super-resolution for a single source region of the Clips compositor."""

import os
import threading
import time
from contextlib import nullcontext
from dataclasses import dataclass
from pathlib import Path

import av
import numpy as np
from clip_compute import Compute, new_session


@dataclass(frozen=True)
class Model:
    repo: str
    revision: str
    file: str
    size: int
    digest: str
    scale: int
    tile: int
    pad: int


# Only these verified standalone graphs may be installed or executed. No remote code.
MODELS = {
    "general": Model(
        "CoderViking/realesr-general-x4v3-onnx",
        "c6a971706797c7502945a2b4c4274fce4900d4ab",
        "realesr-general-x4v3.onnx",
        4866417,
        "1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112",
        4,
        240,
        16,
    ),
    "fast": Model(
        "onnxmodelzoo/super-resolution-10",
        "395472c4b6b92f788357237983d83fd913cfe7e3",
        "super-resolution-10.onnx",
        240078,
        "85f36ff88cc504a24af5e0602148bc56a8aa09a58eca8c0da2756f3e8186035e",
        3,
        224,
        8,
    ),
    "anime": Model(
        "Tomoali/realesr-animevideov3-onnx",
        "903f497f80951d432ca187d50d4df7ccddf822bb",
        "animevideov3_nchw_256x256_fp32.onnx",
        2494775,
        "139f166bd2b955c7d4cd31ca2616eb97dacc4365c1c315d880735ce72a0663d9",
        4,
        256,
        16,
    ),
    "plus": Model(
        "bukuroo/RealESRGAN-ONNX",
        "e45e9be5844c286aefee70aeabf99917cef1c9f2",
        "real-esrgan-x4plus-128.onnx",
        67160311,
        "6a6f4a3d58553d40fdd443d9e5f4b2deb9b52bef1ec2947700fc2167ac876c7d",
        4,
        128,
        16,
    ),
}


def model_for(key):
    if key not in MODELS:
        raise ValueError("format")
    return MODELS[key]


def resize(rgba, width, height):
    return (
        av.VideoFrame.from_ndarray(rgba, format="rgba")
        .reformat(width=width, height=height, format="rgba", interpolation="BICUBIC")
        .to_ndarray()
    )


def infer(session, patch, model):
    # The small sub-pixel CNN predicts luminance only. Keep the original chroma.
    rgb = patch[:, :, :3].astype(np.float32) / 255
    if model.scale == 3:
        coeff = np.array([0.299, 0.587, 0.114], dtype=np.float32)
        tensor = (rgb @ coeff)[None, None]
    else:
        tensor = np.ascontiguousarray(rgb.transpose(2, 0, 1)[None])
    result = session.run(None, {session.get_inputs()[0].name: tensor})[0][0]
    h, w = patch.shape[:2]
    h, w = h * model.scale, w * model.scale
    if model.scale == 3:
        base = (
            resize(np.ascontiguousarray(patch), w, h)[:, :, :3].astype(np.float32) / 255
        )
        output = base + (result[0] - base @ coeff)[:, :, None]
    else:
        output = result.transpose(1, 2, 0)
    return np.clip(output * 255 + 0.5, 0, 255).astype(np.uint8)


def preserve_source(rgb, source, scale):
    """Back-project colour/brightness errors, leaving subpixel detail to the network."""
    h, w = source.shape[:2]
    # Compare one output block to the pixel which generated it. Interpolate the
    # corrections over the halo before cropping, avoiding visible tile edges.
    blocks = rgb.reshape(h, scale, w, scale, 3)
    sample = blocks.sum(axis=(1, 3), dtype=np.uint16)
    area = scale * scale
    delta = source[:, :, :3].astype(np.int16) - ((sample + area // 2) // area).astype(
        np.int16
    )
    if not delta.any():
        return rgb
    # Small changes are exact. A bounded correction keeps ringing at bay near
    # strong edges. There is no frame-to-frame change of exposure or white balance.
    correction = np.clip(delta + 128, 0, 255).astype(np.uint8)
    expanded = (
        av.VideoFrame.from_ndarray(correction, format="rgb24")
        .reformat(
            width=w * scale, height=h * scale, format="rgb24", interpolation="BILINEAR"
        )
        .to_ndarray()
    )
    return np.clip(rgb.astype(np.int16) + expanded - 128, 0, 255).astype(np.uint8)


def enhance(
    session, image, model, cancelled, sharp=0, *, gpu=False, duty=100, preserve=False
):
    """Discard a border from every prediction, so adjacent patches share context."""
    h, w = image.shape[:2]
    scale, tile, pad = model.scale, model.tile, model.pad
    # Divide a dynamic crop into similarly sized cores instead of running
    # another full dispatch for a thin last strip. A single tensor shape
    # per crop avoids recompiling DirectML graphs at right/bottom edges.
    dynamic = model is MODELS["general"]
    step = (384 if gpu and dynamic else tile) - 2 * pad

    def extent(size):
        if not (gpu and dynamic):
            return step
        count = (size + step - 1) // step
        return (size + count - 1) // count

    tile_w, tile_h = extent(w), extent(h)
    result = np.empty((h * scale, w * scale, 4), dtype=np.uint8)
    if np.all(image[:, :, 3] == 255):
        result[:, :, 3] = 255
    else:
        # Resize alpha separately. Conversion through RGBA in libswscale
        # can shift a constant semitransparent matte by one level.
        matte = av.VideoFrame.from_ndarray(
            np.ascontiguousarray(image[:, :, 3]), format="gray"
        )
        result[:, :, 3] = matte.reformat(
            width=w * scale, height=h * scale, format="gray", interpolation="BILINEAR"
        ).to_ndarray()
    for y in range(0, h, tile_h):
        for x in range(0, w, tile_w):
            if cancelled.is_set():
                raise ValueError("cancel")
            a, b = min(tile_w, w - x), min(tile_h, h - y)
            # Fixed-shape networks use mirror padding. Dynamic GPU tiles
            # can extend back by one pixel if the crop is not divisible.
            dx, dy = (0, 0) if dynamic else (step - a, step - b)
            left = pad + (tile_w - a if dynamic and gpu else 0)
            top = pad + (tile_h - b if dynamic and gpu else 0)
            rx, ry = x + a + pad + dx, y + b + pad + dy
            patch = image[max(0, y - top) : ry, max(0, x - left) : rx]
            patch = np.pad(
                patch,
                (
                    (max(0, top - y), max(0, ry - h)),
                    (max(0, left - x), max(0, rx - w)),
                    (0, 0),
                ),
                mode="reflect",
            )
            started = time.monotonic()
            rgb = infer(session, patch, model)
            if gpu and duty < 100:
                elapsed = time.monotonic() - started
                if cancelled.wait(elapsed * (100 / duty - 1)):
                    raise ValueError("cancel")
            if preserve:
                rgb = preserve_source(rgb, patch, scale)
            if sharp:
                # The halo also covers the sharpening kernel on all four sides.
                a16 = rgb.astype(np.int16)
                center = a16[1:-1, 1:-1]
                detail = (
                    center * 4
                    - a16[:-2, 1:-1]
                    - a16[2:, 1:-1]
                    - a16[1:-1, :-2]
                    - a16[1:-1, 2:]
                )
                # Keep the optional sharpening from producing dark / bright halos
                # outside the local contrast range on already compressed video.
                gain = detail * np.float32(sharp / 200)
                if preserve:
                    near = (
                        a16[:-2, 1:-1],
                        a16[2:, 1:-1],
                        a16[1:-1, :-2],
                        a16[1:-1, 2:],
                    )
                    low, high = center.copy(), center.copy()
                    for neighbor in near:
                        np.minimum(low, neighbor, out=low)
                        np.maximum(high, neighbor, out=high)
                    rgb[1:-1, 1:-1] = np.clip(center + gain, low, high)
                else:
                    rgb[1:-1, 1:-1] = np.clip(center + gain, 0, 255)
            row, col = top * scale, left * scale
            result[y * scale : (y + b) * scale, x * scale : (x + a) * scale, :3] = rgb[
                row : row + b * scale, col : col + a * scale
            ]
    return result


class Upscaler:
    def __init__(self, root):
        self.fallback = Path(root) / "modeles"
        self.sessions = {}
        self.compute = Compute()
        self.failed = set()
        self.backend = {}
        self.lock = threading.Lock()
        self.cancel = threading.Event()

    def roots(self):
        from package_storage import locations

        if os.environ.get("LOCALAPPDATA"):
            return [root / "modeles" for root in locations()]
        return [self.fallback]

    def path(self, key):
        m = model_for(key)
        for root in self.roots():
            file = root / "upscale" / m.revision / m.file
            if file.is_file() and file.stat().st_size == m.size:
                return file

    def catalogue(self):
        return {
            key: {"scale": m.scale, "size": m.size, "ready": bool(self.path(key))}
            for key, m in MODELS.items()
        }

    def install(self, key, consent, progress):
        import models
        from package_storage import storage_lock

        model_for(key)

        def report(stage, received=0, total=1):
            progress(received / max(total, 1))

        with storage_lock() if os.environ.get("LOCALAPPDATA") else nullcontext():
            models.install(
                {
                    "preset": "clips-" + key,
                    "consent": consent,
                    "cache": self.roots()[0],
                },
                report,
            )
        return self.catalogue()

    def configure(self, compute):
        # Called at the start of a preview or a render under the inference lock.
        if self.compute != compute:
            self.compute = compute
            self.sessions.clear()
            self.failed.clear()
            self.backend.clear()

    def load(self, key, gpu):
        import models
        import onnxruntime as ort

        path = self.path(key)
        if path is None:
            raise ValueError("upscale")
        signature = (key, path, path.stat().st_mtime_ns, gpu)
        if signature not in self.sessions:
            entry = models.distribution("clips-" + key)[3][0]
            if not models.matches_hub_file(path, entry):
                raise ValueError("upscale")
            if len(self.sessions) >= 2:
                del self.sessions[next(iter(self.sessions))]
            self.sessions[signature] = new_session(ort, path, self.compute, gpu)
        return self.sessions[signature]

    def render(self, key, image, sharp, preserve):
        def run(gpu):
            session, backend = self.load(key, gpu)
            result = enhance(
                session,
                image,
                MODELS[key],
                self.cancel,
                sharp,
                gpu=gpu,
                duty=self.compute.duty,
                preserve=preserve,
            )
            self.backend[key] = backend
            return result.tobytes()

        if self.compute.gpu and key not in self.failed:
            try:
                return run(True)
            except Exception as exc:
                if self.cancel.is_set() or str(exc) in ("cancel", "upscale"):
                    raise
                # Discard partial tiles. Retry the *whole* region on CPU only
                # when the global preference explicitly allows this fallback.
                self.sessions = {k: v for k, v in self.sessions.items() if k[0] != key}
                if self.compute.strict:
                    raise ValueError("gpu") from exc
                self.failed.add(key)
        return run(False)

    def process(self, args, data):
        key = args["model"]
        m = model_for(key)
        w, h = int(args["w"]), int(args["h"])
        sharp = int(args.get("sharp", 0))
        noise = int(args.get("noise", 0))
        if (
            not 0 <= sharp <= 100
            or not 0 <= noise <= 100
            or min(w, h) < 1
            or max(w, h) > 2048
            or w * h * m.scale**2 > 8400000
            or len(data) != 4 * w * h
        ):
            raise ValueError("format")
        with self.lock:
            self.cancel.clear()
            self.configure(args.get("_compute", Compute()))
            image = np.frombuffer(data, np.uint8).reshape(h, w, 4)
            if noise:
                # Suppress small codec variations before inference. Ignore
                # neighbours across strong edges and keep transparency intact.
                image = image.copy()
                rgb = image[:, :, :3].astype(np.float32)
                pad = np.pad(rgb, ((1, 1), (1, 1), (0, 0)), mode="edge")
                total = rgb.copy()
                weights = np.ones((h, w, 1), dtype=np.float32)
                for dy, dx in ((0, 1), (1, 0), (1, 2), (2, 1)):
                    other = pad[dy : dy + h, dx : dx + w]
                    delta = np.mean(np.abs(other - rgb), axis=2, keepdims=True)
                    weight = np.maximum(0, 1 - delta / (6 + noise * 0.4)) * (
                        noise / 100
                    )
                    total += other * weight
                    weights += weight
                image[:, :, :3] = np.clip(total / weights + 0.5, 0, 255)
            return self.render(key, image, sharp, args.get("preserve") == "1")
