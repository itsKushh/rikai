"""Exercise the installed WebView2 child in the actual Rikai window on a Windows runner."""

import ctypes
from ctypes import wintypes
from io import BytesIO
from contextlib import closing
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from urllib.request import urlopen

from PIL import Image, ImageChops, ImageGrab, ImageStat
from playwright.sync_api import sync_playwright, expect
from spotify_playback import seed, spotify_fixture


def endpoint(port):
    return f"http://127.0.0.1:{port}"


def window_for(pid):
    user = ctypes.windll.user32
    callback_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    windows = []

    def visit(handle, _):
        owner = wintypes.DWORD()
        user.GetWindowThreadProcessId(handle, ctypes.byref(owner))
        if owner.value == pid and user.IsWindowVisible(handle):
            rect = wintypes.RECT()
            user.GetWindowRect(handle, ctypes.byref(rect))
            if rect.right - rect.left > 300:
                windows.append(handle)
        return True

    user.EnumWindows(callback_type(visit), 0)
    return windows[0] if windows else None


def verify_composited_window(page, handle, out):
    user = ctypes.windll.user32
    user.FindWindowExW.argtypes = [
        wintypes.HWND,
        wintypes.HWND,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
    ]
    user.FindWindowExW.restype = wintypes.HWND
    child = user.FindWindowExW(handle, None, "WRY_WEBVIEW", None)
    assert child and user.IsWindowVisible(child), "The native editor is hidden"
    origin = wintypes.POINT(0, 0)
    user.ClientToScreen(child, ctypes.byref(origin))
    editor = wintypes.RECT()
    user.GetClientRect(child, ctypes.byref(editor))
    scale = editor.right / page.evaluate("innerWidth")

    # A compositor can hide a correct browser surface behind the GPUI scene.
    # Check pixels from the actual desktop as well as the embedded browser.
    cover = page.locator(".mw-cover")
    expected = Image.open(BytesIO(cover.screenshot())).convert("RGB")
    bounds = cover.bounding_box()
    box = (
        round(origin.x + bounds["x"] * scale),
        round(origin.y + bounds["y"] * scale),
        round(origin.x + (bounds["x"] + bounds["width"]) * scale),
        round(origin.y + (bounds["y"] + bounds["height"]) * scale),
    )
    rect = wintypes.RECT()
    user.GetWindowRect(handle, ctypes.byref(rect))
    capture = ImageGrab.grab(
        bbox=(rect.left, rect.top, rect.right, rect.bottom), all_screens=True
    )
    capture.save(out / "window.png")
    visible = capture.crop(
        (box[0] - rect.left, box[1] - rect.top, box[2] - rect.left, box[3] - rect.top)
    )
    visible = visible.convert("RGB").resize(expected.size)
    delta = ImageStat.Stat(ImageChops.difference(visible, expected)).mean
    assert max(delta) < 14, (
        f"Native desktop cover differs from WebView2 by {delta}: {box}"
    )
    print(f"Album cover visible in native screenshot, mean channel differences {delta}")


def native_frame(handle):
    rect = wintypes.RECT()
    ctypes.windll.user32.GetWindowRect(handle, ctypes.byref(rect))
    return ImageGrab.grab(
        bbox=(rect.left, rect.top, rect.right, rect.bottom), all_screens=True
    ).convert("RGB")


def wait_editor(handle, visible):
    user = ctypes.windll.user32
    child = user.FindWindowExW(handle, None, "WRY_WEBVIEW", None)
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        if bool(user.IsWindowVisible(child)) == visible:
            return
        time.sleep(0.06)
    raise AssertionError(f"Native editor visibility did not become {visible}")


def press(key):
    user = ctypes.windll.user32
    user.keybd_event(key, 0, 0, 0)
    user.keybd_event(key, 0, 2, 0)


