"""Headless browser integration test for the shared Spotify editor and OBS renderer.

Run with the worker's dependencies, Playwright and Chromium (CHROMIUM_PATH).
No Spotify login or external network access is required.
"""

import os
import sys
import tempfile
import threading
import time
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import requests

from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ai-worker"))
from music_service import Music, Server
from music_studio import track_qr


def wait_until(page, expression):
    deadline = time.monotonic() + 6
    while not page.evaluate(expression):
        assert time.monotonic() < deadline, expression
        page.wait_for_timeout(30)


def verify_materials(editor):
    # Exercise a separate renderer so settings from the editor aren't persisted.
    editor.evaluate("""() => {
      const area = document.createElement("div");
      area.className = "mw-viewport";
      area.style.cssText = "position:fixed;inset:0";
      document.body.append(area);
      const root = area.appendChild(document.createElement("div"));
      root.className = "music-widget";
      window.materialTest = {root, render(layout, options={}, play="playing", event="") {
        widgetView(root, {cfg:{...cfg,layout, ...options},visible:true,play,
          track:{title:"Title",artist:"Artist",art:"/asset/cover1.jpg"}},event);
      }};
    }""")
    # Apply extreme framing and filters to the background while reusing
    # exactly the same artwork/video in the foreground.
    editor.evaluate("""() => {
      const {render, root} = materialTest;
      materialTest.draw = (cover, background) => render("Compact", {
        cover, background, artZoom:230, artX:0, artY:80, artOpacity:0, artBlur:10,
        filmZoom:250, filmX:90, filmY:20, filmOpacity:25, filmBlur:8,
      });
      materialTest.css = (selector) => {
        const s = getComputedStyle(root.querySelector(selector));
        return [s.scale, s.filter, s.objectPosition, s.opacity];
      };
      materialTest.draw("Pochette","Pochette");
    }""")
    normal = ["none", "none", "50% 50%", "1"]
    assert editor.evaluate('materialTest.css(".mw-label img")') == normal
    assert editor.evaluate('materialTest.css(".mw-image")[0]') == "2.3"
    assert editor.evaluate('getComputedStyle(materialTest.root.querySelector(".mw-image")).backgroundSize') == "cover"
    editor.evaluate('materialTest.draw("Vinyle","Pochette")')
    wait_until(editor, 'materialTest.css(".mw-turn")[3] === "1"')
    assert editor.evaluate('materialTest.css(".mw-turn")') == normal
    editor.evaluate('materialTest.draw("Canvas","Canvas")')
    wait_until(editor, 'materialTest.css(".mw-label video")[3] === "1"')
    wait_until(editor, 'materialTest.css(".mw-back video")[3] === "0.25"')
    assert editor.evaluate('materialTest.css(".mw-label video")') == normal
    assert editor.evaluate('materialTest.css(".mw-back video")')[:3] == ["2.5", "blur(8px)", "90% 20%"]
    editor.evaluate('materialTest.draw("Pochette","Canvas")')
    wait_until(editor, 'materialTest.css(".mw-back video")[3] === "0.25"')
    wait_until(editor, 'materialTest.css(".mw-label img")[3] === "1"')
    assert editor.evaluate('materialTest.css(".mw-label img")') == normal
    editor.evaluate("""() => materialTest.render("Dynamic Island", {islandDelay:2})""")
    wait_until(editor, 'materialTest.root.dataset.rest === "true"')
    wait_until(editor, "materialTest.root.clientWidth === 142")
    assert editor.evaluate("""() => {
      const {render, root} = materialTest;
      render("Dynamic Island", {islandDelay:2});
      const retained = root.dataset.rest;
      render("Dynamic Island", {islandDelay:2}, "paused");
      render("Dynamic Island", {islandDelay:2});
      return [retained, root.dataset.rest, widgetInstances.get(root).sceneEffects.length];
    }""") == ["true", "false", 1]
    result = editor.evaluate("""() => {
      const {render, root} = materialTest;
      render("Cinématique");
      const titles = getComputedStyle(root.querySelector(".mw-title")).textTransform;
      const push = getComputedStyle(root.querySelector(".mw-image")).animationName;
      const sleeve = root.dataset.cover;
      const reflection = () => getComputedStyle(root.querySelector(".mw-cover"),"::before");
      const cds = ["CD illustré","CD miroir"].map(cover=>{
        const cfg = {cover, direction:"Antihoraire", spin:true};
        render("Décalé",cfg);
        const info = [getComputedStyle(root.querySelector(".mw-label")).display !== "none",
          reflection().animationDirection,reflection().animationPlayState];
        render("Décalé",cfg,"paused");
        return [...info,reflection().animationPlayState];
      });
      const grain = [0,100].map(radioGrain=>{
        render("Radio FM",{radioGrain});
        return root.dataset.grain;
      });
      const glass = ["Liquid Glass","Spotify Glass"].map(layout=>{
        render(layout);
        const lens=root.querySelector(".mw-lens");
        const ok = lens ? lens.getContext("webgl").getError() === 0 :
          !document.createElement("canvas").getContext("webgl");
        render(layout,{economy:true});
        return ok && !root.querySelector(".mw-lens");
      });
      widgetDispose(root);
      root.parentElement.remove();
      delete window.materialTest;
      return {titles, push, sleeve, cds, grain, glass, count:Object.keys(widgetLayouts).length};
    }""")
    assert result == dict(
        titles="uppercase",
        push="camera-push",
        sleeve="Aucune",
        count=18,
        cds=[[True, "reverse", "running", "paused"], [False, "reverse", "running", "paused"]],
        grain=["false", "true"],
        glass=[True, True],
    ), result


