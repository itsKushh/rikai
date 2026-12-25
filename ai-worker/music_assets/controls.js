"use strict";
const partNames = {
  cover: "Pochette",
  title: "Titre",
  artist: "Artiste",
  panel: "Panneau",
  meter: "Indicateur",
  progress: "Progression",
  qr: "Code QR",
  widget: "Widget entier",
};
const auxiliary = {
  queue: "Prochain morceau",
  history: "Historique",
  qr: "Code QR",
  progress: "Progression",
};
const cardStyles = [
  "Bandeau",
  "Intégré",
  "Informations",
  "Carte",
  "Minimaliste",
  "Verre",
  "Pilule",
  "Affiche compacte",
];
const phases = { enter: "Entrée", exit: "Sortie", change: "Changement de morceau" };
const keyActions = {
  link: "Copier le lien Spotify",
  title: "Copier le titre",
  canvas: "Basculer le Canvas",
  variant: "Variante suivante",
  preset: "Préréglage suivant",
  replay: "Rejouer l’animation",
  show: "Réafficher le widget",
  toggle: "Afficher ou masquer",
};
const studioOptions = {
  _phase: Object.values(phases),
  _part: [...Object.values(partNames).slice(0, 4), ...Object.values(auxiliary)],
  _target: [partNames.widget, ...Object.values(partNames).slice(0, -1)],
  _direction: ["Auto", "Gauche", "Droite", "Haut", "Bas"],
  _easing: ["Fluide", "Linéaire", "Accélération", "Décélération", "Bézier"],
  background: ["Automatique", "Pochette", "Canvas", "Uni"],
  progressStyle: [
    "Ligne",
    "Curseur",
    "Segments",
    "Contour du widget",
    "Contour de la pochette",
    "Verticale",
    "Lueur",
    "Verre dépoli",
  ],
  timeLabel: ["Sans durée", "Temps écoulé", "Temps restant", "Les deux"],
  qrPlace: ["Pochette", "Informations", "Widget entier", "Gauche", "Droite", "Au-dessus", "En dessous"],

  qrIdle: ["Fixe", "Respiration", "Flottement"],
  queueStyle: cardStyles,
  historyStyle: cardStyles,
};
for (const part of Object.keys(auxiliary)) {
  const effects = [...widgetMotions, ...studioMotions];
  if (part === "queue" || part === "history") {
    studioOptions[part + "Place"] = ["En dessous", "Au-dessus", "Gauche", "Droite"];
    effects.unshift("Depuis le widget");
  }
  studioOptions[part + "Enter"] = studioOptions[part + "Exit"] = effects;
}
const localStudio = { _phase: "Changement de morceau", _part: "Pochette", _target: "Widget entier" };
const studioTabs = {
  Diffusion: broadcastControls,
  Placement: placementControls,
  Profils: profileControls,
  Raccourcis: keyControls,
};
const motionRecipes = {
  Doux: ["Dissolve", 650, 15, 0, 3],
  Cinématique: ["Parallax", 900, 40, 0, 4],
  Dynamique: ["Carousel", 440, 38, 12, 1],
  Élastique: ["Morphing", 700, 32, 38, 0],
  Rapide: ["Shutter", 210, 18, 0, 0],
  Minimaliste: ["Fondu", 280, 0, 0, 0],
};
const noteStudio = (message) => '<small class="music-review-note">' + esc(tr(message)) + "</small>";
const pair = (a, b) => '<div class="two">' + a + b + "</div>";
const partId = (key) => Object.keys(partNames).find((id) => partNames[id] === localStudio[key]);
function motionPart() {
  return Object.keys(auxiliary).find((k) => auxiliary[k] === localStudio._part) || partId("_part");
}
const motionPhase = () => Object.keys(phases).find((id) => phases[id] === localStudio._phase);
const motionId = () => motionKey(cfg, motionPhase(), motionPart());
const motionValues = () => motionOverrides(cfg, motionPhase(), motionPart());
const studioValue = (k) =>
  k === "_style"
    ? cfg[motionSelector(motionPhase(), motionPart())]
    : (localStudio[k] ??
      (k.startsWith("_")
        ? (motionValues()[k.slice(1)] ?? (k === "_direction" ? "Auto" : "Fluide"))
        : cfg[k]));
