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


def window_handles(pid):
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
    return hwnd, child


def capture_window(page, pid, path):
    user = ctypes.windll.user32
    hwnd, child = window_handles(pid)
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
    if not shown or save is None:
        return
    # Give the software renderer time to paint the settled native surface.
    time.sleep(1.3)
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
            def form_action(op,key="",value="",fields=None):
                form=page.locator("#tour-dialog")
                ident=form.get_attribute("data-form-id")
                assert ident and page.evaluate("window.rikaiNativeForms")
                page.evaluate("args=>TourUI.nativeFormAction(...args)",[int(ident),op,key,value,fields or {}])
            def submit(fields=None):
                check_overlay(hwnd,child,True)
                form_action("submit",fields=fields)
                expect(page.locator("#tour-dialog[data-form-id]")).to_have_count(0)
                check_overlay(hwnd,child,False)

            def option(key,value):
                page.locator('[data-choice="tn_'+key+'"]').click()
                page.locator('[data-pick="'+value+'"]').click()
            expect(page.locator("h1")).to_have_text("Tournois")
            page.wait_for_timeout(450)
            if not resume:
                page.screenshot(path=str(out/"tournoi-liste.png"))
            chosen="open de test" if resume else "Coupe Horizon"
            entry=page.locator(".tn-catalog .tn-listrow").filter(has_text=chosen)
            expect(entry.locator(".tn-badge")).to_have_text("Terminé" if resume else "Préparation")
            entry.click()
            if resume:
                expect(page.locator("h1")).to_have_text("open de test")
                hwnd, child = window_handles(proc.pid)
                act("ranking")
                expect(page.locator("#tn-dialog-title")).to_have_text("Classement final")
                assert "Atlas" in page.locator(".tn-ranking").first.text_content()
                form_action("close")
                check_overlay(hwnd,child,False)
                act("delete")
                expect(page.locator("#tour-dialog .modalbody")).to_contain_text("open de test")
                check_overlay(hwnd,child,True)
                press(0x1B)
                check_overlay(hwnd,child,False)
                expect(page.locator("h1")).to_have_text("open de test")
                act("delete"); submit()
                expect(page.locator("h1")).to_have_text("Tournois")
                expect(page.locator(".tn-catalog .tn-listrow")).to_have_count(1)
                page.locator(".tn-catalog .tn-listrow").click()
                act("delete"); submit()
                expect(page.locator(".tn-catalog")).to_contain_text("Aucun tournoi.")
                page.reload()
                expect(page.locator(".tn-catalog")).to_contain_text("Aucun tournoi.")
                # Keep the microphone session across a spoken catalog selection,
                # then verify the next edit affects only the opened tournament.
                page.evaluate("TourUI.createTournament('Coupe Atlas'); TourUI.createTournament('Coupe Nord'); TourUI.showLibrary()")
                act("voice")
                expect(page.locator("#voice-dock")).to_be_visible()
                session_id = page.evaluate("VoiceDock.session")
                page.evaluate("TourUI.applyVoice(VoiceDock.session,1,{openTournament:'Coupe Atlas',navigate:'Planning',focus:'breaks'})")
                expect(page.locator("h1")).to_have_text("Coupe Atlas")
                expect(page.get_by_role("tab",name="Planning",exact=True)).to_have_attribute("aria-selected","true")
                expect(page.locator('.tn-voice-changed [data-act="tn:break:new"]')).to_be_visible()
                page.evaluate("TourUI.applyVoice(VoiceDock.session,2,{settings:{minutes:19}})")
                expect(page.locator('[data-tv="minutes"]')).to_have_value("19")
                assert page.evaluate("JSON.parse(localStorage['rikai.tournaments.v1']).items.find(t=>t.name==='Coupe Nord').minutes") != 19
                page.evaluate("TourUI.applyVoice(VoiceDock.session,3,{navigate:'Tournois'})")
                expect(page.locator(".tn-catalog .tn-listrow")).to_have_count(2)
                page.evaluate("TourUI.applyVoice(VoiceDock.session,4,{openTournament:'Coupe Nord'})")
                expect(page.locator("h1")).to_have_text("Coupe Nord")
                assert page.evaluate("VoiceDock.session") == session_id
                assert not errors, errors
                return
            expect(page.locator("h1")).to_have_text("Coupe Horizon")
            page.evaluate("document.fonts.ready")
            page.wait_for_timeout(450)
            hwnd, child = capture_window(page,proc.pid,out/"tournoi.png")
            before = Image.open(out/"tournoi.png").convert("RGB")
            assert page.locator('.tn-actions > :last-child').get_attribute('data-act') == 'tn:new'
            expect(page.locator('[data-choice="tn_lane"]')).to_contain_text("Upper bracket")
            assert page.locator('[data-act="tn:new"]').bounding_box()["height"] == 28
            for tab,op in [("Récompenses","award:new"),("Planning","break:new"),("Planning","day:new"),("Équipes","team:0"),("Tableau","match:U1-1")]:
                page.get_by_role("tab",name=tab,exact=True).click()
                act(op)
                check_overlay(hwnd,child,True,before,out/("tournoi-"+op.split(":")[0]+".png"))
                # Escape closes the actual native form, using the settings transition.
                press(0x1B)
                check_overlay(hwnd,child,False)
                expect(page.locator("#tour-dialog[data-form-id]")).to_have_count(0)
            act("voice")
            dock = page.locator("#voice-dock")
            expect(dock).to_be_visible()
            # This clean installation has no models. The actual native reply opens
            # inline guidance, leaving the editor HWND and its controls available.
            expect(dock.get_by_role("button", name="Configurer les modèles")).to_be_visible()
            assert ctypes.windll.user32.IsWindowVisible(child)
            page.get_by_role("tab",name="Planning",exact=True).click()
            expect(page.locator('[data-act="tn:day:new"]')).to_be_visible()
            act("day:new")
            check_overlay(hwnd,child,True)
            press(0x1B)
            check_overlay(hwnd,child,False)
            expect(dock).to_be_visible()
            page.evaluate("TourUI.applyVoice(VoiceDock.session,1,{settings:{minutes:12}})")
            expect(page.get_by_role("tab", name="Format", exact=True)).to_have_attribute("aria-selected", "true")
            expect(page.locator('[data-tv="minutes"]')).to_have_value("12")
            for seq, tab in enumerate(["Équipes", "Récompenses", "Planning"], 2):
                page.evaluate("([seq,tab]) => TourUI.applyVoice(VoiceDock.session,seq,{navigate:tab})", [seq,tab])
                expect(page.get_by_role("tab", name=tab, exact=True)).to_have_attribute("aria-selected", "true")
            expect(page.get_by_text("Match nº 1 ·", exact=False).first).to_be_visible()
            page.evaluate("TourUI.applyVoice(VoiceDock.session,5,{breaks:[{number:1,remove:true}]})")
            expect(page.locator('[data-act="tn:break:0"]')).to_have_count(0)
            page.evaluate("TourUI.applyVoice(VoiceDock.session,6,{series:[{stage:'quarter',bo:5}]})")
            expect(page.get_by_role("tab", name="Tableau", exact=True)).to_have_attribute("aria-selected", "true")
            expect(page.locator('.tn-voice-changed[data-act^="tn:match:"]')).to_be_visible()
            assert page.evaluate("JSON.parse(localStorage.getItem('rikai.tournaments.v1')).items.find(t=>t.name==='Coupe Horizon').minutes") == 12
            # Supply repeatable level samples on the same display path as the mic;
            # hosted runners have no physical microphone.
            page.evaluate("VoiceDock.receive(VoiceDock.session,'ready',null)")
            page.wait_for_timeout(300)
            idle_width = dock.locator(".tn-voice-pill").bounding_box()["width"]
            page.evaluate("VoiceDock.receive(VoiceDock.session,'level',72)")
            page.wait_for_timeout(270)
            assert dock.locator(".tn-voice-pill").bounding_box()["width"] > idle_width + 30
            page.evaluate("VoiceDock.receive(VoiceDock.session,'feedback','Coupe Horizon · Top 1 · 50 %')")
            page.evaluate("VoiceDock.receive(VoiceDock.session,'level',0)")
            page.wait_for_timeout(500)
            assert abs(dock.locator(".tn-voice-pill").bounding_box()["width"] - idle_width) < 2
            expect(dock.get_by_role("log")).to_contain_text("Top 1")
            rect = wintypes.RECT()
            ctypes.windll.user32.GetWindowRect(hwnd,ctypes.byref(rect))
            ImageGrab.grab(bbox=(rect.left,rect.top,rect.right,rect.bottom), all_screens=True).save(out/"tournoi-voix.png")
            dock.locator('[data-dock="stop"]').click()
            expect(dock).to_be_hidden()
            page.get_by_role("tab",name="Tableau",exact=True).click()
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
                fields={"name":name,"player0":"Joueur "+str(i)}
                form_action("toggle","confirmed",fields=fields)
                submit(fields)
            act("start"); submit()
            def win(match,a,b):
                act("match:"+match)
                submit({"score0":str(a),"score1":str(b)})
            win("U1-1",1,0)
            option("lane","Grande finale")
            win("GF",0,1)
            win("RESET",1,0)
            act("ranking")
            assert "Atlas" in page.locator(".tn-ranking").first.text_content()
            form_action("close")
            check_overlay(hwnd,child,False)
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
