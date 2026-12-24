// Presentation shared by the editor and every OBS source.
const studioMotions = [
  "Intelligente",
  "Morphing",
  "Carousel",
  "Flip 3D",
  "Stack",
  "Liquid",
  "Shutter",
  "Focus",
  "Parallax",
  "Glitch",
  "Curtain",
  "Rewind",
  "Dissolve",
];
const studioParts = {
  cover: ".mw-cover",
  title: ".mw-title",
  artist: ".mw-artist",
  panel: ".mw-info",
  meter: ".mw-meter",
  progress: ".mw-progress",
  qr: ".mw-qr",
};

function mountStudio(root, view) {
  view.historyImages = new Map();
  root
    .querySelector(".mw-image")
    .insertAdjacentHTML(
      "afterend",
      [
        '<div class="mw-back"></div><div class="mw-ambient"></div><div class="mw-clear"></div>',
        '<div class="mw-frequency">88　 92　 96　 100　 104　 108　 MHz</div>',
        // Spotify mark from Simple Icons v14 (CC0), embedded for offline OBS sources.
        '<div class="mw-brand"><svg aria-hidden="true" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/></svg>Spotify</div><div class="mw-channel">▶　 AUDIO　 /　 01</div>',
      ].join(""),
    );
  root.insertAdjacentHTML(
    "beforeend",
    [
      '<div class="mw-progress"><div><i></i><em></em></div><b></b></div>',
      '<div class="mw-suggestion"><i class="mw-banner-bg"></i><img alt=""><div><small></small><strong></strong><span></span></div></div>',
      '<div class="mw-qr"><span class="mw-code"><img alt=""></span></div>',
    ].join(""),
  );
  mountLayers(root, view);
  const back = root.querySelector(".mw-back");
  // A second muted element is needed only for simultaneous cover + backdrop.
  // Reuse the primary stream in all other cases.
  let extra;
  view.backFilm = (clip) => {
    view.backgroundClip = clip;
    if (clip && !extra) {
      extra = document.createElement("video");
      extra.playsInline = extra.loop = extra.muted = true;
      extra.onplaying = () => (back.dataset.ready = "true");
      extra.onerror = () => (back.dataset.ready = "false");
      back.append(extra);
    }
    if (!extra) return;
    if (!clip || extra.getAttribute("src") !== clip) {
      extra.pause();
      back.dataset.ready = "false";
      if (!clip) {
        extra.removeAttribute("src");
        extra.load();
        extra.remove();
        extra = null;
        return;
      }
      extra.src = clip;
    }
    if (root.dataset.playing !== "true" || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      extra.pause();
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) back.dataset.ready = "false";
    } else if (extra.paused) extra.play().catch(() => (back.dataset.ready = "false"));
  };
  view.disposeStudio = () => {
    view.historyImages.clear();
    clearTimeout(view.clockTimer);
    clearTimeout(view.islandTimer);
    for (const effect of view.sceneEffects || []) effect.cancel();
    view.lens?.dispose();
    view.progress?.cancel();
    view.cursor?.cancel();
    view.backFilm(null);
    disposeLayers(view);
  };
}

function positionStudio(root, coords) {
  setWidgetPlacement(root, coords?.widget);
  root.dataset.free = String(["title", "artist", "meter"].some((key) => !!coords?.[key]));
  for (const [part, selector] of Object.entries(studioParts)) {
    const targets = part === "cover" ? ".mw-cover,.mw-halo,.mw-outline" : selector;
    for (const element of root.querySelectorAll(targets)) {
      let pos = coords?.[part];
      if (
        element.classList.contains("mw-outline") &&
        element.parentElement.dataset.type !== "Contour de la pochette"
      )
        pos = null;
      if (part === "qr" && !pos && element.dataset.place === "Pochette") pos = coords?.cover;
      element.style.translate = pos
        ? "calc(" + (pos.x || 0) + " * var(--u)) calc(" + (pos.y || 0) + " * var(--u))"
        : "";
      element.style.scale = pos?.scale ? pos.scale / 100 : "";
    }
  }
}