def verify_native_overlays(page, handle, out):
    user = ctypes.windll.user32
    user.SetForegroundWindow(handle)
    # Verify the front end starts OAuth immediately without an ID prompt.
    # This Windows UI check intercepts the external browser launch only.
    requests = []

    def login(route):
        requests.append(route)  # Hold the browser-launch response until the dialog is drawn.

    page.route("**/api/login", login)
    before = native_frame(handle)
    samples = []
    done = threading.Event()
    started = time.monotonic()

    def sample_header():
        while not done.is_set():
            region = native_frame(handle).crop((18, 12, 380, 46)).convert("L")
            samples.append((time.monotonic() - started, ImageStat.Stat(region).stddev[0]))
            done.wait(0.012)

    sampler = threading.Thread(target=sample_header)
    sampler.start()
    try:
        page.locator('[data-act="account"]').click()
        wait_editor(handle, False)
        time.sleep(0.6)
        modal = native_frame(handle)
    finally:
        done.set()
        sampler.join()
    modal.save(out / "spotify-modal.png")
    assert len(requests) == 1 and requests[0].request.post_data_json == {}
    requests[0].fulfill(json={"ok": True})
    bright = ImageStat.Stat(before.crop((18, 12, 380, 46)).convert("L")).stddev[0]
    dim = ImageStat.Stat(modal.crop((18, 12, 380, 46)).convert("L")).stddev[0]
    progress = [(t, (bright - value) / (bright - dim)) for t, value in samples]
    assert any(.04 < value < .96 for _, value in progress), progress
    peak = 0
    for _, value in progress:
        assert value > peak - .28, progress  # No flash back to unblurred chrome.
        peak = max(peak, value)
    print("Spotify backdrop first visible at %.0f ms" % (1000 * next(t for t, v in progress if v > .04)))
    # The title bar and breadcrumb both lose their highlights under the scrim.
    for rect in ((18, 12, 380, 46), (16, 54, 350, 78)):
        bright = before.crop(rect).convert("L")
        dim = modal.crop(rect).convert("L")
        assert ImageStat.Stat(dim).stddev[0] < ImageStat.Stat(bright).stddev[0] * 0.8, (
            rect
        )
    press(0x1B)
    wait_editor(handle, True)
    page.get_by_role("tab", name="Apparence").click()
    page.locator('[data-choice="font"]').click()
    wait_editor(handle, False)
    time.sleep(0.35)
    for letter in "CONSOLAS":
        press(ord(letter))
        time.sleep(0.06)
    time.sleep(0.35)
    native_frame(handle).save(out / "font-search.png")
    press(0x0D)
    wait_editor(handle, True)
    expect(page.locator('[data-choice="font"] > span')).to_have_text("Consolas")
    assert "Consolas" not in page.locator('[data-choice="font"]').evaluate(
        "e => getComputedStyle(e).fontFamily"
    )
    expect(page.locator(".music-widget")).to_have_css("--mw-font", '"Consolas"')


