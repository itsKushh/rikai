"""Local, tiled super-resolution for a single source region of the Clips compositor."""

import os
import threading
from contextlib import nullcontext
from dataclasses import dataclass
from pathlib import Path

import av
import numpy as np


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


def enhance(session, image, model, cancelled, sharp=0):
    """Discard a border from every prediction, so adjacent patches share context."""
    h, w = image.shape[:2]
    scale, tile, pad = model.scale, model.tile, model.pad
    step = tile - 2 * pad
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
    for y in range(0, h, step):
        for x in range(0, w, step):
            if cancelled.is_set():
                raise ValueError("cancel")
            a, b = min(step, w - x), min(step, h - y)
            # General v3 is dynamic. Other graphs require exact square inputs.
            dx, dy = (0, 0) if model is MODELS["general"] else (step - a, step - b)
            rx, ry = x + a + pad + dx, y + b + pad + dy
            patch = image[max(0, y - pad) : ry, max(0, x - pad) : rx]
            patch = np.pad(
                patch,
                (
                    (max(0, pad - y), max(0, ry - h)),
                    (max(0, pad - x), max(0, rx - w)),
                    (0, 0),
                ),
                mode="reflect",
            )
            rgb = infer(session, patch, model)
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
                rgb[1:-1, 1:-1] = np.clip(center + detail * (sharp / 200), 0, 255)
            border = pad * scale
            result[y * scale : (y + b) * scale, x * scale : (x + a) * scale, :3] = rgb[
                border : border + b * scale, border : border + a * scale
            ]
    return result


class Upscaler:
    def __init__(self, root):
        self.fallback = Path(root) / "modeles"
        self.sessions = {}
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

    def load(self, key):
        import models
        import onnxruntime as ort

        model = model_for(key)
        path = self.path(key)
        if path is None:
            raise ValueError("upscale")
        signature = (key, path, path.stat().st_mtime_ns)
        if signature not in self.sessions:
            entry = models.distribution("clips-" + key)[3][0]
            if not models.matches_hub_file(path, entry):
                raise ValueError("upscale")
            ort.disable_telemetry_events()
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = min(os.cpu_count() or 1, 4)
            opts.inter_op_num_threads = 1
            opts.log_severity_level = 3
            opts.enable_cpu_mem_arena = False
            opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
            # Two regions of one frame can use different networks.
            if len(self.sessions) >= 2:
                del self.sessions[next(iter(self.sessions))]
            self.sessions[signature] = ort.InferenceSession(
                str(path), opts, providers=["CPUExecutionProvider"]
            )
        return self.sessions[signature], model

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
            session, m = self.load(key)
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
            return enhance(session, image, m, self.cancel, sharp).tobytes()