function drawStudio(root, view, frame, event) {
  const { cfg, track, visible, play, mode = "full" } = frame;
  const data = root.dataset;
  const light = !!cfg.economy;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  data.economy = String(light);
  data.mode = mode;
  data.ambient = String(!!cfg.ambient && !light && !reduced);
  data.palette = String(cfg.dynamic && !!cfg.palette);
  data.background = cfg.background || "Automatique";
  data.paused = String(play === "paused");
  data.hasProgress = String(cfg.progress && !!frame.total && !!visible && cfg.timeLabel !== "Sans durée");
  const colors = track.palette || [];
  const tint = root.style.getPropertyValue("--mw-tint");
  for (let i = 0; i < 4; i++) {
    const color =
      colors[i] ||
      (i === 0
        ? tint
        : "color-mix(in srgb," + tint + " 64%," + ["black", "white", "#454076", "#142434"][i] + ")");
    root.style.setProperty("--swatch" + i, data.palette === "true" ? color : tint);
  }
  for (const name of ["art", "film"]) {
    const key = "--" + name;
    const pos = (cfg[name + "X"] ?? 50) + "% " + (cfg[name + "Y"] ?? 50) + "%";
    root.style.setProperty(key + "-pos", pos);
    root.style.setProperty(key + "-size", (cfg[name + "Zoom"] ?? 100) / 100);
    root.style.setProperty(key + "-alpha", (cfg[name + "Opacity"] ?? 100) / 100);
    root.style.setProperty(
      key + "-fx",
      ["brightness", "contrast", "saturation", "blur"]
        .map((prop) => {
          const n = cfg[name + prop[0].toUpperCase() + prop.slice(1)] ?? (prop === "blur" ? 0 : 100);
          if (prop === "blur") return n && !light ? "blur(calc(" + n + " * var(--u)))" : "";
          return n === 100 ? "" : (prop === "saturation" ? "saturate" : prop) + "(" + n + "%)";
        })
        .join(" ")
        .trim() || "brightness(1)",
    );
  }
  updateMaterials(root, view, frame, event, reduced);
  view.wasPaused = play === "paused";
  view.lastSkin = data.layout;
  view.layerConfig = cfg;
  drawProgress(root, view, frame, reduced);
  positionStudio(root, cfg.positions);
  drawExtras(root, view, frame, reduced);
  for (const line of view.lines) {
    if (!line.animation) continue;
    if (!visible || data.rest === "true" || (mode === "mini" && data.cover !== "Aucune"))
      line.animation.pause();
    else if (line.animation.playState === "paused") line.animation.play();
  }
}

// Shared by number pickers and the renderer so reset always shows the effective value.
function motionDefaults(cfg, phase, part) {
  const style = cfg[motionSelector(phase, part)];
  return {
    duration: cfg.duration ?? 380,
    delay:
      style === "Intelligente" ? Math.max(0, ["panel", "cover", "title", "artist"].indexOf(part)) * 55 : 0,
    bounce: cfg.layout === "Notification Spotify" ? 14 : 0,
    distance: ["Fondu", "Échelle", "Morphing", "Dissolve", "Focus", "Flip 3D", "Shutter", "Curtain"].includes(
      style,
    )
      ? 0
      : 24,
    blur: { Focus: 10, Liquid: 5, Dissolve: 6, Intelligente: 3 }[style] || 0,
  };
}

function motionFrames(root, cfg, style, m, part, i, unit, leaving, changing, quick = false) {
  const skin = root.dataset.layout,
    cover = part === "cover";
  const intensity = (m.intensity ?? 100) / 100;
  const distance = m.distance * unit * intensity;
  const vertical =
    ["Relève verticale", "Stack", "Curtain", "Intelligente"].includes(style) ||
    skin === "notification" ||
    ["queue", "history", "progress", "qr"].includes(part);
  const direction =
    { Haut: [0, -1], Bas: [0, 1], Gauche: [-1, 0], Droite: [1, 0] }[m.direction] ||
    (vertical ? [0, skin === "notification" ? -1 : 1] : [leaving ? 1 : -1, 0]);
  const shift = (amount = 1) =>
    "translate(" + direction.map((n) => n * distance * amount + "px").join(",") + ")";
  const bounce = m.bounce / 100;
  const blur = cfg.economy || quick ? 0 : m.blur;
  const off = { opacity: 0, transform: shift() };
  const on = { opacity: 1, transform: "none" };
  if (blur) {
    off.filter = "blur(" + blur * unit + "px)";
    on.filter = "blur(0px)";
  }
  let middle;
  switch (style) {
    case "Morphing":
      off.transform += " scale(" + (1 - 0.35 * intensity) + "," + (1 + 0.08 * intensity) + ")";

      break;
    case "Carousel":
      off.transform = shift(2) + " rotate(" + -14 * intensity + "deg)";
      break;
    case "Flip 3D":
      off.transform += " perspective(540px) rotateY(" + -88 * intensity + "deg)";
      break;
    case "Stack":
      off.transform += " scale(" + (1 - 0.22 * intensity) + ") rotate(" + -5 * intensity + "deg)";
      break;
    case "Liquid":
      off.transform += " skewX(" + -15 * intensity + "deg) scale(1.13,.7)";
      break;
    case "Shutter":
      off.clipPath = "inset(48% 0)";
      on.clipPath = "inset(0% 0)";
      break;
    case "Curtain":
    case "Dépliage":
    case "Retour en pochette":
      off.clipPath = "inset(0 100% 0 0)";
      on.clipPath = "inset(0 0% 0 0)";
      break;
    case "Échelle":
    case "Focus":
      off.transform += " scale(" + (1 - 0.16 * intensity) + ")";
      break;
    case "Parallax":
      off.transform = shift((i + 1) * 0.65);
      break;
    case "Glitch":
      middle = { offset: 0.48, opacity: 0.7, transform: shift(-0.38), clipPath: "inset(5% 0 31% 0)" };
      break;
    case "Rewind":
      off.transform = shift(-2) + " rotate(" + (cover ? -135 : -3) * intensity + "deg)";
      break;
    case "Dissolve":
      off.transform = "scale(" + (1 - 0.07 * intensity) + ")";
      middle = { offset: 0.42, opacity: 0.32, filter: "brightness(1.5)" };
      break;
  }
  if (cover && root.dataset.cd === "true" && changing && style === "Fondu")
    off.transform = shift(2) + " rotate(-75deg)";
  if (!middle && bounce)
    middle = {
      offset: 0.72,
      opacity: 1,
      transform: shift(-bounce) + " scale(" + (1 + 0.15 * bounce) + ")",
    };
  return { frames: middle ? [off, middle, on] : [off, on], shift };
}

