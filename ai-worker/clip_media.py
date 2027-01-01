"""Media boundary for Clips. All cuts and output timestamps use integer 30 Hz ticks."""

import math
import os
import wave
from fractions import Fraction
from pathlib import Path
from urllib.parse import urlsplit

import av
import numpy as np
from onnx_speech import OnnxSpeech, is_onnx, ready

FPS = 30
RATE = 48000
LIMIT = 180
SAMPLES = RATE // FPS
PLATFORMS = {"twitch.tv", "youtube.com", "youtu.be", "kick.com"}
ORIGINS = PLATFORMS | {
    "ttvnw.net",
    "googlevideo.com",
    "twitchcdn.net",
    "cloudfront.net",
    "live-video.net",
    "kickcdn.com",
}


def allowed(url, hosts):
    u = urlsplit(url)
    return (
        u.scheme == "https"
        and not u.username
        and not u.password
        and u.port in (None, 443)
        and any(u.hostname == h or (u.hostname or "").endswith("." + h) for h in hosts)
    )


def resolve_link(url):
    if not allowed(url, PLATFORMS):
        raise ValueError("link")
    from yt_dlp import YoutubeDL

    opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "socket_timeout": 12,
        "retries": 1,
        "extractor_retries": 1,
        "cachedir": False,
        "playlistend": 1,
        "format": "bestvideo[height<=1080][protocol=https]+bestaudio[protocol=https]/best[height<=1080]/best",
        "allowed_extractors": [
            "youtube",
            "youtube:clip",
            "youtube:tab",
            "twitch:clips",
            "twitch:vod",
            "twitch:stream",
            "kick:clip",
            "kick:vod",
            "kick:live",
        ],
    }
    try:
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
        if not info or info.get("entries") is not None or info.get("has_drm"):
            raise ValueError
        parts = info.get("requested_formats") or [info]
        if not 1 <= len(parts) <= 2 or not all(
            allowed(p["url"], ORIGINS) and not p.get("has_drm") for p in parts
        ):
            raise ValueError
        # YouTube clips expose a section of a VOD. Treat its start as the local zero.
        origin = info.get("section_start") or 0
        return (
            info.get("title") or "Clip",
            [p["url"] for p in parts],
            bool(info.get("is_live")),
            origin,
            info.get("section_end"),
        )
    except Exception as exc:
        raise ValueError("access") from exc


def video_track(out, w, h, quality, preset):
    stream = out.add_stream("libx264", rate=FPS)
    stream.width, stream.height, stream.pix_fmt = w, h, "yuv420p"
    stream.options = {"preset": preset, "crf": str(quality), "threads": str(min(6, os.cpu_count() or 2))}
    if preset == "fast":
        # Constrain unusually detailed footage (e.g. moving particles) on social exports.
        peak = 12000 if min(w, h) <= 720 else 22000
        stream.options = {**stream.options, "x264-params": f"vbv-maxrate={peak}:vbv-bufsize={peak * 2}"}
    stream.gop_size = 15 if preset == "veryfast" else 60
    return stream


def mux(out, stream, frame=None):
    for packet in stream.encode(frame):
        out.mux(packet)


def picture(out, stream, frame, i):
    frame.pts = i
    frame.time_base = Fraction(1, FPS)
    frame.pict_type = av.video.frame.PictureType.NONE
    mux(out, stream, frame)


def save_audio(path, pcm):
    with wave.open(str(path), "wb") as file:
        file.setparams((2, 2, RATE, 0, "NONE", ""))
        file.writeframes(pcm.astype("<i2", copy=False).tobytes())
    padded = np.pad(pcm, ((0, -len(pcm) % 960), (0, 0)))
    peak = np.max(np.abs(padded.astype(np.int32).reshape(-1, 1920)), axis=1)
    return np.minimum(255, np.round(peak / 128, 2)).tolist()


def thumbnail(folder):
    # A library can contain dozens of sources. Never keep a video decoder per tile.
    with av.open(str(folder / "video.mp4")) as proxy:
        first = next(proxy.decode(video=0))
        scale = min(1, 200 / max(first.width, first.height))
        encoder = av.CodecContext.create("png", "w")
        encoder.width = max(1, round(first.width * scale))
        encoder.height = max(1, round(first.height * scale))
        encoder.pix_fmt = "rgb24"
        encoder.time_base = Fraction(1, FPS)
        still = first.reformat(width=encoder.width, height=encoder.height, format="rgb24")
        (folder / "image.png").write_bytes(bytes(encoder.encode(still)[0]))


