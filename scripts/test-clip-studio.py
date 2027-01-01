"""Offline editor integration. Needs Playwright, Chromium, ffmpeg and the worker dependencies."""

import base64
import io
import os
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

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


def exercise(page, server, root, mocks):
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
    assert run('tab==="format" && liveClip().layout==="Fill"')
    expect(page.locator("[data-layout]")).to_have_count(8)
    act("format:Inset")
    act("region:cam")
    expect(page.locator(".crop-box:visible")).to_have_count(2)
    expect(page.locator("#sourceView")).to_be_visible()
    expect(page.locator("#inspector")).to_be_hidden()
    act("frameSettings")
    expect(page.locator("#inspector")).to_be_visible()
    act("frameSettings")
    assert run("session.frameSnap!==false")
    page.locator('[data-check="frameSnap"]').click()
    assert run("session.frameSnap===false")
    crop = page.locator("#sourceCrop")
    crop.scroll_into_view_if_needed()
    page.keyboard.down("Shift")
    drag("#sourceCrop", 52, 29)
    page.keyboard.up("Shift")
    assert run("liveClip().camRect[0]>.46 && !liveClip().videoRect")
    # Direct corner resize locks the output ratio and leaves the other region alone.
    before = run("liveClip().camRect")
    crop_box = page.locator(".crop-box.facecam").bounding_box()
    corner = (crop_box["x"] + crop_box["width"], crop_box["y"] + crop_box["height"])
    page.mouse.move(*corner)
    page.mouse.down()
    page.mouse.move(corner[0] + 28, corner[1] + 18, steps=6)
    page.mouse.up()
    after = run("liveClip().camRect")
    assert after[2] > before[2] and abs(after[2] / after[3] - before[2] / before[3]) < 0.001
    assert run("liveClip().videoRect===null")
    act("undo")
    assert run("liveClip().camRect") == before
    act("region:video")
    assert run("liveClip().camRect[1]>.46 && !camera")
    act("format:Fill")
    expect(page.locator(".crop-box:visible")).to_have_count(1)
    expect(page.locator(".crop-box.gameplay")).to_be_visible()
    page.locator('[data-check="frameSnap"]').click()
    assert run("session.frameSnap===true")
    act("reframe")
    settled()
    assert run("liveClip().camRect") == before
    # The source and final view never overlap. A small move sticks to center
    # until snapping is disabled. Arrow keys move one exact source pixel.
    assert run("sourceView.getBoundingClientRect().right < preview.getBoundingClientRect().left")
    act("resetRegion")
    drag("#sourceCrop", 4, 0)
    assert abs(run("liveClip().videoRect[0]+liveClip().videoRect[2]/2") - 0.5) < 0.0001
    page.locator('[data-check="frameSnap"]').click()
    drag("#sourceCrop", 4, 0)
    assert run("liveClip().videoRect[0]+liveClip().videoRect[2]/2") > 0.5
    initial = run("liveClip().videoRect[0]")
    crop.focus()
    page.keyboard.press("ArrowRight")
    assert abs(run("liveClip().videoRect[0]") - initial - 1 / 640) < 1e-6
    act("resetRegion")
    act("quickMute")
    assert run("liveClip().muted")
    assert run("mix(lengthOf(p)).then(pcm => !pcm.some(sample => sample !== 0))")
    act("quickMute")
    gain = page.locator('[data-range="fastGain"]')
    gain.focus()
    gain.press("ArrowRight")
    assert run("!liveClip().muted && liveClip().volume===101")
    act("undo")
    run('seek(12);window.pill=document.querySelector("#tabs .strip-pill")')
    act("tab:media")
    assert run('window.pill===document.querySelector("#tabs .strip-pill")')
    page.locator(".asset").first.click(button="right")
    page.locator("#contextMenu button").filter(has_text="Cadrer cette vidéo").click()
    assert run('tab==="format"')
    for title, expected in (("Couper ici", 60), ("Couper à la tête de lecture", 12)):
        run("seek(12)")
        page.locator(".block.video").first.click(button="right")
        assert run("pos") == 12
        page.locator("#contextMenu button").filter(has_text=title).click()
        assert run("p.clips.length") == 2
        assert abs(run("p.clips[0].n") - expected) <= 1
        act("undo")
    run("seek(0)")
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
    expect(page.locator("[data-widget]")).to_have_count(4)
    # Drag from the palette, then edit the actual rendered text, not a side field.
    tile = page.locator('[data-act="widget:0"]').bounding_box()
    mat = page.locator("#preview").bounding_box()
    page.mouse.move(tile["x"] + 20, tile["y"] + 20)
    page.mouse.down()
    page.mouse.move(mat["x"] + mat["width"] * 0.42, mat["y"] + mat["height"] * 0.32, steps=7)
    expect(page.locator("#dropGhost")).to_be_visible()
    page.mouse.up()
    assert run("p.layers.length===1 && Math.abs(current().x-42)<.2 && Math.abs(current().y-32)<.2")
    run("seek(16)")
    page.locator("#handles").dblclick()
    page.locator("#layerText").fill("Édition directe")
    page.keyboard.press("Enter")
    assert run("current().text==='Édition directe'")
    page.locator("#handles").dblclick()
    page.locator("#layerText").fill("Annuler")
    page.keyboard.press("Escape")
    assert run("current().text==='Édition directe'")
    menu("enterMotion", 3)
    menu("exitMotion", 8)
    assert run('current().enterMotion==="Bounce" && current().exitMotion==="Spin"')
    drag(".block.widget .fade-grip.out", -90, -7)
    assert run("current().fades.out.frames>1 && current().fades.out.depth<100")
    page.locator(".edge-settings summary").click()
    depth = page.locator('[data-number="outFadeDepth"]')
    depth.fill("48")
    depth.press("Enter")
    assert run("current().fades.out.depth===48")
    expect(depth).to_be_visible()
    page.locator(".edge-settings summary").click()
    wait("!openFades")
    act("delete")
    run("seek(0)")
    drag(".block.video .fade-grip.in", 105, -7)
    assert run("current().fades.in.frames>1 && current().fades.in.depth<100")
    assert run("""(async()=>{
        const pcm=await mix(lengthOf(p)), gain=liveClip().fades.in;
        const peak=buf=>buf.reduce((m,x)=>Math.max(m,Math.abs(x)),0);
        return peak(pcm.slice(0,3000)) < peak(pcm.slice(gain.frames*3200,(gain.frames+1)*3200))*.6;
    })()""")
    act("undo")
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
    assert run("""(()=>{
        const btn=$('[data-act=transcribe]'), side=$('[data-act=srt]');
        return btn.classList.contains('primary') && btn.offsetTop===side.offsetTop &&
            btn.offsetWidth>side.offsetWidth && !document.querySelector('[title]');
    })()""")
    page.locator("[data-act=undo]").hover()
    expect(page.locator('[role="tooltip"]')).to_be_visible()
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
    run("seek(10);select(p.caption)")
    page.locator("#handles").click(button="right")
    page.locator("#contextMenu button").filter(has_text="Modifier la ligne").click()
    expect(page.locator('[data-line="0"]')).to_be_focused()
    act("times:0")
    page.locator('[data-time="b"]').first.fill("1.8")
    page.locator('[data-time="a"]').first.click()
    assert run("lines[0].b") == 54
    expect(page.locator(".timing").first).to_be_visible()
    act("styleSave")
    page.locator("#name").fill("Test")
    submit()
    page.locator('[data-check="customBg"]').check(force=True)
    act("tab:fx")
    menu("soundGroup", 1)
    expect(page.locator("#library .asset:visible")).to_have_count(4)
    act("listen:score_oops")
    wait("audition && !audition.paused")
    act("listen:score_oops")
    wait("!audition || audition.paused")
    menu("soundGroup", 0)
    page.locator("#soundSearch").fill("scratch")
    expect(page.locator('[data-asset="fx_record_scratch"]')).to_be_visible()
    page.locator("#soundSearch").fill("")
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
    # Inference is mocked in CI to keep this export offline. Only the
    # camera crop should go to the server, once for each source frame.
    run(
        """srModels.general.ready=true; liveClip().layout='Right'; camera=true; select(liveClip()); camera=true; inspector();"""
    )
    calls = []

    def mock_upscale(args, data):
        h, w = int(args["h"]), int(args["w"])
        assert args["model"] == "general" and len(data) == w * h * 4
        calls.append((w, h))
        return bytes([255, 0, 180, 255]) * (w * h * 16)

    # Keep the model available when the saved project is opened again.
    mocks.enter_context(patch.object(server.upscale, "process", mock_upscale))
    act("srPanel")
    page.locator('[data-check="srEnabled"]').click()
    wait("srCache.has(liveClip().id+':facecam')")
    assert run("liveClip().facecam.enabled && !liveClip().gameplay")
    assert run("liveClip().facecam.mix===75 && liveClip().facecam.preserve")
    # Use a fully synthetic foreground so the colour check does not depend on
    # the current source-preserving default or the original camera pixels.
    mix = page.locator('[data-number="srMix"]')
    mix.fill("100")
    mix.press("Enter")
    assert run("liveClip().facecam.mix===100")
    server.configure({"device": "cuda", "gpu_duty": 70, "strict_cuda": False})
    run("window.clipComputeChanged()")
    wait("compute.gpu && compute.duty===70 && srCache.has(liveClip().id+':facecam')")
    expect(page.locator("#srBackend")).to_have_text("Relais CPU")
    mocks.enter_context(patch("clip_media.nvenc_track", side_effect=ValueError("driver")))
    page.locator('[data-check="srCompare"]').click()
    expect(page.locator("#srLoupe")).to_be_visible()
    run("srSplit=100;draw()")
    assert run("lengthOf(p)") == 6
    act("export")
    act("movie:1080")
    wait("!!document.querySelector('[data-act=reveal]')", timeout=60000)
    assert "Relais CPU" in run("modal.textContent")
    with av.open(str(next(f for f in root.glob("Rikai*.mp4") if f != out))) as movie:
        v = movie.streams.video[0]
        assert (v.width, v.height, v.frames) == (1080, 1920, 6)
        # The comparison divider and the original half must stay out of exports.
        image = next(movie.decode(video=0)).to_ndarray(format="rgb24")
        red, green, blue = image[960, 580:980].mean(axis=0)
        print("1080p · camera RGB", red, green, blue)
        assert red > 230 and green < 25 and 148 < blue < 210
    assert len(calls) >= 6 and all(w <= 205 and h <= 116 for w, h in calls)
    act("close")
    server.configure({"device": "cpu"})
    run("window.clipComputeChanged()")
    wait("!compute.gpu")
    act("projects")
    page.locator("#name").fill("Second")
    submit()
    expect(page.locator("#empty")).to_be_visible()

    # Exercise link progress and the actual decoder with a controlled extractor.
    # No platform cookies or internet access are needed.
    def local_link(url):
        assert url == "https://clips.twitch.tv/Example"
        time.sleep(0.35)
        return "Test", [root / "capture.mp4"], False, 0, None

    with patch("clip_media.resolve_link", local_link):
        act("tab:media")
        act("link")
        page.locator("#url").fill("https://clips.twitch.tv/Example")
        page.locator("#modal [type=checkbox]").check(force=True)
        submit()
        expect(page.get_by_role("progressbar")).to_be_visible()
        assert run('getComputedStyle(document.getElementById("progress")).height') == "5px"
        settled()
        assert run('tab==="format" && liveClip().layout==="Fill"')
        for layout in ("Split", "Bottom", "Left", "Right", "Inset", "Camera", "Fit", "Fill"):
            act("format:" + layout)
            assert run("liveClip().layout") == layout
        act("format:Inset")
        box = page.locator("#preview").bounding_box()
        x, y = run("""()=>{const r=frameSlots(liveClip(),0,1,16/9)[1];return [r.x+r.w/2,(r.y+r.h/2)*9/16]}""")
        page.mouse.move(box["x"] + x * box["width"], box["y"] + y * box["height"])
        page.mouse.down()
        page.mouse.move(box["x"] + 0.38 * box["width"], box["y"] + 0.45 * box["height"], steps=6)
        page.mouse.up()
        assert run("liveClip().insetX<55 && liveClip().insetY>30")
        act("tab:fx")
        page.locator("#soundSearch").fill("mème")
        expect(page.locator("#library .asset:visible")).to_have_count(24)
        page.locator("#soundSearch").fill("censure")
        act("add:fx_censor_beep")
        assert run('current().kind==="audio"')
        act("tab:format")
        act("format:Bottom")
        assert run('p.layers.length===1 && liveClip().layout==="Bottom"')
    act("projects")
    act("open:0")
    settled()
    assert run("lengthOf(p)") == 6
    wait("srCache.has(liveClip().id+':facecam')")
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
        with Studio(root / "studio", root) as server, ExitStack() as mocks:
            threading.Thread(target=server.serve_forever, daemon=True).start()
            browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
            try:
                exercise(browser.new_page(viewport={"width": 1320, "height": 812}), server, root, mocks)
            finally:
                browser.close()
                server.shutdown()
    print("Clips studio integration OK")


if __name__ == "__main__":
    main()
