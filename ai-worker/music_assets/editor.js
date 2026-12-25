"use strict";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const key = location.pathname.split("/").pop(),
  headers = { "X-Rikai-Editor": key };
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
let locale = window.rikaiLocale || "fr",
  dict = {},
  frame,
  tab = "Apparence",
  mat = "Transparent",
  menu,
  replayTimer,
  testing = false;
let noticeTimer,
  saveTimer,
  saving = false,
  revision = -1;
const patches = new Map(),
  dirty = new Map();
const tr = (s) =>
  dict[s]?.[["en", "es", "ru", "ja", "zh"].indexOf(locale)] || s;
const icon = (n) =>
  '<i aria-hidden="true" class="ic" style="--art:url(/asset/' +
  n +
  '.svg)"></i>';
function button(label, act, glyph = "", style = "btn") {
  return (
    '<button type="button" class="' +
    style +
    '" data-act="' +
    act +
    '">' +
    (glyph ? icon(glyph) : "") +
    esc(tr(label)) +
    "</button>"
  );
}
function tool(label, act, glyph) {
  return (
    '<button class="quiet square" data-act="' +
    act +
    '" aria-label="' +
    esc(tr(label)) +
    '" data-tip="' +
    esc(tr(label)) +
    '">' +
    icon(glyph) +
    "</button>"
  );
}
const tabIcons = {
  Apparence: "sliders-3-vertical",
  Animations: "media-play",
  Visibilité: "clock-rotate-anticlockwise",
  Diffusion: "music-note",
  Placement: "layout-sidebar",
  Raccourcis: "applications",
  Profils: "bookmark",
};
const options = {
  greeting: terminalGreetings,
  direction: ["Horaire", "Antihoraire"],
  tone: ["Sombre", "Clair"],
  font: window.rikaiFonts || ["Inter", "Segoe UI", "Arial"],
  idleMode: ["Afficher la carte", "Masquer la carte"],
  enter: ["Dépliage", ...widgetMotions, ...studioMotions],
  exit: ["Retour en pochette", ...widgetMotions, ...studioMotions],
  change: ["Relève verticale", ...widgetMotions, ...studioMotions],
  ...studioOptions,
};
let cfg = {},
  lastMessage = "";
