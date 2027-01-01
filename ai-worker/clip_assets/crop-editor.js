"use strict";

// The monitor and export always use render.js. Only the source view carries guides.
const sourceView = $("#sourceView"),
  sourceCanvas = $("#sourceCrop");
const sourceBoxes = [$(".crop-box.gameplay"), $(".crop-box.facecam")];
const grips = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
for (const el of sourceBoxes)
  el.innerHTML = "<span></span>" + grips.map((k) => '<i class="' + k + '"></i>').join("");
const regionNames = ["Gameplay", "Facecam"];
let lastScene = "",
  dragCrop = null,
  snapping = {};
const activeCam = (c) => c.layout === "Camera" || (hasCamera(c.layout) && camera);

async function reanalyze() {
  const c = liveClip();
  if (!c) return;
  const data = lib[c.src];
  const result = await task("Analyse du cadrage", () => job("reframe", {}, { id: c.src }));
  if (!result?.framing?.webcam) {
    notice("Webcam non repérée. Le cadrage actuel est conservé.");
    return;
  }
  data.framing = result.framing;
  remember();
  const defaults = {};
  frameDefaults(defaults, data);
  for (const k of [
    "x",
    "y",
    "z",
    "camX",
    "camY",
    "camZ",
    "split",
    "autoWebcam",
    "exclusions",
    "camRect",
    "videoRect",
  ]) {
    c[k] = defaults[k];
    delete c.keys[k];
  }
  setLayout(c, hasCamera(c.layout) ? c.layout : "Split");
  selected = c.id;
  property = activeCam(c) ? "camZ" : "z";
  refresh();
}

function formatPanel() {
  const c = liveClip();
  if (!c)
    return (
      '<p class="clip-help">' +
      tr("Ajoutez une vidéo à la timeline.") +
      "</p><nav>" +
      b("Importer", "import", "import") +
      b("Lien", "link", "cloud-upload") +
      "</nav>"
    );
  const data = lib[c.src];
  const status = data.framing?.panel
    ? "Webcam repérée"
    : data.framing?.webcam
      ? "Cadre estimé"
      : data.framing?.face
        ? "Visage repéré"
        : "Webcam non repérée";
  const tiles = Object.entries(layouts)
    .map(([id, name]) => {
      const label = esc(tr(name));
      return (
        '<button class="btn tile" data-act="format:' +
        id +
        '" aria-label="' +
        label +
        '" data-tip="' +
        label +
        '" aria-pressed="' +
        (c.layout === id) +
        '"><canvas width="162" height="288" data-layout="' +
        id +
        '"></canvas><span>' +
        label +
        "</span></button>"
      );
    })
    .join("");
  return (
    '<nav class="space"><strong>' +
    tr("Disposition") +
    "</strong><small>" +
    tr(status) +
    "</small></nav>" +
    '<nav class="region-tools">' +
    b("Détection auto", "reframe", "sliders-3-vertical") +
    btn("Réinitialiser la zone", "resetRegion", "clock-rotate-anticlockwise") +
    "</nav>" +
    '<div class="tile-grid layouts">' +
    tiles +
    "</div>" +
    (p.clips.filter((o) => o.src === c.src).length > 1
      ? b("Appliquer aux plans de cette source", "allFormats")
      : "") +
    "<small>" +
    tr("Déplacez le cadre ou tirez un coin. Maj + glisser pour tracer une nouvelle zone.") +
    "</small>"
  );
}

function setInspectorButton() {
  $('[data-act="frameSettings"]')?.setAttribute(
    "aria-pressed",
    document.body.classList.contains("frame-settings"),
  );
}

