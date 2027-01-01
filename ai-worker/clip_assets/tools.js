"use strict";

if (window.rikaiProgress) {
  document.documentElement.style.setProperty("--bar-height", window.rikaiProgress.height + "px");
  document.documentElement.style.setProperty("--bar-duration", window.rikaiProgress.duration + "ms");
}
const clipTabs = [
  ["format", "Format", "layout-sidebar"],
  ["media", "Médias", "folder-open"],
  ["captions", "Sous-titres", "text"],
  ["fx", "Sons", "music-note"],
  ["layers", "Calques", "duplicate"],
];
function syncTabs() {
  const strip = $("#tabs");
  if (strip.dataset.lang !== locale) {
    strip.dataset.lang = locale;
    strip.innerHTML =
      '<i class="strip-pill"></i>' +
      clipTabs
        .map(
          ([key, title, glyph]) =>
            '<button class="tab" id="clip-' +
            key +
            '" data-act="tab:' +
            key +
            '" role="tab" aria-controls="library" aria-label="' +
            esc(tr(title)) +
            '" data-tip="' +
            esc(tr(title)) +
            '">' +
            icon(glyph) +
            "<span>" +
            tr(title) +
            "</span></button>",
        )
        .join("");
  }
  activateTab($("#clip-" + tab), $("#library"));
}
$("#tabs").onkeydown = (e) => {
  const i = clipTabs.findIndex(([key]) => key === tab);
  const n = clipTabs.length;
  const next = { ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  const el = $("#clip-" + clipTabs[next][0]);
  el.focus();
  el.click();
};

function captionCard(l, i) {
  const time = (k) =>
    "<label>" +
    tr(k === "a" ? "Début" : "Fin") +
    '<input type="number" step="0.01" min="0" data-i="' +
    i +
    '" data-time="' +
    k +
    '" value="' +
    (l[k] / FPS).toFixed(2) +
    '">s</label>';
  return (
    '<div class="phrase" data-i="' +
    i +
    '"><nav>' +
    b(tc(l.a) + " – " + tc(l.b), "seekLine:" + i, "", "quiet cue", true) +
    '<div class="gap"></div>' +
    btn("Modifier les temps", "times:" + i, "stopwatch") +
    btn("Supprimer", "removeLine:" + i, "trash") +
    "</nav>" +
    '<textarea rows="1" data-line="' +
    i +
    '" aria-label="' +
    tr("Sous-titres") +
    " " +
    (i + 1) +
    '">' +
    esc(l.line.text) +
    '</textarea><div class="timing" hidden>' +
    time("a") +
    time("b") +
    "</div></div>"
  );
}
function toggleTimes(i) {
  const item = $('.phrase[data-i="' + i + '"]');
  const timing = item.querySelector(".timing");
  timing.hidden = !timing.hidden;
  item.querySelector('[data-act^="times"]').setAttribute("aria-pressed", !timing.hidden);
  if (!timing.hidden) timing.querySelector("input").focus();
}

const widgetLabels = ["Twitch", "Abonnement", "Direct", "Lien"];
function previewWidgets() {
  for (const tile of $$("#library [data-widget]")) {
    const i = +tile.dataset.widget;
    const o = {
      ...base(),
      text: tr(widgets[i]),
      style: ["Twitch", "Studio", "Live", "Minimal"][i],
      size: 7.6,
      font: "Inter",
      color: "#fff",
      motion: "Pop",
      n: 48,
      kind: "widget",
    };
    const ctx = tile.getContext("2d");
    function frame(f) {
      ctx.clearRect(0, 0, tile.width, tile.height);
      overlay(ctx, o, f, tile.width, tile.height, null, f);
    }
    frame(12);
    const el = tile.parentElement;
    el.onpointerenter = () => {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const start = performance.now();
      function tick(now) {
        if (!tile.isConnected) return;
        const f = Math.floor((now - start) * 0.032);
        frame(Math.min(12, f));
        if (f < 12) requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    };
  }
}

const soundGroups = {
  all: "Tous les sons",
  music: "Musiques",
  reaction: "Réactions",
  transition: "Transitions",
  impact: "Impacts",
  interface: "Interface",
  game: "Jeu",
  foley: "Bruitages",
  atmosphere: "Ambiances",
  personal: "Mes sons",
};
let fxGroup = "all",
  fxSearch = "";
fields.soundGroup = Object.keys(soundGroups);
Object.assign(labels, soundGroups);
function assetName(v) {
  if (v?.kind !== "fx") return v?.name;
  if (v.category === "music") return tr(v.name);
  return locale === "fr" && v.fr ? v.fr : v.name;
}
function soundFilters() {
  return field("Catégorie", "soundGroup", soundGroups[fxGroup]);
}
function filterSounds() {
  const normalize = (t) =>
    t
      .toLocaleLowerCase(locale)
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "");
  const filter = normalize(fxSearch.trim());
  let count = 0;
  for (const el of $$("#library .asset")) {
    const id = el.dataset.asset,
      v = lib[id],
      cat = v.category || "personal";
    el.hidden =
      !(fxGroup === "all" || cat === fxGroup) ||
      !normalize(
        v.name +
          " " +
          (v.fr || "") +
          " " +
          el.textContent +
          " " +
          id +
          " " +
          tr(soundGroups[cat]) +
          (cat === "reaction" ? " meme" : ""),
      ).includes(filter);
    if (!el.hidden) count++;
  }
  $("#noSounds").hidden = count > 0;
}
async function auditionSound(id) {
  const stop = audition && !audition.paused && audition.dataset.asset === id;
  pause();
  if (stop) return;
  const audio = new Audio(mediaUrl(id, "audio.wav"));
  audio.dataset.asset = id;
  audition = audio;
  const iconState = (playing) => {
    const btn = $('[data-act="listen:' + id + '"]');
    if (!btn || (audition !== audio && playing)) return;
    btn.innerHTML = icon(playing ? "media-pause" : "media-play");
    btn.setAttribute("aria-label", tr(playing ? "Pause" : "Lecture") + " · " + assetName(lib[id]));
    btn.dataset.tip = btn.getAttribute("aria-label");
    btn.setAttribute("aria-pressed", playing);
  };
  audio.onpause = () => iconState(false);
  audio.onplaying = () => iconState(true);
  try {
    await audio.play();
  } catch (e) {
    if (e.name !== "AbortError") throw e;
  }
}

function quickTools() {
  if (!p.clips.length) return "";
  return (
    '<div id="quick" class="music-controls">' +
    btn("Couper le son du plan", "quickMute", "volume-up") +
    range("Volume du plan", "fastGain", 0, 180, 1, "%", 100) +
    btn("Scinder · S", "quickSplit", "layout-sidebar") +
    btn("Repère · M", "quickMark", "bookmark") +
    btn("Ajouter une ligne", "newLine", "text") +
    "</div>"
  );
}
let gainTarget = null;
function syncQuick(c, f) {
  const el = $('[data-range="fastGain"]');
  if (!el || gainTarget) return;
  const volume = Math.round(clamp(value(c, "volume", f), 0, 180));
  const state = c.id + "|" + volume + "|" + !!c.muted;
  if (el.dataset.state === state) return;
  el.dataset.state = state;
  el.value = volume;
  el.style.setProperty("--fill", (100 * volume) / 180 + "%");
  el.dataset.tip = tr("Volume du plan") + " · " + volume + " %";
  const mute = $('[data-act="quickMute"]');
  mute.setAttribute("aria-pressed", !!c.muted);
  mute.dataset.tip = mute.ariaLabel = tr(c.muted ? "Réactiver le son" : "Couper le son du plan");
  el.disabled = mute.disabled = !lib[c.src].audio;
}
function monitorGain(c) {
  const live = sources.find((n) => n.rikaiClip === c.id);
  if (live)
    live.rikaiLevel.setTargetAtTime(
      c.muted ? 0 : c.keys.volume?.length ? 1 : c.volume / 100,
      audioContext.currentTime,
      0.012,
    );
}
function toggleMute(c) {
  if (!c || !lib[c.src].audio) return;
  remember(true);
  c.muted = !c.muted;
  monitorGain(c);
  syncQuick(c, local(c));
  dirty();
  $('[data-act="undo"]').disabled = false;
  $('[data-act="redo"]').disabled = true;
}
document.addEventListener(
  "input",
  (e) => {
    const el = e.target;
    if (el.id === "soundSearch") {
      fxSearch = el.value;
      filterSounds();
      return;
    }
    if (el.dataset.range !== "fastGain") return;
    e.stopPropagation();
    if (!gainTarget) {
      gainTarget = liveClip();
      if (!gainTarget) return;
      remember(!gainTarget.keys.volume?.length);
    }
    const o = gainTarget;
    update(o, "volume", +el.value);
    o.muted = false;
    monitorGain(o);
    el.style.setProperty("--fill", (100 * el.value) / 180 + "%");
    el.dataset.tip = tr("Volume du plan") + " · " + el.value + " %";
    dirty();
  },
  true,
);
document.addEventListener(
  "change",
  (e) => {
    if (e.target.dataset.range !== "fastGain") return;
    e.stopPropagation();
    gainTarget = null;
    refresh();
  },
  true,
);

function cutVideo(frame) {
  const active = frameAt(p, frame);
  if (!active || active.t === frame) return;
  remember();
  const right = splitAt(p, frame);
  selected = right.id;
  pos = frame;
  camera = false;
  refresh();
}
const popup = document.createElement("div");
popup.id = "contextMenu";
popup.className = "popover";
popup.setAttribute("role", "menu");
popup.hidden = true;
document.body.append(popup);
function closeContext() {
  popup.hidden = true;
  popup.replaceChildren();
}
function openContext(e) {
  e.preventDefault();
  closeContext();
  $("#options").hidden = true;
  if (busy || modal.open || !p) return;
  const timeline = e.target.closest("#lanes"),
    frame = timeline ? frameFrom(e) : pos;
  const active = frameAt(p, frame),
    red = pos;
  const overlay = e.target.closest("#mat") && active ? overlayAt(...coords(e))?.o : null;
  const item = e.target.closest("[data-item]")?.dataset.item || overlay?.id;
  const asset = e.target.closest("[data-asset]")?.dataset.asset;
  const layer = p.layers.find((l) => l.id === item);
  const cue = item?.startsWith("line:")
    ? +item.slice(5)
    : overlay === p.caption
      ? lines.findIndex((l) => frame >= l.a && frame < l.b)
      : -1;
  const menuItems = [];
  function option(title, glyph, fn, shortcut = "", enabled = true) {
    const holder = document.createElement("template");
    holder.innerHTML = b(title, "context", glyph, "quiet");
    const node = holder.content.firstElementChild;
    node.removeAttribute("data-act");
    node.setAttribute("role", "menuitem");
    if (shortcut) {
      const hint = document.createElement("small");
      hint.textContent = shortcut;
      node.appendChild(hint);
    }
    node.disabled = !enabled;
    node.onclick = (ev) => {
      ev.stopPropagation();
      closeContext();
      Promise.resolve().then(fn).catch(failure);
    };
    menuItems.push(node);
  }
  const at =
    (command, o = active?.c) =>
    () => {
      seek(frame, false);
      select(o);
      return action(command);
    };
  if (asset) {
    const v = lib[asset];
    if (v.kind === "video") {
      const plan = p.clips.find((o) => o.src === asset);
      if (plan)
        option("Cadrer cette vidéo", "layout-sidebar", () => {
          seek(startOf(plan));
          return action("tab:format");
        });
      option("Ajouter à la fin", "plus", () => add(asset), "", lengthOf(p) < MAX);
      if (active)
        option(
          "Insérer à la tête de lecture",
          "import",
          () => add(asset, "text", "", red),
          tc(red),
          lengthOf(p) < MAX,
        );
    } else {
      if (v.audio) option("Écouter", "media-play", () => auditionSound(asset));
      option("Ajouter à la tête de lecture", "plus", () => add(asset), tc(red), !!active);
    }
    if (v.kind !== "fx") option("Retirer de la bibliothèque", "trash", () => action("forget:" + asset));
  } else if (active && (timeline || e.target.closest("#mat"))) {
    if (playing) {
      pause();
      draw();
    }
    if (cue >= 0) {
      option("Modifier la ligne", "text", async () => {
        await action("tab:captions");
        await action("seekLine:" + cue);
        $('[data-line="' + cue + '"]').focus();
      });
      option("Supprimer", "trash", () => action("removeLine:" + cue));
    } else if (layer) {
      option(
        "Scinder le calque ici",
        "layout-sidebar",
        at("split", layer),
        tc(frame),
        frame > layer.t && frame < layer.t + layer.n,
      );
      option("Dupliquer", "duplicate", at("duplicate", layer));
      option("Supprimer", "trash", at("delete", layer));
    } else {
      if (timeline)
        option("Couper ici", "layout-sidebar", () => cutVideo(frame), tc(frame), active.t !== frame);
      option(
        "Couper à la tête de lecture",
        "layout-sidebar",
        () => cutVideo(red),
        tc(red),
        frameAt(p, red).t !== red,
      );
      option("Définir le début ici", "chevron-right", at("trimStart"), "", frame > active.t);
      option("Définir la fin ici", "chevron-left", at("trimEnd"), "", frame < active.t + active.c.n - 1);
      option("Cadrer cette vidéo", "sliders-3-vertical", at("tab:format"));
      if (lib[active.c.src].audio)
        option(active.c.muted ? "Réactiver le son" : "Couper le son du plan", "volume-up", () =>
          toggleMute(active.c),
        );
      option("Dupliquer", "duplicate", at("duplicate"));
      option("Supprimer le plan", "trash", at("delete"));
    }
    option(
      p.marks.includes(frame) ? "Retirer le repère" : "Placer un repère",
      "bookmark",
      at("mark"),
      tc(frame),
    );
    option("Ajouter une ligne", "text", at("newLine"));
  } else {
    option("Importer", "import", () => action("import"));
    option("Coller un lien", "cloud-upload", () => action("link"));
    if (active) option("Format", "layout-sidebar", () => action("tab:format"));
    option("Annuler", "clock-rotate-anticlockwise", () => action("undo"), "Ctrl+Z", undo.length > 0);
  }
  popup.replaceChildren(...menuItems);
  popup.hidden = false;
  const x = clamp(e.clientX, 6, innerWidth - popup.offsetWidth - 6),
    y = clamp(e.clientY, 6, innerHeight - popup.offsetHeight - 6);
  Object.assign(popup.style, {
    left: x + "px",
    top: y + "px",
    transformOrigin: e.clientX - x + "px " + (e.clientY - y) + "px",
  });
  popup.querySelector("button:enabled")?.focus({ preventScroll: true });
}
document.addEventListener("contextmenu", openContext);
document.addEventListener(
  "pointerdown",
  (e) => {
    if (!popup.contains(e.target)) closeContext();
  },
  true,
);
window.addEventListener(
  "keydown",
  (e) => {
    if (popup.hidden) return;
    const buttons = [...popup.querySelectorAll("button:enabled")],
      i = buttons.indexOf(document.activeElement);
    if (["ArrowDown", "ArrowUp"].includes(e.key))
      buttons[(i + buttons.length + (e.key === "ArrowUp" ? -1 : 1)) % buttons.length]?.focus();
    else if (["Escape", "Tab"].includes(e.key)) closeContext();
    else if (e.key === "Enter" || e.key === " ") document.activeElement?.click();
    e.preventDefault();
    e.stopImmediatePropagation();
  },
  true,
);
window.addEventListener("blur", closeContext);
window.addEventListener("resize", closeContext);
document.addEventListener(
  "scroll",
  (e) => {
    if (!popup.contains(e.target)) closeContext();
  },
  true,
);

init().catch((e) => {
  window.ipc?.postMessage("clips-ready");
  failure(e);
  console.error(e);
});