def verify_widget_layouts(page, obs, player, out):
    for view in (page, obs):
        view.emulate_media(reduced_motion="no-preference")

    def wait_for_spin(predicate):
        # Poll from the driver. The widget intentionally disallows eval in its page.
        turn = obs.locator(".mw-turn")
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            if turn.evaluate(predicate):
                return
            time.sleep(0.08)
        raise AssertionError(f"Record rotation did not reach the expected state: {predicate}")

    root, blur = obs.locator(".music-widget"), page.locator('[data-check="blur"]')
    expect(blur).to_be_enabled()
    blur.uncheck()
    expect(root.locator(".mw-image")).to_have_css("opacity", "0")
    blur.check()
    expect(root.locator(".mw-image")).to_have_css("opacity", "0.64")
    assert root.locator(".mw-image").evaluate("e => getComputedStyle(e).backgroundImage.includes('i.scdn.co')")
    assert "Spotify" not in root.inner_text()
    obs.evaluate("window.originalCover = document.querySelector('.mw-cover')")
    for label, style in [("Compact", "compact"), ("Affiche", "poster"), ("Vinyle", "vinyl"), ("Vinyle décalé", "offset"), ("Classique", "classic")]:
        page.locator('[data-choice="layout"]').click()
        page.get_by_role("option", name=label, exact=True).click()
        expect(root).to_have_attribute("data-layout", style)
        obs.wait_for_timeout(650)
        assert obs.evaluate("window.originalCover === document.querySelector('.mw-cover')")
        assert abs(root.bounding_box()["x"] - 8) < 1
        root.screenshot(path=out / f"widget-{style}.png", omit_background=True)
        if style == "offset":
            page.locator('[data-choice="direction"]').click()
            page.get_by_role("option", name="Antihoraire").click()
            wait_for_spin("e => e.getAnimations().some(a => a.playbackRate === -1 && a.playState === 'running')")
            obs.emulate_media(reduced_motion="reduce")
            wait_for_spin("e => e.getAnimations().some(a => a.playState === 'paused')")
            obs.emulate_media(reduced_motion="no-preference")
            wait_for_spin("e => e.getAnimations().some(a => a.playState === 'running')")
            page.locator('[data-check="spin"]').uncheck()
            wait_for_spin("e => e.getAnimations().some(a => a.playState === 'paused')")
    player.update(title="Les longues journées de décembre — " * 4, artist="Ensemble et artistes invités — " * 5)
    for view in (page, obs):
        for line in (".mw-title", ".mw-artist"):
            expect(view.locator(line)).to_have_attribute("data-scroll", "true", timeout=14000)
            assert view.locator(line).evaluate("e => e.firstElementChild.getAnimations()[0].effect.getTiming().direction") == "alternate"
        assert abs(view.locator(".music-widget").bounding_box()["x"] - view.locator(".mw-viewport").bounding_box()["x"]) < 1
    player.update(title="Reprise", artist="Artiste test")
    expect(obs.locator(".mw-artist")).to_have_attribute("data-scroll", "false", timeout=14000)


def verify_following(page, pw, handle, folder, player, out):
    # A second Chromium process is an independent 800 × 600 source, as in OBS.
    state = json.loads((folder / "music/widget.json").read_text(encoding="utf-8"))
    with closing(pw.chromium.launch(channel="msedge")) as viewer:
        obs = viewer.new_page(viewport={"width": 800, "height": 600})
        def cover(route):
            index = route.request.url[-1]
            route.fulfill(path=Path(f"ai-worker/music_assets/cover{index}.jpg"), content_type="image/jpeg")
        for view in (page, obs):
            view.route("https://i.scdn.co/image/*", cover)
        obs.goto(endpoint(43821) + "/obs/" + state["source"])
        for title in ("Premier morceau", "Deuxième morceau"):
            player["title"] = title
            for view in (page, obs):
                expect(view.locator(".mw-copy strong")).to_have_text(title, timeout=16000)
                expect(view.locator(".music-widget")).to_have_css("opacity", "1")
        player["playing"] = False
        expect(page.locator("#music-status")).to_have_text("En pause", timeout=14000)
        expect(obs.locator(".music-widget")).to_have_css("opacity", "0", timeout=7000)
        page.locator('[data-act="account"]').click()
        wait_editor(handle, False)
        time.sleep(0.45)
        native_frame(handle).save(out / "compte-spotify.png")
        player.update(title="Reprise", playing=True)
        expect(obs.locator(".mw-copy strong")).to_have_text("Reprise", timeout=14000)
        expect(obs.locator(".music-widget")).to_have_css("opacity", "1")
        press(0x1B)
        wait_editor(handle, True)
        expect(page.locator(".mw-copy strong")).to_have_text("Reprise", timeout=10000)
        native_frame(handle).save(out / "lecture-reprise.png")
        verify_widget_layouts(page, obs, player, out)
        print("Installed Rikai and independent browser followed track, pause and resume with the account dialog open.")


