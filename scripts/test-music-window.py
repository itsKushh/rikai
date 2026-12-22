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


def sample_startup(pid, desktop, theme, out):
    # Observe the composited desktop, including the native/WebView2 handoff.
    first_visible = None
    samples = opaque = 0
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        handle = window_for(pid)
        if not handle:
            time.sleep(.025)
            continue
        if first_visible is None:
            first_visible = time.monotonic()
        ctypes.windll.dwmapi.DwmFlush()
        rect = wintypes.RECT()
        ctypes.windll.user32.GetWindowRect(handle, ctypes.byref(rect))
        x = max(0, rect.left + (rect.right - rect.left) // 2)
        y = max(0, rect.top + 2 * (rect.bottom - rect.top) // 3)
        if x + 24 > desktop.width or y + 24 > desktop.height:
            continue
        box = (x, y, x + 24, y + 24)
        tile = ImageGrab.grab(bbox=box).convert("RGB")
        reference = Image.new("RGB", tile.size, theme)
        if max(ImageStat.Stat(ImageChops.difference(tile, reference)).mean) < 3:
            opaque += 1
            if opaque == 1:
                native_frame(handle).save(out / ("startup-light.png" if theme[0] > 100 else "startup-dark.png"))
        if time.monotonic() - first_visible > .12:
            behind = desktop.crop(box)
            if max(ImageStat.Stat(ImageChops.difference(behind, reference)).mean) > 8:
                assert tile.tobytes() != behind.tobytes(), "Desktop visible through the loading surface"
            samples += 1
        if time.monotonic() - first_visible >= 1.8:
            break
    assert samples and opaque, f"No opaque themed startup frame (samples={samples}, themed={opaque})"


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
    cover = page.locator(".music-widget .mw-cover")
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
    with page.expect_response(lambda response: response.url.endswith("/api/journal")) as journal:
        page.get_by_role("button", name="Journal du stream").click()
    wait_editor(handle, False)
    entries = journal.value.json()["entries"]
    assert [entry["title"] for entry in entries[:2]] == ["Clair de Terre", "Lisière"], entries
    time.sleep(0.45)
    native_frame(handle).save(out / "journal.png")
    press(0x1B)
    wait_editor(handle, True)
    # Exercise first-use configuration, then verify the usual one-click OAuth flow.
    # This Windows UI check intercepts the external browser launch only.
    requests = []

    def login(route):
        requests.append(route.request.post_data_json)
        route.fulfill(json={"ok": True})

    page.route("**/api/login", login)
    # Let the journal dismissal finish before measuring the next backdrop.
    time.sleep(0.45)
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
    modal.save(out / "spotify-configuration.png")
    assert requests == []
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
    # Submit the focused native field, first empty and then with a valid ID.
    press(0x0D)
    wait_editor(handle, False)
    assert requests == []
    for _ in range(32):
        press(ord("1"))
        time.sleep(0.025)
    with page.expect_response(lambda response: response.url.endswith("/api/login")):
        press(0x0D)
    wait_editor(handle, False)
    time.sleep(0.45)
    native_frame(handle).save(out / "spotify-modal.png")
    assert requests == [{}]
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
    with page.expect_response(lambda response: response.url.endswith("/api/login")):
        page.locator('[data-act="account"]').click()
    wait_editor(handle, False)
    assert requests == [{}, {}]
    press(0x1B)
    wait_editor(handle, True)



def verify_center(view):
    widget = view.locator(".music-widget")
    area = view.locator(".mw-viewport").bounding_box()
    box = widget.bounding_box()
    for pos, dimension in (("x", "width"), ("y", "height")):
        assert abs(box[pos] + box[dimension] / 2 - area[pos] - area[dimension] / 2) < 1, (area, box)
    assert widget.evaluate("e => getComputedStyle(e).transformOrigin.split(' ')[0]") == "0px"


def select_layout(page, label):
    page.get_by_role("radiogroup").get_by_text(label, exact=True).click()
    expect(page.get_by_role("radio", name=label, exact=True)).to_be_checked()


def verify_cover_geometry(page, obs):
    """Compare the editor and browser source in widget units, independent of scale."""
    def geometry(view):
        return view.locator(".music-widget").evaluate("""root => {
            const r = root.getBoundingClientRect();
            return ['.mw-cover', '.mw-info', '.mw-copy'].flatMap(selector => {
                const b = root.querySelector(selector).getBoundingClientRect();
                return [b.x - r.x, b.y - r.y, b.width, b.height].map(n => n / r.width);
            });
        }""")

    reference = geometry(page)
    original = obs.viewport_size
    width, height = map(int, page.locator(".copy-size").inner_text().removesuffix(" px").split(" × "))
    obs.emulate_media(reduced_motion="reduce")
    try:
        for w, h in [(width, height), (480, 120), (290, 88), (140, 56)]:
            obs.set_viewport_size({"width": w, "height": h})
            # ResizeObserver updates the design unit after layout.
            obs.evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))")
            verify_center(obs)
            actual = geometry(obs)
            assert all(abs(a - b) < 0.003 for a, b in zip(actual, reference)), (w, h, reference, actual)
    finally:
        obs.set_viewport_size(original)
        obs.emulate_media(reduced_motion="no-preference")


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
    for view in (page, obs):
        expect(view.locator(".mw-title strong")).to_have_css("color", "rgb(252, 251, 255)")
        expect(view.locator(".mw-artist span")).to_have_css("color", "rgba(252, 251, 255, 0.8)")
    expect(blur).to_be_enabled()
    blur.uncheck()
    expect(root.locator(".mw-image")).to_have_css("opacity", "0")
    blur.check()
    expect(root.locator(".mw-image")).to_have_css("opacity", "0.64")
    assert root.locator(".mw-image").evaluate("e => getComputedStyle(e).backgroundImage.includes('i.scdn.co')")
    assert "Spotify" not in root.inner_text()
    obs.evaluate("window.originalCover = document.querySelector('.mw-cover')")
    for label, style in [("Compact", "compact"), ("Affiche", "poster"), ("Superposé", "vinyl"), ("Décalé", "offset"), ("Classique", "classic")]:
        select_layout(page, label)
        expect(root).to_have_attribute("data-layout", style)
        obs.wait_for_timeout(650)
        assert obs.evaluate("window.originalCover === document.querySelector('.mw-cover')")
        if style == "compact":
            size = obs.viewport_size
            obs.set_viewport_size({"width": 240, "height": 64})
            expect(root.locator(".mw-title")).to_have_css("font-size", "16px")
            expect(root.locator(".mw-artist")).to_have_css("font-size", "12px")
            expect(root).to_have_css("width", "224px")
            verify_center(obs)
            obs.set_viewport_size({"width": 140, "height": 56})
            expect(root).to_have_css("width", "124px")
            panel = root.locator(".mw-info").bounding_box()
            for text in root.locator(".mw-line").all():
                box = text.bounding_box()
                assert panel["y"] <= box["y"] and box["y"] + box["height"] <= panel["y"] + panel["height"]
            obs.set_viewport_size(size)
            expect(root).to_have_css("width", "410px")
        for view in (page, obs):
            verify_center(view)
            widget = view.locator(".music-widget")
            meter = widget.locator(".mw-meter")
            assert meter.locator("i").count() == 7
            assert meter.bounding_box()["x"] >= widget.locator(".mw-copy").bounding_box()["x"] + widget.locator(".mw-copy").bounding_box()["width"]
            if style == "poster":
                cover, panel = widget.locator(".mw-cover"), widget.locator(".mw-info")
                expect(cover).to_have_css("border-bottom-left-radius", "0px")
                expect(panel).to_have_css("border-top-right-radius", "0px")
                assert abs(cover.bounding_box()["y"] + cover.bounding_box()["height"] - panel.bounding_box()["y"]) < 1
        root.screenshot(path=out / f"widget-{style}.png", omit_background=True)
        if style in ("poster", "vinyl", "offset"):
            verify_cover_geometry(page, obs)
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
        verify_center(view)
        view.evaluate("""() => {
            window.marquees = [...document.querySelectorAll('.music-widget .mw-line > *')].map(e => e.getAnimations()[0]);
            for (const animation of marquees) animation.currentTime = animation.effect.getTiming().duration * 1.48;
        }""")
    select_layout(page, "Compact")
    expect(root).to_have_attribute("data-layout", "compact")
    obs.wait_for_timeout(800)
    for view in (page, obs):
        assert view.evaluate("""() => [...document.querySelectorAll('.music-widget .mw-line > *')].every((e, i) => {
            const a = e.getAnimations()[0];
            return a === window.marquees[i] && a.currentTime / a.effect.getTiming().duration > 1.45;
        })"""), "An existing marquee restarted when its viewport changed"
    indicator = page.get_by_role("switch", name="Indicateur de lecture animé")
    indicator.uncheck()
    expect(root.locator(".mw-meter")).to_have_css("opacity", "0")
    indicator.check()
    expect(root.locator(".mw-meter")).to_have_css("opacity", "0.8")
    player.update(title="Reprise", artist="Artiste test")
    expect(obs.locator(".mw-artist")).to_have_attribute("data-scroll", "false", timeout=14000)

    select_layout(page, "CMD")
    expect(root.locator(".term-path").first).to_have_text(r"C:\Users\Camille", timeout=14000)
    expect(root.locator(".term-command")).to_have_text("echo Bonne écoute !")
    select_layout(page, "Ultra minimaliste")
    expect(root).to_have_attribute("data-cover", "Aucune")
    page.locator('rikai-color[data-key="minimalText"] .rk-color-trigger').click()
    page.get_by_role("button", name="Lavande").click()
    expect(root.locator(".mw-title strong")).to_have_css("color", "rgb(187, 173, 255)")
    page.get_by_role("button", name="Fermer le sélecteur").click()
    select_layout(page, "Discord")
    expect(root).to_have_attribute("data-layout", "discord")
    expect(root.locator(".guild-lights i")).to_have_count(3)
    obs.wait_for_timeout(650)
    art, panel = (root.locator(selector).bounding_box() for selector in (".mw-cover", ".activity-card"))
    assert abs(art["y"] - panel["y"]) < 1 and abs(art["height"] - panel["height"]) < 1
    root.screenshot(path=out / "widget-discord.png", omit_background=True)
    select_layout(page, "Compact")