const studioField = (label, k) => field(label, k, studioValue(k));
const seconds = (label, k, min = 1, max = 60) => range(label, k, min, max, 1, "s");
function fold(title, id, body) {
  return (
    '<details data-fold="' +
    id +
    '"><summary>' +
    esc(tr(title)) +
    icon("chevron-down") +
    '</summary><div class="stack">' +
    body +
    "</div></details>"
  );
}
function artControls() {
  function filters(id) {
    return (
      [
        ["Zoom", "Zoom", 100, 300, "%"],
        ["Point focal horizontal", "X", 0, 100, "%"],
        ["Point focal vertical", "Y", 0, 100, "%"],
        ["Luminosité", "Brightness", 0, 200, "%"],
        ["Contraste", "Contrast", 0, 200, "%"],
        ["Saturation", "Saturation", 0, 250, "%"],
        ["Flou", "Blur", 0, 24, "px"],
        ["Opacité", "Opacity", 0, 100, "%"],
      ]
        .map(([label, key, min, max, unit]) => range(label, id + key, min, max, 1, unit))
        .join("") + button("Réinitialiser", "studio-reset" + id)
    );
  }
  return section(
    "Image",
    field("Arrière-plan", "background") +
      fold("Fond avec pochette", "art", filters("art")) +
      fold("Fond avec Canvas", "film", filters("film")),
  );
}
function motionControls() {
  const part = motionPart(),
    event = motionPhase();
  const values = { ...motionDefaults(cfg, event, part), ...motionValues() };
  options._phase = Object.values(phases).slice(0, part in auxiliary ? 2 : 3);
  const target = motionSelector(event, part);
  options._style = options[target];
  const slider = (label, k, initial, low, high, unit) =>
    range(label, "_" + k, low, high, 1, unit, values[k] ?? initial);
  const preset = Object.keys(motionRecipes)
    .map((name, i) => button(name, "studio-motion" + i))
    .join("");

  return (
    section("Styles de mouvement", '<div class="motion-gallery">' + preset + "</div>") +
    section(
      "Réglages avancés",
      toggle("Ajuster chaque élément", "advanced") +
        dependent(
          "advanced",
          cfg.advanced,
          studioField("Élément", "_part") +
            pair(studioField("Transition", "_phase"), studioField("Style", "_style")) +
            (cfg[target] === "Aucune"
              ? ""
              : noteStudio("Réglages propres à cet effet et à cet élément.") +
                slider("Durée", "duration", cfg.duration, 50, 3000, "ms") +
                slider("Décalage", "delay", 0, 0, 2000, "ms") +
                slider("Intensité", "intensity", 100, 0, 200, "%") +
                slider("Rebond", "bounce", 0, 0, 100, "%") +
                slider("Déplacement", "distance", 24, 0, 200, "px") +
                studioField("Direction", "_direction") +
                slider("Flou de mouvement", "blur", 0, 0, 24, "px") +
                studioField("Courbe", "_easing") +
                (values.easing === "Bézier" ? curveEditor(values) : "") +
                pair(
                  button("Rejouer", "studio-replayMotion", "media-play"),
                  button("Réinitialiser", "studio-resetMotion"),
                )),
        ),
    )
  );
}
function visibilityControls() {
  return (
    toggle("Affichage périodique", "periodic") +
    dependent("periodic", cfg.periodic, range("Intervalle", "interval", 1, 60, 1, "min")) +
    toggle("Réafficher à la reprise", "onResume") +
    seconds("Durée d’affichage", "showFor") +
    toggle("Afficher en fin de morceau", "atEnd") +
    dependent("atEnd", cfg.atEnd, toggle("Uniquement en fin de morceau", "endOnly")) +
    seconds("Dernières secondes", "endFor") +
    toggle("Conserver une miniature", "keepMini") +
    toggle("Mode adaptatif", "adaptive") +
    dependent(
      "adaptive",
      cfg.adaptive,
      seconds("Réduire après", "compactAt", 2) + seconds("Miniature après", "miniAt", 5, 180),
    )
  );
}
function transitionPair(part) {
  return pair(field("Entrée", part + "Enter"), field("Sortie", part + "Exit"));
}
const openBroadcast = new Set();
// Pin a sample in the editor while adjusting a layer. No preview data goes to OBS.
let editingLayer = null,
  layerRequest = 0;
