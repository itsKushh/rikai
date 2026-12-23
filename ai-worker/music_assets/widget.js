const widgetEase = "cubic-bezier(.2,.76,.25,1)";
const widgetMotions = ["Fondu", "Glissement", "Échelle", "Aucune"];
function widgetArt(value) {
  if (typeof value !== "string") return "";
  if (/^\/asset\/cover[0-2]\.jpg$/.test(value)) return value;
  if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value))
    return value;
  try {
    const u = new URL(value);
    return u.protocol === "https:" &&
      [
        "i.scdn.co",
        "image-cdn-ak.spotifycdn.com",
        "image-cdn-fa.spotifycdn.com",
      ].includes(u.hostname)
      ? u.href
      : "";
  } catch {
    return "";
  }
}
const widgetLayouts = {
  Classique: { id: "classic", canvas: "480 × 120 px" },
  Compact: { id: "compact", canvas: "480 × 80 px" },
  Affiche: { id: "poster", proportional: true, canvas: "240 × 304 px" },
  Superposé: { id: "vinyl", proportional: true, canvas: "300 × 248 px" },
  Décalé: { id: "offset", proportional: true, canvas: "480 × 144 px" },
  Cassette: { id: "cassette", canvas: "440 × 260 px" },
  "Windows XP": { id: "xp", canvas: "440 × 160 px" },
  CMD: { id: "cmd", canvas: "456 × 192 px" },
  Discord: { id: "discord", canvas: "448 × 160 px" },
  "Ultra minimaliste": { id: "minimal", canvas: "480 × 80 px" },
  "Dynamic Island": { id: "island", proportional: true, canvas: "440 × 112 px" },
  Cinématique: { id: "cinema", proportional: true, canvas: "600 × 252 px" },
  "Polaroïd": { id: "polaroid", proportional: true, canvas: "280 × 352 px" },
  "Liquid Glass": { id: "liquid", proportional: true, canvas: "480 × 144 px" },
  "Radio FM": { id: "radio", proportional: true, canvas: "480 × 176 px" },
  "HUD Gaming": { id: "hud", proportional: true, canvas: "480 × 144 px" },
  "Notification Spotify": { id: "notification", proportional: true, canvas: "440 × 128 px" },
  "Spotify Glass": { id: "glass", proportional: true, canvas: "480 × 160 px" },
};
const coverModes = ["Pochette","Canvas","Vinyle","CD illustré","CD miroir","Aucune"];
const terminalGreetings = ["Bonne écoute !", "À l’antenne !", "Monte le son !"];
const defaultCovers = {Cinématique:"Aucune", Superposé:"Vinyle", Décalé:"Vinyle", CMD:"Aucune", "Ultra minimaliste":"Aucune"};
const widgetInstances = new WeakMap();