function field(label, k, value = cfg[k]) {
  return (
    '<div class="field"><span>' +
    esc(tr(label)) +
    '</span><button class="choice" data-choice="' +
    k +
    '" aria-label="' +
    esc(tr(label)) +
    '" aria-haspopup="listbox" aria-expanded="false"><span>' +
    esc(k === "font" ? value : tr(value)) +
    "</span>" +
    icon("chevron-down") +
    "</button></div>"
  );
}
function toggle(label, k) {
  return (
    '<label class="graphics"><input type="checkbox" role="switch" data-check="' +
    k +
    '" ' +
    (cfg[k] ? "checked " : "") +
    "><span>" +
    esc(tr(label)) +
    "</span></label>"
  );
}
function range(label, k, min, max, step, unit, value = cfg[k]) {
  return (
    '<div class="budget"><span><label for="range-' +
    k +
    '">' +
    esc(tr(label)) +
    '</label><span class="slider-number"><input type="number" aria-label="' + esc(tr(label)) +
    '" data-number="' + k + '" min="' + min + '" max="' + max + '" step="' + step +
    '" value="' + value + '">' + unit + '</span></span><input id="range-' +
    k +
    '" type="range" min="' +
    min +
    '" max="' +
    max +
    '" step="' +
    step +
    '" value="' +
    value +
    '" data-range="' +
    k +
    '" data-unit="' +
    unit +
    '" style="--fill:' +
    (100 * (value - min)) / (max - min) +
    '%"></div>'
  );
}
function textField(label, k) {
  return (
    '<label class="field">' +
    esc(tr(label)) +
    '<input maxlength="100" data-text="' +
    k +
    '" value="' +
    esc(cfg[k]) +
    '"></label>'
  );
}
function section(title, body) {
  return (
    '<section class="prefsection"><h3>' +
    esc(tr(title)) +
    "</h3>" +
    body +
    "</section>"
  );
}
function dependent(key, shown, contents) {
  return (
    '<div class="dependent" data-depends="' +
    key +
    '"' +
    (shown ? "" : " hidden") +
    ">" +
    contents +
    "</div>"
  );
}
function currentCover() {
  return cfg.covers[cfg.layout] || defaultCovers[cfg.layout] || "Pochette";
}
function skinChoices(player) {
  const values = player ? Object.keys(widgetLayouts) : coverModes;
  const selected = player ? cfg.layout : currentCover();
  const group = player ? "widget-layout" : "widget-cover";
  const label = player ? "Apparence du lecteur" : "Apparence de la pochette";
  const tiles = values.map((value, i) => {
    const id = player ? widgetLayouts[value].id : ["image", "canvas", "disc", "cd-art", "cd-mirror", "none"][i];
    return '<label class="skin-option"><input type="radio" name="' + group + '" value="' + esc(value) + '"' +
      (selected === value ? " checked" : "") + '><span class="skin-card"><span aria-hidden="true" class="sketch k-' + id +
      '"><b></b><i></i><em></em><s></s></span><span class="skin-name">' + esc(tr(value)) + '</span></span></label>';
  }).join("");
  return '<div class="skin-picker ' + (player ? "players" : "covers") + '" role="radiogroup" aria-label="' + esc(tr(label)) + '">' + tiles + '</div>';
}
function controls() {
  if (studioTabs[tab]) return studioTabs[tab]();
  if (tab === "Animations") {
    const motion = (name, k) =>
      '<div class="motion-row">' +
      field(name, k) +
      button("", "test-" + k, "media-play", "btn square") +
      "</div>";
    return (
      section(
        "Transitions",
        motion("Entrée", "enter") +
          motion("Sortie", "exit") +
          motion("Changement de morceau", "change"),
      ) +
      section(
        "Durée du mouvement",
        range("Durée", "duration", 100, 1000, 1, "ms") +
          "<small>" +
          esc(tr("Choisissez une transition pour la voir dans l’aperçu.")) +
          "</small>",
      ) + motionControls()
    );
  }
  if (tab === "Visibilité") {
    return (
      section(
        "Pendant la lecture",
        toggle("Masquer en pause", "hidePause") +
          dependent(
            "hidePause",
            cfg.hidePause,
            range("Délai après la pause", "pauseDelay", 0, 30, 1, "s"),
          ) +
          toggle("Afficher uniquement au changement de morceau", "onlyChange") +
          visibilityControls(),
      ) +
      section(
        "Aucune musique",
        field("Widget au repos", "idleMode") +
          (cfg.idleMode === "Afficher la carte"
            ? textField("Titre de remplacement", "idleTitle") +
              textField("Artiste de remplacement", "idleArtist") +
              '<div class="music-artline">' +
              (cfg.idleArt
                ? '<img alt="" src="' + esc(widgetArt(cfg.idleArt)) + '">'
                : "") +
              button(
                cfg.idleArt ? "Changer la pochette" : "Choisir une pochette",
                "upload",
                "folder-open",
              ) +
              (cfg.idleArt
                ? tool("Retirer la pochette", "remove", "xmark")
                : "") +
              "</div>"
            : ""),
      )
    );
  }
  const layoutId = widgetLayouts[cfg.layout].id, cover = currentCover();
  const themed = ["cassette", "xp", "cmd", "discord"].includes(layoutId);
  const minimal = layoutId === "minimal";
  const art = skinChoices(false)
    + (cover === "Canvas" || cfg.background === "Canvas"
      ? toggle("Utiliser Spotify pour Windows avec Spicetify", "canvasLocal")
        + dependent("canvasLocal", cfg.canvasLocal,
            '<small class="music-review-note">' + esc(tr("Installez une fois l’extension privée générée par Rikai dans Spicetify. Ne partagez pas ce fichier."))
            + '<br><code>%LOCALAPPDATA%\\Rikai\\music\\rikai-canvas.js</code></small>')
        + toggle("Rechercher les Canvas en direct", "canvasLookup")
        + '<small class="music-review-note">'
        + esc(tr("Pour tous les lecteurs en mode Canvas, Rikai envoie le titre et l’artiste à artwork.boidu.dev. La vidéo est lue depuis Spotify."))
        + '</small>'
        + dependent("canvasLookup", cfg.canvasLookup, toggle("Envoyer aussi l’album et la durée pour identifier la bonne version", "canvasDetails"))
        + '<small class="music-review-note" role="status" data-canvas-note></small>'
      : "")
    + (["Vinyle", "CD illustré", "CD miroir"].includes(cover) ? toggle("Faire tourner le disque", "spin") + dependent("spin", cfg.spin, field("Sens de rotation", "direction")) : "")
    + (layoutId === "radio" && cover !== "Aucune" ? range("Grain argentique", "radioGrain", 0, 100, 1, "%") : "")
    + (!minimal && cover !== "Aucune" ? toggle("Halo derrière la pochette", "glow") : "")
    + (!minimal && !themed && cover !== "Aucune" ? toggle("Fond de pochette flouté", "blur") : "");
  const colors = field("Thème du widget", "tone") + toggle("Couleur de la pochette", "dynamic")
    + dependent("dynamic", !cfg.dynamic, colorField("color"))
    + dependent("paletteAvailable", cfg.dynamic, toggle("Palette de la pochette", "palette"))
    + toggle("Fond animé", "ambient");
  const textControls = (themed ? "" : field("Famille de caractères", "font") + "<div>" + button("Charger les polices installées", "fonts", "text", "link") + "</div>")
    + (minimal ? colorField("minimalText") : "") + range("Taille du titre", "size", 14, 28, 1, "px")
    + range("Taille de l’artiste", "artistSize", 10, 18, 1, "px");
  const variant = layoutId === "cinema" ? noteStudio("Pour une vidéo en plein cadre, choisissez Canvas dans Arrière-plan.")
    : layoutId === "island" ? toggle("Réduire en capsule", "islandCompact")
      + dependent("islandCompact", cfg.islandCompact, seconds("Réduire après", "islandDelay", 2, 30))
    : ["liquid", "glass"].includes(layoutId) ? range("Réfraction", "glassDepth", 0, 100, 1, "%") : "";
  return section("Apparence du lecteur", skinChoices(true) + variant) + section("Apparence de la pochette", art) + artControls()
    + (themed || minimal ? "" : section("Couleurs", colors))
    + (layoutId === "cmd" ? section("Invite de commandes", field("Message du terminal", "greeting")
      + '<small class="music-review-note">' + esc(tr("Le lecteur CMD affiche le nom de votre profil Spotify sur le stream.")) + "</small>") : "")
    + section("Texte", textControls)
    + (["minimal", "xp", "cmd"].includes(layoutId) ? "" : section("Lecture", toggle("Indicateur de lecture animé", "indicator")
      + (layoutId === "classic" && cover !== "Aucune" ? range("Espacement des panneaux", "gap", 0, 16, 1, "px") : "")));

}
function updateControls() {
  const expanded = $$("details[open][data-fold]").map(el=>el.dataset.fold);
  $("#controls").innerHTML = controls();
  updateBroadcastStatus();
  drawCurve();
  for (const fold of $$("details[data-fold]")) fold.open = expanded.includes(fold.dataset.fold);
  $(".music-stage").classList.toggle("placing",tab === "Placement");
  updateGuides();
  for (const [k, l] of [
    ["enter", "Entrée"],
    ["exit", "Sortie"],
    ["change", "Changement de morceau"],
  ]) {
    const b = $('[data-act="test-' + k + '"]');
    if (b) b.dataset.tip = b.ariaLabel = tr("Rejouer") + " · " + tr(l);
  }
}
function syncPill() {
  const t = $(".tab[aria-selected=true]"),
    p = $(".strip-pill");
  if (t && p) {
    p.style.transform = "translateX(" + t.offsetLeft + "px)";
    p.style.width = t.offsetWidth + "px";
  }
}
function layout() {
  widgetDispose($(".music-stage .music-widget"));
  closeMenu(false);
  const tabs = Object.entries(tabIcons)
    .map(
      ([name, glyph], i) =>
        '<button role="tab" class="tab" id="mt-' +
        i +
        '" aria-controls="controls" aria-selected="' +
        (name === tab) +
        '" tabindex="' +
        (name === tab ? 0 : -1) +
        '" data-tab="' +
        name + '" aria-label="' + esc(tr(name)) + '" data-tip="' + esc(tr(name)) + '">' +
        icon(glyph) + "<span>" +
        esc(tr(name)) +
        "</span></button>",
    )
    .join("");
  $("#main").innerHTML =
    '<section class="spotify-page"><div class="pagehead"><div><h1>' +
    esc(tr("Musique en direct")) +
    "</h1><p>" +
    esc(tr("Personnalisez le widget musical de votre scène OBS.")) +
    '</p></div><div class="actions">' +
    tool("Journal du stream", "journal", "clock-rotate-anticlockwise") +
    (frame.clientConfigured && !frame.account
      ? tool("Changer d’application Spotify", "application", "sliders-3-vertical")
      : "") +
    button(
      frame.account ? "Spotify connecté" : "Connecter Spotify",
      "account",
      "music-note",
      frame.account ? "btn" : "btn primary",
    ) +
    '</div></div>' +
    '<div class="music-layout"><section class="panel reader music-config"><div class="strip-scroll"><div class="tabs strip" role="tablist"><i class="strip-pill"></i>' +
    tabs +
    '</div></div><div class="music-controls" id="controls" role="tabpanel"></div></section>' +
    '<aside class="music-side"><section class="panel music-preview"><div class="music-pane-head"><h2>' +
    icon("layout-sidebar") +
    esc(tr("Aperçu OBS")) +
    '</h2><div class="music-bg-picker">' +
    ["Transparent", "Sombre", "Clair"]
      .map(
        (m, i) =>
          '<button data-mat="' +
          m +
          '" aria-label="' +
          esc(tr("Fond de l’aperçu") + " · " + tr(m)) +
          '" data-tip="' +
          esc(tr(m)) +
          '" aria-pressed="' +
          (mat === m) +
          '"><i class="' +
          ["transparent", "dark", "lightmat"][i] +
          '"></i></button>',
      )
      .join("") +
    "</div></div>" +
    '<div class="music-stage" data-mat="' +
    mat +
    '"><div class="mw-viewport"><div class="music-widget"></div></div><span class="music-stage-note" aria-live="polite"></span></div><div class="music-preview-foot"><div><strong id="music-status"></strong><small id="music-caption"></small><button class="link" data-act="track" hidden>Spotify ↗</button></div><div class="actions" id="music-transport"></div></div></section>' +
    '<section class="panel music-source"><div><h3>' +
    esc(tr("Source navigateur OBS")) +
    "</h3><small>" +
    '<button class="link profile-link" data-act="profiles">' + esc(frame.profiles.find(p=>p.id===frame.selected).name) + " " + icon("chevron-down") + "</button>" +
    '</small><small id="source-status" role="status"></small></div>' +
    '<div class="copy-action"><span class="copy-size" aria-hidden="true"></span>' +
    button("Copier l’adresse", "copy", "duplicate") +
    "</div></section></aside></div></section>";
  $(".music-stage .music-widget").addEventListener("canvas-unavailable", () => {
    const note = $("[data-canvas-note]");
    if (note) {
      note.hidden = false;
      note.textContent = tr("Canvas indisponible. La pochette reste affichée.");
    }
  });
  $(".music-stage .music-widget").addEventListener("canvas-playing", () => {
    const note = $("[data-canvas-note]");
    if (note && ["ready", "local"].includes(frame.canvasState)) {
      note.hidden = false;
      note.textContent = tr(frame.canvasState === "local" ? "Canvas actif · Spotify Windows" : "Canvas actif · Spotify");
    }
  });
  updateControls();
  syncPill();
  paint();
  $("#controls").setAttribute(
    "aria-labelledby",
    $(".tab[aria-selected=true]").id,
  );
}
function paint(event = "", preview = false) {
  const root = $(".music-stage .music-widget");
  if (!root || (!preview && testing)) return;
  let track = frame.track;
  if (preview && event === "change")
    track =
      root.querySelector(".mw-title strong")?.textContent === "Clair de Terre"
        ? {
            title: "Lisière",
            artist: "Sillage",
            art: "/asset/cover1.jpg",
            tint: "#a48cca",
          }
        : {
            title: "Clair de Terre",
            artist: "Atlas nocturne",
            art: "/asset/cover2.jpg",
            tint: "#6b8eb2",
          };
  if (!preview && frame.play === "idle")
    track = {
      ...track,
      title: cfg.idleTitle,
      artist: cfg.idleArtist,
      art: cfg.idleArt,
      tint: cfg.idleTint,
    };
  if ((preview || editingLayer || tab === "Placement") && frame.play === "unknown") {
    track = {title:"Lisière",artist:"Sillage",art:"/asset/cover1.jpg",tint:"#a48cca"};
  }
  const note = $("[data-canvas-note]");
  if (note) {
    let message = "";
    if (!track.spotify && /^\/asset\/cover[0-2]\.jpg$/.test(track.art))
      message = "Boucle vidéo de démonstration.";
    else if (track.spotify && cfg.canvasLocal && frame.visible && !cfg.canvasLookup && frame.canvasState !== "local")
      message = "En attente du Canvas de Spotify pour Windows…";
    else if (track.spotify && cfg.canvasLookup && frame.visible && frame.canvasState !== "local") {
      if (frame.canvasState === "loading") message = "Recherche du Canvas…";
      else if (["limited", "error"].includes(frame.canvasState)) message = "Recherche temporairement indisponible. Rikai réessaiera automatiquement.";
      else if (frame.canvasState === "mismatch") message = "Aucun résultat pour cette version du morceau.";
      else if (frame.canvasState !== "ready") message = "Canvas indisponible. La pochette reste affichée.";
    }
    if (track.spotify && frame.visible && ["ready","local"].includes(frame.canvasState)) {
      message = root.dataset.film === "true" ? (frame.canvasState === "local" ? "Canvas actif · Spotify Windows" : "Canvas actif · Spotify") :
        root.querySelector(".mw-film")?.error ? "Erreur de lecture du Canvas" : "Canvas disponible";
    }
    note.textContent = tr(message);
    note.hidden = !message;
  }
  if (track.canvas && !(frame.canvasState === "local" ? cfg.canvasLocal : cfg.canvasLookup))
    track = { ...track, canvas: null };
  const visual = {...cfg, positions:cfg.positions[cfg.layout] || {}, cover:currentCover(), listener: frame.account ? frame.cfg.listener : "Camille"};
  const elapsed = frame.elapsed + (frame.play === "playing" ? (performance.now() - frame.received) / 1000 : 0);
  widgetView(root, { ...frame, elapsed, track, cfg:visual, play: frame.play, visible: preview ? event !== "out" : frame.visible,
    ...layerSample(visual),
    ...(tab === "Placement" ? {mode:"full", visible:true, next:null, history:null, qr:partId("_target")==="qr" ? (frame.qr || placementQR) : null} : {}),
    ...(document.hidden ? {visible:false,suspended:true} : {}) }, event);
  updateGuides();
  $(".copy-size").textContent = sourceDimensions(cfg);
  const output = !frame.account ? "Connecter Spotify" : frame.play === "unknown"
    ? "En attente de Spotify" : !frame.visible ? "Widget masqué" : "";
  $("#source-status").textContent = [
    tr(frame.sourceConnected ? "Source connectée" : "Source non détectée"),
    tr(output),
  ].filter(Boolean).join(" · ");
  updateBroadcastStatus();
  const status = tr(
    { playing: "En lecture", paused: "En pause", idle: "Aucune lecture", unknown: "En attente de Spotify" }[
      frame.play
    ],
  );
  $("#music-status").textContent = frame.account
    ? status
    : tr("Morceau d’exemple");
  $("#music-caption").textContent =
    tr(frame.message) ||
    (frame.account ? "Spotify" : status + " · " + tr("Démonstration"));
  const trackLink = $('[data-act="track"]');
  trackLink.hidden = !frame.track.url || !frame.account;
  if (!trackLink.hidden && !frame.message) $("#music-caption").textContent = "";
  $(".music-stage-note").textContent = preview
    ? tr(
        { in: "Entrée", out: "Sortie", change: "Changement de morceau" }[event],
      )
    : showingSample()
      ? tr("Démonstration") + " · " + tr(auxiliary[editingLayer.part])
      : frame.visible || tab === "Placement" ? "" : tr("Widget masqué");
  const content = frame.account
    ? ""
    : tool(
        frame.play === "playing" ? "Simuler une pause" : "Simuler la lecture",
        "play",
        frame.play === "playing" ? "media-pause" : "media-play",
      ) +
      tool("Simuler le morceau suivant", "next", "arrow") +
      tool("Simuler aucune lecture", "idle", "shape-square");
  if ($("#music-transport").innerHTML !== content)
    $("#music-transport").innerHTML = content;
}
let lastBindings;
function syncBindings() {
  const bindings=window.rikaiKeys;
  if (!frame || !bindings || JSON.stringify(bindings)===lastBindings) return;
  post("studio",{action:"bindings",bindings}).then(()=>lastBindings=JSON.stringify(bindings)).catch(()=>{});
}
window.addEventListener("focus",syncBindings);
document.addEventListener("visibilitychange",()=>{
  if (!frame) return;
  syncBindings();
  clearTimeout(replayTimer);
  testing=false;
  paint();
});
function apply(frameNew) {
  if (frameNew.rev <= revision && frame) return;
  frameNew.received = performance.now();
  const studioChanged = !frame || ["profiles","selected","presets","keys","variants","conflicts"].some(k=>JSON.stringify(frameNew[k])!==JSON.stringify(frame[k]));
  if (frame && frame.selected !== frameNew.selected) {
    clearTimeout(replayTimer);
    testing = false;
    picking = null;
    closeBroadcast();
    undoPositions.length = redoPositions.length = 0;
    dirty.clear();
    patches.clear();
  }
  const first = !frame,
    newLayout = first || frameNew.account !== frame.account || frameNew.clientConfigured !== frame.clientConfigured;
  const event =
    !first && frame.sequence !== frameNew.sequence ? frameNew.event : "";
  const journalChanged = frame?.journalRevision !== frameNew.journalRevision;
  frame = frameNew;
  if (journalChanged && journalOpen) refreshJournal();
  revision = frame.rev;
  if (frame.message && frame.message !== lastMessage) {
    accountDialog("closed");
    notify(frame.message);
  }
  lastMessage = frame.message;
  const previous = cfg;
  cfg = { ...frame.settings, ...Object.fromEntries(dirty) };
  if (newLayout) {
    layout();
    if (first) {
      window.ipc?.postMessage("music-ready");
      syncBindings();
    }
    if (frame.account) accountDialog("closed");
  } else {
    $(".profile-link").firstChild.textContent = frame.profiles.find(p=>p.id===frame.selected).name+" ";
    if (studioChanged || Object.keys(cfg).some(k => typeof cfg[k] === "object" ? JSON.stringify(cfg[k]) !== JSON.stringify(previous[k]) : cfg[k] !== previous[k])) {
      closeMenu(false);
      updateControls();
    }
    paint(event);
  }
}
function testMotion(key) {
  previewRequest++;
  clearTimeout(replayTimer);
  testing = true;
  paint({ enter: "in", exit: "out", change: "change" }[key], true);
  replayTimer = setTimeout(
    () => {
      testing = false;
      paint(key==="exit" && frame.visible ? "in" : "");
    },
    Math.max(cfg.duration,...["panel","cover","title","artist"].map(part=>{const m=motionSettings(cfg,key,part);return m.duration+m.delay})) + (key === "change" ? 900 : key === "exit" ? 380 : 60),
  );
}
function change(key, value, rebuild = false) {
  if (key.startsWith("_")) return studioChange(key,value,rebuild);
  if (Object.hasOwn(phases,key) && value!==cfg[key]) {
    // Bind legacy per-element settings to the preset they were authored with.
    const motion={...cfg.motion};
    for(const part of ["panel","cover","title","artist"]){
      const old=key+"."+part;
      if(!motion[old])continue;
      motion[motionKey(cfg,key,part)]??=motion[old];
      delete motion[old];
    }
    if(Object.keys(cfg.motion).some(k=>!motion[k])) change("motion",motion);
    localStudio._phase=phases[key];
    if(motionPart() in auxiliary) localStudio._part="Pochette";
  }
  cfg[key] = value;
  if (tab === "Diffusion") {
    const part = Object.keys(auxiliary).find(k => key.startsWith(k));
    if (part && key !== part && openBroadcast.has(part) && (editingLayer?.part !== part || testing))
      focusLayer(part);
  }
  patches.set(key, value);
  dirty.set(key, value);
  if (!saveTimer) saveTimer = setTimeout(flush, 90);
  if (rebuild) updateControls();
  paint();
}
async function post(path, data) {
  const r = await fetch("/api/" + path, {
    method: "POST",
    headers: { ...headers, "X-Rikai-Profile":frame.selected, "Content-Type": "application/json" },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(18000),
  });
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    throw Object.assign(Error(d.error || "Service musical indisponible"),{status:r.status});
  }
  return r.json();
}
async function flush() {
  clearTimeout(saveTimer); saveTimer = 0;
  if (saving || !patches.size) return;
  saving = true;
  const owner = frame.selected;
  const batch = new Map(patches);
  patches.clear();
  try {
    const result = await post("settings", Object.fromEntries(batch));
    for (const [k, v] of batch)
      if (dirty.get(k) === v && !patches.has(k)) dirty.delete(k);
    apply(result);
  } catch (e) {
    if (frame.selected !== owner) return;
    if (e.status === 400 || e.status === 413) {
      for (const [key,value] of batch) if (dirty.get(key)===value) dirty.delete(key);
      cfg = {...frame.settings, ...Object.fromEntries(dirty)};
      updateControls();
      paint();
      notify(e.message);
      if (patches.size) saveTimer = setTimeout(flush,90);
      return;
    }
    for (const [k, v] of batch) if (!patches.has(k)) patches.set(k, v);
    notify(e.message);
    saveTimer = setTimeout(flush, 2000);
    return;
  } finally {
    saving = false;
  }
  if (patches.size) flush();
}
function notify(msg) {
  const n = $("#notice");
  n.textContent = tr(msg);
  n.hidden = false;
  clearTimeout(noticeTimer);
  const copied = msg === "Adresse copiée.";
  const hint = $(".copy-action");
  hint?.classList.toggle("copied", copied);
  if (copied) n.setAttribute("aria-label", n.textContent + " " + $(".copy-size").textContent);
  else n.removeAttribute("aria-label");
  noticeTimer = setTimeout(() => {
    n.hidden = true;
    hint?.classList.remove("copied");
  }, 3200);
}
function closeMenu(focus = true) {
  if (menu) {
    const b = menu.anchor;
    menu.remove();
    menu = null;
    b.setAttribute("aria-expanded", "false");
    if (focus) b.focus();
  }
}
function openMenu(anchor) {
  if (menu?.anchor === anchor) {
    closeMenu();
    return;
  }
  closeMenu(false);
  const k = anchor.dataset.choice;
  let values = options[k];
  if (k === "font") values = [...new Set(["Inter", cfg.font, ...values])];
  menu = document.createElement("div");
  menu.className = "popover";
  menu.setAttribute("role", "listbox");
  menu.anchor = anchor;
  menu.innerHTML = values
    .map(
      (v) =>
        '<button role="option" aria-selected="' +
        (studioValue(k) === v) +
        '" data-value="' +
        esc(v) +
        '">' +
        esc(k === "font" ? v : tr(v)) +
        (studioValue(k) === v ? icon("check") : "") +
        "</button>",
    )
    .join("");
  document.body.append(menu);
  anchor.setAttribute("aria-expanded", "true");
  const box = anchor.getBoundingClientRect();
  menu.style.width = box.width + "px";
  menu.style.left = box.left + "px";
  menu.style.top =
    (box.bottom + menu.offsetHeight + 6 < innerHeight
      ? box.bottom + 5
      : Math.max(4, box.top - 5 - menu.offsetHeight)) + "px";
  menu.querySelector("[aria-selected=true]")?.focus({ preventScroll: true });
}
let closingDialog;
function closeMusicDialog(){
  const d=$("#music-dialog");
  if(!d.open||closingDialog)return;
  if(matchMedia("(prefers-reduced-motion: reduce)").matches){d.close();return;}
  const focus=document.activeElement;
  d.classList.add("leaving");
  closingDialog=d.animate([{opacity:getComputedStyle(d).opacity,transform:getComputedStyle(d).transform},
    {opacity:0,transform:"translateY(5px) scale(.985)"}],{duration:180,easing:"cubic-bezier(.4,0,.8,.45)",fill:"both"});
  closingDialog.onfinish=()=>{
    closingDialog.cancel();closingDialog=null;
    d.classList.remove("leaving");
    d.close();
    if(focus && document.activeElement===document.body) $(".tab[aria-selected=true]")?.focus({preventScroll:true});
  };
}
$("#music-dialog").addEventListener("cancel",e=>{e.preventDefault();closeMusicDialog()});
function dialog(title, body) {
  closingDialog?.cancel();closingDialog=null;
  $("#music-dialog").classList.remove("leaving");
  const d = $("#music-dialog");
  d.setAttribute("aria-label", tr(title));
  d.innerHTML =
    '<div class="line"><h2>' +
    esc(tr(title)) +
    "</h2>" +
    tool("Fermer", "close", "xmark") +
    '</div><div class="stack">' +
    body +
    "</div>";
  if (!d.open) d.showModal();
}
let journalOpen = false, journalRequest = 0;
async function refreshJournal() {
  const request = ++journalRequest;
  try {
    const response = await fetch("/api/journal", {headers, cache:"no-store"});
    if (!response.ok) throw Error();
    const {entries, demo} = await response.json();
    if (!journalOpen || request !== journalRequest) return;
    if (window.ipc) {
      window.ipc.postMessage("music-journal:" + JSON.stringify({entries, demo}));
      return;
    }
    const list = $("#stream-entries");
    if (!list) return;
    $("#stream-session").textContent = tr(demo ? "Session de démonstration" : "Depuis le début de la session");
    list.innerHTML = entries.length ? entries.map(({seconds, title, artist}) => {
      const elapsed = [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60].map(n => String(n).padStart(2, "0")).join(":");
      const name = esc(title), by = esc(artist);
      return '<li><time>'+elapsed+'</time><span class="journal-track"><strong dir="auto" title="'+name+'">'+name+'</strong>'
        +(name && by ? '<span aria-hidden="true" class="journal-dot">·</span>' : '')+'<small dir="auto" title="'+by+'">'+by+'</small></span></li>';
    }).join("") : '<li>'+esc(tr("Aucun morceau joué dans cette session."))+'</li>';
  } catch { if (journalOpen && request === journalRequest) notify("Service musical indisponible"); }
}
function openJournal() {
  journalOpen = true;
  if (window.ipc) window.ipc.postMessage("music-dialog:journal");
  else dialog("Journal du stream", '<small id="stream-session"></small><ol id="stream-entries"></ol>');
  refreshJournal();
}
window.musicJournalClosed = () => { journalOpen = false; journalRequest++; };
$("#music-dialog").addEventListener("close", window.musicJournalClosed);
function accountDialog(kind) {
  if (window.ipc) {
    window.ipc.postMessage("music-dialog:" + kind);
    return;
  }
  if (kind === "closed") {
    if (!journalOpen) closeMusicDialog();
    return;
  }
  if (kind === "setup") {
    dialog("Votre application Spotify",
      '<form id="spotify-setup" class="stack"><p>' +
      esc(tr("Dans Spotify Developer Dashboard, créez une application avec la Web API et ajoutez cette adresse de retour.")) +
      '</p><code>http://127.0.0.1:43821/</code>' +
      button("Ouvrir le Dashboard Spotify", "dashboard", "", "link") +
      '<label class="field">Spotify Client ID<input name="client" required pattern="[a-fA-F0-9]{32}" autocomplete="off" spellcheck="false" aria-describedby="client-hint"></label>' +
      '<small id="client-hint">' + esc(tr("Le Client ID reste sur ce PC. Gardez le Client Secret pour vous.")) +
      '</small><div class="actions">' + button("Annuler", "close") +
      '<button type="submit" class="btn primary">' + esc(tr("Connecter Spotify")) + '</button></div></form>');
    $("#spotify-setup").elements.client.focus();
    return;
  }
  if (kind === "account")
    return dialog(
      "Compte Spotify",
      button("Déconnecter Spotify", "disconnect", "music-note"),
    );
  dialog(
    "Connecter Spotify",
    "<p>" + esc(tr("Terminez la connexion dans votre navigateur.")) + "</p>",
  );
}
// Capture on intent so the native backdrop is usually ready before the click.
for (const event of ["pointerover", "focusin", "pointerdown"]) {
  document.addEventListener(event, (e) => {
    if (e.target.closest('[data-act="account"],[data-act="application"],[data-act="journal"],[data-choice="font"]'))
      window.ipc?.postMessage("music-prepare-dialog");
  });
}
let authorizing = false;
async function authorize(client) {
  if (authorizing) return;
  authorizing = true;
  accountDialog("waiting");
  try {
    if (client) apply(await post("application", {client}));
    await post("login", {});
  } catch (error) {
    accountDialog("closed");
    notify(error.message);
  } finally {
    authorizing = false;
  }
}
window.musicAuthorize = authorize;
function account() {
  if (frame.account) return accountDialog("account");
  if (!frame.clientConfigured) return accountDialog("setup");
  return authorize();
}
document.addEventListener("submit", (event) => {
  const form = event.target;
  if (form.id !== "spotify-setup") return;
  event.preventDefault();
  authorize(form.elements.client.value.trim());
});
window.musicDisconnect = async () => {
  try {
    await post("disconnect", {});
    accountDialog("closed");
  } catch (e) {
    notify(e.message);
  }
};
window.musicPickFont = (font) => {
  if (font) change("font", font, true);
  document
    .querySelector('[data-choice="font"]')
    ?.focus({ preventScroll: true });
};