function syncStage() {
  const c = liveClip(),
    enabled = !!c && tab === "format";
  document.body.classList.toggle("framing", enabled);
  $("#cropControls").hidden = sourceView.hidden = !enabled;
  $("#monitorTitle").hidden = enabled;
  if (!enabled) {
    document.body.classList.remove("frame-settings");
    lastScene = "";
    resize();
    return;
  }
  const data = lib[c.src];
  const ratio = Math.min(1, 1440 / Math.max(data.width, data.height));
  const w = Math.round(data.width * ratio),
    h = Math.round(data.height * ratio);
  if (sourceCanvas.width !== w || sourceCanvas.height !== h || sourceCanvas.dataset.asset !== c.src) {
    sourceCanvas.width = w;
    sourceCanvas.height = h;
    sourceCanvas.dataset.asset = c.src;
    lastScene = "";
  }
  const regions = [0, 1].filter((i) => (i ? hasCamera(c.layout) : c.layout !== "Camera"));
  const chips = regions
    .map(
      (i) =>
        '<button class="btn ' +
        (i ? "facecam" : "gameplay") +
        '" data-act="region:' +
        (i ? "cam" : "video") +
        '" aria-pressed="' +
        (!!i === activeCam(c)) +
        '">' +
        esc(tr(regionNames[i])) +
        "</button>",
    )
    .join("");
  $("#cropControls").innerHTML =
    chips +
    '<small id="cropDimensions"></small>' +
    toggle("Magnétisme", "frameSnap", session.frameSnap !== false) +
    btn("Upscale IA", "srFormat", "brain-nodes") +
    btn("Propriétés", "frameSettings", "sliders-3-vertical");
  setInspectorButton();
  const toggleEl = $('[data-check="frameSnap"]');
  toggleEl.dataset.tip = toggleEl.ariaLabel = tr("Magnétisme");
  sourceCanvas.setAttribute("aria-label", tr("Zone source"));

  sourceView.dataset.title = tr("Source");
  $("#mat").dataset.title = tr("Aperçu");
  for (const [i, el] of sourceBoxes.entries()) {
    el.hidden = !regions.includes(i);
    el.querySelector("span").textContent = tr(regionNames[i]);
  }
  sizeStage();
}
function sizeStage() {
  const area = $("#screen"),
    data = lib[liveClip().src];
  const ratio = data.width / data.height,
    output = preview.width / preview.height;
  const gap = area.clientWidth < 600 ? 12 : 24;
  const width = Math.max(2, area.clientWidth - gap * 2);
  const height = Math.max(2, area.clientHeight - (area.clientHeight < 215 ? 12 : 48));
  // The source stays larger on landscape outputs. On portrait clips we need both views.
  const share = clamp(ratio / (ratio + output), 0.54, 0.8);
  const h1 = Math.min(height, (width * share) / ratio),
    h2 = Math.min(height, (width - h1 * ratio) / output);
  const left = (area.clientWidth - h1 * ratio - h2 * output - gap) / 2;
  for (const [el, x, w, h] of [
    [sourceView, left, h1 * ratio, h1],
    [$("#mat"), left + h1 * ratio + gap, h2 * output, h2],
  ]) {
    Object.assign(el.style, { left: x + "px", width: w + "px", height: h + "px" });
  }
}