def verify_layers(editor):
    # Use a second tree so that the live demo and the persisted profile stay untouched.
    result = editor.evaluate("""async () => {
      const area = document.createElement("div");
      area.className = "mw-viewport";
      area.style.cssText="position:fixed;left:0;top:0;width:500px;height:176px";
      document.body.append(area);
      const root=area.appendChild(document.createElement("div"));
      root.className="music-widget";
      const track={title:"Encore",artist:"Artist",art:"/asset/cover1.jpg"};
      const song={title:"After",artist:"Name",art:"/asset/cover2.jpg"};
      const draw=(options={},extra={},event="")=>widgetView(root,{
        cfg:{...cfg,layout:"Classique",advanced:true,queueStyle:"Pilule",queueExit:"Échelle",
             motion:{"exit.queue@Échelle":{duration:940}},...options},
        play:"playing",visible:true,track,elapsed:45,total:180,...extra},event);
      draw({}, {next:song,instant:true});
      const view=widgetInstances.get(root);
      const card=view.slots.card;
      draw();
      card.effect.pause();
      card.effect.currentTime=470;
      const during=[card.el.hidden,card.el.querySelector("strong").textContent,
        card.effect.effect.getTiming().duration,Number(getComputedStyle(card.el).opacity)];
      draw({}, {history:track});
      const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      await nextFrame();
      const interrupted=card.el.querySelector("strong").textContent;
      draw();
      card.effect.finish();
      await nextFrame();await nextFrame();
      const closed=card.el.hidden;
      draw({progress:true,progressStyle:"Contour du widget"},{play:"paused",instant:true});
      const offset=parseFloat(getComputedStyle(root.querySelector("rect:last-child")).strokeDashoffset);
      draw({progress:true,progressStyle:"Verticale"},{play:"paused",instant:true});
      const scale=new DOMMatrix(getComputedStyle(root.querySelector(".mw-progress i")).transform).d;
      const problems=[];
      for (const phase of ["in","out","change"]) {
        for (const style of studioMotions) {
          draw({enter:style,exit:style,change:style},{visible:phase!=="out",track:{...track,title:style}},phase);
          if(!view.effects.size)problems.push([phase,style]);
        }
      }
      widgetDispose(root);area.remove();
      return {during,interrupted,closed,offset,scale,problems};
    }""")
    assert result["during"][:3] == [False, "After", 940] and 0 < result["during"][3] < 1, result
    assert result["interrupted"] == "Encore" and result["closed"], result
    assert result["offset"] == 0.75 and result["scale"] == 0.25, result
    assert not result["problems"], result


