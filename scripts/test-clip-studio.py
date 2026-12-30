"""Offline editor integration. Needs Playwright, Chromium, ffmpeg and the worker dependencies."""

import base64
import io
import os
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

import av
import numpy as np
from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai-worker"))
from clip_service import Studio


def fixture(path):
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=640x360:r=24:d=4",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=340:duration=4:sample_rate=44100",
            "-af",
            "volume=enable='between(t,1,2)':volume=0",
            "-c:v",
            "libx264",
            "-c:a",
            "aac",
            str(path),
        ],
        check=True,
    )


def exercise(page, server, root):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on(
        "response", lambda r: errors.append((r.status, r.url.split("/")[-1])) if r.status >= 400 else None
    )
    page.set_default_timeout(10000)
    page.goto(server.url)
    run = page.evaluate

    def act(name):
        page.locator('[data-act="' + name + '"]').first.click()

    def menu(key, index):
        page.locator('[data-choice="' + key + '"]').first.click()
        page.locator('[data-option="' + str(index) + '"]').click()

    def submit():
        page.locator("#modal [type=submit]").click()

    def drag(target, dx, dy):
        box = page.locator(target).first.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + dx, y + dy, steps=6)
        page.mouse.up()

    def wait(expr, timeout=10000):
        deadline = time.monotonic() + timeout / 1000
        while not run(expr):
            if time.monotonic() > deadline:
                raise AssertionError(
                    (
                        expr,
                        errors,
                        run("modal.textContent"),
                        run("document.querySelector('#notice').textContent"),
                    )
                )
            page.wait_for_timeout(40)

    def settled():
        wait(
            "!busy && p.clips.length && resource(p.clips[0].src).readyState>=2 && !resource(p.clips[0].src).seeking"
        )

    expect(page.locator("#empty")).to_be_visible()
    act("link")
    expect(page.locator("#url")).to_be_visible()
    act("close")
    page.set_input_files("#files", str(root / "capture.mp4"))
    submit()
    settled()
    assert run("lengthOf(p)") == 120
    for i, size in enumerate([[720, 1280], [720, 900], [720, 720], [1280, 720]]):
        menu("aspect", i)
        assert run("[preview.width,preview.height]") == size
    menu("aspect", 0)
    act("auto")
    submit()
    wait("lengthOf(p)<120 && p.clips[0].keys.z?.length===2")
    act("undo")
    act("tab:media")
    speed = page.locator('[data-number="rate"]')
    speed.fill("2")
    speed.press("Enter")
    assert run("lengthOf(p)") == 60
    act("undo")
    act("plus")
    assert run("zoom") > 1
    act("fit")
    act("next")
    assert run("pos") == 1
    act("prev")
    act("play")
    wait("pos>4")
    act("play")
    assert not run("playing")
    act("silence")
    submit()
    assert 85 < run("lengthOf(p)") < 110
    act("undo")
    assert run("lengthOf(p)") == 120
    run("seek(60)")
    page.keyboard.press("s")
    assert run("p.clips.length") == 2
    act("undo")
    run("seek(0)")
    menu("layout", 2)
    act("camera")
    assert run("camera")
    act("tab:layers")
    act("widget:0")
    drag("#handles", 14, 29)
    drag("#handles i", 18, 12)
    assert run("current().x>50 && current().y>22 && current().z>100")
    act("key:opacity")
    run("seek(24)")
    number = page.locator('[data-number="opacity"]')
    number.fill("47")
    number.press("Enter")
    assert run("current().keys.opacity.length===2 && current().keys.opacity[1].v===47")
    act("keyPrev")
    menu("mode", 3)
    drag("#curve", 20, -12)
    assert run("selectedKey().handles.length===4")
    drag(".block.selected [data-key='24']", 30, 0)
    assert run("current().keys.opacity[1].f>24")
    act("tab:captions")
    run("seek(0)")
    page.set_input_files(
        "#srt",
        {
            "name": "clip.srt",
            "mimeType": "text/plain",
            "buffer": b"1\n00:00:00,000 --> 00:00:02,000\nBONJOUR LE MONDE\n",
        },
    )
    submit()
    assert run("lines[0].text") == "BONJOUR LE MONDE"
    act("styleSave")
    page.locator("#name").fill("Test")
    submit()
    page.locator('[data-check="customBg"]').check(force=True)
    act("tab:fx")
    act("add:Pop")
    assert run("current().kind") == "audio"
    run("seek(11)")
    act("export")
    act("subtitle")
    wait("!!document.querySelector('[data-act=reveal]')")
    assert "BONJOUR LE MONDE" in next(root.glob("*.srt")).read_text(encoding="utf-8-sig")
    act("close")
    act("export")
    act("movie:720")
    wait("document.querySelector('#progress')?.value>0")
    act("cancel")
    settled()
    assert not list(root.glob("*.part")) and not list(root.glob("Rikai*.mp4"))
    run("seek(11)")
    settled()
    # Decode the raw monitor pixels independently from the H.264 playback.
    raw = base64.b64decode(run("preview.toDataURL().split(',')[1]"))
    with av.open(io.BytesIO(raw)) as png:
        ref = next(png.decode(video=0)).to_ndarray(format="rgb24")
    act("export")
    act("movie:720")
    wait("!!document.querySelector('[data-act=reveal]')", timeout=120000)
    out = next(root.glob("Rikai*.mp4"))
    with av.open(str(out)) as movie:
        assert movie.streams.video[0].average_rate == 30
        assert movie.streams.video[0].frames == 120
        assert movie.streams.audio[0].sample_rate == 48000
        frame = next(f for i, f in enumerate(movie.decode(video=0)) if i == 11)
        diff = np.abs(frame.to_ndarray(format="rgb24").astype(float) - ref)
        assert diff.shape == (1280, 720, 3) and diff.mean() < 7, diff.mean()
        print("720p · frame 11 mean absolute RGB error", round(float(diff.mean()), 3))
    with av.open(str(out)) as movie:
        assert any(np.abs(f.to_ndarray()).max() > 0.03 for f in movie.decode(audio=0))
    act("close")
    run("save()")
    page.reload()
    settled()
    assert run("p.layers.length===2 && session.styles[0].name==='Test' && lines.length===1")
    run("seek(5)")
    act("trimEnd")
    assert run("lengthOf(p)") == 6
    act("export")
    act("movie:1080")
    wait("!!document.querySelector('[data-act=reveal]')", timeout=60000)
    with av.open(str(next(f for f in root.glob("Rikai*.mp4") if f != out))) as movie:
        v = movie.streams.video[0]
        assert (v.width, v.height, v.frames) == (1080, 1920, 6)
    act("close")
    act("projects")
    page.locator("#name").fill("Second")
    submit()
    expect(page.locator("#empty")).to_be_visible()
    act("projects")
    act("open:0")
    settled()
    assert run("lengthOf(p)") == 6
    for lang in ["fr", "en", "es", "ru", "ja", "zh"]:
        run("lang=>window.musicAppearance(true,lang)", lang)
        for width, height in [(1120, 740), (900, 600), (640, 440)]:
            page.set_viewport_size({"width": width, "height": height})
            run("resize()")
            assert run("document.body.scrollWidth <= innerWidth && preview.clientHeight>110"), (
                lang,
                width,
                height,
            )
    assert not errors, errors


def main():
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        root = Path(tmp)
        fixture(root / "capture.mp4")
        with Studio(root / "studio", root) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
            try:
                exercise(browser.new_page(viewport={"width": 1320, "height": 812}), server, root)
            finally:
                browser.close()
                server.shutdown()
    print("Clips studio integration OK")


if __name__ == "__main__":
    main()
