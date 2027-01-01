"use strict";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
let locale = window.rikaiLocale || "fr",
  dict = {},
  cfg = {},
  lib = {},
  session,
  p,
  pos = 0,
  selected = "",
  tab = "media",
  zoom = 1,
  guide = false,
  snap = true,
  boxes = [],
  lines = [],
  model = false,
  property = "z",
  camera = false;
let saveState = "Enregistré",
  revision = 0;
let undo = [],
  redo = [],
  saveTimer,
  saveChain = Promise.resolve(),
  warnTimer,
  busy = false,
  cancelled = false,
  drag = null;
const tr = (s) => dict[s]?.[["en", "es", "ru", "ja", "zh"].indexOf(locale)] || s;
const icon = (n) => '<i aria-hidden="true" class="ic" style="--art:url(' + n + '.svg)"></i>';
const tc = (f) =>
  [Math.floor(f / 1800), Math.floor(f / 30) % 60, f % 30].map((n) => String(n).padStart(2, "0")).join(":");
const b = button,
  btn = tool;
const preview = $("#preview"),
  modal = $("#modal"),
  tracks = $("#tracks");
const fields = {
  layout: Object.keys(layouts),
  aspect: ["9:16", "4:5", "1:1", "16:9"],
  transition: ["None", "Fade", "Punch", "Iris"],
  style: ["Auto", "Focus", "Karaoké", "Studio", "Impact", "Cinéma", "Minimal", "Twitch", "Live"],
  font: ["Inter", "Arial", "Impact", "Georgia", "Consolas", "Segoe UI"],
  motion: ["Pop", "Slide", "Fade", "Pulse", "None"],
  mode: ["smooth", "linear", "hold", "custom"],
};
const labels = {
  Punch: "Coup de zoom",
  Iris: "Iris",
  Auto: "Automatique",
  ...layouts,
  Slide: "Glissement",
  Fade: "Fondu",
  Pulse: "Pulsation",
  None: "Aucune",
  smooth: "Fluide",
  linear: "Linéaire",
  hold: "Palier",
  custom: "Bézier",
};
const msg = {
  access: "Accès refusé par la plateforme. Importez le fichier local.",
  link: "Lien Twitch, YouTube ou Kick attendu.",
  process: "Traitement impossible. Vérifiez le média et l’espace disque.",
  format: "Format non pris en charge.",
  range: "Extrait vide ou hors limites.",
  model: "Installez un modèle de transcription dans les réglages de Rikai.",
  size: "Fichier trop lourd. Limite de 2 Go.",
  cancel: "Opération annulée.",
  busy: "Un traitement est déjà en cours.",
};
const current = () => [...p.clips, ...p.layers, p.caption].find((o) => o.id === selected) || p;
const startOf = (o) => (o.kind === "video" ? spans(p).find((x) => x.c === o)?.t || 0 : o.t || 0);
const local = (o) => clamp(pos - startOf(o), 0, (o.n || lengthOf(p) || 1) - 1);
const timeInput = (s, id, n, min, max, step = 1) =>
  '<label class="field">' +
  esc(tr(s)) +
  '<input id="' +
  id +
  '" type="number" step="' +
  step +
  '" min="' +
  min +
  '" max="' +
  max +
  '" value="' +
  n +
  '" required></label>';
