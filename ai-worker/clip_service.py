"""Private loopback transport for one Clips WebView2, owned by Rikai's parent pipe."""

import json
import os
import re
import secrets
import shutil
import sys
import threading
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import av
import clip_bank
import clip_camera
import clip_media as media
from clip_compute import Compute
from clip_upscale import Upscaler
from onnx_speech import ready as speech_ready
from parent_pipe import command_lines

ASSETS = Path(__file__).with_name("clip_assets")
SHARED = ASSETS.with_name("music_assets")
APP = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[1])) / "assets"
ID = r"[0-9a-f]{24}"
MAX_BYTES = 2 * 1024**3


def write_json(path, obj):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    tmp.replace(path)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


class Studio(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, root, exports=None):
        self.root = Path(root)
        self.root.mkdir(exist_ok=True, parents=True)
        self.exports = exports or Path.home() / "Videos" / "Rikai"
        self.model = os.environ.get("RIKAI_CLIP_MODEL", "")
        self.compute = Compute()
        self.lock = threading.RLock()
        self.movie = None
        self.job = {}
        self.cancel = threading.Event()
        self.upscale = Upscaler(self.root)
        self.configure(json.loads(os.environ.get("RIKAI_CLIP_CONFIG", "{}")))
        self.library = {}
        for file in self.root.glob("incoming-*"):
            if re.fullmatch(r"incoming-[0-9a-f]{16}[.][a-z0-9]+", file.name):
                file.unlink(missing_ok=True)
        for file in self.root.glob("*/info.json"):
            if re.fullmatch(ID, file.parent.name):
                self.library[file.parent.name] = read_json(file)
        self.library.update(clip_bank.library())
        self.library.update(clip_bank.library(music=True))
        for name, pcm in media.sound_bank():
            folder = self.root / name
            folder.mkdir(exist_ok=True)
            peaks = media.save_audio(folder / "audio.wav", pcm)
            self.library[name] = {
                "name": name,
                "category": {"Impact": "impact", "Whoosh": "transition"}.get(name, "interface"),
                "kind": "fx",
                "audio": True,
                "peaks": peaks,
                "frames": (len(pcm) + media.SAMPLES - 1) // media.SAMPLES,
            }
        super().__init__(("127.0.0.1", 0), Handler)
        self.host = f"127.0.0.1:{self.server_port}"
        self.prefix = "/clips/" + secrets.token_urlsafe(32) + "/"
        self.url = "http://" + self.host + self.prefix

    def configure(self, update):
        if isinstance(update.get("model"), str):
            self.model = update["model"]
        if "device" in update:
            with self.lock:
                self.compute = Compute.read(update)
                if self.movie is None:
                    with self.upscale.lock:
                        self.upscale.configure(self.compute)

    def model_ready(self):
        return speech_ready(self.model)

    def start_job(self, task):
        if self.job.get("running"):
            raise ValueError("busy")
        self.cancel.clear()
        self.job = {"running": True, "progress": 0}

        def progress(fraction):
            if self.cancel.is_set():
                raise ValueError("cancel")
            self.job["progress"] = max(self.job["progress"], min(1, fraction))

        def work():
            try:
                result = task(progress)
                self.job = {"result": result}
            except Exception as exc:  # noqa: BLE001 - return a stable error code without leaking paths or CDN links
                code = str(exc)
                self.job = {
                    "error": code
                    if code in {"range", "link", "access", "cancel", "model", "format"}
                    else "process"
                }

        threading.Thread(target=work, daemon=True).start()

    def ingest(self, name, url, start, duration, upload, progress):
        key = secrets.token_hex(12)
        folder = self.root / key
        folder.mkdir()
        try:
            if upload and upload.suffix in {".png", ".jpg", ".jpeg", ".webp"}:
                if upload.stat().st_size > 32 * 1024**2:
                    raise ValueError("format")
                with av.open(str(upload), options={"protocol_whitelist": "file"}) as image:
                    video = image.streams.video[0]
                    if video.codec_context.name not in {"png", "mjpeg", "webp"}:
                        raise ValueError("format")
                    if video.width * video.height > 16777216:
                        raise ValueError("format")
                    frame = next(image.decode(video))
                    encoder = av.CodecContext.create("png", "w")
                    encoder.width, encoder.height, encoder.pix_fmt = frame.width, frame.height, "rgba"
                    encoder.time_base = video.time_base
                    (folder / "image.png").write_bytes(
                        bytes(encoder.encode(frame.reformat(format="rgba"))[0])
                    )
                    result = {"kind": "image", "width": frame.width, "height": frame.height}
            else:
                if url:
                    name, paths, live, origin, end = media.resolve_link(url)
                    start += origin
                    if end is not None:
                        duration = min(duration, end - start)
                else:
                    paths, live = [upload], False
                result = media.prepare(paths, folder, start, duration, live, lambda v: progress(v * 0.90))
                if result["kind"] == "video":
                    progress(0.90)
                    result["framing"] = clip_camera.analyze(
                        folder / "video.mp4", result["frames"], lambda v: progress(0.90 + 0.10 * v)
                    )
            progress(1)
            result["name"] = name[:130]
            write_json(folder / "info.json", result)
            with self.lock:
                self.library[key] = result
            return dict(id=key, **result)
        except Exception:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        finally:
            if upload:
                upload.unlink(missing_ok=True)

    def reframe(self, key, progress):
        """Re-run local inference on the normalized clip without re-downloading its source."""
        folder = self.root / key
        old = self.library[key]
        framing = clip_camera.analyze(folder / "video.mp4", old["frames"], progress)
        progress(1)
        if framing and framing.get("webcam"):
            result = dict(old, framing=framing)
            with self.lock:
                write_json(folder / "info.json", result)
                self.library[key] = result
        return {"framing": framing}

    def destination(self):
        self.exports.mkdir(parents=True, exist_ok=True)
        return self.exports / (datetime.now().strftime("Rikai-%Y%m%d-%H%M%S-") + secrets.token_hex(3))

    def stop_movie(self, complete):
        m, self.movie = self.movie, None
        if not m:
            if complete:
                raise ValueError("order")
            return {}
        try:
            m.close(complete)
        finally:
            if m.compute != self.compute:
                with self.upscale.lock:
                    self.upscale.configure(self.compute)
        return {"path": str(m.path.with_suffix(".mp4"))} if complete else {}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True

    def handle(self):
        try:
            super().handle()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # A seek or reload can also close an idle HTTP/1.1 connection
            # while the server is waiting for the next preview request.
            self.close_connection = True

    def log_message(self, *_):
        pass

    def reply(self, body, status=200, mime="application/json", backend=None):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(status)
        if backend:
            self.send_header("X-Rikai-Backend", backend)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' blob: data:; media-src 'self' blob:; frame-ancestors 'none'; "
            "base-uri 'none'; object-src 'none'; form-action 'none'",
        )
        self.end_headers()
        self.wfile.write(body)

    def file(self, file):
        try:
            stream = file.open("rb")
        except OSError:
            return self.reply({}, 404)
        with stream:
            size = os.fstat(stream.fileno()).st_size
            a, b = 0, size - 1
            header = self.headers.get("Range")
            if header:
                match = re.fullmatch(r"bytes=(\d+)-(\d*)", header)
                if not match or int(match[1]) >= size or (match[2] and int(match[1]) > int(match[2])):
                    return self.reply({}, 416)
                a, b = int(match[1]), min(b, int(match[2] or b))
            self.send_response(206 if header else 200)
            self.send_header("Content-Length", str(b - a + 1))
            self.send_header(
                "Content-Type",
                "video/mp4"
                if file.suffix == ".mp4"
                else "audio/wav"
                if file.suffix == ".wav"
                else "image/png",
            )
            self.send_header("Cache-Control", "private, no-store")
            self.send_header("Accept-Ranges", "bytes")
            if header:
                self.send_header("Content-Range", f"bytes {a}-{b}/{size}")
            self.end_headers()
            stream.seek(a)
            try:
                while stream.tell() <= b:
                    chunk = stream.read(min(256 * 1024, b + 1 - stream.tell()))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
            except (BrokenPipeError, ConnectionResetError):
                self.close_connection = True

    def do_GET(self):
        s = self.server
        path = urlsplit(self.path).path
        if self.headers.get("Host") != s.host:
            return self.reply({}, 403)
        if path == "/asset/Inter.ttf":
            return self.reply((APP / "inter/Inter.ttf").read_bytes(), mime="font/ttf")
        if not path.startswith(s.prefix):
            return self.reply({}, 404)
        key = path[len(s.prefix) :] or "index.html"
        if key == "session":
            with s.lock:
                return self.reply(
                    {
                        "session": read_json(s.root / "session.json"),
                        "library": s.library,
                        "model": s.model_ready(),
                        "upscalers": s.upscale.catalogue(),
                        "compute": vars(s.compute),
                    }
                )
        if key == "compute":
            return self.reply(vars(s.compute))
        if key == "model":
            return self.reply(s.model_ready())
        if key == "job":
            return self.reply(s.job)
        match = re.fullmatch(r"media/(\w+)/(video[.]mp4|audio[.]wav|image[.]png)", key)
        if match and match[1] in s.library:
            if match[2] == "audio.wav":
                path = clip_bank.audio_path(match[1])
                if path:
                    return self.file(path)
            return self.file(s.root / match[1] / match[2])
        file = ASSETS / key
        if key in ("common.js", "editor.css", "controls.css", "widget.css", "music-locales.json"):
            file = SHARED / key
        elif re.fullmatch("[a-z0-9-]+[.]svg", key):
            file = APP / "nucleo" / key
        elif not re.fullmatch("[a-z-]+[.](js|css|html|json)", key):
            return self.reply({}, 404)
        if not file.is_file():
            return self.reply({}, 404)
        mime = {
            ".js": "text/javascript",
            ".css": "text/css",
            ".html": "text/html; charset=utf-8",
            ".json": "application/json",
            ".svg": "image/svg+xml",
        }[file.suffix]
        self.reply(file.read_bytes(), mime=mime)

    def do_POST(self):
        s = self.server
        u = urlsplit(self.path)
        if (
            self.headers.get("Host") != s.host
            or self.headers.get("Origin") != "http://" + s.host
            or self.headers.get("X-Rikai") != "clip"
            or not u.path.startswith(s.prefix)
        ):
            self.close_connection = True
            return self.reply({}, 403)
        op = u.path[len(s.prefix) :]
        args = {k: v[0] for k, v in parse_qs(u.query).items()}
        try:
            size = int(self.headers.get("Content-Length", "-1"))
            maximum = MAX_BYTES if op == "upload" else 36 * 1024**2 if op == "begin" else 8 * 1024**2
            if not 0 <= size <= maximum:
                self.close_connection = True
                return self.reply({"error": "size"}, 413)
            data = self.rfile.read(size) if op != "upload" else None
            if data is not None and len(data) != size:
                self.close_connection = True
                return
            # Keep Cancel, Save and media requests responsive during ONNX inference.
            if op == "upscale":
                # The parent pipe is the sole source of this setting. Pin it for
                # every frame of a movie, even when the user changes preferences.
                movie = s.movie
                args["_compute"] = movie.compute if movie else s.compute
                result = s.upscale.process(args, data)
                return self.reply(result, mime="application/octet-stream",
                                  backend=s.upscale.backend.get(args["model"]))
            with s.lock:
                result = self.action(s, op, args, data, size)
            self.reply(result or {})
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except Exception as exc:  # noqa: BLE001 - return a stable error code without leaking paths or CDN links
            self.close_connection = True
            code = str(exc)
            known = {"busy", "range", "format", "order", "link", "upscale", "cancel", "gpu", "nvenc", "retryEncoder"}
            self.reply({"error": code if code in known else "process"}, 400)

    def action(self, s, op, args, data, size):
        if op == "save":
            value = json.loads(data)
            if value["version"] != 1:
                raise ValueError("format")
            write_json(s.root / "session.json", value)
        elif op == "cancel":
            s.cancel.set()
            s.upscale.cancel.set()
        elif op == "upscale-stop":
            s.upscale.cancel.set()
        elif op == "upscale-install":
            spec = json.loads(data)
            if spec.get("consent") is not True or not isinstance(spec.get("model"), str):
                raise ValueError("format")
            s.start_job(lambda cb: s.upscale.install(spec["model"], spec["consent"], cb))
        elif op == "reframe":
            key = args["id"]
            if not re.fullmatch(ID, key) or s.library.get(key, {}).get("kind") != "video":
                raise ValueError("format")
            s.start_job(lambda cb: s.reframe(key, cb))
        elif op == "transcribe":
            key = args["id"]
            if not s.library[key].get("audio"):
                raise ValueError("format")
            s.start_job(lambda cb: media.transcribe(s.root / key, s.model, cb))
        elif op in ("upload", "link"):
            if s.job.get("running"):
                raise ValueError("busy")
            name = args.get("name", "Clip")
            start, duration = float(args.get("start", 0)), float(args.get("duration", media.LIMIT))
            upload, link = None, ""
            if op == "link":
                link = json.loads(data)["url"]
                if not link:
                    raise ValueError("link")
            else:
                ext = Path(name).suffix.lower()
                if ext not in [
                    ".mp4",
                    ".mov",
                    ".webm",
                    ".mkv",
                    ".m4v",
                    ".mp3",
                    ".wav",
                    ".ogg",
                    ".flac",
                    ".m4a",
                    ".aac",
                    ".png",
                    ".jpg",
                    ".jpeg",
                    ".webp",
                ]:
                    raise ValueError("format")
                upload = s.root / ("incoming-" + secrets.token_hex(8) + ext)
                try:
                    with upload.open("wb") as file:
                        while size:
                            block = self.rfile.read(min(2**20, size))
                            if not block:
                                raise OSError
                            file.write(block)
                            size -= len(block)
                except Exception:
                    upload.unlink(missing_ok=True)
                    raise
            s.start_job(lambda cb: s.ingest(name, link, start, duration, upload, cb))
        elif op == "forget":
            key = args["id"]
            if not re.fullmatch(ID, key):
                raise ValueError("format")
            shutil.rmtree(s.root / key)
            s.library.pop(key)
        elif op == "begin":
            s.stop_movie(False)
            # If a preview previously failed for lack of VRAM, try the GPU
            # again once for this export rather than once per frame.
            with s.upscale.lock:
                s.upscale.configure(s.compute)
                s.upscale.failed.clear()
            s.movie = media.Movie(
                s.destination().with_suffix(".part"),
                int(args["w"]),
                int(args["h"]),
                int(args["frames"]),
                data,
                s.compute,
                retry=args.get("retry") == "1",
            )
            return {"encoder": s.movie.encoder, "compute": vars(s.movie.compute)}
        elif op == "frame" and s.movie:
            s.movie.append(int(args["i"]), data)
        elif op in ("finish", "abort"):
            return s.stop_movie(op == "finish")
        elif op == "srt":
            file = s.destination().with_suffix(".srt")
            file.write_text(data.decode(), encoding="utf-8-sig")
            return {"path": str(file)}
        elif op == "reveal" and sys.platform == "win32":
            os.startfile(s.exports)
        else:
            raise ValueError("format")


def run(folder):
    with Studio(folder) as server:
        stop = threading.Event()

        def watch():
            for line in command_lines(stop):
                update = json.loads(line)
                server.configure(update)
            server.shutdown()

        threading.Thread(target=watch, daemon=True).start()
        # Packaging checks the providers of this process, not the audio worker.
        import onnxruntime as ort

        print(json.dumps({
            "editor": server.url,
            "providers": ort.get_available_providers(),
            "nvenc": "h264_nvenc" in av.codecs_available,
        }), flush=True)
        try:
            server.serve_forever()
        finally:
            stop.set()
            server.cancel.set()
            server.upscale.cancel.set()
            server.stop_movie(False)
    return 0