function createWidget(root) {
  root.innerHTML = `
    <div class="mw-halo" aria-hidden="true"></div>
    <div class="mw-cover" aria-hidden="true">
      <div class="mw-grooves"></div>
      <div class="mw-label"><img alt=""><video class="mw-film" muted playsinline loop crossorigin="anonymous" preload="none"></video><span>♫</span><div class="mw-turn"></div></div>
    </div>
    <div class="mw-info"><div class="mw-surface"><div class="mw-image"></div>
      <div class="skin-face tape" aria-hidden="true"><div class="paper"></div><div class="tape-stripes"></div>
        <div class="tape-window"><b></b><i></i><b></b></div><div class="tape-base"><i></i><i></i></div>
        <div class="tape-screws"><i></i><i></i><i></i><i></i></div></div>
      <div class="skin-face luna" aria-hidden="true"><div class="xp-bar"><b>♫</b><span>Lecture en cours</span><i>‒</i><i>□</i><i>×</i></div><div class="xp-well"></div></div>
      <div class="skin-face term" aria-hidden="true">
        <div class="term-bar"><i class="term-icon">&gt;_</i><span>Invite de commandes</span>
          <div class="term-controls"><i>─</i><i>□</i><i>×</i></div></div>
        <div class="term-prompt"><span class="term-path"></span><span>&gt;</span><span class="term-command"></span></div>
        <div class="term-ready"><span class="term-path"></span><span>&gt;</span><i class="term-caret"></i></div>
      </div>
      <div class="skin-face guild" aria-hidden="true"><div class="guild-header"><svg aria-hidden="true" viewBox="0 0 59 44" fill="none" xmlns="http://www.w3.org/2000/svg">
<path d="M37.1937 0C36.6265 1.0071 36.1172 2.04893 35.6541 3.11392C31.2553 2.45409 26.7754 2.45409 22.365 3.11392C21.9136 2.04893 21.3926 1.0071 20.8254 0C16.6928 0.70613 12.6644 1.94475 8.84436 3.69271C1.27372 14.9098 -0.775214 25.8374 0.243466 36.6146C4.67704 39.8906 9.6431 42.391 14.9333 43.9884C16.1256 42.391 17.179 40.6893 18.0819 38.9182C16.3687 38.2815 14.7133 37.4828 13.1274 36.5567C13.5442 36.2557 13.9493 35.9432 14.3429 35.6422C23.6384 40.0179 34.4039 40.0179 43.711 35.6422C44.1046 35.9663 44.5097 36.2789 44.9264 36.5567C43.3405 37.4943 41.6852 38.2815 39.9604 38.9298C40.8633 40.7009 41.9167 42.4025 43.109 44C48.3992 42.4025 53.3653 39.9137 57.7988 36.6377C59.0027 24.1358 55.7383 13.3007 49.1748 3.70429C45.3663 1.95633 41.3379 0.717706 37.2053 0.0231518L37.1937 0ZM19.3784 29.9816C16.5192 29.9816 14.1461 27.3886 14.1461 24.1821C14.1461 20.9755 16.4266 18.371 19.3669 18.371C22.3071 18.371 24.6455 20.9871 24.5992 24.1821C24.5529 27.377 22.2956 29.9816 19.3784 29.9816ZM38.6639 29.9816C35.7931 29.9816 33.4431 27.3886 33.4431 24.1821C33.4431 20.9755 35.7236 18.371 38.6639 18.371C41.6042 18.371 43.9309 20.9871 43.8846 24.1821C43.8383 27.377 41.581 29.9816 38.6639 29.9816Z" fill="white"/>
</svg>
<b>Discord</b><div class="guild-lights"><i></i><i></i><i></i></div></div><div class="activity-card"></div></div>
      </div><div class="mw-copy">
      <div class="mw-line mw-title"><strong></strong></div>
      <div class="mw-line mw-artist"><span></span></div>
    </div><div class="mw-meter" aria-hidden="true">
      <i></i><i></i><i></i><i></i><i></i><i></i><i></i>
    </div></div>`;
  const lines = [...root.querySelectorAll(".mw-line")].map((box) => ({
    box, text: box.firstElementChild, animation: null, content: null, travel: null,
  }));
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const turn = root.querySelector(".mw-turn");
  const state = { lines, art: null, clip: null, spin: null, direction: 1, wantsSpin: false, effects: new Map() };
  const video = root.querySelector(".mw-film");
  function showFilm(ready) {
    root.dataset.film = String(ready);
  }
  let retryTimer, stall, failures = 0, attempt = 0;
  function failedFilm() {
    showFilm(false);
    if (!state.clip || retryTimer) return;
    root.dispatchEvent(new Event("canvas-unavailable"));
    if (failures >= 2 || video.error?.code === 3) {
      failures = 3;
      return;
    }
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (motion.matches || root.dataset.playing !== "true") return;
      attempt++;
      video.load();
      state.updateFilm(state.clip);
    }, [2000, 8000][failures++]);
  }
  video.onplaying = () => {
    clearTimeout(stall);
    if (!state.clip || motion.matches || video.paused) return;
    clearTimeout(retryTimer);
    retryTimer = null;
    failures = 0;
    showFilm(true);
    root.dispatchEvent(new Event("canvas-playing"));
  };
  // Slow starts are common on the first range request. Do not interrupt a
  // progressing download or let an old play() rejection cancel a newer one.
  video.onwaiting = video.onstalled = video.onprogress = () => {
    clearTimeout(stall);
    if (video.readyState >= 3 || video.paused) return;
    stall = setTimeout(() => {
      if (state.clip && !video.paused && video.readyState < 3) failedFilm();
    }, 8500);
  };
  video.onerror = failedFilm;
  state.updateFilm = (clip) => {
    if (state.clip !== clip) {
      clearTimeout(stall);
      clearTimeout(retryTimer);
      retryTimer = null;
      failures = 0;
      attempt++;
      state.clip = clip;
      showFilm(false);
      video.pause();
      if (clip) {
        video.muted = true;
        video.src = clip;
      } else {
        video.removeAttribute("src");
        video.load();
      }
    }
    if (!clip) return;
    if (motion.matches || root.dataset.playing !== "true") {
      video.pause();
      if (motion.matches) showFilm(false);
    } else if (video.paused && !retryTimer && failures <= 2) {
      const id = ++attempt;
      video.play().catch(() => {
        if (id === attempt && state.clip === clip && root.dataset.playing === "true" && !motion.matches) failedFilm();
      });
    }
  };

  function updateSpin() {
    if (!state.wantsSpin || motion.matches) {
      state.spin?.pause();
      return;
    }
    if (!state.spin) {
      state.spin = turn.animate([{ transform: "rotate(0turn)" }, { transform: "rotate(1turn)" }],
        { duration: 18000, iterations: Infinity, easing: "linear" });
    }
    // Leave room to run backwards from the first frame or a paused position.
    if (state.direction < 0 && state.spin.currentTime < 18000)
      state.spin.currentTime += 18000 * 100000;
    state.spin.updatePlaybackRate(state.direction);
    if (state.spin.playState !== "running") state.spin.play();
  }

  function measure() {
    // Update the two existing animation timelines as the viewports morph.
    // Keep both the direction and the position within the moving/holding phase.
    for (const line of lines) {
      const width = line.text.scrollWidth;
      const key = line.box.classList.contains("mw-title") ? "--title-natural" : "--artist-natural";
      if (root.style.getPropertyValue(key) !== width + "px") root.style.setProperty(key, width + "px");
      const box = line.box.clientWidth;
      const travel = box > 0 ? Math.max(0, width - box) : 0;
      const overflow = travel > 1 && !motion.matches && root.dataset.rest !== "true";
      const changed = line.content !== line.text.textContent;
      line.box.dataset.scroll = String(overflow);
      if (changed || motion.matches) {
        line.animation?.cancel();
        line.animation = null;
        line.travel = null;
      }
      line.content = line.text.textContent;
      if (!line.animation && !overflow) continue;
      if (line.travel === travel) continue;
      // Taper the margins down to zero as the complete line comes into view.
      const edge = Math.min(9, box * .08, travel / 2);
      const duration = Math.max(3600, (travel + edge * 2) / 18 * 1000) + 2400;
      const hold = 1200 / duration;
      const start = "translateX(" + edge + "px)";
      const end = "translateX(" + (-travel - edge) + "px)";
      const frames = [
        { transform: start, offset: 0 }, { transform: start, offset: hold, easing: "ease-in-out" },
        { transform: end, offset: 1 - hold }, { transform: end, offset: 1 },
      ];
      if (line.animation) {
        const effect = line.animation.effect;
        const oldDuration = effect.getTiming().duration;
        const elapsed = line.animation.currentTime || 0;
        const leg = Math.floor(elapsed / oldDuration);
        const t = elapsed - leg * oldDuration;
        const mapped = t < 1200 ? t : t > oldDuration - 1200
          ? duration - (oldDuration - t)
          : 1200 + (t - 1200) * (duration - 2400) / (oldDuration - 2400);
        effect.setKeyframes(frames);
        effect.updateTiming({ duration });
        line.animation.currentTime = leg * duration + mapped;
        if (overflow && line.animation.playState === "paused") line.animation.play();
        if (!overflow) line.animation.pause();
      } else {
        line.animation = line.text.animate(frames, { duration, direction: "alternate", iterations: Infinity, fill: "both" });
      }
      line.travel = travel;
    }
  }
  const viewport = root.parentElement;
  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (entry.target !== viewport) continue;
      root.style.setProperty("--source-width", entry.contentRect.width + "px");
      root.style.setProperty("--source-height", entry.contentRect.height + "px");
    }
    measure();
  });
  observer.observe(viewport);
  for (const { box, text } of lines) {
    observer.observe(box);
    observer.observe(text);
  }
  function motionChanged() {
    state.updateFilm(state.clip);
    state.backFilm(state.backgroundClip);
    if (motion.matches) {
      stopWidgetMotion(state);
      finishLayers(state);
    }
    if (state.lastFrame) drawStudio(root,state,state.lastFrame,"");
    updateSpin();
    measure();
  }
  motion.addEventListener("change", motionChanged);
  state.measure = measure;
  state.updateSpin = updateSpin;
  state.dispose = () => {
    stopWidgetMotion(state);
    state.updateFilm(null);
    clearTimeout(stall);
    state.disposeStudio();
    observer.disconnect();
    motion.removeEventListener("change", motionChanged);
    state.spin?.cancel();
    for (const line of lines) line.animation?.cancel();
  };
  mountStudio(root, state);
  widgetInstances.set(root, state);
  return state;
}
function widgetDispose(root) {
  widgetInstances.get(root)?.dispose();
  widgetInstances.delete(root);
}
function widgetView(root, frame, event = "") {
  const { track, cfg, play, visible } = frame;
  const view = widgetInstances.get(root) || createWidget(root);
  if (play === "unknown") stopWidgetMotion(view);
  const layout = widgetLayouts[cfg.layout] || widgetLayouts.Classique;
  const cover = coverModes.includes(cfg.cover) ? cfg.cover : (defaultCovers[cfg.layout] || "Pochette");
  const oldLayout = root.dataset.layout;
  const previous = {art:view.art, title:view.lines[0].text.textContent, artist:view.lines[1].text.textContent};
  if (oldLayout && layout.id !== oldLayout) stopWidgetMotion(view);
  if (oldLayout && layout.id !== oldLayout && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    for (const {box,text} of view.lines) {
      box.querySelector(".type-ghost")?.remove();
      const ghost = document.createElement("span");
      ghost.className = "type-ghost"; ghost.setAttribute("aria-hidden","true"); ghost.textContent=text.textContent;
      const style=getComputedStyle(text);
      ghost.style.font=style.font; ghost.style.color=style.color; ghost.style.transform=style.transform;
      box.append(ghost);
      ghost.animate([{opacity:1},{opacity:0}],{duration:240,easing:widgetEase}).onfinish=()=>ghost.remove();
      text.animate([{opacity:0},{opacity:1}],{duration:300,easing:widgetEase});
    }
  }
  const greeting = terminalGreetings.includes(cfg.greeting) ? cfg.greeting : terminalGreetings[0];
  const newGreeting = view.greeting !== greeting;
  if (layout.id === "cmd") {
    const listener = typeof cfg.listener === "string" && cfg.listener.trim() ? cfg.listener : "Invité";
    if (view.listener !== listener) {
      const path = "C:\\Users\\" + listener;
      for (const el of root.querySelectorAll(".term-path")) el.textContent = path;
      view.listener = listener;
    }
    if (newGreeting) {
      root.querySelector(".term-command").textContent = "echo " + greeting;
      view.greeting = greeting;
    }
  }
  root.dataset.cover=cover;
  root.dataset.playing=String(play==="playing" && visible!==false);
  root.dataset.spin = cfg.spin === false ? "off" : cfg.direction === "Antihoraire" ? "reverse" : "normal";

  root.dataset.layout = layout.id;
  root.dataset.fit = layout.proportional ? "proportional" : "adaptive";
  root.dataset.tone = cfg.tone;
  const minimal = layout.id === "minimal";
  root.dataset.indicator = String(!minimal && cfg.indicator !== false);
  root.dataset.meterActive = String(play === "playing" && visible !== false);
  root.dataset.glow = String(!minimal && !!cfg.glow);
  const art = widgetArt(track.art);
  root.dataset.blur = String(!minimal && !!cfg.blur && !!art && cover !== "Aucune");
  const cd = cover === "CD illustré" || cover === "CD miroir";
  root.dataset.disc = String(cover === "Vinyle" || cd);
  root.dataset.cd = String(cd);
  view.wantsSpin = (cover === "Vinyle" || cover === "CD illustré") && !cfg.economy && cfg.spin !== false && play === "playing" && visible !== false;
  view.direction = cfg.direction === "Antihoraire" ? -1 : 1;
  view.updateSpin();

  const tint = cfg.dynamic ? track.tint : cfg.color;
  root.style.setProperty("--mw-tint", /^#[a-f0-9]{6}$/i.test(tint) ? tint : "#777789");
  root.style.setProperty("--minimal-text", /^#[a-f0-9]{6}$/i.test(cfg.minimalText) ? cfg.minimalText : "#f4f4f5");
  const font = String(cfg.font || "Inter").replace(/["\\;\n\r]/g, "").slice(0, 100);
  root.style.setProperty("--mw-font", '"' + font + '"');
  root.style.setProperty("--gap", Math.min(16, Math.max(0, Number(cfg.gap) || 0)));
  root.style.setProperty("--title-size", Math.min(28, Math.max(14, Number(cfg.size) || 21)));
  root.style.setProperty("--artist-size", Math.min(18, Math.max(10, Number(cfg.artistSize) || 14)));

  if (!cfg.history || play === "unknown") view.historyImages.clear();
  if (art !== view.art) {
    let img = root.querySelector(".mw-label img");
    // Retain up to three already loaded images for the opt-in history. A
    // detached image can be moved into the banner without downloading it again.
    if (cfg.history && play !== "unknown" && view.art && img.complete && img.naturalWidth) {
      view.historyImages.delete(view.art);
      view.historyImages.set(view.art, img);
      if (view.historyImages.size > 3) view.historyImages.delete(view.historyImages.keys().next().value);
      const next = new Image();
      next.alt = "";
      img.onerror = null;
      img.replaceWith(next);
      img = next;
    }
    view.art = art;
    img.onerror = () => {
      if (view.art !== art) return;
      img.hidden = true;
      root.querySelector(".mw-label span").hidden = false;
    };
    if (art) img.src = art;
    else img.removeAttribute("src");
    img.hidden = !art;
    root.querySelector(".mw-label span").hidden = !!art;
    root.style.setProperty("--mw-art", art ? "url(" + JSON.stringify(art) + ")" : "none");
  }
  const demoArt = !track.spotify && /^\/asset\/cover([0-2])\.jpg$/.exec(art);
  const liveClip = track.spotify && /^https:\/\/canvaz\.scdn\.co\/upload\/[a-zA-Z0-9_/-]+(?:\.cnvs)?\.mp4$/.test(track.canvas)
    ? track.canvas : null;
  const clip = demoArt ? "/asset/canvas" + demoArt[1] + ".mp4" : liveClip;
  const background = cfg.background === "Canvas";
  const playingClip = (cover === "Canvas" || (background && frame.mode !== "mini")) &&
    !frame.suspended && (visible || event === "out") ? clip : null;
  const film = root.querySelector(".mw-film");
  const parent = root.querySelector(cover === "Canvas" ? ".mw-label" : ".mw-back");
  if (film.parentElement !== parent) parent.append(film);
  view.updateFilm(playingClip);
  view.backFilm(background && cover === "Canvas" && !cfg.economy && frame.mode !== "mini" ? playingClip : null);
  const style = cfg[{ in: "enter", out: "exit", change: "change" }[event]];
  const interrupted = view.effects.size > 0;
  const panel = root.querySelector(".mw-info");
  // Sample an interrupted fold before cancelling it so a quick pause/resume
  // can reverse from the visible edge of the panel.
  const fold = style === "Dépliage" || style === "Retour en pochette";
  const oldClip = interrupted && fold ? getComputedStyle(panel).clipPath : null;
  const oldOpacity = interrupted && fold ? getComputedStyle(root).opacity : null;
  const edited=hasPartEdits(cfg,{in:"enter",out:"exit",change:"change"}[event]);
  if (event || (visible && view.lastFrame?.visible===false)) stopWidgetMotion(view);
  const duration = Math.min(1000, Math.max(100, cfg.duration));
  const animate = event && style !== "Aucune" && (visible || event === "out")
    && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const values = [track.title, track.artist];
  let changed = false;
  for (const [index, line] of view.lines.entries()) {
    if (line.text.textContent === values[index]) continue;
    if (animate && !edited && style === "Relève verticale" && line.text.textContent) {
      rollWidgetLine(view, line, duration);
    }
    line.text.textContent = values[index];
    changed = true;
  }
  if (changed && visible) view.measure();
  root.style.opacity = visible ? "1" : "0";
  // CMD types the command once per track or on entering this layout.
  // Playback polling and editor changes leave the text and marquee in place.
  if (layout.id === "cmd" && visible && cfg.change !== "Aucune" &&
      (oldLayout !== layout.id || newGreeting || (changed && event === "change")) &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const command = root.querySelector(".term-command");
    const durationMs = Math.max(260, Math.min(560, duration));
    const typing = command.animate([
      {clipPath:"inset(0 100% 0 0)", easing:"steps(" + command.textContent.length + ", end)"},
      {clipPath:"inset(0 0% 0 0)"}
    ], {duration:durationMs});
    view.effects.set(typing, null);
    typing.onfinish=()=>view.effects.delete(typing);
    widgetEffect(view, root.querySelector(".mw-copy"), [{opacity:0},{opacity:0,offset:.55},{opacity:1}], durationMs+170);
    widgetEffect(view, root.querySelector(".term-ready"), [{opacity:0},{opacity:0,offset:.85},{opacity:1}], durationMs+250);
  }
  view.lastFrame = frame;
  drawStudio(root, view, frame, event);
  if (!animate) return;
  if (edited || style==="Échelle" || studioMotions.includes(style) || (event === "in" && layout.id === "notification" && style === "Glissement")
      || (event === "change" && cd && style === "Fondu")) {
    animateStudio(root, view, event, style, cfg, previous);
    return;
  }
  if (fold) {
    const opening = event === "in";
    const stacked = layout.id === "vinyl" || layout.id === "poster";
    const closed = stacked ? "inset(0 0 100% 0)" : "inset(0 100% 0 0)";
    const open = "inset(0% 0% 0% 0%)";
    const start = oldClip ? (oldClip === "none" ? open : oldClip) : (opening ? closed : open);
    const alpha = oldOpacity ?? (opening ? 0 : 1);
    widgetEffect(view, panel, opening
      ? [{ clipPath: start }, { clipPath: start, offset: .18 }, { clipPath: open }]
      : [{ clipPath: start }, { clipPath: closed, offset: .78 }, { clipPath: closed }], duration);
    widgetEffect(view, root, opening
      ? [{ opacity: alpha }, { opacity: 1, offset: .32 }, { opacity: 1 }]
      : [{ opacity: alpha }, { opacity: alpha, offset: .78 }, { opacity: 0 }], duration);
  } else if (style !== "Relève verticale") {
    const off = { opacity: 0 }, on = { opacity: 1, transform: "none" };
    if (style === "Glissement") off.transform = "translateX(" + (event === "out" ? 15 : -15) + "px)";
    widgetEffect(view, root, event === "out" ? [on, off] : [off, on], duration);
  }
}

function stopWidgetMotion(view) {
  for (const [effect, departing] of view.effects) {
    effect.cancel();
    departing?.remove();
  }
  view.effects.clear();
}

function widgetEffect(view, element, frames, duration, departing = null) {
  const effect = element.animate(frames.map(frame => ({ ...frame, easing: widgetEase })), { duration });
  view.effects.set(effect, departing);
  effect.onfinish = () => {
    departing?.remove();
    view.effects.delete(effect);
  };
}

function rollWidgetLine(view, line, duration) {
  const departing = document.createElement("span");
  departing.className = "mw-departing";
  departing.setAttribute("aria-hidden", "true");
  departing.textContent = line.text.textContent;
  // Preserve the horizontal offset of the outgoing marquee. The new text
  // scrolls independently on transform while the transition uses translate.
  departing.style.transform = getComputedStyle(line.text).transform;
  line.box.append(departing);
  widgetEffect(view, departing, [{ translate: "0 0", opacity: 1 }, { translate: "0 -100%", opacity: 0 }], duration, departing);
  widgetEffect(view, line.text, [{ translate: "0 100%", opacity: 0 }, { translate: "0 0", opacity: 1 }], duration);
}