async function focusLayer(part) {
  const request = ++layerRequest;
  clearTimeout(replayTimer);
  previewRequest++;
  testing = false;
  if (!Object.hasOwn(auxiliary, part)) {
    editingLayer = null;
    paint();
    return;
  }
  if (editingLayer?.part === part) {
    paint();
    return;
  }
  try {
    const mock = part === "progress" ? {} : await post("preview", { action: part });
    if (request !== layerRequest || tab !== "Diffusion" || !openBroadcast.has(part)) return;
    editingLayer = { part, mock };
    paint();
  } catch (error) {
    if (request === layerRequest) notify(error.message);
  }
}
function closeBroadcast() {
  layerRequest++;
  openBroadcast.clear();
  editingLayer = null;
}
function showingSample() {
  if (tab !== "Diffusion" || !editingLayer) return false;
  const key = editingLayer.part === "queue" ? "next" : editingLayer.part;
  return !frame[key];
}
function layerSample(visual) {
  if (!showingSample()) return {};
  const { part, mock } = editingLayer;
  visual[part] = true;
  const label = part === "queue" ? tr("À suivre") : tr("Précédemment");
  return {
    visible: true,
    mode: "full",
    label,
    play: frame.play === "unknown" ? "paused" : frame.play,
    total: frame.total || 180,
    elapsed: frame.elapsed || 55,
    qr: null,
    next: null,
    history: null,
    ...mock,
  };
}
const authorizationLabels = {
  pending: "Autorisation en cours…",
  verifying: "Vérification de l’accès…",
  granted: "Accès autorisé",
  failed: "Échec de l’autorisation · Réessayer",
  denied: "Accès refusé · Réessayer",
  missing: "Autoriser avec Spotify",
};
let openingAuthorization = false;
function updateAuthorization() {
  const button = $('[data-act="studio-authorize"]');
  if (!button) return;
  const state = openingAuthorization ? "pending" : frame.queueAccess || "missing";
  const busy = state === "pending" || state === "verifying";
  button.hidden = !frame.account || !cfg.queue;
  button.disabled = busy || state === "granted";
  button.setAttribute("aria-busy", String(busy));
  button.setAttribute("aria-live", "polite");
  const label = tr(authorizationLabels[state]);
  if (button.textContent !== label) button.textContent = label;
}
// Keep the cards mounted when a Spotify request completes, including during
// slider and keyboard edits. Samples in the stage do not affect these labels.
function updateBroadcastStatus() {
  const queue = $('[data-status="queue"]');
  if (!queue) return;
  const live = frame.account && ["playing", "paused"].includes(frame.play);
  const status = {
    scope: "Autorisation manquante",
    limited: "Quota Spotify atteint",
    error: "Nouvelle tentative en cours",
    expired: "Nouvelle tentative en cours",
    ready: "Prochain titre confirmé",
    empty: "Aucun titre à suivre",
  }[frame.queueStatus];
  const waiting = !frame.account ? "Connecter Spotify" : "En attente de Spotify";
  const access = frame.queueAccess;
  const feedback = access === "missing" ? "Autorisation manquante"
    : access === "failed" || access === "denied" ? "Autorisation à renouveler"
    : access === "pending" || access === "verifying" ? authorizationLabels[access] : "";
  queue.textContent = !cfg.queue ? "" : tr(feedback || (live && status) || waiting);
  const history = $('[data-status="history"]');
  history.textContent = !cfg.history ? "" : frame.account ? frame.historyCount + " / 3" : tr(waiting);
  updateAuthorization();
}
function broadcastCard(id, title, label, body) {
  const expanded = openBroadcast.has(id);
  return (
    '<section class="broadcast-card"><header><button type="button" class="broadcast-head" data-expand="' +
    id +
    '" aria-controls="broadcast-' +
    id +
    '" aria-expanded="' +
    expanded +
    '">' +
    icon("chevron-down") +
    "<strong>" +
    esc(tr(title)) +
    "</strong>" +
    (["queue", "history"].includes(id) ? '<small data-status="' + id + '" role="status"></small>' : "") +
    "</button>" +
    toggle(label, id) +
    '</header><div class="broadcast-body" id="broadcast-' +
    id +
    '" ' +
    (expanded ? "" : "inert") +
    '><div><div class="prefsection">' +
    body +
    "</div></div></div></section>"
  );
}
document.addEventListener("click", (event) => {
  const head = event.target.closest("[data-expand]");
  if (!head) return;
  const id = head.dataset.expand;
  const expanded = !openBroadcast.has(id);
  if (expanded) openBroadcast.add(id);
  else openBroadcast.delete(id);
  head.setAttribute("aria-expanded", String(expanded));
  $("#broadcast-" + id).inert = !expanded;
  if (expanded || editingLayer?.part === id) focusLayer(expanded ? id : [...openBroadcast].at(-1));
  if (expanded && head.getBoundingClientRect().top > innerHeight * 0.48)
    head.scrollIntoView({
      block: "start",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
});
function broadcastControls() {
  const preview = (part) => button("Aperçu OBS", "studio-" + part, "media-play");
  const percent = (label, k) => range(label, k, 0, 100, 1, "%");
  const custom = (part) =>
    toggle("Couleurs personnalisées", part + "Custom") +
    dependent(
      part + "Custom",
      cfg[part + "Custom"],
      part === "progress"
        ? colorField("progressColor")
        : pair(colorField(part + "Color"), colorField(part + "Text")),
    );
  const gap = (part) => range("Espacement", part + "Gap", 0, 48, 1, "px");
  const banner = (part) => {
    const style = cfg[part + "Style"];
    const overlay = overlays.includes(style);
    const bare = style === "Minimaliste";
    const fieldStyle = field("Apparence", part + "Style");
    return (
      (overlay ? fieldStyle : pair(fieldStyle, field("Emplacement", part + "Place"))) +
      transitionPair(part) +
      (part === "queue"
        ? seconds("Dernières secondes", "queueFor", 3)
        : pair(
            seconds("Afficher après", "historyDelay", 0, 120),
            seconds("Durée par titre", "historyFor", 2, 20),
          )) +
      (overlay
        ? ""
        : (lateralQR.includes(cfg[part + "Place"])
            ? range("Largeur", part + "Width", 128, 380, 1, "px")
            : "") + (style === "Intégré" ? "" : gap(part))) +
      (!bare
        ? pair(
            percent("Opacité du fond", part + "Opacity"),
            range("Flou du fond", part + "Blur", 0, 24, 1, "px"),
          )
        : "") +
      pair(
        range("Taille du texte", part + "Font", 9, 18, 1, "px"),
        bare || style === "Pilule" ? "" : range("Rayon des coins", part + "Radius", 0, 64, 1, "px"),
      ) +
      (bare ? "" : toggle("Pochette", part + "Artwork")) +
      pair(toggle("Libellé", part + "Label"), toggle("Artiste", part + "Artist")) +
      custom(part) +
      preview(part)
    );
  };
  return (
    '<div class="broadcast-list">' +
    broadcastCard(
      "progress",
      "Progression",
      "Barre de progression",
      pair(field("Style", "progressStyle"), field("Durée", "timeLabel")) +
        pair(range("Épaisseur", "progressThickness", 1, 8, 1, "px"), percent("Opacité", "progressOpacity")) +
        percent("Opacité du rail", "progressTrack") +
        (cfg.timeLabel === "Sans durée" ? "" : range("Taille du temps", "progressTextSize", 8, 18, 1, "px")) +
        toggle("Extrémités arrondies", "progressRound") +
        custom("progress") +
        transitionPair("progress") +
        preview("progress"),
    ) +
    broadcastCard(
      "qr",
      "Code QR",
      "Partager le morceau",
      pair(field("Emplacement", "qrPlace"), field("Pendant l’affichage", "qrIdle")) +
        pair(seconds("Afficher après", "qrDelay", 0, 300), seconds("Durée d’affichage", "qrFor", 1, 120)) +
        transitionPair("qr") +
        (cfg.qrPlace === "Pochette" && currentCover() !== "Aucune"
          ? ""
          : range("Taille du code", "qrSize", 50, 100, 1, "%") +
            ([...lateralQR, ...verticalQR].includes(cfg.qrPlace)
              ? gap("qr")
              : pair(range("Flou du fond", "qrBlur", 0, 24, 1, "px"), percent("Assombrissement", "qrDim")))) +
        preview("qr"),
    ) +
    broadcastCard(
      "queue",
      "File d’attente",
      "Prochain morceau",
      button("Autoriser avec Spotify", "studio-authorize") +
        banner("queue") +
        noteStudio(
          "Spotify doit autoriser la lecture de la file d’attente. Seul un titre confirmé apparaît.",
        ),
    ) +
    broadcastCard(
      "history",
      "Historique",
      "Trois derniers titres",
      banner("history") + noteStudio("Les pochettes restent en mémoire pendant la session."),
    ) +
    broadcastCard(
      "economy",
      "Performances",
      "Mode économique",
      noteStudio("Limite les effets et privilégie un seul décodage vidéo."),
    ) +
    "</div>"
  );
}
const undoPositions = [],
  redoPositions = [];
function widgetPosition() {
  return cfg.positions[cfg.layout]?.widget || {};
}
function anchorControls() {
  const pos = widgetPosition();
  return section(
    "Point d’ancrage",
    button(
      picking ? "Annuler" : "Choisir dans l’aperçu",
      "studio-anchor",
      picking ? "xmark" : "layout-sidebar",
    ) +
      pair(
        range("Horizontal", "_anchorX", 0, 100, 1, "%", pos.anchorX ?? 50),
        range("Vertical", "_anchorY", 0, 100, 1, "%", pos.anchorY ?? 50),
      ) +
      noteStudio(
        "Placez le point en haut au centre pour déployer un bandeau vers le bas sans déplacer le lecteur.",
      ),
  );
}
function placementControls() {
  const pos = cfg.positions[cfg.layout]?.[partId("_target")] || {};
  return (
    section(
      "Placement",
      studioField("Élément", "_target") +
        pair(
          range("Horizontal", "_x", -600, 600, 1, "px", pos.x ?? 0),
          range("Vertical", "_y", -400, 400, 1, "px", pos.y ?? 0),
        ) +
        range("Échelle", "_scale", 25, 200, 1, "%", pos.scale ?? 100) +
        toggle("Magnétisme", "snap") +
        dependent("snap", cfg.snap, range("Grille", "grid", 1, 32, 1, "px")) +
        pair(button("Annuler", "studio-undo"), button("Rétablir", "studio-redo")),
    ) +
    anchorControls() +
    section(
      "Variante",
      noteStudio("Faites glisser un élément dans l’aperçu. Chaque variante conserve son placement.") +
        button("Réinitialiser la variante", "studio-clearPositions"),
    )
  );
}
let picking = null;
function anchorPoint(stage, root, x, y) {
  let marker = stage.querySelector(".anchor-marker");
  if (!marker) {
    marker = document.createElement("i");
    marker.className = "anchor-marker";
    marker.setAttribute("aria-hidden", "true");
    stage.append(marker);
  }
  const rect = root.getBoundingClientRect(),
    box = stage.getBoundingClientRect();
  const angle = cfg.layout === "Polaroïd" ? -Math.PI / 60 : 0;
  const scale = parseFloat(getComputedStyle(root).scale) || 1;
  const w = root.offsetWidth * scale,
    h = root.offsetHeight * scale;
  const cx = rect.left + rect.width / 2,
    cy = rect.top + rect.height / 2;
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  if (x != null && w && h) {
    const percent = (n) => {
      const v = Math.max(0, Math.min(100, Math.round(50 + 100 * n)));
      return cfg.snap && Math.abs(v - Math.round(v / 50) * 50) <= 3 ? Math.round(v / 50) * 50 : v;
    };
    picking.anchorX = percent(((x - cx) * cos + (y - cy) * sin) / w);
    picking.anchorY = percent(((y - cy) * cos - (x - cx) * sin) / h);
  }
  const pos = picking || widgetPosition();
  if (picking) syncAnchorInputs(picking);
  const dx = ((pos.anchorX ?? 50) / 100 - 0.5) * w,
    dy = ((pos.anchorY ?? 50) / 100 - 0.5) * h;
  marker.style.left = cx - box.left - stage.clientLeft + dx * cos - dy * sin + "px";
  marker.style.top = cy - box.top - stage.clientTop + dx * sin + dy * cos + "px";
}
function syncAnchorInputs(pos) {
  for (const key of ["anchorX", "anchorY"]) {
    const value = pos[key] ?? 50,
      range = $("#range-_" + key);
    range.value = value;
    range.style.setProperty("--fill", value + "%");
    $('[data-number="_' + key + '"]').value = value;
  }
}
function togglePicker(commit = false) {
  if (picking) {
    const patch = picking;
    picking = null;
    if (commit) savePosition(patch, true, "widget");
  } else {
    const pos = widgetPosition();
    picking = { anchorX: pos.anchorX ?? 50, anchorY: pos.anchorY ?? 50 };
    localStudio._target = partNames.widget;
  }
  updateControls();
  paint();
  $('[data-act="studio-anchor"]').focus({ preventScroll: true });
  if (picking) $(".music-stage").scrollIntoView({ block: "nearest" });
}
document.addEventListener("keydown", (e) => {
  if (!picking || menu || e.target.matches("input")) return;
  if (e.key === "Escape" || e.key === "Enter") {
    e.preventDefault();
    togglePicker(e.key === "Enter");
    return;
  }
  if (!e.key.startsWith("Arrow")) return;
  e.preventDefault();
  const k = ["ArrowLeft", "ArrowRight"].includes(e.key) ? "anchorX" : "anchorY";
  picking[k] = Math.max(
    0,
    Math.min(100, picking[k] + (["ArrowLeft", "ArrowUp"].includes(e.key) ? -1 : 1) * (e.shiftKey ? 10 : 1)),
  );
  updateGuides();
});
function rememberPlacement() {
  undoPositions.push(cfg.positions);
  if (undoPositions.length > 40) undoPositions.shift();
  redoPositions.length = 0;
}
function savePosition(patch, remember, id = partId("_target")) {
  if (remember) rememberPlacement();
  const parts = cfg.positions[cfg.layout] || {};
  change("positions", { ...cfg.positions, [cfg.layout]: { ...parts, [id]: { ...parts[id], ...patch } } });
}
function studioChange(key, value, rebuild) {
  if (key === "_anchorX" || key === "_anchorY") {
    savePosition({ [key.slice(1)]: value }, true, "widget");
    return;
  }
  if (key in localStudio) {
    localStudio[key] = value;
    if (key === "_part" && motionPart() in auxiliary && motionPhase() === "change")
      localStudio._phase = phases.enter;
    if (key === "_target" && partId(key) === "qr" && !placementQR) {
      post("preview", { action: "qr" })
        .then((result) => {
          placementQR = result.qr;
          paint();
        })
        .catch((error) => notify(error.message));
    }
    updateControls();
    paint();
  } else if (["_x", "_y", "_scale"].includes(key)) {
    savePosition({ [key.slice(1)]: value }, true);
  } else {
    saveMotion({ ...motionValues(), [key.slice(1)]: value }, rebuild);
  }
}
function saveMotion(values, rebuild = false) {
  const motion = { ...cfg.motion };
  delete motion[motionPhase() + "." + motionPart()];
  if (values) motion[motionId()] = values;
  else delete motion[motionId()];
  change("motion", motion, rebuild);
}
function updateGuides() {
  const stage = $(".music-stage");
  if (!stage) return;
  for (const n of stage.querySelectorAll(".moving-part")) n.classList.remove("moving-part");
  stage.classList.toggle("snapping", tab === "Placement" && cfg.snap);
  stage.classList.toggle("picking", !!picking);
  if (tab !== "Placement") {
    stage.querySelector(".anchor-marker")?.remove();
    return;
  }
  const root = stage.querySelector(".music-widget");
  const unit = placementUnit(root, partId("_target") === "widget");
  stage.style.setProperty("--snap-step", Math.max(1, cfg.grid * unit) + "px");
  const target = partId("_target");
  (target === "widget" ? root : root.querySelector(studioParts[target]))?.classList.add("moving-part");
  anchorPoint(stage, root);
}
function placementUnit(root, whole) {
  const style = getComputedStyle(root);
  const design =
    root.dataset.layout === "minimal"
      ? parseFloat(style.height) / 58
      : parseFloat(style.width) / parseFloat(style.getPropertyValue("--w"));
  return design * (whole ? 1 : parseFloat(style.scale) || 1);
}
let dragging, placementQR;
document.addEventListener("pointerdown", (e) => {
  const stage = e.target.closest(".music-stage.placing");
  if (!stage && picking && !e.target.closest('[data-act="studio-anchor"]')) {
    picking = null;
    updateGuides();
    syncAnchorInputs(widgetPosition());
    const button = $('[data-act="studio-anchor"]');
    if (button) button.innerHTML = icon("layout-sidebar") + esc(tr("Choisir dans l’aperçu"));
  }
  if (!stage || e.button !== 0) return;
  const root = stage.querySelector(".music-widget");
  if (picking) {
    anchorPoint(stage, root, e.clientX, e.clientY);
    e.preventDefault();
    togglePicker(true);
    return;
  }
  if (!e.target.closest(".music-widget")) return;
  const selected = partId("_target");
  const whole = selected === "widget";
  const part = whole
    ? selected
    : Object.keys(studioParts).find(
        (k) => k !== "panel" && k !== "progress" && e.target.closest(studioParts[k]),
      ) || selected;
  localStudio._target = partNames[part];
  const unit = placementUnit(root, whole);
  const rect = (whole ? root.parentElement : root).getBoundingClientRect(),
    box = (whole ? root : root.querySelector(studioParts[part])).getBoundingClientRect();
  const pos = cfg.positions[cfg.layout]?.[part] || {};
  dragging = {
    stage,
    root,
    part,
    layout: cfg.layout,
    selected: frame.selected,
    unit,
    x: e.clientX,
    y: e.clientY,
    pos,
    angle: !whole && cfg.layout === "Polaroïd" ? Math.PI / 60 : 0,
    centerX: (rect.left + rect.right - box.left - box.right) / 2 / unit + (pos.x || 0),
    centerY: (rect.top + rect.bottom - box.top - box.bottom) / 2 / unit + (pos.y || 0),
  };
  stage.setPointerCapture(e.pointerId);
  updateControls();
  e.preventDefault();
});
document.addEventListener("pointermove", (e) => {
  if (picking) {
    const stage = e.target.closest(".music-stage.placing");
    if (stage) anchorPoint(stage, stage.querySelector(".music-widget"), e.clientX, e.clientY);
    return;
  }
  if (!dragging) return;
  const d = dragging,
    dx = e.clientX - d.x,
    dy = e.clientY - d.y;
  if (!d.patch && Math.abs(dx) + Math.abs(dy) < 2) return;
  const snap = (value, center, max) => {
    const target =
      !cfg.snap || e.altKey ? value : center + Math.round((value - center) / cfg.grid) * cfg.grid;
    return Math.max(-max, Math.min(max, Math.round(target)));
  };
  const x = snap((d.pos.x || 0) + (dx * Math.cos(d.angle) - dy * Math.sin(d.angle)) / d.unit, d.centerX, 600);
  const y = snap((d.pos.y || 0) + (dy * Math.cos(d.angle) + dx * Math.sin(d.angle)) / d.unit, d.centerY, 400);
  d.patch = { x, y };
  if (!d.pending)
    d.pending = requestAnimationFrame(() => {
      d.pending = 0;
      if (dragging !== d) return;
      const positions = cfg.positions[d.layout] || {};
      positionStudio(d.root, { ...positions, [d.part]: { ...d.pos, ...d.patch } });
      anchorPoint(d.stage, d.root);
    });
  for (const [k, v] of Object.entries({ x, y })) {
    const input = $("#range-_" + k);
    if (input) {
      input.value = v;
      input.style.setProperty("--fill", 50 + (v * 50) / input.max + "%");
      $('[data-number="_' + k + '"]').value = v;
    }
  }
});
document.addEventListener("lostpointercapture", () => {
  const d = dragging;
  dragging = null;
  if (d?.patch && d.selected === frame.selected && d.layout === cfg.layout && d.part === partId("_target"))
    savePosition(d.patch, true);
});
window.addEventListener("resize", () => {
  if (document.querySelector(".music-stage")) updateGuides();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target.dataset.number) event.target.blur();
});
document.addEventListener("change", (e) => {
  if (!e.target.dataset.number) return;
  const slider = $("#range-" + e.target.dataset.number);
  if (!slider) return;
  if (e.target.value !== "") slider.value = e.target.value;
  slider.dispatchEvent(new Event("input", { bubbles: true }));
});

function profileControls() {
  const profiles = frame.profiles
    .map(
      (p, i) =>
        '<button class="choice" data-act="studio-select' +
        i +
        '" aria-pressed="' +
        (p.id === frame.selected) +
        '"><span>' +
        esc(p.name) +
        "</span>" +
        (p.id === frame.selected ? icon("check") : "") +
        "</button>",
    )
    .join("");
  const gallery = Object.entries(frame.gallery)
    .map(
      ([name, value], i) =>
        '<button class="skin-option" data-act="studio-apply' +
        i +
        '"><span class="skin-card"><span aria-hidden="true" class="sketch k-' +
        widgetLayouts[value].id +
        '"><b></b><i></i><em></em><s></s></span><span class="skin-name">' +
        esc(tr(name)) +
        "</span></span></button>",
    )
    .join("");
  const custom = frame.presets
    .map(
      (name, i) =>
        '<div class="line"><button class="choice" data-act="studio-custom' +
        i +
        '"><span>' +
        esc(name) +
        "</span></button>" +
        tool("Renommer", "studio-renamePreset" + i, "pencil") +
        tool("Supprimer", "studio-deletePreset" + i, "trash") +
        "</div>",
    )
    .join("");
  return (
    section(
      "Profils",
      profiles +
        '<div class="line">' +
        button("Nouveau profil", "studio-create", "plus") +
        '<div class="actions">' +
        tool("Renommer", "studio-rename", "pencil") +
        tool("Dupliquer", "studio-duplicate", "duplicate") +
        (frame.profiles.length > 1 ? tool("Supprimer", "studio-delete", "trash") : "") +
        "</div></div>" +
        noteStudio("Chaque profil possède sa propre adresse OBS. Les sources Canvas sont communes."),
    ) +
    section("Galerie de préréglages", '<div class="skin-picker gallery">' + gallery + "</div>") +
    section(
      "Mes préréglages",
      custom +
        button("Enregistrer le style actuel", "studio-savePreset", "bookmark") +
        pair(button("Exporter", "studio-export", "download"), button("Importer", "studio-import", "import")),
    )
  );
}
function keyControls() {
  const rows = Object.entries(keyActions)
    .map(
      ([key, name]) =>
        '<div class="line hotkey"><span>' +
        esc(tr(name)) +
        '</span><div class="actions">' +
        button(frame.keys[key] || "Attribuer", "studio-bind-" + key) +
        (frame.keys[key] ? tool("Retirer", "studio-unbind-" + key, "xmark") : "") +
        "</div></div>" +
        (frame.conflicts.includes(key) ? noteStudio("Combinaison indisponible") : ""),
    )
    .join("");
  const variants = Object.keys(widgetLayouts)
    .map(
      (name, i) =>
        '<button class="choice" aria-pressed="' +
        frame.variants.includes(name) +
        '" data-act="studio-variant' +
        i +
        '"><span>' +
        esc(tr(name)) +
        "</span>" +
        (frame.variants.includes(name) ? icon("check") : "") +
        "</button>",
    )
    .join("");
  return (
    section(
      "Raccourcis Spotify",
      noteStudio("Ces touches globales ciblent uniquement le profil sélectionné.") + rows,
    ) +
    section(
      "Rotation des variantes",
      noteStudio("Sans sélection, toutes les variantes sont incluses.") + variants,
    )
  );
}
async function finishSettings() {
  while (saving) await new Promise((resolve) => setTimeout(resolve, 20));
  if (patches.size) await flush();
  if (patches.size || saving) throw Error("Écriture des réglages impossible");
}
async function studioPost(data) {
  await finishSettings();
  const result = await post("studio", data);
  apply(result);
  return result;
}
function studioDialog(action, preset, imported) {
  const selected = frame.profiles.find((p) => p.id === frame.selected);
  const deleting = action.startsWith("delete");
  const title = {
    create: "Nouveau profil",
    rename: "Renommer",
    duplicate: "Dupliquer",
    delete: "Supprimer le profil",
    savePreset: "Enregistrer le style actuel",
    renamePreset: "Renommer",
    deletePreset: "Supprimer",
    import: "Importer",
  }[action];
  const initial = action === "rename" ? selected.name : action === "renamePreset" ? preset : "";
  dialog(
    title,
    '<form id="studio-form" class="stack">' +
      (deleting
        ? "<p>" +
          esc(preset ?? selected.name) +
          "</p>" +
          (action === "delete" ? noteStudio("Son adresse OBS cessera de fonctionner.") : "")
        : '<label class="field">' +
          esc(tr("Nom")) +
          '<input autocomplete="off" name="name" maxlength="48" required value="' +
          esc(initial) +
          '"></label>') +
      '<small role="alert"></small><div class="actions">' +
      button("Annuler", "close") +
      '<button class="btn primary" type="submit">' +
      esc(tr(deleting ? "Supprimer" : "Enregistrer")) +
      "</button></div></form>",
  );
  const form = $("#studio-form");
  form.querySelector("input")?.select();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await studioPost({
        action,
        preset,
        settings: imported,
        name: form.elements.namedItem("name")?.value || "",
      });
      closeMusicDialog();
    } catch (error) {
      form.querySelector("[role=alert]").textContent = tr(error.message);
      submit.disabled = false;
    }
  };
}
function bindStudioKey(key) {
  dialog(
    keyActions[key],
    noteStudio("Appuyez sur une combinaison avec Ctrl, Alt ou Maj.") + '<small role="alert"></small>',
  );
  const d = $("#music-dialog");
  async function capture(e) {
    if (e.key === "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat || ["Control", "Alt", "Shift"].includes(e.key)) return;
    const letter = e.code.startsWith("Digit") ? e.code.slice(5) : e.key.toUpperCase();
    const chord = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", letter]
      .filter(Boolean)
      .join("+");
    try {
      if (
        e.metaKey ||
        !/^[A-Z0-9]$|^F(?:[1-9]|1[01])$/.test(letter) ||
        window.rikaiKeys?.includes(chord.toLowerCase().replaceAll("+", "-"))
      )
        throw Error("Combinaison indisponible");
      await studioPost({ action: "keys", keys: { ...frame.keys, [key]: chord } });
      closeMusicDialog();
    } catch (error) {
      d.querySelector("[role=alert]").textContent = tr(error.message);
    }
  }
  d.addEventListener("keydown", capture);
  d.addEventListener("close", () => d.removeEventListener("keydown", capture), { once: true });
}
async function studioClick(action) {
  const i = Number(action.match(/\d+$/)?.[0]);
  const kind = action.replace(/\d+$/, "");
  if (kind === "anchor") return togglePicker();
  if (kind === "select") return studioPost({ action: kind, id: frame.profiles[i].id });
  if (
    ["create", "delete", "rename", "duplicate", "savePreset", "renamePreset", "deletePreset"].includes(kind)
  )
    return studioDialog(kind, frame.presets[i]);
  if (kind === "apply" || kind === "custom") {
    undoPositions.length = redoPositions.length = 0;
    return studioPost({
      action: "apply",
      preset: kind === "apply" ? Object.keys(frame.gallery)[i] : frame.presets[i],
    });
  }
  if (kind === "export") {
    const data = Object.fromEntries(
      Object.entries(cfg).filter(([k]) => !k.startsWith("idle") && !k.startsWith("canvas")),
    );
    const link = document.createElement("a");
    link.download = "rikai-spotify.json";
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  if (kind === "import") {
    const file = document.createElement("input");
    file.type = "file";
    file.accept = ".json";
    file.onchange = async () => {
      try {
        if (file.files[0].size > 100000) throw Error();
        studioDialog("import", undefined, JSON.parse(await file.files[0].text()));
      } catch {
        notify("Réglage invalide");
      }
    };
    file.click();
  }
  if (kind === "motion") {
    const [style, duration, distance, bounce, blur] = Object.values(motionRecipes)[i];
    const motion = { ...cfg.motion };
    change("change", style);
    localStudio._phase = phases.change;
    localStudio._part = "Pochette";
    for (const [j, part] of ["panel", "cover", "title", "artist"].entries()) {
      delete motion["change." + part];
      motion[motionKey(cfg, "change", part)] = {
        duration,
        distance,
        bounce,
        blur,
        delay: Math.round(j * duration * 0.07),
      };
    }
    change("advanced", true);
    change("motion", motion, true);
    testMotion("change");
  }
  if (kind === "replayMotion") return replayTransition(motionSelector(motionPhase(), motionPart()));
  if (kind === "resetMotion") {
    saveMotion(null, true);
  }
  if (["resetart", "resetfilm"].includes(kind)) {
    const prefix = kind.slice(5);
    for (const key of ["Zoom", "X", "Y", "Blur", "Saturation", "Opacity", "Brightness", "Contrast"])
      change(prefix + key, key === "Blur" ? 0 : key.length === 1 ? 50 : 100);
    updateControls();
  }
  if (kind === "clearPositions") {
    rememberPlacement();
    const positions = { ...cfg.positions };
    delete positions[cfg.layout];
    change("positions", positions, true);
  }
  if (["undo", "redo"].includes(kind)) {
    const [from, to] = kind === "undo" ? [undoPositions, redoPositions] : [redoPositions, undoPositions];
    if (from.length) {
      to.push(cfg.positions);
      change("positions", from.pop(), true);
    }
  }
  if (kind.startsWith("bind-")) return bindStudioKey(action.slice(5));
  if (kind.startsWith("unbind-")) {
    const keys = { ...frame.keys };
    delete keys[action.slice(7)];
    return studioPost({ action: "keys", keys });
  }
  if (kind === "variant") {
    const variants = new Set(frame.variants),
      value = Object.keys(widgetLayouts)[i];
    if (variants.has(value)) variants.delete(value);
    else variants.add(value);
    return studioPost({ action: "variants", variants: [...variants] });
  }
  if (kind === "authorize") {
    if (openingAuthorization) return;
    openingAuthorization = true;
    updateAuthorization();
    try {
      await finishSettings();
      apply(await post("login", { queue: true }));
    } finally {
      openingAuthorization = false;
      updateBroadcastStatus();
    }
  }
  if (kind in auxiliary) return previewLayer(kind);
}

async function replayTransition(key) {
  if (key in phases) return testMotion(key);
  // An open card already renders the selected style live. Only replay on
  // explicit animation choices so editing a position never hides the sample.
  const part = Object.keys(auxiliary).find((k) => key === k + "Enter" || key === k + "Exit");
  if (part) return previewLayer(part, key.endsWith("Exit"));
}
let previewRequest = 0;
async function previewLayer(part, exitOnly = false) {
  const request = ++previewRequest;
  const mock = part === "progress" ? {} : await post("preview", { action: part });
  if (request !== previewRequest) return;
  const root = $(".music-stage .music-widget");
  const base = {
    ...frame,
    label: part === "queue" ? tr("À suivre") : tr("Précédemment"),
    mode: "full",
    visible: true,
    play: "playing",
    next: null,
    history: null,
    qr: null,
    total: frame.total || 180,
    elapsed: frame.elapsed || 55,
  };
  const show = (active, instant = false) => {
    const visual = { ...cfg, positions: cfg.positions[cfg.layout] || {}, cover: currentCover() };
    if (part === "progress") visual.progress = active;
    widgetView(root, { ...base, ...(active ? mock : {}), cfg: visual, instant });
  };
  testing = true;
  clearTimeout(replayTimer);
  const start = motionSettings(cfg, "enter", part),
    end = motionSettings(cfg, "exit", part);
  show(false, true);
  show(true, exitOnly);
  replayTimer = setTimeout(
    () => {
      show(false);
      replayTimer = setTimeout(
        () => {
          testing = false;
          paint();
        },
        end.duration + end.delay + 80,
      );
    },
    exitOnly ? 480 : Math.max(2600, start.duration + start.delay + 1000),
  );
}