const pair = (a, b) => '<div class="two">' + a + b + "</div>";
function notice(s) {
  const el = $("#notice");
  el.textContent = tr(s);
  el.hidden = false;
  clearTimeout(warnTimer);
  warnTimer = setTimeout(() => (el.hidden = true), 4200);
}
function failure(e) {
  if (e.name === "AbortError") return notice(msg.cancel);
  notice(msg[e.message] || msg.process);
}
async function post(op, body = {}, params = {}) {
  const binary = body instanceof Blob || ArrayBuffer.isView(body);
  const res = await fetch(op + "?" + new URLSearchParams(params), {
    method: "POST",
    headers: { "X-Rikai": "clip" },
    body: binary ? body : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
function saved(state, version) {
  if (version !== revision) return;
  saveState = state;
  $("#saved").textContent = tr(state);
}
function save() {
  clearTimeout(saveTimer);
  const snapshot = JSON.stringify(session),
    version = revision;
  saveChain = saveChain
    .catch(() => {})
    .then(() => post("save", new Blob([snapshot])))
    .then(() => {
      saved("Enregistré", version);
    })
    .catch(() => {
      saved("Échec", version);
      notice("Enregistrement impossible");
    });
  return saveChain;
}
function dirty() {
  saved("…", ++revision);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 320);
}
function remember(keepPlaying = false) {
  if (!keepPlaying) pause();
  undo.push({ snapshot: structuredClone(p), selected, pos, property });
  if (undo.length > 60) undo.shift();
  redo = [];
  dirty();
}
function restore(from, to) {
  if (!from.length) return;
  pause();
  to.push({ snapshot: p, selected, pos, property });
  const prior = from.pop();
  session.projects[session.projects.indexOf(p)] = p = prior.snapshot;
  selected = prior.selected;
  pos = prior.pos;
  property = prior.property;
  dirty();
  refresh();
}
function chooseProject(next) {
  pause();
  session.current = next.id;
  p = next;
  pos = 0;
  zoom = 1;
  selected = p.clips[0]?.id || "";
  undo = [];
  redo = [];
  for (const node of elements.values()) node.removeAttribute("src");
  elements.clear();
  buffers.clear();
  dirty();
  refresh();
}
function dialog(title, content, submit, accept = "Valider") {
  modal.innerHTML =
    '<form class="stack"><nav><h2>' +
    esc(tr(title)) +
    "</h2>" +
    btn("Fermer", "close", "xmark") +
    "</nav>" +
    content +
    (submit
      ? '<div class="actions">' +
        b("Annuler", "close") +
        '<button class="btn primary" type="submit">' +
        esc(tr(accept)) +
        "</button></div>"
      : "") +
    "</form>";
  if (!modal.open) modal.showModal();
  modal.querySelector("form").onsubmit = (e) => {
    e.preventDefault();
    if (!submit) return;
    modal.close();
    Promise.resolve().then(submit).catch(failure);
  };
}
function progress(v) {
  const el = $("#progress");
  if (el) {
    el.value = v;
    el.setAttribute("aria-valuenow", Math.round(100 * v));
    el.classList.remove("waiting");
    el.firstElementChild.style.width = 100 * v + "%";
    $("#percent").textContent = Math.round(100 * v) + " %";
  }
}
async function task(title, fn) {
  if (busy) return;
  busy = true;
  cancelled = false;
  pause();
  dialog(
    title,
    '<div id="progress" class="waiting" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div><nav><small id="percent">…</small>' +
      b("Annuler", "cancel") +
      "</nav>",
  );
  modal.querySelector("[data-act=close]").hidden = true;
  try {
    return await fn();
  } finally {
    busy = false;
    modal.close();
    if (p) draw();
  }
}
async function job(op, body, args) {
  await post(op, body, args);
  for (;;) {
    await new Promise((r) => setTimeout(r, 200));
    const j = await fetch("job").then((r) => r.json());
    if (j.error) throw Error(j.error);
    if (!j.running) return j.result;
    if (j.progress > 0) progress(j.progress);
  }
}
function importBox(file) {
  const link = !file;
  const content = link
    ? '<label class="field">' +
      tr("Lien public") +
      '<input id="url" type="url" required pattern="https://.*" placeholder="Twitch · YouTube · Kick"></label><label class="graphics"><input type="checkbox" required><span>' +
      tr("Je suis autorisé à importer et à monter cette vidéo.") +
      "</span></label>"
    : "<strong>" + esc(file.name) + "</strong>";
  dialog(
    "Importer un extrait",
    content +
      pair(
        timeInput("Début (s)", "begin", 0, 0, 86399, 0.01),
        timeInput("Durée (s)", "duration", link ? 60 : 180, 0.1, 180, 0.01),
      ) +
      "<small>" +
      tr(
        link
          ? "Pour un direct, laissez le début à 0. La plateforme peut restreindre l’accès."
          : "La lecture s’arrête à la fin du fichier. Durée maximale de 3 min.",
      ) +
      "</small>",
    async () => {
      const url = $("#url")?.value || "",
        start = +$("#begin").value,
        duration = +$("#duration").value;
      await ingest(file, start, duration, url);
    },
    "Importer",
  );
}
async function ingest(file, start = 0, duration = 180, url = "", batch = false) {
  const result = await task("Import du média", () =>
    job(file ? "upload" : "link", file || { url }, { start, duration, name: file?.name || "Clip" }),
  );
  if (!result) return;
  const { id, ...rest } = result;
  lib[id] = rest;
  if (rest.kind === "video" && (!p.clips.length || (!batch && lengthOf(p) + rest.frames <= MAX))) {
    tab = "format";
    add(id);
    return;
  }
  tab = "media";
  library();
  if (rest.kind === "video" && !batch)
    notice("Extrait conservé dans Médias. La séquence dépasserait trois minutes.");
}
async function files(list) {
  if (list.length === 1 && /\.(mp4|mov|webm|mkv|m4v)$/i.test(list[0].name)) return importBox(list[0]);
  const before = p.clips.length;
  for (const file of list) await ingest(file, 0, 180, "", list.length > 1);
  if (list.length > 1 && p.clips.length > before) await action("tab:format");
}
function newLayer(src, kind, text = "", index = 0) {
  const asset = lib[src],
    duration = lengthOf(p);
  return {
    ...base(),
    src,
    kind,
    t: pos,
    n: Math.min(duration - pos, asset?.frames || 120),
    size: kind === "image" ? 28 : 5.5,
    text: text || tr("Votre texte"),
    style: kind === "widget" ? ["Twitch", "Studio", "Live", "Minimal"][index] : "Studio",
    color: "#ffffff",
    font: "Inter",
    motion: "Pop",
    enterMotion: "Pop",
    exitMotion: "Fade",
    y: kind === "widget" ? 22 : 50,
  };
}
function add(src, kind = "text", text = "", at = null, index = 0) {
  const asset = lib[src],
    duration = lengthOf(p);
  let o;
  if (asset?.kind === "video") {
    const n = Math.min(MAX - duration, asset.frames);
    if (!n) return notice("Durée maximale de 3 min.");
    remember();
    o = videoClip(src, n);
    frameDefaults(o, asset);
    pos = at ?? duration;
    insertShot(p, pos, o);
    if (n < asset.frames) notice("Extrait limité à trois minutes au total.");
  } else {
    if (!duration) return notice("Ajoutez une vidéo à la timeline.");
    if (asset) kind = asset.kind === "image" ? "image" : "audio";
    remember();
    if (at != null) pos = at;
    o = newLayer(src, kind, text, index);
    p.layers.push(o);
  }
  selected = o.id;
  property = "z";
  camera = false;
  refresh();
}
function select(o) {
  selected = o?.id || "";
  property = "z";
  camera = false;
  inspector();
  timeline();
  draw();
}
function cuts() {
  const ranges = silenceRanges(p, lib);
  if (!ranges.length) return notice("Aucun silence détecté.");
  const count = ranges.reduce((a, [x, y]) => a + y - x, 0);
  dialog(
    "Supprimer les silences",
    "<p>" +
      ranges.length +
      " " +
      tr("coupes") +
      " · " +
      (count / FPS).toFixed(2) +
      " s</p><small>" +
      tr("Les pistes superposées suivront les coupes.") +
      "</small>",
    () => {
      remember();
      for (const [a, b] of ranges.reverse()) removeSpan(p, a, b);
      pos = 0;
      refresh();
    },
    "Appliquer",
  );
}
async function checkModel() {
  const available = await fetch("model").then((r) => r.json());
  if (model !== available) {
    model = available;
    if (tab === "captions") library();
  }
}
async function transcript(auto) {
  await checkModel();
  const ids = [...new Set(p.clips.map((c) => c.src))].filter((id) => lib[id].audio && !p.lines[id]?.length);
  if (!p.clips.length) return notice("Ajoutez une vidéo à la timeline.");
  if (ids.length && !model && !auto) return notice(msg.model);
  const found = {};
  if (model && ids.length)
    await task("Transcription locale", async () => {
      for (const id of ids) {
        const words = await job("transcribe", {}, { id });
        found[id] = phrases(words);
      }
    });
  remember();
  Object.assign(p.lines, found);
  if (auto) {
    const ranges = silenceRanges(p, lib);
    for (const [a, b] of ranges.reverse()) removeSpan(p, a, b);
    for (const c of p.clips)
      if (c.n > 30 && !c.keys.z?.length) {
        put(c, "z", 0, c.z);
        put(c, "z", Math.min(90, c.n - 1), c.z + 6);
      }
    pos = 0;
  }
  p.caption.visible = true;
  selected = p.caption.id;
  tab = "captions";
  refresh();
  if (!lines.length) notice(!model ? msg.model : "Aucune parole détectée.");
}
function refresh() {
  pos = clamp(pos, 0, Math.max(0, lengthOf(p) - 1));
  lines = captions(p);
  if (current() === p) selected = "";
  header();
  library();
  inspector();
  timeline();
  draw();
}
function header() {
  $("#top").innerHTML =
    btn("Projets", "projects", "folder-open") +
    '<button class="quiet" id="project" data-act="rename">' +
    esc(p.name) +
    icon("pencil") +
    '</button><small id="saved">' +
    tr(saveState) +
    '</small><div class="gap"></div>' +
    btn("Annuler", "undo", "clock-rotate-anticlockwise") +
    btn("Rétablir", "redo", "clock-rotate-anticlockwise") +
    b("Montage auto", "auto", "sliders-3-vertical") +
    b("Exporter", "export", "download", "btn primary");
  $("#monitor").innerHTML =
    '<strong id="monitorTitle">' +
    tr("Aperçu") +
    '</strong><nav id="cropControls" hidden></nav><div class="gap"></div><button class="btn" data-choice="aspect">' +
    p.aspect +
    icon("chevron-down") +
    "</button>" +
    btn("Zones sûres", "guide", "shape-square") +
    btn("Agrandir", "expand", "layout-sidebar");
  $("#transport").innerHTML =
    quickTools() +
    '<div id="clock"><output id="time"></output>' +
    btn("Image précédente", "prev", "chevron-left") +
    '<span id="play"></span>' +
    btn("Image suivante", "next", "chevron-right") +
    "<small>" +
    tc(lengthOf(p)) +
    "</small></div>";
  playIcon();
  $("#empty").innerHTML =
    icon("media-play") +
    "<h2>" +
    tr("Créer un clip") +
    "</h2><p>" +
    tr("Déposez une vidéo ou importez un extrait de stream.") +
    "</p><nav>" +
    b("Importer", "import", "import", "btn primary") +
    b("Coller un lien", "link", "cloud-upload") +
    "</nav>";
  $('[data-act="undo"]').disabled = !undo.length;
  $('[data-act="redo"]').disabled = !redo.length;
  for (const a of ["export", "auto"]) $('[data-act="' + a + '"]').disabled = !p.clips.length;
  $('[data-act="guide"]').setAttribute("aria-pressed", guide);
  $("#empty").hidden = !!p.clips.length;
  $("#mat").hidden = !p.clips.length;
  const [w, h] = dims(p.aspect, 720);
  if (preview.width !== w || preview.height !== h) {
    preview.width = w;
    preview.height = h;
  }
  resize();
}
function resize() {
  if (document.body.classList.contains("framing") && liveClip()) return sizeStage();
  $("#mat").style.removeProperty("left");
  const box = $("#screen"),
    scale = Math.min((box.clientWidth - 24) / preview.width, (box.clientHeight - 20) / preview.height);
  $("#mat").style.width = Math.max(1, preview.width * scale) + "px";
  $("#mat").style.height = Math.max(1, preview.height * scale) + "px";
}
function playIcon() {
  $("#play").innerHTML = btn(playing ? "Pause" : "Lecture", "play", playing ? "media-pause" : "media-play");
}
installTooltips();
function library() {
  syncTabs();
  let html = "";
  $("#library").dataset.clip = liveClip()?.id || "";
  if (tab === "format") {
    html = formatPanel();
  } else if (tab === "media" || tab === "fx") {
    html =
      "<nav>" +
      b("Importer", "import", "import") +
      (tab === "media" ? b("Lien", "link", "cloud-upload") : soundFilters()) +
      "</nav>";
    if (tab === "fx")
      html +=
        '<input id="soundSearch" type="search" placeholder="' +
        tr("Rechercher un son") +
        '" aria-label="' +
        tr("Rechercher un son") +
        '" value="' +
        esc(fxSearch) +
        '">';
    const entries = Object.entries(lib).filter(([, v]) =>
      tab === "fx" ? ["fx", "audio"].includes(v.kind) : v.kind !== "fx",
    );
    if (tab === "fx")
      entries.sort(([, a], [, b]) =>
        a.kind === "audio" && b.kind !== "audio"
          ? -1
          : b.kind === "audio" && a.kind !== "audio"
            ? 1
            : assetName(a).localeCompare(assetName(b), locale),
      );
    for (const [id, v] of entries) {
      const assetTip = esc(tr(v.audio && v.kind !== "video" ? "Lecture" : "Ajouter") + " · " + assetName(v));
      const cover =
        v.kind === "image" || v.kind === "video"
          ? '<img alt="" draggable="false" loading="lazy" src="' + mediaUrl(id, "image.png") + '">'
          : icon("media-play");
      html +=
        '<div class="asset" draggable="true" data-asset="' +
        id +
        '"><button class="previewAsset" data-tip="' +
        assetTip +
        '" aria-label="' +
        assetTip +
        '" data-act="' +
        (v.audio && v.kind !== "video" ? "listen" : "add") +
        ":" +
        id +
        '">' +
        cover +
        '</button><button class="name" data-act="add:' +
        id +
        '">' +
        esc(assetName(v)) +
        "<small>" +
        (v.kind === "fx"
          ? tr(soundGroups[v.category]) + " · " + (v.duration || v.frames / FPS).toFixed(2) + " s"
          : v.frames
            ? tc(v.frames)
            : "PNG") +
        "</small></button>" +
        btn("Ajouter", "add:" + id, "plus") +
        (v.kind !== "fx" ? btn("Retirer de la bibliothèque", "forget:" + id, "trash") : "") +
        "</div>";
    }
    if (tab === "fx") html += '<small id="noSounds" hidden>' + tr("Aucun son trouvé.") + "</small>";
    if (!entries.length)
      html += '<p class="clip-help">' + tr("Vos fichiers restent sur cet ordinateur.") + "</p>";
  } else if (tab === "layers") {
    html =
      "<nav>" +
      b("Texte", "text", "text") +
      b("Image", "import", "import") +
      "</nav><h3>" +
      tr("Widgets animés") +
      "</h3>";
    html +=
      '<div class="tile-grid widgets">' +
      widgets
        .map(
          (t, i) =>
            '<button class="btn tile" data-act="widget:' +
            i +
            '" aria-label="' +
            esc(tr(t)) +
            '"><canvas width="340" height="180" data-widget="' +
            i +
            '"></canvas><span>' +
            tr(widgetLabels[i]) +
            "</span></button>",
        )
        .join("") +
      "</div>";
    html +=
      "<h3>" +
      tr("Calques") +
      "</h3>" +
      p.layers
        .map(
          (o) =>
            '<button class="btn" data-act="select:' +
            o.id +
            '">' +
            esc(o.text && o.kind !== "audio" && o.kind !== "image" ? o.text : assetName(lib[o.src])) +
            "</button>",
        )
        .join("");
  } else {
    html =
      '<nav class="transcription">' +
      b("Transcrire", "transcribe", "microphone-2", "btn primary") +
      b("SRT", "srt", "import") +
      "</nav>" +
      b("Style des sous-titres", "caption", "sliders-3-vertical");
    if (!model) html += "<small>" + tr(msg.model) + "</small>";
    html += b("Ajouter une ligne", "newLine", "plus");
    html += lines.map(captionCard).join("");
  }
  const panel = $("#library"),
    same = panel.dataset.tab === tab;
  panel.dataset.tab = tab;
  panel.innerHTML = html;
  if (!same) panel.scrollTop = 0;
  if (tab === "fx") filterSounds();
  if (tab === "layers") previewWidgets();
  syncStage();
}
let audition;
const widgets = ["Suivez-moi sur Twitch", "Abonnez-vous", "● EN DIRECT", "↗ Lien en bio"];
const propLabels = {};
function animated(label, key, min, max, unit = "%", step = 1) {
  propLabels[key] = label;
  const f = local(cfg),
    active = cfg.keys[key]?.some((x) => x.f === f);
  const v = Math.round(clamp(value(cfg, key, f), min, max) * 100) / 100;
  return (
    '<div class="keyrow">' +
    range(label, key, min, max, step, unit, v) +
    '<button class="quiet diamond" aria-label="' +
    tr("Image clé") +
    " " +
    esc(tr(label)) +
    '" data-act="key:' +
    key +
    '" data-tip="' +
    esc(tr("Image clé") + " · " + tr(label)) +
    '" aria-pressed="' +
    !!active +
    '">' +
    (active ? "◆" : "◇") +
    "</button></div>"
  );
}
function color(label, key) {
  return (
    '<label class="line">' +
    tr(label) +
    '<input type="color" data-color="' +
    key +
    '" value="' +
    cfg[key] +
    '"></label>'
  );
}
function choice(label, k) {
  return field(label, k, labels[cfg[k]] || cfg[k]);
}
function inspector() {
  const o = current();
  if (cfg !== o) $("#inspector").scrollTop = 0;
  cfg = o;
  let html = "";
  const proj = o === p;
  if (proj) {
    html =
      section("Séquence", choice("Format", "aspect") + range("Volume général", "master", 0, 150, 1, "%")) +
      section(
        "Détection des silences",
        range("Seuil", "threshold", -60, -12, 1, "dB") +
          range("Durée minimale", "pause", 150, 2000, 10, "ms") +
          range("Marge", "pad", 0, 350, 10, "ms") +
          b("Supprimer les silences", "silence", "waveform-lines"),
      );
  } else {
    const video = o.kind === "video",
      caption = o.kind === "caption",
      audio = o.kind === "audio";
    if (video || o.kind === "image") html += srPanel(o);
    if (video) {
      ensureInset(o);
      const [ix, iy, sizeKey] = insetKeys(o.layout);
      html += section(
        "Cadrage",
        choice("Disposition", "layout") +
          (isSplit(o.layout) ? animated("Hauteur webcam", "split", 15, 65) : "") +
          (isInset(o.layout)
            ? animated("Position du cadre X", ix, 0, 100) +
              animated("Position du cadre Y", iy, 0, 100) +
              animated("Taille du cadre", sizeKey, 15, 85)
            : "") +
          (hasCamera(o.layout) && o.layout !== "Camera"
            ? b(camera ? "Ajuster le jeu" : "Ajuster la webcam", "camera")
            : ""),
      );
    }
    if (video)
      html += section(
        "Entrée du plan",
        choice("Transition", "transition") +
          (o.transition === "None" ? "" : range("Durée", "transitionFrames", 1, 60, 1, "i")),
      );
    if (!audio) {
      if (!video && o.kind !== "image") {
        html += section(
          caption ? "Sous-titres" : "Texte",
          (caption
            ? toggle("Afficher", "visible")
            : '<textarea rows="2" maxlength="200" data-text="text">' + esc(o.text) + "</textarea>") +
            pair(choice("Style", "style"), field("Police", "font")) +
            (caption ? choice("Animation", "motion") : "") +
            (caption && o.style === "Auto"
              ? "<small>" + tr("Le style s’adapte à la vitesse de lecture et aux mots isolés.") + "</small>"
              : "") +
            color("Couleur", "color") +
            toggle("Majuscules", "upper") +
            toggle("Fond personnalisé", "customBg") +
            (o.customBg
              ? color("Arrière-plan", "background") +
                range("Opacité du fond", "bgAlpha", 0, 100, 1, "%") +
                range("Arrondi", "rounding", 0, 100, 1, "%")
              : "") +
            range("Taille", "size", 2, 15, 0.1, "%") +
            (caption
              ? b("Enregistrer le style", "styleSave", "bookmark") +
                session.styles
                  .map(
                    (s, i) =>
                      "<nav>" +
                      b(s.name, "style:" + i, "", "btn", true) +
                      btn("Supprimer", "eraseStyle:" + i, "trash") +
                      "</nav>",
                  )
                  .join("")
              : ""),
        );
      } else if (o.kind === "image") html += range("Taille", "size", 4, 100, 1, "%");
      if (!video && !caption) html += motionPanel(o, "enter") + motionPanel(o, "exit");
      const cam = video && (o.layout === "Camera" || (hasCamera(o.layout) && camera));
      html += section(
        cam ? "Webcam" : "Transformation",
        animated("Position X", cam ? "camX" : "x", 0, 100) +
          animated("Position Y", cam ? "camY" : "y", 0, 100) +
          animated("Zoom", cam ? "camZ" : "z", video && o.layout !== "Fit" ? 100 : 10, 500) +
          animated("Opacité", "opacity", 0, 100) +
          (!video ? animated("Rotation", "rotation", -180, 180, "°") : ""),
      );
      if (video)
        html += section(
          "Couleur",
          animated("Luminosité", "brightness", 0, 200) +
            animated("Contraste", "contrast", 0, 200) +
            animated("Saturation", "saturation", 0, 220),
        );
    }
    if (!caption) {
      const len = o.kind === "video" ? lib[o.src].frames : o.kind === "audio" ? lib[o.src].frames : MAX;
      html += section(
        "Durée",
        (video || audio
          ? range("Vitesse", "rate", 0.25, 3, 0.05, "×") +
            range("Point d’entrée", "offset", 0, len - 1, 1, "i")
          : "") + range("Images", "n", 1, maxFrames(o), 1, "i"),
      );
      if (video || audio)
        html += section(
          "Audio",
          animated("Volume", "volume", 0, 180) +
            (audio ? toggle("Baisser pendant les sous-titres", "duck") : "") +
            (o.fade ? range("Fondu", "fade", 0, 2000, 20, "ms") : "") +
            b("Normaliser", "normalize", "volume-up"),
        );
    }
    if (!caption) html += fadePanel(o);
    html += keyEditor(o);
    if (!caption) {
      if (p.layers.includes(o) && !audio)
        html += "<nav>" + b("Reculer", "lower") + b("Avancer", "raise") + "</nav>";
      html +=
        "<nav>" + b("Dupliquer", "duplicate", "duplicate") + b("Supprimer", "delete", "trash") + "</nav>";
    }
  }
  $("#inspector").innerHTML =
    "<nav><strong>" +
    tr("Propriétés") +
    "</strong>" +
    (proj ? "" : b("Séquence", "sequence", "sliders-3-vertical")) +
    "</nav>" +
    html;
  const fades = $("#inspector .edge-settings");
  if (fades) {
    fades.ontoggle = () => {
      if (fades.isConnected) openFades = fades.open ? cfg.id : "";
    };
  }
  curveDraw();
}
function maxFrames(o) {
  const cap = o.kind === "video" ? MAX - lengthOf(p) + o.n : lengthOf(p) - o.t;
  return Math.max(
    1,
    Math.min(
      cap,
      ["video", "audio"].includes(o.kind) ? Math.ceil((lib[o.src].frames - o.offset) / o.rate) : cap,
    ),
  );
}
function selectedKey() {
  const list = cfg.keys?.[property] || [],
    f = local(cfg);
  return list.filter((k) => k.f <= f).at(-1) || list[0];
}
function keyEditor(o) {
  const list = o.keys[property] || [],
    k = selectedKey();
  if (!k) return "<small>" + tr("Cliquez sur ◇ pour animer une valeur.") + "</small>";
  return section(
    "Interpolation",
    "<nav>" +
      btn("Précédente", "keyPrev", "chevron-left") +
      "<small>" +
      esc(tr(propLabels[property] || property)) +
      "</small>" +
      btn("Suivante", "keyNext", "chevron-right") +
      "</nav>" +
      field("Courbe", "mode", labels[k.mode]) +
      (k.mode === "custom" ? '<canvas id="curve" width="440" height="236"></canvas>' : "") +
      '<nav class="knots">' +
      list
        .map((x) => '<button class="quiet" data-act="kseek:' + x.f + '">' + tc(x.f) + "</button>")
        .join("") +
      "</nav>",
  );
}
function curveDraw() {
  const el = $("#curve");
  if (!el) return;
  const ctx = el.getContext("2d"),
    [a, b, c, d] = selectedKey().handles || [0.33, 0, 0.67, 1];
  ctx.clearRect(0, 0, 440, 236);
  ctx.strokeStyle = "#8888";
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    ctx.moveTo(20 + i * 100, 28);
    ctx.lineTo(20 + i * 100, 208);
    ctx.moveTo(20, 28 + i * 45);
    ctx.lineTo(420, 28 + i * 45);
  }
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(20, 208);
  ctx.bezierCurveTo(20 + 400 * a, 208 - 180 * b, 20 + 400 * c, 208 - 180 * d, 420, 28);
  ctx.lineWidth = 5;
  ctx.strokeStyle = getComputedStyle(el).color;
  ctx.stroke();
  for (const [x, y, i] of [
    [a, b, 0],
    [c, d, 1],
  ]) {
    ctx.beginPath();
    ctx.moveTo(20 + i * 400, 208 - i * 180);
    ctx.lineTo(20 + x * 400, 208 - y * 180);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(20 + x * 400, 208 - y * 180, 9, 0, Math.PI * 2);
    ctx.fillStyle = "#8caefb";
    ctx.fill();
  }
}
let scale = 1;
function waveform(o) {
  const peaks = lib[o.src]?.peaks;
  if (!peaks) return "";
  const w = clamp(Math.round((o.n * scale) / 3), 1, 900),
    path = [];
  for (let i = 0; i < w; i++) {
    const a = Math.floor(((o.offset + (i * o.n * o.rate) / w) * 50) / FPS),
      b = Math.ceil(((o.offset + ((i + 1) * o.n * o.rate) / w) * 50) / FPS);
    const amp = Math.sqrt(Math.max(0, ...peaks.slice(a, b)) / 255) * 14;
    path.push("M" + i + " " + (15 - amp) + "v" + amp * 2);
  }
  return '<svg preserveAspectRatio="none" viewBox="0 0 ' + w + ' 30"><path d="' + path.join("") + '"/></svg>';
}
function timeline() {
  const total = lengthOf(p),
    duration = Math.max(total, 150);
  scale = ((tracks.clientWidth - 90) * zoom) / duration;
  $("#tools").innerHTML =
    "<strong>" +
    tr("Timeline") +
    "</strong>" +
    btn("Scinder · S", "split", "layout-sidebar") +
    btn("Supprimer · Suppr", "delete", "trash") +
    b("Début", "trimStart") +
    b("Fin", "trimEnd") +
    btn("Repère · M", "mark", "bookmark") +
    btn("Magnétisme", "snap", "applications") +
    b("Silences", "silence", "waveform-lines") +
    '<div class="gap"></div>' +
    btn("Réduire", "minus", "minus") +
    "<small>" +
    zoom.toFixed(1) +
    "×</small>" +
    btn("Agrandir", "plus", "plus") +
    btn("Ajuster", "fit", "shape-square");
  $('[data-act="snap"]').setAttribute("aria-pressed", snap);
  const step = [1, 3, 6, 15, 30, 60, 150, 300, 600, 900, 1800].find((v) => v * scale >= 62) || 1800;
  const x = (f) => f * scale + 82;
  let ruler = "";
  for (let f = 0; f <= duration; f += step)
    ruler += '<small class="tick" style="left:' + x(f) + 'px">' + tc(f) + "</small>";
  for (const m of p.marks)
    ruler += '<button class="mark" data-act="goto:' + m + '" style="left:' + x(m) + 'px">◆</button>';
  const lane = (name, body, cls = "") =>
    '<div class="lane ' + cls + '"><small>' + tr(name) + "</small>" + body + "</div>";
  function block(o, t, n, text, kind, id) {
    const keyOffset = kind === "caption" ? t : 0;
    const keys =
      o.id === selected
        ? (o.keys?.[property] || [])
            .filter((k) => k.f >= keyOffset && k.f < keyOffset + n)
            .map((k) => '<i style="left:' + (k.f - keyOffset) * scale + 'px" data-key="' + k.f + '">◆</i>')
            .join("")
        : "";
    return (
      '<div class="block ' +
      kind +
      (o.id === selected ? " selected" : "") +
      '" data-item="' +
      id +
      '" style="left:' +
      x(t) +
      "px;width:" +
      n * scale +
      'px" data-tip="' +
      esc(text) +
      '">' +
      (kind === "caption" ? "" : '<em data-edge="left"></em>') +
      "<span>" +
      esc(text) +
      "</span>" +
      waveform(o) +
      fadeMarkers(o) +
      keys +
      (kind === "caption" ? "" : '<em data-edge="right"></em>') +
      "</div>"
    );
  }
  let html =
    lane("30 ips", ruler, "ruler") +
    lane(
      "Sous-titres",
      lines.map((l, i) => block(p.caption, l.a, l.b - l.a, l.text, "caption", "line:" + i)).join(""),
    ) +
    lane(
      "Vidéo",
      spans(p)
        .map(({ c, t }) => block(c, t, c.n, lib[c.src].name, "video", c.id))
        .join(""),
      "videoLane",
    );
  for (const sound of [false, true]) {
    const rows = [];
    for (const o of p.layers.filter((o) => (o.kind === "audio") === sound).sort((a, b) => a.t - b.t)) {
      let row = rows.find((r) => r.end <= o.t);
      if (!row) {
        row = { end: 0, body: "" };
        rows.push(row);
      }
      row.end = o.t + o.n;
      row.body += block(o, o.t, o.n, assetName(lib[o.src]) || o.text, o.kind, o.id);
    }
    if (!rows.length) rows.push({ body: "" });
    html += rows.map((r) => lane(sound ? "Audio" : "Calques", r.body)).join("");
  }
  $("#lanes").style.width = x(duration) + 7 + "px";
  $("#lanes").innerHTML = html + '<div id="playhead"></div>';
  playhead();
}
function playhead() {
  const x = pos * scale + 82;
  $("#playhead").style.left = x + "px";
  $("#time").textContent = tc(pos);
  if (playing && (x - tracks.scrollLeft > tracks.clientWidth - 16 || x - tracks.scrollLeft < 82))
    tracks.scrollLeft = x - 100;
}
function draw() {
  if (!p || exporting) return;
  playhead();
  const active = frameAt(p, pos);
  if (!active) {
    $("#handles").hidden = true;
    return;
  }
  const { c, t } = active,
    v = resource(c.src);
  syncQuick(c, pos - t);
  for (const other of elements.values()) if (other !== v && !other.paused) other.pause?.();
  const time = (sourceAt(c, pos - t) + 0.3) / FPS;
  if (playing) {
    if (t + c.n - pos < 15 && t + c.n < lengthOf(p)) resource(frameAt(p, t + c.n).c.src);
    if (v.playbackRate !== c.rate) v.playbackRate = c.rate;
    if (Math.abs(v.currentTime - time) > 0.09 && !v.seeking) v.currentTime = time;
    if (v.paused && v.readyState >= 2) v.play().catch(() => {});
  } else if (Math.abs(v.currentTime - time) > 0.0005) v.currentTime = time;
  if (v.readyState < 2) {
    $("#handles").hidden = true;
    boxes = [];
    return;
  }
  boxes = compose(preview, pos, lines, guide, srPreview(pos));
  paintFormat(c, v, pos - t);
  const handle = $("#handles"),
    box = boxes.find((b) => b.o.id === selected);
  handle.hidden = !box || playing;
  if (box && !playing)
    Object.assign(handle.style, {
      width: (box.w / preview.width) * 100 + "%",
      height: (box.h / preview.height) * 100 + "%",
      left: (box.x / preview.width) * 100 + "%",
      top: (box.y / preview.height) * 100 + "%",
      transform: "translate(-50%,-50%) rotate(" + box.angle + "deg)",
    });
  positionInline(box);
  if (tab === "captions")
    for (const el of $$(".phrase")) {
      const l = lines[+el.dataset.i];
      el.classList.toggle("active", l?.a <= pos && pos < l.b);
    }
}
function seek(f, inspect = true) {
  pause();
  pos = clamp(Math.round(f), 0, Math.max(0, lengthOf(p) - 1));
  if (inspect) inspector();
  draw();
}
function moveKey(f) {
  seek(startOf(cfg) + f);
  timeline();
}
function update(o, k, v) {
  if (o.keys?.[k]?.length) put(o, k, local(o), v);
  else o[k] = v;
}
function change(k, v) {
  const o = cfg;
  if (k.startsWith("sr")) {
    srChange(o, k, v);
    if (!["srSplit", "srCompare"].includes(k)) dirty();
    return;
  }
  if (/^(in|out)Fade/.test(k)) {
    const side = k.startsWith("in") ? "in" : "out",
      old = fadeSpec(o, side);
    setFade(
      o,
      side,
      k.endsWith("Frames") ? v : old.frames - (old.offset || 0),
      k.endsWith("Depth") ? v : old.depth,
    );
    openFades = o.id;
  } else if (/^(enter|exit)(Frames|Power|Motion)$/.test(k)) changeMotion(o, k, v);
  else if (k === "mode") {
    const key = selectedKey();
    key.mode = v;
    delete key.domain;
  } else if (k === "aspect") p.aspect = v;
  else if (k === "rate") {
    const src = editingSource || o;
    const n = Math.ceil((src.n * src.rate) / v - 1e-6);
    o.rate = v;
    o.n = clamp(n, 1, maxFrames(o));
    o.keys = structuredClone(src.keys);
    for (const [key, list] of Object.entries(o.keys)) {
      const times = new Map();
      for (const point of list) {
        point.f = clamp(Math.round((point.f * src.rate) / v), 0, o.n - 1);
        times.set(point.f, point);
      }
      o.keys[key] = Array.from(times.values());
    }
  } else {
    update(o, k, v);
    if (k === "offset") o.n = Math.min(maxFrames(o), editingSource?.n ?? o.n);
    if (k === "layout") {
      setLayout(o, v);
    }
  }
  if (o.kind === "video" && ["offset", "rate", "n"].includes(k)) {
    retimeTracks(p, undo.at(-1).snapshot, o, k === "rate" ? "speed" : "right");
  }
  dirty();
}
function projectDialog() {
  dialog(
    "Projets",
    '<div class="projects stack">' +
      session.projects
        .map(
          (o, i) =>
            "<nav>" +
            b(o.name, "open:" + i, o === p ? "check" : "folder", "btn", true) +
            (o !== p ? btn("Supprimer", "removeProject:" + i, "trash") : "") +
            "</nav>",
        )
        .join("") +
      '</div><label class="field">' +
      tr("Nouveau projet") +
      '<input id="name" maxlength="38" required></label>',
    () => {
      const next = project($("#name").value);
      session.projects.push(next);
      chooseProject(next);
    },
    "Créer",
  );
}
async function action(code) {
  const [a, arg] = code.split(":"),
    o = current(),
    f = local(o),
    total = lengthOf(p);
  if (a === "cancel") {
    cancelled = true;
    srRequest?.abort();
    await post("cancel");
    return;
  }
  if (busy) return;
  if (a === "srPanel" || a === "srFormat") return srToggle(a === "srFormat");
  if (a === "srInstall") return srInstall(o);
  if (a === "reframe") return reanalyze();
  if (a === "frameSettings") {
    document.body.classList.toggle("frame-settings");
    setInspectorButton();
    resize();
    draw();
    return;
  }
  if (a === "times") return toggleTimes(arg);
  if (a === "play") return play();
  if (a === "close") return modal.close();
  if (a === "undo") return restore(undo, redo);
  if (a === "redo") return restore(redo, undo);
  if (["format", "region", "resetRegion", "allFormats"].includes(a)) return chooseFormat(a, arg);
  if (a === "quickMute") return toggleMute(liveClip());
  if (a === "quickSplit") return cutVideo(pos);
  if (a === "quickMark") return action("mark");
  if (a === "tab") {
    if (tab === "fx" && arg !== "fx") audition?.pause();
    tab = arg;
    if (arg === "format" && liveClip()) select(liveClip());
    library();
    draw();
    if (arg === "captions") await checkModel();
    return;
  }
  if (a === "import") return $("#files").click();
  if (a === "link") return importBox();
  if (a === "add") return add(arg);
  if (a === "forget") {
    if (session.projects.some((q) => [...q.clips, ...q.layers].some((l) => l.src === arg)))
      return notice("Ce média est utilisé.");
    return dialog(
      "Retirer de la bibliothèque",
      "<p>" + esc(lib[arg].name) + "</p>",
      async () => {
        await post("forget", {}, { id: arg });
        delete lib[arg];
        elements.delete(arg);
        buffers.delete(arg);
        undo = [];
        redo = [];
        refresh();
      },
      "Supprimer",
    );
  }
  if (a === "listen") {
    return auditionSound(arg);
  }
  if (a === "text") return add(null, "text");
  if (a === "widget") return add(null, "widget", tr(widgets[arg]), null, arg);
  if (a === "select") return select(p.layers.find((l) => l.id === arg));
  if (a === "sequence") return select(p);
  if (a === "caption") return select(p.caption);
  if (a === "camera") {
    camera = !camera;
    if (tab === "format") library();
    inspector();
    draw();
    return;
  }
  if (a === "prev" || a === "next" || a === "goto")
    return seek(a === "goto" ? +arg : pos + (a === "prev" ? -1 : 1));
  if (a === "expand") {
    document.body.classList.toggle("large");
    resize();
    return;
  }
  if (a === "guide") {
    guide = !guide;
    header();
    draw();
    return;
  }
  if (a === "snap") {
    snap = !snap;
    timeline();
    return;
  }
  if (["fit", "plus", "minus"].includes(a)) {
    zoom = a === "fit" ? 1 : clamp(zoom * (a === "plus" ? 1.5 : 1 / 1.5), 1, 100);
    timeline();
    tracks.scrollLeft = pos * scale - tracks.clientWidth / 2;
    return;
  }
  if (a === "projects") return projectDialog();
  if (a === "open") {
    chooseProject(session.projects[arg]);
    modal.close();
    return;
  }
  if (a === "removeProject")
    return dialog(
      "Supprimer le projet",
      "<p>" + esc(session.projects[arg].name) + "</p>",
      () => {
        session.projects.splice(+arg, 1);
        dirty();
      },
      "Supprimer",
    );
  if (a === "rename" || a === "styleSave") {
    return dialog(
      a === "rename" ? "Renommer" : "Enregistrer le style",
      '<input required id="name" maxlength="38" value="' + (a === "rename" ? esc(p.name) : "") + '">',
      () => {
        const name = $("#name").value.trim();
        if (!name) return;
        if (a === "rename") p.name = name;
        else
          session.styles.push({
            name,
            values: Object.fromEntries(
              [
                "style",
                "color",
                "font",
                "motion",
                "size",
                "upper",
                "x",
                "y",
                "z",
                "customBg",
                "background",
                "rounding",
                "bgAlpha",
              ].map((k) => [k, o[k]]),
            ),
          });
        refresh();
        dirty();
      },
    );
  }
  if (a === "eraseStyle") {
    session.styles.splice(+arg, 1);
    dirty();
    inspector();
    return;
  }
  if (a === "transcribe") return transcript(false);
  if (a === "auto") {
    await checkModel();
    return dialog(
      "Montage auto",
      "<p>" +
        tr("Couper les silences, ajouter un léger zoom et sous-titrer les plans sans texte.") +
        "</p><small>" +
        tr(model ? "Transcription locale" : "Sans modèle, seules les coupes et les zooms seront appliqués.") +
        "</small>",
      () => transcript(true),
      "Appliquer",
    );
  }
  if (a === "silence") return cuts();
  if (a === "srt") return $("#srt").click();
  if (a === "seekLine") {
    seek(lines[arg].a);
    select(p.caption);
    return;
  }
  if (a === "export") {
    pause();
    await refreshCompute();
    dialog(
      "Exporter",
      "<p>" +
        p.aspect +
        " · " +
        tc(total) +
        " · MP4 · H.264 / AAC · 30 ips</p><small>" +
        esc(computeLabel()) +
        "</small>" +
        ([...p.clips, ...p.layers].some(
          (o) => o.facecam?.enabled || o.gameplay?.enabled || o.picture?.enabled,
        )
          ? "<small>" +
            tr("Upscale IA actif. Le calcul de chaque image peut allonger fortement l’export.") +
            "</small>"
          : "") +
        "<nav>" +
        b("720p", "movie:720", "download") +
        b("1080p", "movie:1080", "download", "btn primary") +
        (lines.length ? b("SRT", "subtitle", "text") : "") +
        "</nav>",
    );
    return;
  }
  if (a === "movie" || a === "subtitle") {
    const result =
      a === "movie"
        ? await task("Export du clip", () => exportMovie(+arg))
        : await post("srt", new Blob([srt(p)]));
    return dialog(
      "Export terminé",
      "<p>" +
        esc(result.path) +
        "</p>" +
        (result.renderer ? "<small>" + esc(result.renderer) + "</small>" : "") +
        b("Ouvrir le dossier", "reveal", "folder-open"),
    );
  }
  if (a === "reveal") return post("reveal");
  if (a === "keyPrev" || a === "keyNext" || a === "kseek") {
    const list = o.keys?.[property] || [];
    const dest =
      a === "kseek"
        ? +arg
        : a === "keyPrev"
          ? list.filter((k) => k.f < f).at(-1)?.f
          : list.find((k) => k.f > f)?.f;
    if (dest !== undefined) moveKey(dest);
    return;
  }
  if (!total) return;
  remember();
  const active = frameAt(p, pos);
  switch (a) {
    case "style":
      Object.assign(p.caption, session.styles[arg].values);
      break;
    case "newLine": {
      tab = "captions";
      const { c, t } = active,
        s = sourceAt(c, pos - t);
      const list = (p.lines[c.src] ??= []);
      list.push({ a: s, b: Math.min(lib[c.src].frames, s + 60), text: tr("Votre texte") });
      list.sort((l, r) => l.a - r.a);
      selected = p.caption.id;
      break;
    }
    case "removeLine": {
      const l = lines[arg];
      p.lines[l.c.src] = p.lines[l.c.src].filter((x) => x !== l.line);
      break;
    }
    case "key": {
      property = arg;
      const list = o.keys[arg] || [];
      if (list.some((x) => x.f === f)) {
        o[arg] = value(o, arg, f);
        o.keys[arg] = list.filter((x) => x.f !== f);
      } else put(o, arg, f, value(o, arg, f));
      break;
    }
    case "mark":
      p.marks = p.marks.includes(pos) ? p.marks.filter((m) => m !== pos) : [...p.marks, pos];
      break;
    case "normalize":
      update(o, "volume", Math.min(180, Math.round(23000 / Math.max(1, ...(lib[o.src]?.peaks || [])))));
      break;
    case "split": {
      if (p.layers.includes(o) && pos > o.t && pos < o.t + o.n) {
        const second = { ...sliceItem(o, f, o.n), id: uid(), t: pos };
        p.layers.splice(p.layers.indexOf(o), 1, sliceItem(o, 0, f), second);
        selected = second.id;
      } else selected = splitAt(p, pos)?.id || selected;
      break;
    }
    case "delete":
      if (p.layers.includes(o)) p.layers.splice(p.layers.indexOf(o), 1);
      else if (o.kind === "video") removeSpan(p, startOf(o), startOf(o) + o.n);
      else if (o === p.caption) o.visible = false;
      selected = "";
      break;
    case "trimStart":
      removeSpan(p, active.t, pos);
      pos = active.t;
      break;
    case "trimEnd":
      removeSpan(p, pos + 1, active.t + active.c.n);
      break;
    case "raise":
    case "lower": {
      const index = p.layers.indexOf(o),
        step = a === "raise" ? 1 : -1;
      let dest = index + step;
      while (p.layers[dest]?.kind === "audio") dest += step;
      if (index >= 0 && p.layers[dest]) {
        p.layers.splice(index, 1);
        p.layers.splice(dest, 0, o);
      }
      break;
    }
    case "duplicate": {
      const copy = { ...structuredClone(o), id: uid() };
      if (o.kind === "video") {
        if (lengthOf(p) + o.n > MAX) return notice("Durée maximale de 3 min.");
        p.clips.push(copy);
        pos = total;
      } else if (p.layers.includes(o)) {
        copy.y = clamp(copy.y + 5, 0, 100);
        p.layers.push(copy);
      }
      selected = copy.id;
      break;
    }
  }
  refresh();
}
function menu(anchor) {
  const k = anchor.dataset.choice,
    el = $("#options"),
    rect = anchor.getBoundingClientRect();
  el.hidden = false;
  el.dataset.key = k;
  el.innerHTML = fields[k]
    .map((s, i) => '<button role="menuitem" data-option="' + i + '">' + esc(tr(labels[s] || s)) + "</button>")
    .join("");
  el.style.width = Math.max(rect.width, 144) + "px";
  el.style.left = clamp(rect.left, 6, innerWidth - el.offsetWidth - 6) + "px";
  el.style.top = clamp(rect.bottom + 4, 6, innerHeight - el.offsetHeight - 6) + "px";
  el.querySelector("button")?.focus();
}
document.addEventListener("click", (e) => {
  const target = e.target.closest("[data-act],[data-choice],[data-option]");
  const list = $("#options");
  list.hidden = true;
  if (!target) return;
  if (target.dataset.choice) return menu(target);
  if (target.dataset.option != null) {
    const key = list.dataset.key;
    if (key === "soundGroup") {
      fxGroup = fields.soundGroup[+target.dataset.option];
      library();
      return;
    }
    remember();
    change(key, fields[key][+target.dataset.option]);
    refresh();
    return;
  }
  action(target.dataset.act).catch(failure);
});
modal.oncancel = (e) => {
  if (busy) {
    e.preventDefault();
    action("cancel");
  }
};
$("#files").onchange = async (e) => {
  const list = [...e.target.files];
  e.target.value = "";
  try {
    await files(list);
  } catch (err) {
    failure(err);
  }
};
$("#srt").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const list = parseSrt(await file.text()),
    clip = frameAt(p, pos)?.c;
  if (!clip || !list.length) return notice("Aucune ligne trouvée.");
  dialog(
    "Importer les sous-titres",
    "<p>" + tr("Remplacer les lignes de ce média à partir de ses temps source.") + "</p>",
    () => {
      remember();
      p.lines[clip.src] = list;
      selected = p.caption.id;
      refresh();
    },
    "Importer",
  );
};
document.ondragstart = (e) => {
  const asset = e.target.closest("[data-asset]");
  if (asset) e.dataTransfer.setData("application/x-rikai-clip", asset.dataset.asset);
};
document.ondragover = (e) => e.preventDefault();
document.ondrop = (e) => {
  e.preventDefault();
  if (busy || modal.open) return;
  const src = e.dataTransfer.getData("application/x-rikai-clip");
  if (Object.hasOwn(lib, src)) {
    const at = e.target.closest("#lanes") ? frameFrom(e) : null;
    add(src, "text", "", at);
    return;
  }
  files([...e.dataTransfer.files]).catch(failure);
};
let editing = null,
  editingSource = null;