function animateStudio(root, view, event, style, cfg, previous) {
  const phase = { in: "enter", out: "exit", change: "change" }[event];
  const leaving = event === "out";
  const changing = event === "change";
  const unit = root.offsetWidth / parseFloat(getComputedStyle(root).getPropertyValue("--w"));
  const quick =
    changing &&
    !root.closest(".music-stage") &&
    view.lastMotion != null &&
    performance.now() - view.lastMotion < 280;
  view.lastMotion = performance.now();
  let end = 0;
  function play(el, frames, options, ghost = null) {
    const animation = el.animate(leaving ? exitFrames(frames) : frames, options);
    view.effects.set(animation, ghost);
    if (leaving) return animation;
    animation.onfinish = () => {
      ghost?.remove();
      view.effects.delete(animation);
      animation.cancel();
    };
  }
  // With no edits, the entire player has a single transform and clipping boundary.
  if (!changing && !hasPartEdits(cfg, phase)) {
    const m = motionSettings(cfg, phase, "panel");
    const { frames } = motionFrames(root, cfg, style, m, "panel", 0, unit, leaving, false, quick);
    const effect = play(
      root,
      frames.map((f) => ({ ...f, transformOrigin: "center" })),
      { duration: m.duration, easing: motionEasing(m, leaving), fill: "both" },
    );
    if (leaving) {
      effect.onfinish = () => stopWidgetMotion(view);
    }
    return;
  }
  for (const [i, part] of ["panel", "cover", "title", "artist"].entries()) {
    const el = root.querySelector(studioParts[part]);
    const cover = part === "cover",
      panel = part === "panel";
    if (cover && root.dataset.cover === "Aucune") continue;
    if (
      style === "Intelligente" &&
      changing &&
      !panel &&
      previous[cover ? "art" : part] === (cover ? view.art : el.firstElementChild.textContent)
    )
      continue;
    const m = motionSettings(cfg, phase, part);
    const duration = quick ? Math.min(220, m.duration) : m.duration;
    const delay = quick ? 0 : m.delay;
    end = Math.max(end, duration + delay);
    const easing = motionEasing(m, leaving);
    const { frames, shift } = motionFrames(root, cfg, style, m, part, i, unit, leaving, changing, quick);
    const options = { duration, delay, easing, fill: "both" };
    if (panel) {
      // The panel contains the labels. Animate the background on its own timeline.
      for (const layer of el.querySelectorAll(".mw-surface")) {
        play(layer, frames, options);
      }
      play(el, [{ backgroundColor: "transparent", boxShadow: "none" }, {}], options);
      continue;
    }
    // Transform the text viewport as a unit. Its child can keep scrolling
    // without clipping the ascenders and descenders during scale and blur.
    const target = el;
    const base = cover ? "none" : "translateY(-50%)";
    const alignedFrames =
      base === "none"
        ? frames
        : frames.map((f) => ({
            ...f,
            transform: f.transform === "none" ? base : base + " " + f.transform,
          }));
    if (changing && !quick && previous[cover ? "art" : part] && !(cover && root.dataset.cd === "true")) {
      const ghost = document.createElement(cover ? "img" : "span");
      ghost.className = "mw-departing";
      ghost.setAttribute("aria-hidden", "true");
      let outgoing = ghost;
      if (cover) {
        ghost.src = previous.art;
        ghost.classList.add("mw-old-art");
        ghost.style.translate = el.style.translate;
        ghost.style.scale = el.style.scale;
        root.append(ghost);
      } else {
        ghost.textContent = previous[part];
        // The outgoing title must not inherit the incoming viewport's zero opacity.
        outgoing = el.cloneNode(false);
        outgoing.setAttribute("aria-hidden", "true");
        ghost.style.position = "relative";
        outgoing.append(ghost);
        el.after(outgoing);
      }
      play(
        ghost,
        [{ opacity: 1 }, { opacity: 0, transform: shift(-1) }],
        { duration: duration * 0.65, delay, fill: "both", easing },
        outgoing,
      );
    }
    play(target, alignedFrames, options);
  }
  if (leaving) {
    const hold = root.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], {
      duration: end,
    });
    view.effects.set(hold, null);
    hold.onfinish = () => stopWidgetMotion(view);
  }
}