def exercise(browser, music, server):
    origin = "http://" + server.host
    errors = []
    editor = browser.new_page(viewport={"width": 1120, "height": 720})
    obs = browser.new_page(viewport={"width": 480, "height": 144})
    for page in [editor, obs]:
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.set_default_timeout(4000)
    editor.goto(origin + "/edit/" + music.edit_key)
    expect(editor.locator("#source-status")).to_contain_text("Source non détectée")
    # Off-screen CEF can report a hidden document even in a visible scene.
    obs.add_init_script("""window.obsstudio = {};
        Object.defineProperty(document, 'hidden', {get: () => true});""")
    obs.goto(origin + "/obs/" + music.read_key + "/")
    expect(editor.locator("#source-status")).to_contain_text("Source connectée")
    expect(editor.locator(".mw-title strong")).to_have_text("Lisière")
    expect(obs.locator(".music-widget")).to_have_css("opacity", "0")

    def tab(name):
        editor.locator(f'[data-tab="{name}"]').click()

    def action(name):
        editor.locator(f'[data-act="studio-{name}"]').click()

    def check(key):
        editor.locator(f'[data-check="{key}"]').check()

    def choose(key, value):
        editor.locator(f'[data-choice="{key}"]').click()
        editor.locator(f'[data-value="{value}"]').click()

    def number(key, value):
        box = editor.locator(f'[data-number="{key}"]')
        box.fill(str(value))
        box.press("Enter")
        box.blur()

    verify_materials(editor)
    verify_layers(editor)
    tab("Profils")
    action("create")
    expect(editor.locator("#studio-form")).to_be_visible()
    editor.keyboard.press("Escape")
    expect(editor.locator("#music-dialog")).not_to_be_visible()
    expect(editor.locator('[data-act="studio-create"]')).to_be_focused()
    action("duplicate")
    editor.locator("#studio-form input").fill("Deuxième scène")
    editor.locator("#studio-form input").press("Enter")
    expect(editor.locator(".profile-link")).to_contain_text("Deuxième scène")
    second = browser.new_page()
    second.on("pageerror", lambda e: errors.append(str(e)))
    expect(editor.locator("#source-status")).to_contain_text("Source non détectée")
    second.goto(origin + editor.evaluate("frame.source"))
    expect(editor.locator("#source-status")).to_contain_text("Source connectée")
    action("apply8")
    expect(editor.locator(".music-widget")).to_have_attribute("data-layout", "glass")
    music.status("", True)

    def advance(i, offset=None):
        music.set_play(
            "playing",
            "spotify:track:" + str(i) * 22,
            dict(
                title=f"Track {i}",
                artist="Artist",
                art=f"/asset/cover{i % 3}.jpg",
                spotify=True,
                tint="#544647",
                _canvas=("Artist", "", 180000, None),
            ),
            i if offset is None else offset,
        )

    advance(1)
    expect(obs.locator(".mw-title strong")).to_have_text("Track 1")
    expect(obs.locator(".music-widget")).to_have_attribute("data-layout", "classic")
    expect(second.locator(".music-widget")).to_have_attribute("data-layout", "glass")
    for visible in (False, True):
        obs.evaluate(
            """visible => window.dispatchEvent(new CustomEvent('obsSourceVisibleChanged',
                        {detail:{visible}}))""",
            visible,
        )
        expect(obs.locator(".music-widget")).to_have_css("opacity", "1" if visible else "0")
    tab("Animations")
    check("advanced")
    choose("_part", "Artiste")
    original = music.settings["change"]
    choose("_part", "Historique")
    choose("_phase", "Sortie")
    choose("_style", "Échelle")
    choose("_easing", "Bézier")
    editor.locator("[data-knot]").click()
    handle = editor.locator('[data-point="mid"]')
    handle.scroll_into_view_if_needed()
    box = handle.bounding_box()
    editor.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    editor.mouse.down()
    editor.mouse.move(box["x"] + 55, box["y"] + 32, steps=6)
    editor.mouse.up()
    assert editor.evaluate(
        "motionValues().mx>30 && motionValues().my<79 && motionEasing(motionValues()).startsWith('linear(')"
    )
    before = editor.evaluate("motionValues().mx")
    handle.press("ArrowRight")
    assert editor.evaluate("motionValues().mx") == before + 1
    action("replayMotion")
    wait_until(
        editor, "widgetInstances.get(document.querySelector('.music-widget')).slots.card.part==='history'"
    )
    choose("_part", "Artiste")
    choose("_phase", "Changement de morceau")
    number("_duration", 750)
    choose("_easing", "Bézier")
    number("_y1", -15)
    for effect in editor.evaluate("studioMotions"):
        choose("change", effect)
        editor.wait_for_timeout(40)
    wait_until(editor, "!saving && !patches.size")
    assert music.settings["motion"]["exit.history@Échelle"]["mx"] == before + 1
    assert music.settings["motion"]["change.artist@" + original]["y1"] == -15
    assert music.settings["motion"]["change.artist@" + original]["duration"] == 750
    choose("change", "Échelle")
    assert editor.evaluate("Object.keys(motionValues()).length") == 0
    choose("change", original)
    assert editor.evaluate("motionValues().y1") == -15
    for i in [3, 5, 6, 8, 9]:
        advance(i)
        editor.wait_for_timeout(60)
    expect(second.locator(".mw-title strong")).to_have_text("Track 9")
    wait_until(second, "widgetInstances.get(document.querySelector('.music-widget')).effects.size === 0")
    assert second.locator(".mw-departing").count() == 0
    tab("Diffusion")

    def expand(part):
        head = editor.locator(f'[data-expand="{part}"]')
        head.click()
        expect(head).to_have_attribute("aria-expanded", "true")
        editor.wait_for_timeout(360)

    expect(editor.locator(".broadcast-body[inert]")).to_have_count(5)
    expect(editor.locator(".mw-brand svg path")).to_have_count(1)
    check("progress")
    expand("progress")
    choose("timeLabel", "Les deux")
    check("qr")
    expand("qr")
    number("qrFor", 60)
    check("history")
    expand("history")
    check("queue")
    expand("queue")
    choose("queueStyle", "Intégré")
    choose("queuePlace", "Droite")
    choose("queueEnter", "Depuis le widget")
    number("queueOpacity", 64)
    expect(editor.locator(".mw-suggestion")).to_have_attribute("data-side", "Droite")
    expect(editor.locator(".mw-suggestion")).to_have_css("--banner-alpha", "0.64")
    choose("queuePlace", "En dessous")
    editor.locator('[data-expand="queue"]').click()
    expect(editor.locator("#broadcast-queue")).to_have_attribute("inert", "")
    expand("queue")
    expect(editor.locator('[data-number="queueOpacity"]')).to_have_value("64")
    expect(second.locator(".mw-qr img")).to_be_visible()
    expect(second.locator(".mw-progress b")).to_contain_text("/")
    second.wait_for_timeout(600)
    if os.environ.get("TEST_QR"):
        second.locator(".mw-qr img").screenshot(path=os.environ["TEST_QR"])
    # Close all samples and exercise the real HTTP source of the selected
    # profile. Only confirmed data can appear on that page.
    wait_until(editor, "!saving && !patches.size")
    for head in reversed(editor.locator('[data-expand][aria-expanded="true"]').all()):
        head.click()
    music.change(dict(queueFor=10, onlyChange=True, showFor=4))
    advance(7, 66)
    expect(second.locator('.mw-suggestion[data-part="history"] strong')).to_have_text("Track 9")
    expect(editor.locator('[data-status="history"]')).to_have_text("3 / 3")
    advance(7, 171)
    token = music.update_queue(music.identity)
    music.update_queue(music.identity, token, None, "scope")
    expect(editor.locator('[data-status="queue"]')).to_have_text("Autorisation manquante")
    expect(second.locator(".music-widget")).to_have_css("opacity", "0")
    expand("queue")
    authorize = editor.locator('[data-act="studio-authorize"]')
    expect(authorize).to_have_text("Autoriser avec Spotify")
    with patch("music_service.webbrowser.open", return_value=True) as launch:
        def request_access():
            authorize.click()
            expect(authorize).to_be_disabled()
            expect(authorize).to_have_text("Autorisation en cours…")
            query = parse_qs(urlsplit(launch.call_args.args[0]).query)
            assert "user-read-playback-state" in query["scope"][0].split()
            return query["state"][0]

        state = request_access()
        requests.get(origin, params=dict(state=state, error="access_denied"), timeout=3).raise_for_status()
        expect(authorize).to_have_text("Échec de l’autorisation · Réessayer")
        expect(authorize).to_be_enabled()
        state = request_access()
        with patch.object(music.spotify.http, "post") as token_request, patch.object(music.spotify, "vault"):
            token_request.return_value.__enter__.return_value.json.return_value = dict(
                access_token="test", refresh_token="test", expires_in=3600, scope="user-read-playback-state",
            )
            requests.get(origin, params=dict(state=state, code="test"), timeout=3).raise_for_status()
        expect(authorize).to_have_text("Accès autorisé")
        expect(authorize).to_be_disabled()
        assert launch.call_count == 2
    editor.locator('[data-expand="queue"]').click()
    advance(7, 171)
    token = music.update_queue(music.identity)
    music.update_queue(music.identity, token, dict(title="Next", artist="Artist", art=""), "ready")
    expect(editor.locator('[data-status="queue"]')).to_have_text("Prochain titre confirmé")
    expect(second.locator(".music-widget")).to_have_css("opacity", "1")
    expect(second.locator('.mw-suggestion[data-part="queue"] strong')).to_have_text("Next")
    expect(obs.locator(".mw-suggestion")).not_to_be_visible()
    music.change(dict(onlyChange=False))
    advance(9)
    expect(second.locator(".mw-suggestion")).not_to_be_visible()
    for part in ("history", "queue", "qr"):
        expand(part)
    for kind in ("history", "queue", "qr"):
        action(kind)
        expect(editor.locator(".mw-qr" if kind == "qr" else ".mw-suggestion")).to_be_visible()
    tab("Placement")
    wait_until(editor, "!testing")
    expect(editor.locator('[data-choice="_target"]')).to_have_text("Widget entier")
    action("anchor")
    rect = editor.locator(".music-widget").bounding_box()
    editor.mouse.click(rect["x"] + rect["width"] / 2, rect["y"] + 1)
    wait_until(editor, "!saving && !patches.size")
    widget = music.settings["positions"]["Spotify Glass"]["widget"]
    assert widget == {"anchorX": 50, "anchorY": 0}, widget
    action("anchor")
    editor.keyboard.press("Escape")
    assert not editor.evaluate("!!picking")
    # Dragging the cover with the default selection moves the entire group.
    cover = editor.locator(".mw-cover").bounding_box()
    editor.mouse.move(cover["x"] + 12, cover["y"] + 24)
    editor.mouse.down()
    editor.mouse.move(cover["x"] + 28, cover["y"] + 24, steps=4)
    editor.mouse.up()
    wait_until(editor, "!saving && !patches.size")
    pos = music.settings["positions"]["Spotify Glass"]
    assert abs(pos["widget"]["x"] - 16) <= 1 and "cover" not in pos, pos
    number("_x", 0)
    choose("_target", "Pochette")
    number("_x", 12)
    box = editor.locator(".mw-cover").bounding_box()
    scene = editor.locator(".music-widget").bounding_box()
    grid_origin = round(scene["x"] + scene["width"] / 2 - box["x"] - box["width"] / 2 + 12)
    editor.mouse.move(box["x"] + 15, box["y"] + 15)
    editor.mouse.down()
    editor.mouse.move(box["x"] + 48, box["y"] + 15, steps=4)
    editor.mouse.up()
    wait_until(editor, "!saving && !patches.size")
    placed = music.settings["positions"]["Spotify Glass"]["cover"]
    assert abs(placed["x"] - 45) <= 4 and (placed["x"] - grid_origin) % 8 == 0, placed
    action("undo")
    wait_until(editor, "!saving && !patches.size")
    assert music.settings["positions"]["Spotify Glass"]["cover"]["x"] == 12
    action("redo")
    tab("Raccourcis")
    action("bind-title")
    editor.keyboard.press("Control+Shift+K")
    expect(editor.locator('[data-act="studio-bind-title"]')).to_have_text("Ctrl+Shift+K")
    tab("Profils")
    action("select0")
    expect(editor.locator(".music-widget")).to_have_attribute("data-layout", "classic")
    for width, height, light, lang in [
        (640, 440, True, "fr"),
        (800, 600, False, "en"),
        (1120, 740, True, "es"),
        (1120, 740, False, "fr"),
    ]:
        editor.evaluate("([light,locale])=>window.musicAppearance(light,locale)", [light, lang])
        editor.set_viewport_size({"width": width, "height": height})
        for name in editor.evaluate("Object.keys(tabIcons)"):
            tab(name)
            assert editor.evaluate("document.documentElement.scrollWidth <= innerWidth"), (width, name)
            assert editor.evaluate("""()=>[...document.querySelectorAll('.btn,.square,.choice')].every(
                el=>!el.offsetWidth || el.offsetHeight<=28)"""), (width, name)
    advance(8)
    expect(obs.locator(".mw-title strong")).to_have_text("Track 8")
    # Verify all 18 compositions, both proportional scaling and oversize sources.
    for width, height in [(250, 96), (960, 600)]:
        obs.set_viewport_size({"width": width, "height": height})
        obs.emulate_media(reduced_motion="reduce")
        # Wait for the viewport's ResizeObserver before checking the new design unit.
        wait_until(
            obs,
            """parseFloat(document.querySelector('.music-widget').style.getPropertyValue('--source-height'))
                         === document.querySelector('.mw-viewport').clientHeight""",
        )
        failures = obs.evaluate(
            """qr => {
          const root=document.querySelector('.music-widget');
          const invalid=[];
          for (const layout of Object.keys(widgetLayouts)) {
            const cfg={layout,duration:350,dynamic:true,progress:true,indicator:true};
            widgetView(root,{cfg,track:{title:"Title",artist:"Artist"},play:"playing",visible:true,total:200,elapsed:12});
            const b=root.getBoundingClientRect();
            const r=root.querySelector('.mw-title').getBoundingClientRect();
            if (!(b.width>0 && b.height>0 && r.width>0 && r.height>0 && b.left>=0 && b.right<=innerWidth &&
                  b.top>=0 && b.bottom<=innerHeight)) invalid.push([layout,b.toJSON()]);
            const sample={title:"Next",artist:"Musician",art:"/asset/cover1.jpg"};
            for (const [queuePlace,axis,anchor] of [["Gauche","x",100],["Droite","x",0],
                   ["En dessous","y",0],["Au-dessus","y",100]]) {
              const draw=next=>widgetView(root,{cfg:{...cfg,economy:true,queue:true,queuePlace,queueStyle:"Intégré",
                  positions:{widget:{anchorX:anchor,anchorY:anchor}}},track:sample,next,instant:true,play:"playing",visible:true});
              draw(null);
              const still=root.getBoundingClientRect()[axis];
              draw(sample);
              const banner=root.querySelector(".mw-suggestion");
              const q=banner.getBoundingClientRect();
              const player=root.getBoundingClientRect();
              if(Math.abs(player[axis]-still)>1 || !q.width || !q.height ||
                 q.left<0 || q.right>innerWidth || q.top<0 || q.bottom>innerHeight)
                 invalid.push([layout,queuePlace,still,player[axis],q.toJSON()]);
              if(layout==="Spotify Glass" && queuePlace==="En dessous" &&
                (parseFloat(getComputedStyle(banner.querySelector(".mw-banner-bg")).top)>=0 || Math.abs(q.top-player.bottom)>1))
                invalid.push([layout,"seam"]);
            }
            for (const qrPlace of ["Gauche","Droite","Au-dessus","En dessous","Informations","Widget entier","Pochette"]){
              widgetView(root,{cfg:{...cfg,qrPlace,economy:true},qr,track:{title:"Title",artist:"Artist"},play:"playing",visible:true});
              widgetInstances.get(root).fit();
              const q=root.querySelector(".mw-qr").getBoundingClientRect();
              if(q.width<=0 || Math.abs(q.width-q.height)>1 || q.left<0 || q.right>innerWidth ||
                   q.top<0 || q.bottom>innerHeight) invalid.push([layout,qrPlace,q.toJSON()]);
            }
          }
          return invalid;
        }""",
            track_qr("1" * 22),
        )
        assert not failures, failures
    # Vigorous skips with CPU throttling: confirm there is only one tree and no
    # leftover media players or outgoing artwork after the final animation.
    cdp = obs.context.new_cdp_session(obs)
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
    obs.emulate_media(reduced_motion="no-preference")
    nodes = obs.evaluate("""async () => {
        const root = document.querySelector(".music-widget");
        const view = widgetInstances.get(root);
        // Switching to economy mode disposes the optional WebGL surface.
        const base = root.querySelectorAll("*:not(.mw-lens)").length;
        for (let i=0;i<60;i++) {
          const cfg = {layout:"Spotify Glass",change:studioMotions[i%studioMotions.length],
            history:true,advanced:true,duration:190,progress:true,economy:true};
          widgetView(root,{cfg,track:{title:"Title "+i,artist:"Artist",art:"/asset/cover"+i%3+".jpg"},
             play:"playing",visible:true,total:200,elapsed:12},"change");
          if (i%5===0) await new Promise(resolve=>requestAnimationFrame(resolve));
        }
        await new Promise(resolve=>setTimeout(resolve,900));
        return [root.querySelectorAll("*").length-base,view.effects.size,root.querySelectorAll("video").length,
                view.historyImages.size];
    }""")
    assert nodes[:3] == [0, 0, 1] and nodes[3] <= 3, nodes
    assert not errors, errors


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
        music = Music(Path(folder))
        music.configure_client("a" * 32)
        server = Server(music, 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        try:
            exercise(browser, music, server)
        finally:
            browser.close()
            server.shutdown()
            server.server_close()
        print("Spotify studio integration OK")
