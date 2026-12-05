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
    </div></div>`;
  const lines = [...root.querySelectorAll(".mw-line")].map((box) => ({
    box, text: box.firstElementChild, animation: null, signature: "",
  }));
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const turn = root.querySelector(".mw-turn");
  const state = { lines, art: null, spin: null, direction: 1, wantsSpin: false };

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

  let measureTimer;
  function measureMarquees() {
    for (const line of lines) {
      const travel = line.text.getBoundingClientRect().width - line.box.clientWidth;
      const overflow = line.box.clientWidth > 0 && travel > 1;
      const signature = [line.text.textContent, Math.round(travel), overflow, motion.matches].join("|");
      if (line.signature === signature) continue;
      line.signature = signature;
      line.animation?.cancel();
      line.animation = null;
      line.box.dataset.scroll = String(overflow && !motion.matches);
      if (!overflow || motion.matches) continue;
      const edge = Math.min(9, line.box.clientWidth * 0.08);
      // Pause at each end with the first and last letters clear of the soft mask.
      const duration = Math.max(3600, (travel + edge * 2) / 18 * 1000) + 2400;
      const hold = 1200 / duration;
      const start = "translateX(" + edge + "px)";
      const end = "translateX(" + (-travel - edge) + "px)";
      line.animation = line.text.animate([
        { transform: start, offset: 0 }, { transform: start, offset: hold, easing: "ease-in-out" },
        { transform: end, offset: 1 - hold }, { transform: end, offset: 1 },
      ], { duration, direction: "alternate", iterations: Infinity, fill: "both" });
    }
  }
  function measure() {
    for (const { box, text } of lines) {
      const key = box.classList.contains("mw-title") ? "--title-natural" : "--artist-natural";
      const width = text.getBoundingClientRect().width + "px";
      if (root.style.getPropertyValue(key) !== width) root.style.setProperty(key, width);
    }
    clearTimeout(measureTimer);
    measureTimer = setTimeout(measureMarquees, 90);
  }
  const observer = new ResizeObserver(measure);
  for (const { box, text } of lines) {
    observer.observe(box);
    observer.observe(text);
  }
  function motionChanged() { updateSpin(); measure(); }
  motion.addEventListener("change", motionChanged);
  state.measure = measure;
  state.updateSpin = updateSpin;
  state.dispose = () => {
    observer.disconnect();
    clearTimeout(measureTimer);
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
function widgetView(root, { track, cfg }) {
  const view = widgetInstances.get(root) || createWidget(root);
  const layout = widgetLayouts[cfg.layout] || widgetLayouts.Classique;
  root.dataset.layout = layout.id;
  root.dataset.tone = cfg.tone;
  root.dataset.glow = String(!!cfg.glow);
  const art = widgetArt(track.art);
  root.dataset.blur = String(!!cfg.blur && !!art);
  root.dataset.disc = String(!!layout.vinyl);
  view.wantsSpin = !!layout.vinyl && cfg.spin !== false;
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
  const [title, artist] = view.lines;
  if (title.text.textContent !== track.title || artist.text.textContent !== track.artist) {
    title.text.textContent = track.title;
    artist.text.textContent = track.artist;
    view.measure();
  }
}
function animateWidget(root, type, style, ms, visible) {
  root.style.opacity = visible ? "1" : "0";
  if (!type) return;
  for (const animation of root.getAnimations()) {
    if (animation.id === "rikai-widget-motion") animation.cancel();
  }
  if (
    style === "Aucune" ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;
  const off = { opacity: 0 },
    on = { opacity: 1, transform: "none" };
  if (style === "Glissement")
    off.transform = "translateX(" + (type === "out" ? "15" : "-15") + "px)";
  if (style === "Échelle") off.transform = "scale(.95)";
  const frames = type === "out" ? [on, off] : [off, on];
  root.animate(frames, {
    id: "rikai-widget-motion",
    duration: Math.min(1000, Math.max(100, ms)),
    easing: widgetEase,
  });
}