def prepare(paths, folder, start, duration, live, progress):
    """Normalize once, keep PTS offsets, including variable frame rate and silent videos."""
    if not (0 <= start < 86400 and 1 / FPS <= duration <= LIMIT) or (live and start):
        raise ValueError("range")
    cap = round(duration * FPS)
    pcm = np.zeros((cap * SAMPLES, 2), dtype="<i2")
    count = audio_end = 0
    size = None
    for part, src in enumerate(paths):
        remote = isinstance(src, str)
        options = {"protocol_whitelist": "https,tls,tcp,crypto,http" if remote else "file"}
        if remote:
            options.update(rw_timeout="12000000", user_agent="Mozilla/5.0")
        with av.open(str(src), options=options, timeout=(15, 14)) as media:
            if not remote and set(media.format.name.split(",")) & {"hls", "dash", "concat", "image2", "sdp"}:
                raise ValueError("format")
            video = (
                next(
                    (
                        s
                        for s in media.streams.video
                        if not s.disposition & av.stream.Disposition.attached_pic
                    ),
                    None,
                )
                if part == 0
                else None
            )
            audio = next(iter(media.streams.audio), None) if part == len(paths) - 1 else None
            selected = [s for s in (video, audio) if s is not None]
            if (
                not selected
                or (remote and part == 0 and not video)
                or (video and video.width * video.height > 3840 * 2160)
            ):
                raise ValueError("format")
            origin = (media.start_time or 0) / av.time_base + start
            if start:
                media.seek(int(origin * av.time_base), backward=True)
            out = None
            resample = av.AudioResampler(format="s16", layout="stereo", rate=RATE)
            cursor = None
            previous = None
            last_video = None
            try:
                for frame in media.decode(*selected):
                    t = frame.time - origin if frame.pts is not None else None
                    if t is not None and t > duration + 0.25:
                        break
                    if t is not None and t < -0.5:
                        progress(0)
                        continue
                    if isinstance(frame, av.AudioFrame):
                        if cursor is None or (t is not None and abs(cursor / RATE - t) > 0.05):
                            cursor = round((t or 0) * RATE)
                        frame.pts = None
                        for converted in resample.resample(frame):
                            data = converted.to_ndarray().reshape(-1, 2)
                            lo, hi = max(0, cursor), min(len(pcm), cursor + len(data))
                            if hi > lo:
                                pcm[lo:hi] = data[lo - cursor : hi - cursor]
                                audio_end = hi
                            cursor += len(data)
                        if not video:
                            progress(audio_end / len(pcm))
                        continue
                    if t is None:
                        t = count / FPS
                    if not out:
                        rotation = round(getattr(frame, "rotation", 0) / 90)
                        ratio = min(
                            1, 1920 / max(frame.width, frame.height), 1080 / min(frame.width, frame.height)
                        )
                        w, h = [max(2, round(n * ratio / 2) * 2) for n in (frame.width, frame.height)]
                        size = (h, w) if rotation % 2 else (w, h)
                        out = av.open(str(folder / "video.mp4"), "w", options={"movflags": "+faststart"})
                        stream = video_track(out, *size, 17, "veryfast")
                    target = min(cap, max(0, math.ceil(t * FPS - 1e-4)))
                    if count < target:
                        use = previous if previous is not None else frame
                        scaled = use.reformat(width=w, height=h, format="yuv420p")
                        if rotation:
                            pixels = np.rot90(scaled.to_ndarray(format="rgb24"), rotation)
                            scaled = av.VideoFrame.from_ndarray(np.ascontiguousarray(pixels), format="rgb24")
                        while count < target:
                            picture(out, stream, scaled, count)
                            count += 1
                        progress(count / cap)
                    previous = frame
                    last_video = t
                if out:
                    if count < cap and last_video is not None and last_video >= 0:
                        tail = previous.reformat(width=w, height=h, format="rgb24" if rotation else "yuv420p")
                        if rotation:
                            tail = av.VideoFrame.from_ndarray(
                                np.ascontiguousarray(np.rot90(tail.to_ndarray(), rotation)), format="rgb24"
                            )
                        end = min(cap, round((last_video + 1 / float(video.average_rate or FPS)) * FPS))
                        while count < end:
                            picture(out, stream, tail, count)
                            count += 1
                    mux(out, stream)
            finally:
                if out:
                    out.close()
    if size and not count:
        raise ValueError("range")
    length = count or math.ceil(audio_end / SAMPLES)
    if not length:
        raise ValueError("range")
    meta = {"kind": "video" if size else "audio", "frames": length, "audio": bool(audio_end)}
    if size:
        thumbnail(folder)
        meta.update(width=size[0], height=size[1])
    if audio_end:
        meta["peaks"] = save_audio(folder / "audio.wav", pcm[: length * SAMPLES])
    return meta


