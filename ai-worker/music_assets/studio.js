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
        '<div class="mw-brand"><i></i>Spotify</div><div class="mw-channel">▶　 AUDIO　 /　 01</div>',
      ].join(""),
    );
  root.insertAdjacentHTML(
    "beforeend",
    [
      '<div class="mw-progress"><div><i></i><em></em></div><b></b></div>',
      '<div class="mw-suggestion"><img alt=""><div><small></small><strong></strong><span></span></div></div>',
      '<div class="mw-qr"><img alt=""></div>',
    ].join(""),
  );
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
    view.qrMotion?.cancel();
  };
}

function positionStudio(root, coords) {
  root.dataset.free = String(["title", "artist", "meter"].some((key) => !!coords?.[key]));
  for (const [part, selector] of Object.entries(studioParts)) {
    const pos = coords?.[part];
    for (const element of root.querySelectorAll(part === "cover" ? ".mw-cover,.mw-halo" : selector)) {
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
  positionStudio(root, cfg.positions);
  drawProgress(root, view, frame, reduced);
  const qr = (visible && frame.qr) || null;
  const suggestion = visible && !qr && (frame.next || frame.history);
  const card = root.querySelector(".mw-suggestion");
  const kind = frame.next ? "next" : "history";
  data.suggestion = suggestion ? (frame.next ? cfg.queueStyle : "Bandeau") : "";
  const newLabel = suggestion ? JSON.stringify([kind, suggestion.title, suggestion.artist, suggestion.art]) : "";
  if (newLabel !== view.suggestion) {
    for (const effect of card.getAnimations()) effect.cancel();
    view.suggestion = newLabel;
    card.hidden = !suggestion;
    if (!suggestion) {
      card.querySelector("img").replaceWith(new Image());
      for (const child of card.querySelectorAll("small,strong,span")) child.textContent = "";
    } else {
      const art = widgetArt(suggestion.art);
      const cached = view.historyImages.get(art);
      const img = cached || new Image();
      img.alt = "";
      img.hidden = !art;
      if (art && !cached) img.src = art;
      card.querySelector("img").replaceWith(img);
      card.querySelector("small").textContent =
        frame.label || (kind === "next" ? "À suivre" : "Précédemment");
      card.querySelector("strong").textContent = suggestion.title;
      card.querySelector("span").textContent = suggestion.artist;
      if (!reduced && cfg.change !== "Aucune")
        card.animate(
          [
            { opacity: 0, transform: "translateY(12%)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: cfg.duration, easing: widgetEase },
        );
    }
  }
  const qrBox = root.querySelector(".mw-qr");
  data.place = cfg.qrPlace === "Pochette" && data.cover === "Aucune" ? "Informations" : cfg.qrPlace;
  qrBox.dataset.idle = light || reduced ? "Fixe" : cfg.qrIdle;
  if (view.qr !== qr) {
    const wasOpen = view.qr;
    view.qr = qr;
    view.qrMotion?.cancel();
    if (qr) qrBox.firstElementChild.src = qr;
    data.qr = String(!!qr);
    const style = qr ? cfg.qrEnter : cfg.qrExit;
    qrBox.hidden = !qr;
    if ((qr || wasOpen) && visible && !reduced && style !== "Aucune") {
      qrBox.hidden = false;
      const off = {
        opacity: 0,
        transform: style === "Échelle" ? "scale(.78)" : style === "Glissement" ? "translateY(20%)" : "none",
      };
      view.qrMotion = qrBox.animate([off, { opacity: 1, transform: "none" }], {
        duration: cfg.duration,
        easing: widgetEase,
        direction: qr ? "normal" : "reverse",
      });
      view.qrMotion.onfinish = () => (qrBox.hidden = !qr);
    }
  }
  for (const line of view.lines) {
    if (!line.animation) continue;
    if (!visible || data.rest === "true" || (mode === "mini" && data.cover !== "Aucune")) line.animation.pause();
    else if (line.animation.playState === "paused") line.animation.play();
  }
}

function drawProgress(root, view, frame, reduced) {
  const { cfg, play, total, visible, elapsed = 0 } = frame;
  const bar = root.querySelector(".mw-progress");
  const track = bar.querySelector("i");
  const label = bar.querySelector("b");
  clearTimeout(view.clockTimer);
  view.progress?.cancel();
  view.cursor?.cancel();
  bar.hidden = !cfg.progress || !total || !visible || frame.mode === "mini";
  if (bar.hidden) return;
  bar.dataset.type = cfg.progressStyle;
  const start = performance.now();
  const running = play === "playing";
  const from = Math.min(1, elapsed / total);
  const cursor = bar.querySelector("em");
  cursor.style.transform = "translateX(" + 100 * from + "%)";
  track.style.transform = "scaleX(" + from + ")";
  if (running && from < 1 && !reduced) {
    if (cfg.progressStyle === "Curseur")
      view.cursor = cursor.animate(
        [{ transform: cursor.style.transform }, { transform: "translateX(100%)" }],
        { duration: (total - elapsed) * 1000, fill: "forwards" },
      );
    view.progress = track.animate([{ transform: track.style.transform }, { transform: "scaleX(1)" }], {
      duration: (total - elapsed) * 1000,
      fill: "forwards",
    });
  }
  const format = (seconds) =>
    Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
  function tick() {
    const pos = Math.min(total, elapsed + (running ? (performance.now() - start) / 1000 : 0));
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
      track.style.transform = "scaleX(" + pos / total + ")";
      cursor.style.transform = "translateX(" + (100 * pos) / total + "%)";
    }
    if (running && pos < total && (label.textContent || reduced))
      view.clockTimer = setTimeout(tick, 1010 - (pos % 1) * 1000);
  }
  tick();
}

// Shared by number pickers and the renderer so reset always shows the effective value.
function motionDefaults(cfg, phase, part) {
  const style = cfg[phase];
  return {
    duration: cfg.duration,
    delay: style === "Intelligente" ? ["panel","cover","title","artist"].indexOf(part) * 55 : 0,
    bounce: cfg.layout === "Notification Spotify" ? 14 : 0,
    distance: style === "Fondu" ? 0 : 24,
    blur: {Focus:10,Liquid:5,Dissolve:6,Intelligente:3}[style] || 0,
  };
}

function animateStudio(root, view, event, style, cfg, previous) {
  const phase = { in: "enter", out: "exit", change: "change" }[event];
  const leaving = event === "out";
  const changing = event === "change";
  const unit = root.offsetWidth / parseFloat(getComputedStyle(root).getPropertyValue("--w"));
  const skin = root.dataset.layout;
  const quick = view.lastMotion != null && performance.now() - view.lastMotion < 280;
  view.lastMotion = performance.now();
  let end = 0;
  function play(el, frames, options, ghost = null) {
    const animation = el.animate(frames, options);
    view.effects.set(animation, ghost);
    if (leaving) return;
    animation.onfinish = () => {
      ghost?.remove();
      view.effects.delete(animation);
      animation.cancel();
    };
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
    const m = {...motionDefaults(cfg,phase,part),...(cfg.advanced && cfg.motion?.[phase+"."+part])};
    const duration = quick ? Math.min(220, m.duration) : m.duration;
    const delay = quick ? 0 : m.delay;
    end = Math.max(end, duration + delay);
    const easing =
      {
        Linéaire: "linear",
        Accélération: "ease-in",
        Décélération: "ease-out",
        Bézier:
          "cubic-bezier(" +
          [m.x1 ?? 20, m.y1 ?? 76, m.x2 ?? 25, m.y2 ?? 100].map((n) => n / 100).join(",") +
          ")",
      }[m.easing] || widgetEase;
    const intensity = (m.intensity ?? 100) / 100;
    const distance = m.distance * unit * intensity;
    const vertical =
      ["Relève verticale", "Stack", "Curtain", "Intelligente"].includes(style) || skin === "notification";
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
        off.transform += " scale(.65,1.08)";
        off.borderRadius = "50%";
        break;
      case "Carousel":
        off.transform = shift(2) + " rotate(" + -14 * intensity + "deg)";
        break;
      case "Flip 3D":
        off.transform += " perspective(540px) rotateY(" + -88 * intensity + "deg)";
        break;
      case "Stack":
        off.transform += " scale(.78) rotate(-5deg)";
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
        off.transform += " scale(" + (1 + 0.14 * intensity) + ")";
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
        off.transform = "scale(.93)";
        middle = { offset: 0.42, opacity: 0.32, filter: "brightness(1.5)" };
        break;
    }
    if (cover && root.dataset.cd === "true" && changing && style === "Fondu") off.transform = shift(2) + " rotate(-75deg)";
    if (!middle && bounce)
      middle = {
        offset: 0.72,
        opacity: 1,
        transform: shift(-bounce) + " scale(" + (1 + 0.15 * bounce) + ")",
      };
    const frames = middle ? [off, middle, on] : [off, on];
    const options = { duration, delay, easing, fill: "both", direction: leaving ? "reverse" : "normal" };
    if (panel) {
      // The panel contains the labels. Animate the background on its own timeline.
      for (const layer of el.querySelectorAll(".mw-image,.mw-back,.mw-ambient,.mw-clear")) {
        play(
          layer,
          frames.map(({ opacity, ...frame }) => frame),
          options,
        );
      }
      play(el, [{ backgroundColor: "transparent", boxShadow: "none" }, {}], options);
      continue;
    }
    // Keep marquee transform and per-layout offsets independent of the transition.
    const target = cover ? el : el.firstElementChild;
    const base = cover ? "none" : getComputedStyle(target).transform;
    const motionFrames =
      base === "none"
        ? frames
        : frames.map((f) => ({
            ...f,
            transform: f.transform === "none" ? base : base + " " + f.transform,
          }));
    if (changing && !quick && previous[cover ? "art" : part] && !(cover && root.dataset.cd === "true")) {
      const ghost = document.createElement(cover ? "img" : "span");
      ghost.className = "mw-departing";
      if (cover) {
        ghost.src = previous.art;
        ghost.classList.add("mw-old-art");
        ghost.style.translate = el.style.translate;
        ghost.style.scale = el.style.scale;
        root.append(ghost);
      } else {
        ghost.textContent = previous[part];
        el.append(ghost);
      }
      play(
        ghost,
        [
          { opacity: 1 },
          { opacity: 0, transform: shift(-1) },
        ],
        { duration: duration * 0.65, delay, fill: "both", easing },
        ghost,
      );
    }
    play(target, motionFrames, options);
  }
  if (leaving) {
    const hold = root.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], {
      duration: end,
    });
    view.effects.set(hold, null);
    hold.onfinish = () => stopWidgetMotion(view);
  }
}