document.addEventListener("input", (e) => {
  const el = e.target,
    d = el.dataset,
    k = d.range || d.number || d.color || d.text;
  if (!k || (el.value === "" && !d.text)) return;
  if (editing !== el) {
    if (k !== "srSplit") remember();
    editing = el;
    editingSource = structuredClone(cfg);
  }
  const v = d.range || d.number ? clamp(+el.value, +el.min, +el.max) : el.value;
  change(k, v);
  if (d.range || d.number) {
    const slider = $('[data-range="' + k + '"]');
    slider.value = v;
    slider.style.setProperty("--fill", (100 * (v - el.min)) / (el.max - el.min) + "%");
    if (d.range) $('[data-number="' + k + '"]').value = v;
    if (cfg.keys?.[k]?.length) property = k;
  }
  pos = clamp(pos, 0, Math.max(0, lengthOf(p) - 1));
  lines = captions(p);
  draw();
});
document.addEventListener("change", (e) => {
  const el = e.target,
    d = el.dataset;
  if (d.check === "frameSnap") {
    session.frameSnap = el.checked;
    dirty();
    return;
  }
  if (d.check) {
    if (d.check !== "srCompare") remember();
    change(d.check, el.checked);
    refresh();
    return;
  }
  if (d.line !== undefined || d.time) {
    const l = lines[+(d.line ?? d.i)];
    if (!l) return;
    remember();
    if (d.time) {
      const v = sourceAt(l.c, Math.round(+el.value * FPS) - l.t);
      l.line[d.time] =
        d.time === "a" ? clamp(v, 0, l.line.b - 1) : clamp(v, l.line.a + 1, lib[l.c.src].frames);
    } else l.line.text = el.value;
    delete l.line.words;
    const updated = captions(p);
    if (
      updated.length !== lines.length ||
      updated.some((row, i) => row.line !== lines[i].line || row.c !== lines[i].c)
    )
      refresh();
    else {
      // Keep the next timing field and the delete button clickable through blur.
      lines = updated;
      for (const [i, row] of lines.entries()) {
        const card = $('.phrase[data-i="' + i + '"]');
        if (!card) continue;
        card.querySelector(".cue").textContent = tc(row.a) + " – " + tc(row.b);
        for (const k of ["a", "b"])
          card.querySelector('[data-time="' + k + '"]').value = (row[k] / FPS).toFixed(2);
        card.querySelector("textarea").value = row.line.text;
      }
      $('[data-act="undo"]').disabled = false;
      $('[data-act="redo"]').disabled = true;
      timeline();
      draw();
    }
    return;
  }
  if (editing === el) {
    editing = null;
    editingSource = null;
    if (d.range === "srSplit" || d.number === "srSplit") return;
    refresh();
    dirty();
  }
});
function frameFrom(e) {
  return clamp(
    Math.round((e.clientX - $("#lanes").getBoundingClientRect().left - 82) / scale),
    0,
    Math.max(0, lengthOf(p) - 1),
  );
}
function coords(e) {
  const r = preview.getBoundingClientRect();
  return [
    ((e.clientX - r.left) / r.width) * preview.width,
    ((e.clientY - r.top) / r.height) * preview.height,
  ];
}
function overlayAt(x, y) {
  return boxes
    .slice()
    .reverse()
    .find((b) => {
      const a = (b.angle * Math.PI) / 180,
        dx = x - b.x,
        dy = y - b.y;
      return (
        Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) <= b.w / 2 &&
        Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) <= b.h / 2
      );
    });
}
function near(v, points, d) {
  if (!snap) return v;
  const nearest = points.sort((a, b) => Math.abs(a - v) - Math.abs(b - v))[0];
  return Math.abs(nearest - v) < d ? nearest : v;
}
document.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || busy || modal.open || e.target.closest("button,[data-act],#layerText")) return;
  if (e.target.id === "divider") {
    drag = { panel: true };
    return;
  }
  const [x, y] = coords(e);
  if (e.target.closest("#mat")) {
    pause();
    const box = overlayAt(x, y);
    const o = (e.target.closest("#handles") ? current() : box?.o) || frameAt(p, pos)?.c;
    if (!o) return;
    if (selected !== o.id) select(o);
    camera = o.kind === "video" && hitCamera(o, local(o), x, y, preview.width, preview.height);
    if (o.kind === "video") {
      inspector();
      if (tab === "format") {
        library();
        draw();
      }
    }
    drag = {
      o,
      x,
      y,
      src: structuredClone(o),
      size: e.target.matches("#handles i"),
      cam: camera,
      pip: camera && isInset(o.layout) && !e.altKey,
    };
  } else if (e.target.id === "curve") {
    const r = e.target.getBoundingClientRect(),
      a = selectedKey(),
      h = a.handles || [0.33, 0, 0.67, 1];
    const distance = (i) =>
      Math.hypot(
        ((e.clientX - r.left) * 440) / r.width - 20 - h[i] * 400,
        ((e.clientY - r.top) * 236) / r.height - 208 + h[i + 1] * 180,
      );
    drag = { curve: r, key: a, i: distance(0) < distance(2) ? 0 : 2 };
  } else if (e.target.closest("#lanes")) {
    const target = e.target.closest("[data-item]"),
      id = target?.dataset.item,
      f = frameFrom(e);
    if (e.target.dataset.key !== undefined) {
      const list = cfg.keys[property],
        index = list.findIndex((k) => k.f === +e.target.dataset.key);
      if (index < 0) return;
      const key = list[index];
      moveKey(key.f);
      drag = {
        point: key,
        x: e.clientX,
        from: key.f,
        min: (list[index - 1]?.f ?? -1) + 1,
        max: (list[index + 1]?.f ?? cfg.n ?? lengthOf(p)) - 1,
      };
      return;
    }
    if (id?.startsWith("line:")) {
      seek(f);
      select(p.caption);
      tab = "captions";
      library();
      return;
    }
    if (!id) {
      drag = { scrub: true };
      seek(f, false);
      return;
    }
    const o = [...p.clips, ...p.layers].find((a) => a.id === id);
    const t = startOf(o);
    if (e.target.dataset.fade) return startFade(e, o, t);
    seek(f, false);
    select(o);
    drag = { lane: true, o, x: e.clientX, src: structuredClone(o), edge: e.target.dataset.edge, t };
  }
});
document.addEventListener("pointermove", (e) => {
  const d = drag;
  if (!d) return;
  if (d.fade) return dragFade(e, d);
  if (d.scrub) {
    seek(frameFrom(e), false);
    return;
  }
  if (d.panel) {
    const height = clamp(innerHeight - e.clientY - 3, 105, Math.max(105, innerHeight - 245));
    document.body.style.setProperty("--track-height", height + "px");
    return;
  }
  if (!d.moved) {
    if ((d.point || d.lane) && Math.abs(e.clientX - d.x) < 3) return;
    if (d.src && !d.lane) {
      const [x, y] = coords(e);
      if (Math.hypot(x - d.x, y - d.y) < 2) return;
    }
    remember();
    d.moved = true;
  }
  const { o, src } = d;
  if (d.point) {
    d.point.f = clamp(d.from + Math.round((e.clientX - d.x) / scale), d.min, d.max);
    pos = startOf(cfg) + d.point.f;
    timeline();
  } else if (d.curve) {
    const r = d.curve,
      h = (d.key.handles ??= [0.33, 0, 0.67, 1]);
    h[d.i] = clamp((((e.clientX - r.left) * 440) / r.width - 20) / 400, 0, 1);
    h[d.i + 1] = clamp((208 - ((e.clientY - r.top) * 236) / r.height) / 180, -0.14, 1.14);
    curveDraw();
  } else if (d.lane) {
    const delta = Math.round((e.clientX - d.x) / scale),
      points = [0, ...p.marks, ...spans(p).map((s) => s.t), lengthOf(p)];
    if (d.edge === "left") {
      const available = o.kind === "video" ? MAX - lengthOf(p) + o.n - src.n : d.t;
      const shift = clamp(
        delta,
        -Math.min(available, src.src && o.kind !== "image" ? Math.floor(src.offset / src.rate) : d.t),
        src.n - 1,
      );
      Object.assign(
        o,
        shift >= 0
          ? sliceItem(src, shift, src.n)
          : { ...src, offset: src.offset + shift * src.rate, n: src.n - shift },
      );
      if (shift < 0) {
        o.keys = structuredClone(src.keys);
        for (const list of Object.values(o.keys)) for (const k of list) k.f -= shift;
        if (!src.src || o.kind === "image") o.offset = 0;
      }
      if (o.kind !== "video") o.t = d.t + shift;
    } else if (d.edge === "right") {
      o.n = clamp(src.n + delta, 1, maxFrames(o));
    } else if (o.kind === "video") {
      const f = frameFrom(e),
        to = frameAt(p, f),
        dest = to && p.clips.indexOf(to.c),
        index = p.clips.indexOf(o);
      if (to && ((dest > index && f >= to.t + to.c.n / 2) || (dest < index && f <= to.t + to.c.n / 2))) {
        p.clips.splice(index, 1);
        p.clips.splice(dest, 0, o);
      }
    } else o.t = clamp(near(d.t + delta, points, 6 / scale), 0, lengthOf(p) - o.n);
    pos = clamp(pos, 0, lengthOf(p) - 1);
    lines = captions(p);
    timeline();
  } else {
    const [x, y] = coords(e),
      t = local(o),
      get = (k) => value(src, k, t);
    if (d.pip) {
      const box = frameSlots(src, t, preview.width, preview.height)[1];
      const [ix, iy] = insetKeys(src.layout);
      update(o, ix, clamp(get(ix) + ((x - d.x) * 100) / (preview.width - box.w), 0, 100));
      update(o, iy, clamp(get(iy) + ((y - d.y) * 100) / (preview.height - box.h), 0, 100));
    } else if (d.size) {
      const w = (get("x") * preview.width) / 100,
        h = (get("y") * preview.height) / 100;
      update(
        o,
        "z",
        clamp(
          Math.round((get("z") * Math.hypot(x - w, y - h)) / Math.max(1, Math.hypot(d.x - w, d.y - h))),
          10,
          500,
        ),
      );
    } else {
      const keys = d.cam ? ["camX", "camY"] : ["x", "y"];
      const v = resourceForVideo(o);
      let w = preview.width,
        h = preview.height,
        middleX = 0.5,
        middleY = 0.5;
      if (v) {
        const slot = frameSlots(src, t, w, h).find((r) => r.cam === d.cam);
        const projection = slotProjection(v, src, t, slot);
        w = slot.w - projection.dw;
        h = slot.h - projection.dh;
        if (tab === "format" && Math.abs(w) < 0.1 && Math.abs(h) < 0.1) {
          moveOutput(o, src, t, slot, x - d.x, y - d.y, v);
        }
        middleX = projection.middleX;
        middleY = projection.middleY;
      }
      for (const [key, delta, size, middle] of [
        [keys[0], x - d.x, w, middleX],
        [keys[1], y - d.y, h, middleY],
      ]) {
        if (Math.abs(size) > 0.1) {
          const next = draggedPan(get(key), delta, size, middle);
          update(o, key, near(Math.round(100 * next) / 100, [50], 1.2));
        }
      }
    }
  }
  draw();
  dirty();
});
function resourceForVideo(o) {
  return o.kind === "video" ? resource(o.src) : null;
}
function finishDrag() {
  if (!drag) return;
  if (drag.fade) fadeBadge?.remove();
  if (drag.moved) dirty();
  if (drag.lane && drag.moved && drag.o.kind === "video" && drag.edge) {
    retimeTracks(p, undo.at(-1).snapshot, drag.o, drag.edge);
  }
  drag = null;
  refresh();
}
document.addEventListener("pointerup", finishDrag);
document.addEventListener("pointercancel", finishDrag);
let lastWheel = 0;
$("#mat").addEventListener(
  "wheel",
  (e) => {
    if (!p || busy || inlineEdit || !p.clips.length || !e.deltaY) return;
    e.preventDefault();
    const o = current() === p || current().kind === "video" ? liveClip() : current();
    if (o.kind === "video" && o !== current()) select(o);
    if (o.kind === "audio") return;
    if (Date.now() - lastWheel > 350) remember();
    lastWheel = Date.now();
    const [x, y] = coords(e);
    const key =
      o.kind === "video" && hitCamera(o, local(o), x, y, preview.width, preview.height) ? "camZ" : "z";
    if (o.kind === "video" && camera !== (key === "camZ")) {
      camera = key === "camZ";
      if (tab === "format") library();
    }
    update(
      o,
      key,
      clamp(
        Math.round(value(o, key, local(o)) - Math.sign(e.deltaY) * (e.shiftKey ? 1 : 5)),
        o.kind === "video" && o.layout !== "Fit" ? 100 : 10,
        500,
      ),
    );
    dirty();
    inspector();
    timeline();
    draw();
  },
  { passive: false },
);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    $("#options").hidden = true;
    if (!modal.open) {
      document.body.classList.remove("large", "frame-settings");
      setInspectorButton();
    }
  }
  if (modal.open || busy || e.target.matches("input,textarea")) return;
  const act = e.ctrlKey
    ? e.code === "KeyZ"
      ? e.shiftKey
        ? "redo"
        : "undo"
      : e.code === "KeyY"
        ? "redo"
        : e.code === "KeyS"
          ? "save"
          : ""
    : {
        Space: "play",
        ArrowLeft: "prev",
        ArrowRight: "next",
        KeyS: "split",
        KeyM: "mark",
        Delete: "delete",
        Home: "goto:0",
        End: "goto:" + Math.max(0, lengthOf(p) - 1),
        Equal: "plus",
        Minus: "minus",
      }[e.code];
  if (!act) return;
  e.preventDefault();
  if (act === "save") save();
  else action(act).catch(failure);
});
tracks.onwheel = (e) => {
  if (e.ctrlKey) {
    e.preventDefault();
    action(e.deltaY < 0 ? "plus" : "minus");
  }
};
window.addEventListener("blur", () => {
  finishDrag();
  if (p) save();
});
window.clipHidden = () => {
  if (p) {
    pause();
    save();
  }
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden) window.clipHidden();
});
window.musicAppearance = (light, language) => {
  locale = language;
  document.documentElement.lang = language;
  document.documentElement.classList.toggle("light", light);
  if (p) refresh();
};
async function init() {
  window.musicAppearance(!!window.rikaiLight, locale);
  const get = (name) => fetch(name).then((r) => r.json());
  const [baseStrings, strings, data] = await Promise.all([
    get("music-locales.json"),
    get("locales.json"),
    get("session"),
  ]);
  dict = { ...baseStrings, ...strings };
  srModels = data.upscalers;
  setCompute(data.compute);
  model = data.model;
  lib = data.library;
  session =
    data.session.version === 1
      ? data.session
      : { version: 1, projects: [project(tr("Mon clip"))], styles: [] };
  p = session.projects.find((o) => o.id === session.current) || session.projects[0];
  selected = p.clips[0]?.id || "";
  await document.fonts.load("700 16px Inter");
  refresh();
  new ResizeObserver(() => {
    syncPill($("#tabs"));
    resize();
    timeline();
  }).observe($("#screen"));
  window.ipc?.postMessage("clips-ready");
}
