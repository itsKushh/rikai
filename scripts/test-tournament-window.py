"""Run a two-team tournament in the installed Rikai WebView2 and reopen its saved scores."""

import ctypes
from ctypes import wintypes
from io import BytesIO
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

from PIL import Image, ImageChops, ImageGrab, ImageStat
from playwright.sync_api import expect, sync_playwright


def capture_window(page, pid, path):
    user = ctypes.windll.user32
    handles = []
    callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def visit(hwnd, _):
        owner = wintypes.DWORD()
        user.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and user.IsWindowVisible(hwnd):
            handles.append(hwnd)
        return True

    user.EnumWindows(callback(visit), 0)
    user.FindWindowExW.argtypes = [wintypes.HWND, wintypes.HWND, wintypes.LPCWSTR, wintypes.LPCWSTR]
    user.FindWindowExW.restype = wintypes.HWND
    for hwnd in handles:
        child = user.FindWindowExW(hwnd, None, "WRY_WEBVIEW", None)
        if child and user.IsWindowVisible(child):
            break
    else:
        raise AssertionError("Installed tournament editor is hidden")
    origin, client, window = wintypes.POINT(), wintypes.RECT(), wintypes.RECT()
    user.ClientToScreen(child, ctypes.byref(origin))
    user.GetClientRect(child, ctypes.byref(client))
    user.GetWindowRect(hwnd, ctypes.byref(window))
    assert origin.y > window.top + 35, "Missing native header and breadcrumb"
    cell = page.locator(".tn-match").first
    for selector in (".tn-match-meta > :last-child", ".tn-duel-row b"):
        right_inset = cell.evaluate("""(card, selector) =>
            card.getBoundingClientRect().right -
            card.querySelector(selector).getBoundingClientRect().right
        """, selector)
        assert 12 <= right_inset <= 14, f"{selector} is {right_inset}px from the card edge"
    expected = Image.open(BytesIO(cell.screenshot())).convert("RGB")
    box = cell.bounding_box()
    scale = client.right / page.evaluate("innerWidth")
    dx, dy = origin.x - window.left, origin.y - window.top
    region = tuple(round(v) for v in (
        dx + box["x"] * scale, dy + box["y"] * scale,
        dx + (box["x"] + box["width"]) * scale, dy + (box["y"] + box["height"]) * scale,
    ))
    image = ImageGrab.grab(bbox=(window.left,window.top,window.right,window.bottom), all_screens=True).convert("RGB")
    image.save(path)
    delta = ImageStat.Stat(ImageChops.difference(image.crop(region).resize(expected.size), expected)).mean
    assert max(delta) < 14, f"Native bracket differs from its document by {delta}"

    return hwnd, child


def check_overlay(hwnd, child, shown, before=None, save=None):
    user = ctypes.windll.user32
    deadline = time.monotonic() + 8
    while bool(user.IsWindowVisible(child)) == shown:
        if time.monotonic() >= deadline:
            raise AssertionError("Native tournament overlay did not take or return focus")
        time.sleep(.04)
    if not shown:
        return
    time.sleep(.4)
    rect = wintypes.RECT()
    user.GetWindowRect(hwnd, ctypes.byref(rect))
    image = ImageGrab.grab(bbox=(rect.left,rect.top,rect.right,rect.bottom), all_screens=True).convert("RGB")
    image.save(save)
    for box in ((18,12,380,46),(16,54,350,78),(42,100,330,175)):
        plain = ImageStat.Stat(before.crop(box).convert("L")).stddev[0]
        dim = ImageStat.Stat(image.crop(box).convert("L")).stddev[0]
        assert dim < plain * .8, (box,plain,dim)


def press(key):
    user = ctypes.windll.user32
    user.keybd_event(key,0,0,0)
    user.keybd_event(key,0,2,0)


