"use strict";

// The OBS source cannot grow itself. Suggest an uncropped size and fit
// smaller existing sources by scaling the composed player as a single unit.
const lateralQR = ["Gauche", "Droite"],
  verticalQR = ["Au-dessus", "En dessous"];
const overlays = ["Informations", "Carte"];
function bannerGeometry(cfg, part) {
  const style = cfg[part + "Style"] || "Bandeau";
  const place = overlays.includes(style) ? "" : cfg[part + "Place"] || "En dessous";
  const gap = style === "Intégré" ? 0 : (cfg[part + "Gap"] ?? 5);
  const font = cfg[part + "Font"] ?? 12;
  const size = lateralQR.includes(place)
    ? (cfg[part + "Width"] ?? 196)
    : style === "Affiche compacte"
      ? Math.max(56, font * 4 + 8)
      : Math.max(36, font * 2 + 8);
  return { style, place, size, gap };
}
function sourceDimensions(cfg) {
  let [w, h] = widgetLayouts[cfg.layout].canvas.match(/\d+/g).map(Number);
  const pos = cfg.positions?.[cfg.layout]?.widget || {};
  const { dx, dy, extra } = reserve(
    { ...cfg, cover: cfg.covers?.[cfg.layout] ?? defaultCovers[cfg.layout] },
    w,
    h,
    1,
  );
  const zoom = (pos.scale ?? 100) / 100;
  const margin = cfg.layout === "Polaroïd" ? Math.max(dx, dy) * 0.12 : 0;
  return (
    [
      [w, dx, pos.x],
      [h, dy + extra, pos.y],
    ]
      .map(([size, d, offset]) =>
        Math.ceil(size * Math.max(1, zoom) + d * zoom + 2 * Math.abs(offset || 0) + margin),
      )
      .join(" × ") + " px"
  );
}
// The history, queue and QR share one time slot. Reserve the largest span
// on each axis, even while the layer is off screen, to prevent scale jumps.
function reserve(cfg, w, h, unit, active = "", qr = "") {
  let dx = 0,
    dy = 0;
  for (const part of ["queue", "history"]) {
    if (!cfg[part] && active !== part) continue;
    const { size, gap, place } = bannerGeometry(cfg, part);
    const span = (size + gap) * unit;
    if (lateralQR.includes(place)) dx = Math.max(dx, span);
    if (verticalQR.includes(place)) dy = Math.max(dy, span);
  }
  const place =
    qr || (cfg.qr && (cfg.cover === "Aucune" && cfg.qrPlace === "Pochette" ? "Informations" : cfg.qrPlace));
  const gap = (cfg.qrGap ?? 8) * unit;
  const size = (cfg.qrSize ?? 100) / 100;
  if (lateralQR.includes(place)) dx = Math.max(dx, h * size + gap);
  if (verticalQR.includes(place)) dy = Math.max(dy, w * size + gap);
  const overlay = place === "Widget entier" ? 152 : place === "Informations" ? 116 : 0;
  return { dx, dy, extra: Math.max(0, overlay * size - h) };
}
function setWidgetPlacement(root, pos) {
  const view = widgetInstances.get(root);
  if (!view) return;
  const prev = view.widget;
  view.widget = pos;
  if (["x", "y", "scale", "anchorX", "anchorY"].some((k) => prev?.[k] !== pos?.[k])) view.fit?.();
}
function fitDock(root, view) {
  if (!view.dock) return;
  const { cfg, qr, part } = view.dock;
  const area = root.parentElement;
  const style = getComputedStyle(root);
  const w = parseFloat(style.width),
    h = parseFloat(style.height);
  if (!area || !w || !h || !area.clientWidth || !area.clientHeight) return;
  const unit =
    root.dataset.layout === "minimal" ? h / 58 : w / (parseFloat(style.getPropertyValue("--w")) || 410);
  root.style.setProperty("--actual-width", w + "px");
  root.style.setProperty("--actual-height", h + "px");
  const pos = view.widget || {};
  const { dx, dy, extra } = reserve(cfg, w, h, unit, part, qr);
  const tilted = root.dataset.layout === "polaroid";
  const pad = tilted ? Math.max(28 * unit, 0.12 * Math.max(h + dy, w + dx)) : 0;
  const scale = Math.min(
    (pos.scale ?? 100) / 100,
    area.clientWidth / (w + dx + pad),
    area.clientHeight / (h + dy + extra + pad),
  );
  const modeScale = parseFloat(style.getPropertyValue("--mode-scale")) || 1;
  const card = part ? bannerGeometry(cfg, part) : null;
  const place = qr || card?.place;
  const extent = qr
    ? ((lateralQR.includes(qr) ? h : w) * (cfg.qrSize ?? 100)) / 100 + (cfg.qrGap ?? 8) * unit
    : card
      ? (card.size + card.gap) * unit
      : 0;
  // Keep the selected fraction of the assembled box stationary. Intersect
  // the available margins for the resting and fully extended states.
  function axis(available, base, span, anchor, offset, negative, positive) {
    const a = (anchor ?? 50) / 100;
    const free = (available - (base + pad) * scale) / 2;
    const center = Math.min(
      free - (1 - a) * span * scale,
      Math.max(-free + a * span * scale, (offset || 0) * unit),
    );
    const pin = (a - 0.5) * base * scale * (1 - modeScale);
    return (
      center + pin + (place === negative ? 1 - a : place === positive ? -a : 0) * extent * scale * modeScale
    );
  }
  const centered = tilted || ["compact", "paused", "mini"].includes(root.dataset.mode);
  const x = axis(area.clientWidth, w, dx, pos.anchorX, pos.x, "Gauche", "Droite");
  const y = axis(area.clientHeight, h + extra, dy, pos.anchorY, pos.y, "Au-dessus", "En dessous");
  root.style.setProperty("--fit-scale", scale);
  root.style.setProperty("--shift-x", x + (centered ? 0 : (w * (1 - scale)) / 2) + "px");
  root.style.setProperty("--shift-y", y + "px");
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
  view.fit = () => fitDock(root, view);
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
  const { qr, card } = view.slots;
  const place = qr.el.hidden ? "" : qr.el.dataset.place;
  const part = card.el.hidden ? "" : card.part;
  root.dataset.place = place;
  root.dataset.suggestion = part ? card.el.dataset.style : "";
  root.dataset.qr = String(!qr.el.hidden);
  const cfg = view.layerConfig;
  const key = [
    cfg.layout,
    root.dataset.cover,
    root.dataset.mode,
    place,
    part,
    cfg.qr,
    cfg.qrPlace,
    cfg.qrGap,
    cfg.qrSize,
    ...["queue", "history"].flatMap((p) => [cfg[p], ...Object.values(bannerGeometry(cfg, p))]),
  ].join("|");
  if (view.dock?.key === key) return;
  view.dock = { cfg, qr: place, part, key };
  view.fit();
}
function bannerAppearanceKey(cfg, part) {
  return ["Color", "Custom", "Text", "Font", "Artwork", "Label", "Artist", "Opacity", "Blur", "Radius"]
    .map((k) => cfg[part + k])
    .join("|");
}
function styleBanner(card, cfg, part) {
  const { style, place, size, gap } = bannerGeometry(cfg, part);
  const appearance = [part, style, place, size, gap, bannerAppearanceKey(cfg, part), cfg.economy].join("|");
  if (card.appearance === appearance) return;
  card.appearance = appearance;
  card.dataset.style = style;
  card.dataset.side = place;
  card.dataset.part = part;
  const px = (n) => "calc(" + n + " * var(--u))";
  const custom = cfg[part + "Custom"];
  const radius = cfg[part + "Radius"] ?? 9;
  const shadow = cfg.economy ? 0 : (cfg[part + "Blur"] ?? 0);
  const props = {
    span: px(size),
    space: px(gap),
    curve: px(radius),
    text: px(cfg[part + "Font"] ?? 12),
    alpha: (cfg[part + "Opacity"] ?? 100) / 100,
    blur: px(shadow),
    base: custom ? cfg[part + "Color"] : "var(--mw-bg)",
    ink: custom ? cfg[part + "Text"] : "var(--mw-fg)",
  };
  for (const [k, v] of Object.entries(props)) card.style.setProperty("--banner-" + k, v);
  card.dataset.blur = String(shadow > 0);
  for (const [key, sel] of [
    ["Artwork", "img"],
    ["Label", "small"],
    ["Artist", "span"],
  ])
    card.querySelector(sel).hidden =
      cfg[part + key] === false || (sel === "img" && !card.querySelector(sel).hasAttribute("src"));
}
function layerAnimation(el, cfg, part, phase, unit, start) {
  const style = cfg[motionSelector(phase, part)] || "Fondu";
  if (style === "Aucune") return;
  const m = motionSettings(cfg, phase, part);
  const out = phase === "exit";
  const place = el.dataset.side;
  const side = { "En dessous": [0, 1], "Au-dessus": [0, -1], Gauche: [-1, 0], Droite: [1, 0] }[place];
  let frames;
  if (style === "Depuis le widget" && side) {
    // Slide from behind the player. A clipping edge travels with the layer
    // so the content never peeks through transparent covers and round corners.
    const extra = bannerGeometry(cfg, part).gap * unit;
    const span = side[0] ? el.offsetWidth : el.offsetHeight;
    const distance = ((span + extra) * ((m.distance ?? 24) / 24) * (m.intensity ?? 100)) / 100;
    const transform = (n) => "translate(" + side.map((v) => -v * distance * n + "px").join(",") + ")";
    const clip = {
      "En dessous": "100% 0 0 0",
      "Au-dessus": "0 0 100% 0",
      Gauche: "0 100% 0 0",
      Droite: "0 0 0 100%",
    }[place];
    frames = [
      {
        opacity: 0,
        transform: transform(1),
        clipPath: "inset(" + clip + ")",
        filter: "blur(" + (cfg.economy ? 0 : m.blur * unit) + "px)",
      },
      {
        opacity: 1,
        transform: transform(0),
        clipPath: "inset(-100% -100% -100% -100%)",
        filter: "blur(0px)",
      },
    ];
    if (m.bounce)
      frames.splice(1, 0, { ...frames[1], offset: 0.78, transform: transform(-m.bounce * 0.001) });
  } else {
    if (side && (!m.direction || m.direction === "Auto"))
      m.direction = { "En dessous": "Bas", "Au-dessus": "Haut", Gauche: "Gauche", Droite: "Droite" }[place];
    frames = motionFrames(
      el.closest(".music-widget"),
      cfg,
      style === "Depuis le widget" ? "Fondu" : style,
      m,
      part,
      0,
      unit,
      out,
      false,
    ).frames;
  }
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
      if (el.matches(".mw-qr")) el.querySelector("img").removeAttribute("src");
      if (slot.part !== "progress") fitExtras(root, view);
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
  const { style, place: side } = bannerGeometry(cfg, part);
  const key = suggestion
    ? JSON.stringify([part, style, side, suggestion.title, suggestion.artist, suggestion.art, frame.label])
    : "";
  const unchanged = key && view.slots.card.key === key;
  present(root, view, view.slots.card, part, key, frame, reduced, (card) => {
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
    card.appearance = null;
    styleBanner(card, cfg, part);
  });
  if (unchanged) styleBanner(view.slots.card.el, cfg, part);
  const place =
    cfg.qrPlace === "Pochette" && root.dataset.cover === "Aucune"
      ? "Informations"
      : cfg.qrPlace || "Pochette";
  const slot = view.slots.qr;
  present(root, view, slot, "qr", qr ? place + qr : "", frame, reduced, (box) => {
    box.dataset.place = place;
    box.querySelector("img").src = qr;
  });
  root.style.setProperty("--qr-gap", "calc(" + (cfg.qrGap ?? 8) + " * var(--u))");
  root.style.setProperty("--qr-scale", place === "Pochette" ? 1 : (cfg.qrSize ?? 100) / 100);
  root.style.setProperty("--qr-blur", "calc(" + (cfg.qrBlur ?? 6) + " * var(--u))");
  root.style.setProperty("--qr-light", 1 - (cfg.qrDim ?? 25) / 100);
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
  bar.style.setProperty("--progress-opacity", (cfg.progressOpacity ?? 100) / 100);
  bar.style.setProperty("--progress-track", (cfg.progressTrack ?? 20) + "%");
  bar.style.setProperty("--progress-text", cfg.progressTextSize ?? 10);
  bar.style.color = cfg.progressCustom ? cfg.progressColor : "";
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