function sceneRects(c, frame) {
  const v = lib[c.src];
  return frameSlots(c, frame, preview.width, preview.height).map((slot) => ({
    cam: slot.cam,
    rect: visibleSource({ videoWidth: v.width, videoHeight: v.height }, c, frame, slot),
  }));
}
function paintFormat(c, v, f) {
  if (tab !== "format") return;
  if ($("#library").dataset.clip !== c.id) {
    if (current().kind === "video" && selected !== c.id) {
      selected = c.id;
      property = "z";
      camera = false;
      inspector();
      timeline();
    }
    library();
  }
  if (v.readyState < 2 || sourceView.hidden) return;
  const ctx = sourceCanvas.getContext("2d", { alpha: false }),
    W = sourceCanvas.width,
    H = sourceCanvas.height;
  const selectedCam = activeCam(c);
  const regions = sceneRects(c, f);
  ctx.drawImage(v, 0, 0, W, H);
  // Cut both windows out of the same scrim without darkening their intersection.
  ctx.save();
  ctx.fillStyle = "#05060b99";
  ctx.fillRect(0, 0, W, H);
  ctx.beginPath();
  for (const {
    cam,
    rect: [x, y, w, h],
  } of regions) {
    ctx.rect(x * W, y * H, w * W, h * H);
    const el = sourceBoxes[+cam];
    Object.assign(el.style, {
      left: x * 100 + "%",
      top: y * 100 + "%",
      width: w * 100 + "%",
      height: h * 100 + "%",
    });
    el.classList.toggle("current", cam === selectedCam);
    el.classList.toggle("inside", y * sourceView.clientHeight < 21);
    el.classList.toggle("tiny", w * sourceView.clientWidth < 60 || h * sourceView.clientHeight < 28);
    if (cam === selectedCam) {
      const data = lib[c.src];
      const pixels = Math.round(w * data.width) + " × " + Math.round(h * data.height);
      const detail = $("#cropDimensions");
      if (detail.textContent !== pixels) detail.textContent = pixels;
      detail.dataset.tip = "X " + Math.round(x * data.width) + " · Y " + Math.round(y * data.height);
    }
    const chip = $('[data-act="region:' + (cam ? "cam" : "video") + '"]');
    chip?.setAttribute("aria-pressed", cam === selectedCam);
  }
  ctx.clip();
  ctx.drawImage(v, 0, 0, W, H);
  ctx.restore();
  const key = c.id + "|" + f + "|" + p.aspect;
  if (
    playing &&
    lastScene &&
    Math.abs(f - Number(lastScene.split("|")[1])) < 12 &&
    lastScene.startsWith(c.id + "|")
  )
    return;
  if (dragCrop || (lastScene === key && playing)) return;
  lastScene = key;
  for (const tile of $$("#library [data-layout]")) {
    const g = tile.getContext("2d");
    const scale = Math.min(tile.width / preview.width, tile.height / preview.height);
    const w = Math.round(preview.width * scale),
      h = Math.round(preview.height * scale);
    g.clearRect(0, 0, tile.width, tile.height);
    g.save();
    g.translate((tile.width - w) / 2, (tile.height - h) / 2);
    const example = {
      ...c,
      layout: tile.dataset.layout,
      transition: "None",
      opacity: 100,
      keys: { ...c.keys, opacity: [] },
    };
    g.beginPath();
    g.rect(0, 0, w, h);
    g.clip();
    scene(g, v, example, f, w, h);
    g.restore();
  }
}