def run(exe, root, out, resume):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    endpoint = f"http://127.0.0.1:{port}"
    env = {**os.environ, "LOCALAPPDATA": str(root), "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS":
           f"--remote-debugging-port={port} --remote-debugging-address=127.0.0.1 --disable-gpu"}
    proc = subprocess.Popen([exe, "--module=tournament"], env=env)
    try:
        until = time.monotonic() + 55
        while time.monotonic() < until:
            if proc.poll() is not None:
                raise RuntimeError(f"Rikai exited with status {proc.returncode}")
            try:
                with urlopen(endpoint + "/json/list", timeout=1) as response:
                    if any("/tournament/index.html" in item.get("url","") for item in json.load(response)):
                        break
            except OSError:
                pass
            time.sleep(.25)
        else:
            raise RuntimeError("The installed tournament module did not open")
        with sync_playwright() as pw:
            browser = pw.chromium.connect_over_cdp(endpoint)
            until = time.monotonic() + 15
            while time.monotonic() < until:
                pages = [pg for ctx in browser.contexts for pg in ctx.pages if "/tournament/index.html" in pg.url]
                if pages:
                    break
                browser.contexts[0].pages[0].wait_for_timeout(100) if browser.contexts[0].pages else time.sleep(.1)
            page = pages[0]
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.set_default_timeout(10000)
            act = lambda name: page.locator('[data-act="tn:'+name+'"]').first.click()
            field = lambda name: page.locator('[data-tv="'+name+'"]').first
            submit = lambda: page.locator('#tn-form [type="submit"]').click()
            def option(key,value):
                page.locator('[data-choice="tn_'+key+'"]').click()
                page.locator('[data-pick="'+value+'"]').click()
            if resume:
                expect(page.locator("h1")).to_have_text("open de test")
                act("ranking")
                expect(page.locator("#tn-dialog-title")).to_have_text("Classement final")
                expect(page.locator(".tn-ranking").first).to_contain_text("Atlas")
                return
            expect(page.locator("h1")).to_have_text("Coupe Horizon")
            page.evaluate("document.fonts.ready")
            page.wait_for_timeout(450)
            hwnd, child = capture_window(page,proc.pid,out/"tournoi.png")
            before = Image.open(out/"tournoi.png").convert("RGB")
            assert page.locator('.tn-actions > :last-child').get_attribute('data-act') == 'tn:new'
            expect(page.locator('[data-choice="tn_lane"]')).to_contain_text("Upper bracket")
            assert page.locator('[data-act="tn:new"]').bounding_box()["height"] == 28
            act("voice")
            check_overlay(hwnd,child,True,before,out/"tournoi-voix.png")
            press(0x1B)
            check_overlay(hwnd,child,False)
            act("new")
            check_overlay(hwnd,child,True,before,out/"tournoi-creation.png")
            for ch in "open de test":
                press(ord(ch.upper()))
                time.sleep(.025)
            press(0x0D)
            check_overlay(hwnd,child,False)
            field("count").fill("2")
            field("count").blur()
            option("size","1")
            option("format","double")
            option("bo","1")
            page.get_by_role("tab",name="Équipes",exact=True).click()
            for i,name in enumerate(["Atlas","Orbite"]):
                act(f"team:{i}")
                field("name").fill(name)
                field("player0").fill("Joueur "+str(i))
                page.locator('[data-tt="confirmed"]').check()
                submit()
            act("start"); submit()
            def win(match,a,b):
                act("match:"+match)
                field("score0").fill(str(a))
                field("score1").fill(str(b))
                submit()
            win("U1-1",1,0)
            option("lane","Grande finale")
            win("GF",0,1)
            win("RESET",1,0)
            act("ranking")
            expect(page.locator(".tn-ranking").first).to_contain_text("Atlas")
            page.locator("#tour-dialog .sheethead button").click()
            # Exercise the actual browser downloads emitted by the installed app.
            for ext in ("json","csv","pdf"):
                act("exports")
                with page.expect_download() as downloaded:
                    act("download:"+ext)
                target = root/("export."+ext)
                downloaded.value.save_as(target)
                if ext=="json":
                    assert json.loads(target.read_text(encoding="utf-8"))["tournament"]["scores"]["RESET"]==[1,0]
                elif ext=="csv":
                    assert "RESET" in target.read_text(encoding="utf-8-sig")
                else:
                    assert target.read_bytes().startswith(b"%PDF-")
            assert not errors, errors
    finally:
        # A normal close lets WebView2 flush the profile before the second launch.
        subprocess.run(["taskkill","/PID",str(proc.pid)],capture_output=True,check=False)
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.terminate();proc.wait(timeout=5)


if __name__=="__main__":
    ctypes.windll.user32.SetProcessDPIAware()
    exe, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp:
        root=Path(temp);profile=root/"Rikai";profile.mkdir()
        with sqlite3.connect(profile/"reunions.sqlite3") as db:
            for migration in sorted(Path("migrations").glob("*.sql")):
                db.executescript(migration.read_text(encoding="utf-8"))
            db.execute("INSERT OR REPLACE INTO preference(key,value) VALUES('settings',?)",
                       (json.dumps({"locale":"fr","updates_auto":False,"hardware_rendering":False}),))
        for resume in (False,True):
            run(exe,root,out,resume)
    print("Installed editor, bracket reset, exports and restart verified.")
