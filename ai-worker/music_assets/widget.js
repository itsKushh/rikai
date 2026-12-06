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
  Affiche: { id: "poster", canvas: "240 × 304 px" },
  Vinyle: { id: "vinyl", canvas: "300 × 248 px", vinyl: true },
  "Vinyle décalé": { id: "offset", canvas: "480 × 144 px", vinyl: true },
};
const widgetInstances = new WeakMap();

function createWidget(root) {
  root.innerHTML = `
    <div class="mw-halo" aria-hidden="true"></div>
    <div class="mw-cover" aria-hidden="true">
      <div class="mw-grooves"></div>
      <div class="mw-label"><img alt=""><span>♫</span><div class="mw-turn"></div></div>
    </div>
    <div class="mw-info"><div class="mw-image"></div><div class="mw-copy">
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
  const state = { lines, art: null, spin: null, direction: 1, wantsSpin: false, effects: new Map() };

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
      const width = line.text.getBoundingClientRect().width;
      const key = line.box.classList.contains("mw-title") ? "--title-natural" : "--artist-natural";
      if (root.style.getPropertyValue(key) !== width + "px") root.style.setProperty(key, width + "px");
      const box = line.box.getBoundingClientRect().width;
      const travel = box > 0 ? Math.max(0, width - box) : 0;
      const overflow = travel > 1 && !motion.matches;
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
    if (motion.matches) stopWidgetMotion(state);
    updateSpin();
    measure();
  }
  motion.addEventListener("change", motionChanged);
  state.measure = measure;
  state.updateSpin = updateSpin;
  state.dispose = () => {
    stopWidgetMotion(state);
    observer.disconnect();
    motion.removeEventListener("change", motionChanged);
    state.spin?.cancel();
    for (const line of lines) line.animation?.cancel();
  };
  widgetInstances.set(root, state);
  return state;
}
function widgetDispose(root) {
  widgetInstances.get(root)?.dispose();
  widgetInstances.delete(root);
}
function widgetView(root, { track, cfg, play, visible }, event = "") {
  const view = widgetInstances.get(root) || createWidget(root);
  if (play === "unknown") stopWidgetMotion(view);
  const layout = widgetLayouts[cfg.layout] || widgetLayouts.Classique;
  root.dataset.layout = layout.id;
  root.dataset.tone = cfg.tone;
  root.dataset.indicator = String(cfg.indicator !== false);
  root.dataset.meterActive = String(play === "playing" && visible !== false);
  root.dataset.glow = String(!!cfg.glow);
  const art = widgetArt(track.art);
  root.dataset.blur = String(!!cfg.blur && !!art);
  root.dataset.disc = String(!!layout.vinyl);
  view.wantsSpin = !!layout.vinyl && cfg.spin !== false && play === "playing" && visible !== false;
  view.direction = cfg.direction === "Antihoraire" ? -1 : 1;
  view.updateSpin();

  const tint = cfg.dynamic ? track.tint : cfg.color;
  root.style.setProperty("--mw-tint", /^#[a-f0-9]{6}$/i.test(tint) ? tint : "#777789");
  const font = String(cfg.font || "Inter").replace(/["\\;\n\r]/g, "").slice(0, 100);
  root.style.setProperty("--mw-font", '"' + font + '"');
  root.style.setProperty("--gap", Math.min(16, Math.max(0, Number(cfg.gap) || 0)));
  root.style.setProperty("--title-size", Math.min(28, Math.max(14, Number(cfg.size) || 21)));
  root.style.setProperty("--artist-size", Math.min(18, Math.max(10, Number(cfg.artistSize) || 14)));

  if (art !== view.art) {
    view.art = art;
    const img = root.querySelector(".mw-label img");
    if (art) img.src = art;
    else img.removeAttribute("src");
    img.hidden = !art;
    root.querySelector(".mw-label span").hidden = !!art;
    root.style.setProperty("--mw-art", art ? "url(" + JSON.stringify(art) + ")" : "none");
  }
  const style = cfg[{ in: "enter", out: "exit", change: "change" }[event]];
  const interrupted = view.effects.size > 0;
  const panel = root.querySelector(".mw-info");
  // Sample an interrupted fold before cancelling it so a quick pause/resume
  // can reverse from the visible edge of the panel.
  const fold = style === "Dépliage" || style === "Retour en pochette";
  const oldClip = interrupted && fold ? getComputedStyle(panel).clipPath : null;
  const oldOpacity = interrupted && fold ? getComputedStyle(root).opacity : null;
  if (event) stopWidgetMotion(view);
  const duration = Math.min(1000, Math.max(100, cfg.duration));
  const animate = event && style !== "Aucune" && (visible || event === "out")
    && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const values = [track.title, track.artist];
  let changed = false;
  for (const [index, line] of view.lines.entries()) {
    if (line.text.textContent === values[index]) continue;
    if (animate && style === "Relève verticale" && line.text.textContent) {
      rollWidgetLine(view, line, duration);
    }
    line.text.textContent = values[index];
    changed = true;
  }
  if (changed) view.measure();
  root.style.opacity = visible ? "1" : "0";
  if (!animate) return;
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
    if (style === "Échelle") off.transform = "scale(.95)";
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