function motionSelector(phase, part) {
  return ["queue", "history", "qr", "progress"].includes(part)
    ? part + (phase === "exit" ? "Exit" : "Enter")
    : phase;
}
function motionKey(cfg, phase, part) {
  return phase + "." + part + "@" + cfg[motionSelector(phase, part)];
}
function motionOverrides(cfg, phase, part) {
  return cfg.motion?.[motionKey(cfg, phase, part)] ?? cfg.motion?.[phase + "." + part] ?? {};
}
function motionSettings(cfg, phase, part) {
  return { ...motionDefaults(cfg, phase, part), ...(cfg.advanced && motionOverrides(cfg, phase, part)) };
}
function hasPartEdits(cfg, phase) {
  return (
    cfg.advanced &&
    ["cover", "panel", "artist", "title"].some(
      (part) => Object.keys(motionOverrides(cfg, phase, part)).length,
    )
  );
}

function curvePoints(m) {
  const mx = m.mx,
    my = m.my ?? 50,
    dx = Math.min(m.tx ?? 12, mx ?? 50, 100 - (mx ?? 50)),
    dy = m.ty ?? 0;
  const start = [Math.min(mx ?? 100, m.x1 ?? 20), m.y1 ?? 76],
    end = [Math.max(mx ?? 0, m.x2 ?? 25), m.y2 ?? 100];
  const mid = mx == null ? start.map((v, i) => (3 * v + 3 * end[i] + 100) / 8) : [mx, my];
  return { start, end, mid, left: [mid[0] - dx, mid[1] - dy], right: [mid[0] + dx, mid[1] + dy] };
}
// Reverse geometry, not time. A user-authored exit curve always reads
// left to right, including explicit keyframes for bounce and glitch.
function exitFrames(frames) {
  return frames
    .slice()
    .reverse()
    .map((f) => (f.offset == null ? f : { ...f, offset: 1 - f.offset }));
}
function motionEasing(m, leaving = false) {
  if (leaving && (!m.easing || m.easing === "Fluide")) return "cubic-bezier(.42,0,.4,1)";
  if (m.easing !== "Bézier")
    return { Linéaire: "linear", Accélération: "ease-in", Décélération: "ease-out" }[m.easing] || widgetEase;
  const { start, end, mid, left, right } = curvePoints(m);
  if (m.mx == null || !CSS.supports("animation-timing-function", "linear(0,1)"))
    return "cubic-bezier(" + [...start, ...end].map((v) => v / 100).join(",") + ")";
  // Both pieces are evaluated in time/value space. Explicit sample times
  // preserve the slope at the shared handle and allow overshoot.
  const points = ["0 0%"];
  for (const [a, b, c, d] of [
    [[0, 0], start, left, mid],
    [mid, right, end, [100, 100]],
  ]) {
    for (let j = 1; j <= 40; j++) {
      const t = j / 40,
        r = 1 - t;
      const [x, y] = a.map(
        (v, i) => r ** 3 * v + 3 * r * r * t * b[i] + 3 * r * t * t * c[i] + t ** 3 * d[i],
      );
      points.push((y / 100).toFixed(5) + " " + x.toFixed(4) + "%");
    }
  }
  return "linear(" + points.join(",") + ")";
}
