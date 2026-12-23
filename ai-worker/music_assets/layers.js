"use strict";

// The OBS source cannot grow itself. Suggest an uncropped size and fit
// smaller existing sources by scaling the composed player as a single unit.
const lateralQR = ["Gauche", "Droite"],
  verticalQR = ["Au-dessus", "En dessous"];
function sourceDimensions(cfg) {
  let [w, h] = widgetLayouts[cfg.layout].canvas.match(/\d+/g).map(Number);
  if (cfg.qr && lateralQR.includes(cfg.qrPlace)) w += h + 8;
  if (cfg.qr && verticalQR.includes(cfg.qrPlace)) h += w + 8;
  if (cfg.qr && ["Informations", "Widget entier"].includes(cfg.qrPlace)) h = Math.max(h, 180);
  if ((cfg.history || cfg.queue) && !(cfg.qr && verticalQR.includes(cfg.qrPlace))) h += 64;
  return w + " × " + h + " px";
}
function mountLayers(root, view) {
  view.slots = {};
  for (const [name, sel] of Object.entries({
    qr: ".mw-qr",
    card: ".mw-suggestion",
    progress: ".mw-progress",
  })) {
    const el = root.querySelector(sel);
    el.hidden = true;
    view.slots[name] = { el, key: "", part: name };
  }
  const bar = view.slots.progress.el;
  bar.insertAdjacentHTML(
    "beforeend",
    '<span class="mw-outline"><svg aria-hidden="true"><rect pathLength="1"/><rect pathLength="1"/></svg></span>',
  );
  view.fit = () => {
    if (!view.dock) return;
    const { place, card } = view.dock;
    const w = root.offsetWidth,
      h = root.offsetHeight;
    const unit = w / (parseFloat(getComputedStyle(root).getPropertyValue("--w")) || 410);
    const area = root.parentElement;
    if (!area || !w || !h) return;
    root.style.setProperty("--actual-width", w + "px");
    root.style.setProperty("--actual-height", h + "px");
    const horizontal = lateralQR.includes(place),
      vertical = verticalQR.includes(place);
    const overlay = ["Informations", "Widget entier"].includes(place);
    const gap = (root.dataset.layout === "polaroid" ? 20 : 8) * unit;
    const dw = horizontal ? h + gap : 0;
    const dh = vertical ? w + gap : card ? (card === "Affiche compacte" ? 62 : 42) * unit : 0;
    const tall = overlay ? Math.max(h, place === "Informations" ? 116 : 152) : h;
    const padding =
      root.dataset.layout === "polaroid" ? Math.max(28 * unit, 0.09 * Math.max(h + dh, w + dw)) : 0;
    const scale = Math.min(
      1,
      area.clientWidth / (w + dw + padding),
      area.clientHeight / (tall + dh + padding),
    );
    const centered = ["compact", "paused", "mini"].includes(root.dataset.mode);
    const x = (place === "Gauche" ? 1 : -1) * dw * 0.5 * scale + (centered ? 0 : w * (1 - scale) * 0.5);
    const y = (place === "Au-dessus" ? 1 : -1) * dh * 0.5 * scale;
    root.style.setProperty("--fit-scale", scale);
    root.style.setProperty("--shift-x", x + "px");
    root.style.setProperty("--shift-y", y + "px");
    root.style.setProperty("--qr-gap", gap + "px");
  };
  view.fitObserver = new ResizeObserver(view.fit);
  view.fitObserver.observe(root);
  view.fitObserver.observe(root.parentElement);
}
function finishLayers(view) {
  for (const slot of Object.values(view.slots)) {
    slot.effect?.finish();
    slot.old?.remove();
  }
}
function disposeLayers(view) {
  view.fitObserver.disconnect();
  for (const slot of Object.values(view.slots)) {
    slot.effect?.cancel();
    slot.old?.remove();
  }
}
function fitExtras(root, view) {
  const qr = view.slots.qr,
    card = view.slots.card;
  const place = qr.el.hidden ? "" : qr.el.dataset.place;
  const style = card.el.hidden ? "" : card.el.dataset.style;
  const below = style && !["Informations", "Carte"].includes(style) ? style : "";
  root.dataset.place = place;
  root.dataset.suggestion = style;
  root.dataset.qr = String(!qr.el.hidden);
  const mode = root.dataset.mode;
  if (view.dock?.place === place && view.dock?.card === below && view.dock?.mode === mode) return;
  view.dock = { place, card: below, mode };
  view.fit();
}
function layerAnimation(el, cfg, part, phase, unit, start) {
  const style = cfg[motionSelector(phase, part)] || "Fondu";
  if (style === "Aucune") return;
  const m = motionSettings(cfg, phase, part);
  const out = phase === "exit";
  const { frames } = motionFrames(el.closest(".music-widget"), cfg, style, m, part, 0, unit, out, false);
  if (start) frames[out ? frames.length - 1 : 0] = start;
  return el.animate(out ? exitFrames(frames) : frames, {
    duration: m.duration,
    delay: m.delay,
    fill: "both",
    easing: motionEasing(m, out),
  });
}
// Keep the previous visual alive until its own exit ends. Never retain a
// second live decoder or let an old completion hide a newer entry.
function present(root, view, slot, part, key, frame, reduced, update) {
  const { cfg } = frame;
  const instant =
    reduced || root.closest(".placing") || frame.instant || frame.suspended || frame.play === "unknown";
  if (slot.key === key && !instant) return;
  const el = slot.el;
  const unit = root.offsetWidth / (parseFloat(getComputedStyle(root).getPropertyValue("--w")) || 410);
  const before = slot.key;
  const previous = slot.part;
  const from = slot.effect && getComputedStyle(el);
  const start = from && {
    opacity: from.opacity,
    transform: from.transform,
    filter: from.filter,
    clipPath: from.clipPath,
  };
  slot.effect?.cancel();
  slot.effect = null;
  slot.old?.remove();
  slot.old = null;
  if (key && before && before !== key && !instant && part !== "qr") {
    const old = el.cloneNode(true);
    old.setAttribute("aria-hidden", "true");
    old.classList.add("mw-retiring");
    root.append(old);
    slot.old = old;
    const exit = layerAnimation(old, cfg, previous, "exit", unit, start);
    if (exit)
      exit.onfinish = () => {
        old.remove();
        if (slot.old === old) slot.old = null;
      };
    else old.remove();
  }
  slot.key = key;
  el.toggleAttribute("inert", !key);
  if (key) {
    slot.part = part;
    el.hidden = false;
    update(el);
  }
  const done = () => {
    if (!key) {
      el.hidden = true;
      if (el.matches(".mw-suggestion")) {
        el.querySelector("img").replaceWith(new Image());
        for (const item of el.querySelectorAll("small,strong,span")) item.textContent = "";
      }
      if (el.matches(".mw-qr")) el.firstElementChild.removeAttribute("src");
      fitExtras(root, view);
    }
  };
  const effect =
    !instant &&
    (key || !el.hidden) &&
    layerAnimation(el, cfg, slot.part, key ? "enter" : "exit", unit, key && before ? null : start);
  if (!effect) {
    done();
    return;
  }
  slot.effect = effect;
  effect.onfinish = () => {
    if (slot.effect !== effect) return;
    done();
    effect.cancel();
    slot.effect = null;
  };
}
function drawExtras(root, view, frame, reduced) {
  const { cfg, visible } = frame;
  const qr = visible && frame.qr;
  const suggestion = visible && !qr && (frame.next || frame.history);
  const part = frame.next ? "queue" : "history";
  const style = cfg[part + "Style"] || "Bandeau";
  const key = suggestion
    ? JSON.stringify([part, style, suggestion.title, suggestion.artist, suggestion.art, frame.label])
    : "";
  present(root, view, view.slots.card, part, key, frame, reduced, (card) => {
    card.dataset.style = style;
    const art = widgetArt(suggestion.art);
    const cached = view.historyImages.get(art);
    const img = cached || new Image();
    img.alt = "";
    img.hidden = !art;
    if (art && !cached) img.src = art;
    card.querySelector("img").replaceWith(img);
    card.querySelector("small").textContent = frame.label || (part === "queue" ? "À suivre" : "Précédemment");
    card.querySelector("strong").textContent = suggestion.title;
    card.querySelector("span").textContent = suggestion.artist;
  });
  const place =
    cfg.qrPlace === "Pochette" && root.dataset.cover === "Aucune"
      ? "Informations"
      : cfg.qrPlace || "Pochette";
  const slot = view.slots.qr;
  present(root, view, slot, "qr", qr ? place + qr : "", frame, reduced, (box) => {
    box.dataset.place = place;
    box.firstElementChild.src = qr;
  });
  slot.el.dataset.idle = cfg.economy || reduced ? "Fixe" : cfg.qrIdle;
  const mask = qr ? place : "";
  if (root.dataset.mask !== mask) {
    const phase = mask ? "enter" : "exit";
    const timing = motionSettings(cfg, phase, "qr");
    const animate = !frame.instant && !reduced && cfg[motionSelector(phase, "qr")] !== "Aucune";
    root.style.setProperty("--mask-duration", animate ? timing.duration + "ms" : "0ms");
    root.style.setProperty("--mask-delay", animate ? timing.delay + "ms" : "0ms");
    root.style.setProperty("--mask-ease", motionEasing(timing, !mask));
    root.dataset.mask = mask;
  }
  fitExtras(root, view);
}
function drawProgress(root, view, frame, reduced) {
  const { cfg, play, visible, total, elapsed = 0 } = frame;
  const slot = view.slots.progress,
    bar = slot.el;
  const type =
    cfg.progressStyle === "Contour de la pochette" && root.dataset.cover === "Aucune"
      ? "Contour du widget"
      : cfg.progressStyle || "Ligne";
  const key = visible && cfg.progress && total > 0 && frame.mode !== "mini" ? type : "";
  present(root, view, slot, "progress", key, frame, reduced, (el) => (el.dataset.type = type));
  clearTimeout(view.clockTimer);
  const prev = view.playhead;
  const start = performance.now();
  const playing = play === "playing";
  const from = Math.max(0, Math.min(1, elapsed / total));
  const current = prev
    ? Math.min(1, prev.from + (prev.running ? (start - prev.time) / 1000 / prev.total : 0))
    : from;
  if (!key && prev) {
    // Freeze at the current position for the exit, not the last poll's offset.
    for (const animation of [view.progress, view.cursor]) {
      if (animation?.effect.target.getClientRects().length) animation.commitStyles();
    }
  }
  view.progress?.cancel();
  view.cursor?.cancel();
  view.progress = view.cursor = null;
  view.playhead = null;
  if (!key) return;
  bar.style.setProperty("--weight", cfg.progressThickness ?? 3);
  bar.dataset.round = String(cfg.progressRound !== false);
  const ring = type.startsWith("Contour");
  const vertical = type === "Verticale";
  const track = bar.querySelector(ring ? "rect:last-child" : "i");
  const cursor = bar.querySelector("em"),
    label = bar.querySelector("b");
  const running = playing && from < 1;
  const primary = (v) =>
    ring ? { strokeDashoffset: String(1 - v) } : { transform: (vertical ? "scaleY(" : "scaleX(") + v + ")" };
  const marker = (v) => ({ transform: "translateX(" + v * 100 + "%)" });
  // Reconcile position changes over a short interval, then let the compositor
  // run at the playback clock's rate until the next seek or pause.
  const smooth = prev && !reduced && !frame.instant && Math.abs(current - from) > 0.002;
  const ms = running ? (1 - from) * total * 1000 : 0;
  const settle = smooth ? Math.min(ms || 260, 260) : 0;
  const duration = Math.max(ms, settle);
  function advance(el, value) {
    Object.assign(el.style, value(from));
    if (!duration || reduced) return;
    const frames = [value(smooth ? current : from)];
    if (settle && settle < duration)
      frames.push({ ...value(from + settle / 1000 / total), offset: settle / duration });
    frames.push(value(running ? 1 : from));
    return el.animate(frames, { duration, fill: "forwards" });
  }
  view.progress = advance(track, primary);
  if (type === "Curseur") view.cursor = advance(cursor, marker);
  view.playhead = { from, time: start, running, total };
  const format = (s) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
  function tick() {
    const pos = Math.min(total, Math.max(0, elapsed + (playing ? (performance.now() - start) / 1000 : 0)));
    const remaining = "−" + format(Math.ceil(total - pos));
    label.textContent =
      cfg.timeLabel === "Les deux"
        ? format(pos) + " / " + remaining
        : cfg.timeLabel === "Temps écoulé"
          ? format(pos)
          : cfg.timeLabel === "Temps restant"
            ? remaining
            : "";
    if (reduced) {
      Object.assign(track.style, primary(pos / total));
      Object.assign(cursor.style, marker(pos / total));
    }
    if (running && pos < total && (label.textContent || reduced))
      view.clockTimer = setTimeout(tick, 1010 - (pos % 1) * 1000);
  }
  tick();
}