def verify_widget_motions(page, obs, player):
    # Record the keyframes the two real renderers start, including short effects
    # that may finish between remote driver requests.
    for view in (page, obs):
        view.evaluate("""() => {
            window.motionTrace = [];
            const original = Element.prototype.animate;
            Element.prototype.animate = function(frames, options) {
                if (this.closest('.music-widget')) {
                    if (this.matches('.mw-info') && frames[0].clipPath)
                        motionTrace.push(frames.at(-1).clipPath.includes('100%') ? 'close' : 'open');
                    if (frames[0].translate) {
                        const row = this.closest('.mw-title') ? 'title' : 'artist';
                        motionTrace.push(row + (this.classList.contains('mw-departing') ? '-out' : '-in'));
                    }
                }
                return original.call(this, frames, options);
            };
        }""")
    page.get_by_role("tab", name="Animations").click()
    for key, label, expected in (
        ("enter", "Dépliage", "open"),
        ("exit", "Retour en pochette", "close"),
        ("change", "Relève verticale", "title-in"),
    ):
        page.locator(f'[data-choice="{key}"]').click()
        page.get_by_role("option", name=label, exact=True).click()
        expect(page.locator(f'[data-choice="{key}"]')).to_contain_text(label)
        assert expected in page.evaluate("window.motionTrace")
    expect(page.locator(".music-stage-note")).to_have_text("")
    assert obs.evaluate("window.motionTrace") == [], "Preview controls changed the OBS source"
    for view in (page, obs):
        view.evaluate("window.motionTrace.length = 0")
    player["title"] = "Nouveau titre du même artiste"
    for view in (obs, page):
        expect(view.locator(".mw-title strong")).to_have_text(player["title"], timeout=16000)
        assert view.evaluate("window.motionTrace") == ["title-out", "title-in"]
        expect(view.locator(".mw-departing")).to_have_count(0)
    player["playing"] = False
    for view in (obs, page):
        expect(view.locator(".music-widget")).to_have_css("opacity", "0", timeout=16000)
        assert "close" in view.evaluate("window.motionTrace")
    player["playing"] = True
    for view in (obs, page):
        expect(view.locator(".music-widget")).to_have_css("opacity", "1", timeout=16000)
        assert "open" in view.evaluate("window.motionTrace")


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
        for view in (page, obs):
            expect(view.locator(".music-widget .mw-meter i").first).to_have_css("animation-play-state", "paused")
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
        verify_widget_motions(page, obs, player)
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
                            "light": player is not None,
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
        desktop = ImageGrab.grab().convert("RGB")
        proc = subprocess.Popen([exe, "--module=spotify"], env=env)
        try:
            sample_startup(proc.pid, desktop, (233, 233, 235) if player is not None else (17, 17, 19), out)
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