async function upload(file) {
  if (!file) return;
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 12 * 1024 * 1024
  )
    throw Error("Choisissez une image PNG, JPEG ou WebP de moins de 12 Mo.");
  const img = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 360;
    const c = canvas.getContext("2d"),
      n = Math.min(img.width, img.height);
    c.drawImage(
      img,
      (img.width - n) / 2,
      (img.height - n) / 2,
      n,
      n,
      0,
      0,
      360,
      360,
    );
    const d = c.getImageData(0, 0, 360, 360).data;
    let r = 0,
      g = 0,
      b = 0,
      count = 0;
    for (let i = 0; i < d.length; i += 64) {
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
      count++;
    }
    change(
      "idleTint",
      "#" +
        [r, g, b]
          .map((x) =>
            Math.round(x / count)
              .toString(16)
              .padStart(2, "0"),
          )
          .join(""),
    );
    change("idleArt", canvas.toDataURL("image/jpeg", 0.84), true);
  } finally {
    img.close();
  }
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button,a");
  if (menu && !e.target.closest(".popover,[data-choice]")) closeMenu(false);
  if (!b) return;
  try {
    if (b.dataset.tab) {
      previewRequest++;
      clearTimeout(replayTimer);
      testing = false;
      if (tab !== b.dataset.tab) {
        closeBroadcast();
        picking = null;
        if (b.dataset.tab === "Placement") localStudio._target = partNames.widget;
      }
      tab = b.dataset.tab;
      for (const t of $$("[data-tab]")) {
        const a = b === t;
        t.tabIndex = a ? 0 : -1;
        t.setAttribute("aria-selected", String(a));
      }
      $("#controls").setAttribute("aria-labelledby", b.id);
      syncPill();
      updateControls();
      paint();
      return;
    }
    if (b.dataset.choice === "font" && window.ipc) {
      const r = b.getBoundingClientRect();
      window.ipc.postMessage(
        "music-font:" +
          JSON.stringify([r.left / innerWidth, r.bottom / innerHeight]),
      );
      return;
    }
    if (b.dataset.choice) return openMenu(b);
    if (b.hasAttribute("data-value")) {
      const k = menu.anchor.dataset.choice;
      closeMenu(false);
      const target=k==="_style"?motionSelector(motionPhase(),motionPart()):k;
      change(target, b.dataset.value, true);
      $('[data-choice="' + k + '"]').focus();
      await replayTransition(target);
      return;
    }
    if (b.dataset.mat) {
      mat = b.dataset.mat;
      $(".music-stage").dataset.mat = mat;
      $$("button[data-mat]").forEach((x) =>
        x.setAttribute("aria-pressed", String(x === b)),
      );
      return;
    }
    const a = b.dataset.act;
    if (!a) return;
    if (a === "profiles") return $('[data-tab="Profils"]').click();
    if (a.startsWith("studio-")) return await studioClick(a.slice(7), b);
    if (a.startsWith("test-")) return testMotion(a.slice(5));
    if (a === "track") await post("track", {});
    if (a === "journal") return openJournal();
    if (a === "account") await account();
    if (a === "application") accountDialog("setup");
    if (a === "dashboard") await post("dashboard", {});
    if (a === "fonts") {
      if (window.ipc) window.ipc.postMessage("fonts");
      else if (window.queryLocalFonts)
        window.musicFontsReady(
          (await window.queryLocalFonts()).map((f) => f.family),
        );
    }
    if (a === "close") closeMusicDialog();
    if (a === "disconnect") await window.musicDisconnect();
    if (a === "copy") {
      try {
        if (window.ipc) window.ipc.postMessage("music-copy:" + frame.source);
        else
          await navigator.clipboard.writeText(location.origin + frame.source);
        notify("Adresse copiée.");
      } catch {
        dialog(
          "Source navigateur OBS",
          '<input readonly value="' +
            esc(location.origin + frame.source) +
            '">',
        );
        $("#music-dialog input").select();
      }
    }
    if (["next", "play", "idle"].includes(a)) await post("demo", { action: a });
    if (a === "upload") $("#music-art").click();
    if (a === "remove") {
      change("idleTint", "#777789");
      change("idleArt", "", true);
    }
  } catch (e) {
    notify(e.message);
  }
});
document.addEventListener("input", (e) => {
  const t = e.target,
    k = t.dataset.range;
  if ((t.name === "widget-layout" || t.name === "widget-cover") && t.checked) {
    if (t.name === "widget-layout") change("layout", t.value, true);
    else change("covers", {...cfg.covers, [cfg.layout]: t.value}, true);
    document.querySelector('input[name="' + t.name + '"]:checked')?.focus({preventScroll:true});
    return;
  }
  if (k) {
    change(k, t.valueAsNumber);
    t.style.setProperty(
      "--fill",
      (100 * (t.value - t.min)) / (t.max - t.min) + "%",
    );
    t.previousElementSibling.querySelector("input").value = t.value;
  }
  if (t.dataset.text) change(t.dataset.text, t.value);
  if (t.dataset.check) {
    const key = t.dataset.check;
    change(key, t.checked);
    const field = $('[data-depends="' + key + '"]');
    if (field) field.hidden = key === "dynamic" ? t.checked : !t.checked;
    if (key === "dynamic") $('[data-depends="paletteAvailable"]').hidden = !t.checked;
    if (["snap","progress","qr"].includes(key)) updateGuides();
  }
});
$("#music-art").onchange = (e) => {
  upload(e.target.files[0]).catch((e) => notify(e.message));
  e.target.value = "";
};
document.addEventListener("keydown", (e) => {
  const end = e.key === "Home" || e.key === "End";
  if (menu) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeMenu();
      return;
    }
    if (e.key === "Tab") {
      closeMenu(false);
      return;
    }
    if (["ArrowDown", "ArrowUp"].includes(e.key) || end) {
      const a = [...menu.children],
        i = a.indexOf(document.activeElement);
      e.preventDefault();
      a[
        end
          ? e.key === "Home"
            ? 0
            : a.length - 1
          : (i + a.length + (e.key === "ArrowDown" ? 1 : -1)) % a.length
      ].focus();
    }
  } else if (
    e.target.dataset.tab &&
    (["ArrowLeft", "ArrowRight"].includes(e.key) || end)
  ) {
    const a = $$("[data-tab]"),
      i = a.indexOf(e.target);
    e.preventDefault();
    const n =
      a[
        end
          ? e.key === "Home"
            ? 0
            : a.length - 1
          : (i + a.length + (e.key === "ArrowRight" ? 1 : -1)) % a.length
      ];
    n.focus();
    n.click();
  }
});
window.addEventListener("resize", () => {
  syncPill();
  closeMenu(false);
});
window.musicAppearance = (light, language) => {
  document.documentElement.classList.toggle("light", light);
  locale = language;
  document.documentElement.lang = language;
  if (frame) layout();
};
(async () => {
  try {
    dict = await (await fetch("/asset/music-locales.json?v=" + document.documentElement.dataset.build)).json();
  } catch {}
  window.musicAppearance(!!window.rikaiLight, locale);
  followFrames("/api/state", headers, apply, () =>
    notify("Service musical indisponible"),
  );
  document.fonts.ready.then(syncPill);
})();