def sound_bank():
    rng = np.random.default_rng(42)
    for name, duration, freq, sweep in [
        ("Pop", 0.16, 850, -1800),
        ("Click", 0.055, 1800, 0),
        ("Impact", 0.48, 105, -90),
        ("Whoosh", 0.65, 0, 0),
    ]:
        t = np.arange(round(RATE * duration)) / RATE
        if freq:
            data = np.sin(2 * np.pi * (freq * t + sweep * t**2)) * np.exp(-6 * t / duration)
        else:
            data = (
                np.convolve(rng.normal(size=len(t)), np.ones(24) / 6, "same")
                * np.sin(np.pi * t / duration) ** 3
            )
        yield name, np.repeat((np.clip(data, -1, 1) * 18000).astype("<i2")[:, None], 2, axis=1)


def transcribe(folder, model, progress):
    if not ready(model):
        raise ValueError("model")
    if is_onnx(model):
        from faster_whisper.audio import decode_audio

        audio = decode_audio(str(folder / "audio.wav"), sampling_rate=16000)
        if not len(audio):
            return []
        engine = OnnxSpeech(model, min(4, os.cpu_count() or 2))
        parts, _ = engine.decode(audio, None, report=lambda t: progress(min(1, t * 16000 / len(audio))))
        words = []
        for part in parts:
            # Keep an entire utterance if the aligner can't supply word times.
            for word in part.words or [part]:
                text = word.word.strip() if part.words else part.text.strip()
                start = round(word.start * FPS)
                if text:
                    words.append([start, max(start + 1, round(word.end * FPS)), text])
        return words
    from faster_whisper import WhisperModel

    engine = WhisperModel(
        model,
        device="cpu",
        compute_type="int8",
        local_files_only=True,
        cpu_threads=min(6, os.cpu_count() or 2),
    )
    parts, info = engine.transcribe(
        str(folder / "audio.wav"),
        vad_filter=True,
        word_timestamps=True,
        beam_size=3,
        condition_on_previous_text=False,
    )
    words = []
    for segment in parts:
        progress(segment.end / max(info.duration, 0.01))
        for word in segment.words or []:
            if word.word.strip():
                words.append([round(word.start * FPS), round(word.end * FPS), word.word.strip()])
    return words


class Movie:
    """Sequential JPEGs from the shared compositor + stereo PCM. Publish only after flush."""

    def __init__(self, path, width, height, frames, pcm):
        if (width, height) not in [
            (720, 1280),
            (1080, 1920),
            (720, 720),
            (1080, 1080),
            (1280, 720),
            (1920, 1080),
            (720, 900),
            (1080, 1350),
        ]:
            raise ValueError("format")
        if not 1 <= frames <= LIMIT * FPS or len(pcm) != frames * SAMPLES * 4:
            raise ValueError("range")
        self.path, self.frames, self.i, self.pcm = path, frames, 0, pcm
        self.decoder = av.CodecContext.create("mjpeg", "r")
        self.output = av.open(str(path), "w", format="mp4", options={"movflags": "+faststart"})
        self.video = video_track(self.output, width, height, 17, "fast")
        self.audio = self.output.add_stream("aac", rate=RATE)
        self.audio.layout = "stereo"
        self.audio.bit_rate = 192000

    def append(self, index, data):
        if index != self.i or index >= self.frames:
            raise ValueError("order")
        (frame,) = self.decoder.decode(av.Packet(data))
        if (frame.width, frame.height) != (self.video.width, self.video.height):
            raise ValueError("format")
        picture(self.output, self.video, frame.reformat(format="yuv420p"), index)
        chunk = np.frombuffer(self.pcm, "<i2", SAMPLES * 2, index * SAMPLES * 4)
        sound = av.AudioFrame.from_ndarray(chunk.reshape(1, -1), format="s16", layout="stereo")
        sound.sample_rate, sound.pts, sound.time_base = RATE, index * SAMPLES, Fraction(1, RATE)
        mux(self.output, self.audio, sound)
        self.i += 1

    def close(self, complete):
        try:
            try:
                if complete:
                    if self.i != self.frames:
                        raise ValueError("order")
                    mux(self.output, self.video)
                    mux(self.output, self.audio)
            finally:
                self.output.close()
            if complete:
                self.path.replace(self.path.with_suffix(".mp4"))
        finally:
            self.path.unlink(missing_ok=True)