function pickRegion(regions, point, bounds, preferred) {
  const [a, b] = point;
  let hit = null;
  for (const { rect, cam } of regions) {
    const [x, y, w, h] = rect;
    const dx = (a - x) * bounds.width,
      dy = (b - y) * bounds.height;
    const width = w * bounds.width,
      height = h * bounds.height;
    const hor = Math.abs(dx) < 7 ? "w" : Math.abs(dx - width) < 7 ? "e" : "";
    const vert = Math.abs(dy) < 7 ? "n" : Math.abs(dy - height) < 7 ? "s" : "";
    const label =
      dx >= 0 && dx <= width && (y * bounds.height >= 21 ? dy >= -19 && dy < -6 : dy >= 6 && dy < 18);
    if (!label && (dx < -7 || dy < -7 || dx > width + 7 || dy > height + 7)) continue;
    const grip = label ? "" : vert + hor;
    const score = (grip ? 4 : label ? 3 : 0) + (preferred === cam ? 1 : 0) + 1 - w * h;
    if (!hit || hit.score < score) hit = { cam, rect, grip, score };
  }
  return hit;
}
function pointOnSource(e, bounds) {
  return [
    clamp((e.clientX - bounds.left) / bounds.width, 0, 1),
    clamp((e.clientY - bounds.top) / bounds.height, 0, 1),
  ];
}
function snapTargets(c, cam, regions) {
  const x = [0, 0.5, 1],
    y = [0, 0.5, 1];
  function append([l, t, w, h]) {
    x.push(l, l + w / 2, l + w);
    y.push(t, t + h / 2, t + h);
  }
  const detected = lib[c.src].framing?.rect;
  if (detected) append(detected);
  for (const other of regions) if (other.cam !== cam) append(other.rect);
  return [x, y];
}
function magnet(edges, targets, scale) {
  let delta = 0,
    guide = null,
    best = 7;
  for (const edge of edges)
    for (const target of targets) {
      const d = target - edge;
      if (Math.abs(d * scale) < best) {
        delta = d;
        best = Math.abs(d * scale);
        guide = target;
      }
    }
  return { delta, guide, best };
}
function moveRegion(d, point, snap) {
  const [u, v] = point,
    [a, b] = d.point,
    [x, y, w, h] = d.rect;
  const { bounds, grip, targets } = d;
  snapping = {};
  const dimX = bounds.width,
    dimY = bounds.height;
  if (!grip) {
    let l = clamp(x + u - a, 0, 1 - w),
      t = clamp(y + v - b, 0, 1 - h);
    if (snap) {
      const mx = magnet([l, l + w / 2, l + w], targets[0], dimX),
        my = magnet([t, t + h / 2, t + h], targets[1], dimY);
      l = clamp(l + mx.delta, 0, 1 - w);
      t = clamp(t + my.delta, 0, 1 - h);
      snapping = { x: mx.guide, y: my.guide };
    }
    return [l, t, w, h];
  }
  const fresh = grip === "draw";
  const sx = fresh ? Math.sign(u - a) || 1 : grip.includes("w") ? -1 : grip.includes("e") ? 1 : 0;
  const sy = fresh ? Math.sign(v - b) || 1 : grip.includes("n") ? -1 : grip.includes("s") ? 1 : 0;
  const anchorX = fresh ? a : x + (w * (1 - sx)) / 2,
    anchorY = fresh ? b : y + (h * (1 - sy)) / 2;
  const ratio = w / h;
  const maxW = sx ? (sx > 0 ? 1 - anchorX : anchorX) : 2 * Math.min(anchorX, 1 - anchorX);
  const maxH = sy ? (sy > 0 ? 1 - anchorY : anchorY) : 2 * Math.min(anchorY, 1 - anchorY);
  const maxSize = Math.min(maxW, maxH * ratio);
  if (maxSize < 0.018) return d.rect;
  const desiredW = fresh ? Math.abs(u - a) : w + sx * (u - a);
  const desiredH = fresh ? Math.abs(v - b) : h + sy * (v - b);
  let size =
    sx && sy
      ? fresh
        ? Math.max(desiredW, desiredH * ratio)
        : Math.abs(u - a) * dimX > Math.abs(v - b) * dimY
          ? desiredW
          : desiredH * ratio
      : sx
        ? desiredW
        : desiredH * ratio;
  if (snap) {
    const mx = sx && magnet([anchorX + sx * size], targets[0], dimX);
    const my = sy && magnet([anchorY + (sy * size) / ratio], targets[1], dimY);
    if (mx && mx.guide != null && (!my || mx.best <= my.best)) {
      size += sx * mx.delta;
      snapping.x = mx.guide;
    } else if (my && my.guide != null) {
      size += sy * my.delta * ratio;
      snapping.y = my.guide;
    }
  }
  size = clamp(size, Math.min(maxSize, Math.max(0.024, 0.024 * ratio)), maxSize);
  return [anchorX - (size * (1 - sx)) / 2, anchorY - (size * (1 - sy)) / (2 * ratio), size, size / ratio];
}
function applySourceRect(c, cam, rect) {
  c[cam ? "camRect" : "videoRect"] = rect;
  if (cam && !c.autoWebcam && hasCamera(c.layout)) {
    // A manually marked webcam is also usable when the model missed the face.
    c.exclusions = exclusionsFor({ webcam: true, rect });
  }
  // The box describes the visible image after pan and zoom. Applying those
  // transforms again would silently crop twice. Retain the other keyframes.
  for (const key of cam ? ["camZ", "camX", "camY"] : ["z", "x", "y"]) {
    const next = key.toLowerCase().endsWith("z") ? 100 : 50;
    if (value(c, key, local(c)) !== next) update(c, key, next);
  }
  dirty();
}
// Source pixels and the output can be dragged interchangeably. Once a visible
// crop fills the slot, there is no remaining room to pan inside that crop.
function moveOutput(c, src, t, slot, dx, dy, v) {
  const visible = visibleSource(v, src, t, slot);
  const shifted = adjustCrop(visible, 1, (-dx * visible[2]) / slot.w, (-dy * visible[3]) / slot.h);
  applySourceRect(c, slot.cam, shifted);
}
function showSnap() {
  for (const [id, key, prop] of [
    ["#snapX", "x", "left"],
    ["#snapY", "y", "top"],
  ]) {
    const el = $(id);
    el.hidden = snapping[key] == null;
    if (!el.hidden) el.style[prop] = snapping[key] * 100 + "%";
  }
}
function beginCrop(e) {
  const c = liveClip();
  if (!c || busy || e.button !== 0 || dragCrop) return;
  e.preventDefault();
  e.stopPropagation();
  pause();
  const bounds = sourceCanvas.getBoundingClientRect(),
    point = pointOnSource(e, bounds);
  const regions = sceneRects(c, local(c)),
    preferred = activeCam(c);
  const hit = !e.shiftKey && pickRegion(regions, point, bounds, preferred);
  const { cam, rect, grip } = hit || { ...regions.find((r) => r.cam === preferred), grip: "draw" };
  selected = c.id;
  camera = cam;
  property = cam ? "camZ" : "z";
  dragCrop = { c, point, bounds, cam, rect, grip, targets: snapTargets(c, cam, regions), id: e.pointerId };
  sourceCanvas.focus({ preventScroll: true });
  sourceCanvas.setPointerCapture(e.pointerId);
  inspector();
  draw();
}
function dragRegion(e) {
  const c = liveClip();
  if (!c || busy) return;
  const d = dragCrop;
  if (!d) {
    const bounds = sourceCanvas.getBoundingClientRect();
    const hit = pickRegion(sceneRects(c, local(c)), pointOnSource(e, bounds), bounds, activeCam(c));
    sourceCanvas.style.cursor = e.shiftKey || !hit ? "crosshair" : hit.grip ? hit.grip + "-resize" : "move";
    return;
  }
  if (d.id !== e.pointerId || d.c !== c) return;
  const point = pointOnSource(e, d.bounds);
  if (!d.moved) {
    if (Math.hypot((point[0] - d.point[0]) * d.bounds.width, (point[1] - d.point[1]) * d.bounds.height) < 2)
      return;
    remember();
    d.moved = true;
  }
  applySourceRect(c, d.cam, moveRegion(d, point, session.frameSnap !== false && !e.altKey));
  showSnap();
  draw();
}
function endCrop() {
  const didMove = dragCrop?.moved;
  dragCrop = null;
  snapping = {};
  showSnap();
  if (didMove) refresh();
  else if (p) draw();
}
function adjustCrop(rect, amount, dx = 0, dy = 0) {
  const [x, y, w, h] = rect;
  const zoom = clamp(amount, Math.max(0.025 / w, 0.025 / h), Math.min(1 / w, 1 / h));
  const nw = w * zoom,
    nh = h * zoom;
  return [clamp(x + (w - nw) / 2 + dx, 0, 1 - nw), clamp(y + (h - nh) / 2 + dy, 0, 1 - nh), nw, nh];
}
let lastRegionWheel = -Infinity;
function fineCrop(e) {
  const c = liveClip();
  if (!c || busy || dragCrop) return;
  const wheel = e.type === "wheel",
    v = lib[c.src],
    step = e.shiftKey ? 10 : 1;
  const delta = {
    ArrowLeft: [-step / v.width, 0],
    ArrowRight: [step / v.width, 0],
    ArrowUp: [0, -step / v.height],
    ArrowDown: [0, step / v.height],
  }[e.key];
  if (!wheel && !delta) return;
  e.stopPropagation();
  e.preventDefault();
  const regions = sceneRects(c, local(c)),
    bounds = sourceCanvas.getBoundingClientRect(),
    preferred = activeCam(c);
  const hit = wheel && pickRegion(regions, pointOnSource(e, bounds), bounds, preferred);
  const { cam, rect } = hit || regions.find((r) => r.cam === preferred);
  if (!wheel || performance.now() - lastRegionWheel > 320 || camera !== cam || selected !== c.id) remember();
  camera = cam;
  selected = c.id;
  property = cam ? "camZ" : "z";
  lastRegionWheel = wheel ? performance.now() : -Infinity;
  const scale = wheel ? 1 + Math.sign(e.deltaY) * (e.shiftKey ? 0.01 : 0.055) : 1;
  applySourceRect(c, cam, adjustCrop(rect, scale, ...(delta || [])));
  refresh();
}
sourceCanvas.onpointerdown = beginCrop;
sourceCanvas.onpointermove = dragRegion;
sourceCanvas.onlostpointercapture = endCrop;
sourceCanvas.addEventListener("wheel", fineCrop, { passive: false });
sourceCanvas.onkeydown = fineCrop;