def run(exe, out, player=None, fixture_env=None):
    out.mkdir(parents=True, exist_ok=True)
    ctypes.windll.user32.SetProcessDPIAware()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        folder = Path(tmp) / "Rikai"
        folder.mkdir()
        if player is not None:
            seed(folder / "music")
        with sqlite3.connect(folder / "reunions.sqlite3") as db:
            for path in sorted(Path("migrations").glob("*.sql")):
                db.executescript(path.read_text(encoding="utf-8"))
            db.execute(
                "INSERT OR REPLACE INTO preference(key,value) VALUES('settings',?)",
                (
                    json.dumps(
                        {
                            "locale": "fr",
                            "theme": "Sombre",
                            "hardware_rendering": False,
                            "updates_auto": False,
                        }
                    ),
                ),
            )
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        env = {
            **os.environ,
            **(fixture_env or {}),
            "LOCALAPPDATA": tmp,
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS": f"--remote-debugging-port={port} --remote-debugging-address=127.0.0.1 --disable-gpu",
        }
        proc = subprocess.Popen([exe, "--module=spotify"], env=env)
        try:
            until = time.monotonic() + 70
            while time.monotonic() < until:
                if proc.poll() is not None:
                    raise RuntimeError(f"Rikai exited with status {proc.returncode}")
                try:
                    with urlopen(endpoint(port) + "/json/list", timeout=1) as r:
                        if any("/edit/" in p.get("url", "") for p in json.load(r)):
                            break
                except OSError:
                    pass
                time.sleep(0.5)
            else:
                raise RuntimeError("The installed WebView2 editor did not open")
            with sync_playwright() as pw:
                browser = pw.chromium.connect_over_cdp(endpoint(port))
                # A WebView target can appear in /json/list before Playwright
                # has attached its page and received the first navigation event.
                cdp = browser.new_browser_cdp_session()
                deadline = time.monotonic() + 15
                while time.monotonic() < deadline:
                    cdp.send("Target.getTargets")
                    pages = [pg for ctx in browser.contexts for pg in ctx.pages]
                    page = next((pg for pg in pages if "/edit/" in pg.url), None)
                    if page is not None:
                        break
                    time.sleep(0.08)
                else:
                    origins = [pg.url.split("/", 3)[:3] for pg in pages]
                    raise RuntimeError(f"WebView editor did not navigate; origins: {origins}")
                cdp.detach()
                errors = []
                page.on("pageerror", lambda e: errors.append(str(e)))
                expect(page.locator("h1")).to_have_text("Musique en direct")
                if player is not None:
                    handle = window_for(proc.pid)
                    assert handle
                    verify_following(page, pw, handle, folder, player, out)
                    assert not errors, errors
                    return
                expect(page.locator(".mw-copy strong")).to_have_text("Lisière")
                page.evaluate("document.fonts.ready")
                preview_x = page.locator(".music-preview").bounding_box()["x"]
                page.screenshot(path=out / "appearance.png")
                page.locator('[data-act="fonts"]').click()
                expect(page.locator("#notice")).to_contain_text("Familles disponibles")
                page.locator('[data-act="play"]').hover()
                expect(page.get_by_role("tooltip")).to_have_text("Simuler une pause")
                page.get_by_role("tab", name="Animations").click()
                page.locator('[data-choice="enter"]').click()
                page.get_by_role("option", name="Échelle").click()
                page.locator('[data-act="test-exit"]').click()
                expect(page.locator(".music-stage-note")).to_have_text("Sortie")
                page.wait_for_timeout(950)
                assert (
                    abs(page.locator(".music-preview").bounding_box()["x"] - preview_x)
                    < 1
                ), "The preview shifted between settings tabs"
                page.screenshot(path=out / "animations.png")
                handle = window_for(proc.pid)
                assert handle, "Native Rikai window missing"
                verify_composited_window(page, handle, out)
                page.locator('[data-act="next"]').click()
                expect(page.locator(".mw-copy strong")).to_have_text("Clair de Terre")
                verify_native_overlays(page, handle, out)
                assert not errors, errors
                print(
                    "Verified installed native window, source rendering, settings and playback transitions."
                )
        finally:
            if not (out / "window.png").exists():
                try:
                    ImageGrab.grab(all_screens=True).save(out / "startup.png")
                except OSError:
                    pass
            proc.terminate()
            proc.wait(timeout=15)
            log = folder / "technique.log"
            if log.is_file():
                print(log.read_text(encoding="utf-8", errors="replace")[-1400:])


if __name__ == "__main__":
    exe, out = Path(sys.argv[1]), Path(sys.argv[2])
    run(exe, out)
    with tempfile.TemporaryDirectory() as root:
        with spotify_fixture(Path(root)) as (player, env):
            run(exe, out, player, env)
