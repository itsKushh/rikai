"""Exercise the installed WebView2 child in the actual Rikai window on a Windows runner."""

import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen

from PIL import ImageGrab
from playwright.sync_api import sync_playwright, expect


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


def run(exe, out):
    out.mkdir(parents=True, exist_ok=True)
    ctypes.windll.user32.SetProcessDPIAware()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        folder = Path(tmp) / "Rikai"
        folder.mkdir()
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
                page = next(
                    p for c in browser.contexts for p in c.pages if "/edit/" in p.url
                )
                errors = []
                page.on("pageerror", lambda e: errors.append(str(e)))
                expect(page.locator("h1")).to_have_text("Musique en direct")
                expect(page.locator(".mw-copy strong")).to_have_text("Lisière")
                page.evaluate("document.fonts.ready")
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
                page.screenshot(path=out / "animations.png")
                handle = window_for(proc.pid)
                assert handle, "Native Rikai window missing"
                rect = wintypes.RECT()
                ctypes.windll.user32.GetWindowRect(handle, ctypes.byref(rect))
                ImageGrab.grab(
                    bbox=(rect.left, rect.top, rect.right, rect.bottom),
                    all_screens=True,
                ).save(out / "window.png")
                page.locator('[data-act="next"]').click()
                expect(page.locator(".mw-copy strong")).to_have_text("Clair de Terre")
                page.locator('[data-act="account"]').click()
                expect(page.locator("#music-dialog code")).to_have_text(
                    "http://127.0.0.1:43821/"
                )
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
    run(Path(sys.argv[1]), Path(sys.argv[2]))