window.musicFontsReady = (fonts) => {
  options.font = [...new Set(["Inter", ...fonts])].sort((a, b) =>
    a.localeCompare(b),
  );
  notify(tr("Familles disponibles") + " · " + options.font.length);
};
document.addEventListener("keydown", (event) => {
  if (
    event.repeat ||
    event.isComposing ||
    menu ||
    $("#music-dialog").open ||
    event.target.closest("rikai-color") ||
    event.target.closest(
      "input:not([type=range]):not([type=checkbox]),textarea,[contenteditable=true]",
    )
  )
    return;
  const aliases = {
    " ": "space",
    Escape: "escape",
    ArrowDown: "down",
    ArrowUp: "up",
    ArrowLeft: "left",
    ArrowRight: "right",
  };
  const key = [
    event.ctrlKey && "ctrl",
    event.altKey && "alt",
    event.metaKey && "win",
    event.shiftKey && "shift",
    aliases[event.key] || event.key.toLowerCase(),
  ]
    .filter(Boolean)
    .join("-");
  if (window.rikaiKeys?.includes(key)) {
    event.preventDefault();
    window.ipc?.postMessage("shortcut:" + key);
  }
});
$("#music-dialog").addEventListener("click", (event) => {
  if (event.target !== event.currentTarget) return;
  const r = event.currentTarget.getBoundingClientRect();
  if (
    event.clientX < r.left ||
    event.clientX > r.right ||
    event.clientY < r.top ||
    event.clientY > r.bottom
  )
    closeMusicDialog();
});
let tipTimer;
const hint = document.createElement("div");
hint.className = "hint";
hint.hidden = true;
hint.setAttribute("role", "tooltip");
document.body.append(hint);
function hideTip() {
  clearTimeout(tipTimer);
  hint.hidden = true;
}
document.addEventListener("pointerover", (e) => {
  const target = e.target.closest("[data-tip]");
  if (!target) return;
  hideTip();
  tipTimer = setTimeout(() => {
    if (!target.isConnected) return;
    (target.closest("dialog[open]") || document.body).append(hint);
    hint.textContent = target.dataset.tip;
    hint.hidden = false;
    const b = target.getBoundingClientRect();
    hint.style.left =
      Math.max(
        5,
        Math.min(
          innerWidth - hint.offsetWidth - 5,
          b.left + (b.width - hint.offsetWidth) / 2,
        ),
      ) + "px";
    hint.style.top =
      (b.bottom + hint.offsetHeight + 8 <= innerHeight
        ? b.bottom + 6
        : b.top - hint.offsetHeight - 6) + "px";
  }, 425);
});
for (const event of ["pointerout", "pointerdown", "scroll", "resize"])
  window.addEventListener(event, hideTip, true);
