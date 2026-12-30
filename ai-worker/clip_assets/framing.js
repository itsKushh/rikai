"use strict";
// Camera and scene have separate source regions. Output slots are evaluated at
// render time, so aspect changes never bake in coordinates from the monitor.
const layouts = {
  Fill: "Plein cadre",
  Fit: "Fond flouté",
  Split: "Caméra en haut",
  Bottom: "Caméra en bas",
  Left: "Caméra à gauche",
  Right: "Caméra à droite",
  Inset: "Incrustation",
  Camera: "Caméra seule",
};
const hasCamera = (layout) => !["Fill", "Fit"].includes(layout);
const isSplit = (layout) => ["Split", "Bottom", "Left", "Right"].includes(layout);
const fullRect = [0, 0, 1, 1];
function frameDefaults(o, asset) {
  const detection = asset.framing;
  o.layout = detection?.webcam ? "Split" : "Fill";
  o.camRect = detection?.rect?.slice() || [0, 0, 0.32, 0.32];
  o.autoWebcam = !!detection?.webcam;
  o.videoRect = null;
  o.camX = o.camY = 50;
  o.camZ = 100;
  o.insetX = 92;
  o.insetY = 8;
  o.insetSize = 43;
  o.x = o.y = 50;
  o.z = 100;
  if (detection?.webcam) {
    o.split = clamp(
      Math.round((100 * (asset.height / asset.width) * (o.camRect[3] / o.camRect[2]) * 9) / 16),
      24,
      43,
    );
  } else if (detection?.face) {
    o.x = Math.round(detection.face[0] * 100);
    o.y = Math.round(detection.face[1] * 100);
  }
}
function frameSlots(c, f, W, H) {
  const split = clamp(value(c, "split", f), 15, 65) / 100;
  const cam = (x, y, w, h) => ({ x, y, w, h, cam: true });
  const game = (x, y, w, h) => ({ x, y, w, h, cam: false });
  const sh = Math.round(H * split),
    sw = Math.round(W * split);
  switch (c.layout) {
    case "Split":
      return [game(0, sh, W, H - sh), cam(0, 0, W, sh)];
    case "Bottom":
      return [game(0, 0, W, H - sh), cam(0, H - sh, W, sh)];
    case "Left":
      return [game(sw, 0, W - sw, H), cam(0, 0, sw, H)];
    case "Right":
      return [game(0, 0, W - sw, H), cam(W - sw, 0, sw, H)];
    case "Camera":
      return [cam(0, 0, W, H)];
    case "Inset": {
      const w = Math.min((W * clamp(value(c, "insetSize", f) ?? 43, 15, 85)) / 100, H * 1.35),
        h = (w * 9) / 16;
      return [
        game(0, 0, W, H),
        cam(
          ((W - w) * clamp(value(c, "insetX", f) ?? 92, 0, 100)) / 100,
          ((H - h) * clamp(value(c, "insetY", f) ?? 8, 0, 100)) / 100,
          w,
          h,
        ),
      ];
    }
    default:
      return [game(0, 0, W, H)];
  }
}
function hitCamera(c, f, x, y, W, H) {
  return frameSlots(c, f, W, H).some(
    (r) => r.cam && x >= r.x && y >= r.y && x <= r.x + r.w && y <= r.y + r.h,
  );
}
function cropFor(c, cam) {
  if (cam) return c.camRect || fullRect;
  if (c.videoRect) return c.videoRect;
  if (!c.autoWebcam || !c.camRect || c.layout === "Fit") return fullRect;
  // Keep the largest available region outside a webcam baked into the video.
  const [x, y, w, h] = c.camRect,
    pad = 0.004;
  const areas = [
    [0, 0, x - pad, 1],
    [x + w + pad, 0, 1 - x - w - pad, 1],
    [0, 0, 1, y - pad],
    [0, y + h + pad, 1, 1 - y - h - pad],
  ];
  const best = areas.sort((a, b) => b[2] * b[3] - a[2] * a[3])[0];
  return best[2] * best[3] > 0.3 ? best : fullRect;
}
// A centered pan should still aim at the center of the original game.
function centerBias(start, extent, visible) {
  if (visible >= extent) return 0.5;
  // Leave some travel on both sides, even if the original center lies outside.
  return clamp((0.5 - start - visible / 2) / (extent - visible), 0.04, 0.96);
}
function centeredPan(p, middle) {
  return p < 0.5 ? p * 2 * middle : middle + (p - 0.5) * 2 * (1 - middle);
}
function draggedPan(initial, delta, travel, middle) {
  const moved = clamp(centeredPan(initial / 100, middle) + delta / travel, 0, 1);
  return (moved < middle ? moved / middle : 1 + (moved - middle) / (1 - middle)) * 50;
}
function slotProjection(v, c, f, { cam, w, h }) {
  const [left, top, rw, rh] = cropFor(c, cam);
  const iw = v.videoWidth * rw,
    ih = v.videoHeight * rh;
  const narrow = cam && ["Left", "Right"].includes(c.layout) && w / h < (0.42 * iw) / ih;
  const fit = c.layout === "Fit" || narrow;
  const zoom = value(c, cam ? "camZ" : "z", f) / 100;
  const scale = (fit ? Math.min : Math.max)(w / iw, h / ih) * Math.max(fit ? 0.1 : 1, zoom);
  const center = !cam && c.autoWebcam && !c.videoRect && !fit;
  return {
    source: [left * v.videoWidth, top * v.videoHeight, iw, ih],
    narrow,
    dw: iw * scale,
    dh: ih * scale,
    middleX: center ? centerBias(left, rw, w / scale / v.videoWidth) : 0.5,
    middleY: center ? centerBias(top, rh, h / scale / v.videoHeight) : 0.5,
  };
}
function drawSlot(ctx, v, c, f, slot) {
  const { x, y, w, h, cam } = slot;
  const { source, narrow, dw, dh, middleX, middleY } = slotProjection(v, c, f, slot);
  const pan = centeredPan(clamp(value(c, cam ? "camX" : "x", f), 0, 100) / 100, middleX);
  const tilt = centeredPan(clamp(value(c, cam ? "camY" : "y", f), 0, 100) / 100, middleY);
  ctx.save();
  ctx.beginPath();
  if (cam && c.layout === "Inset") ctx.roundRect(x, y, w, h, h * 0.095);
  else ctx.rect(x, y, w, h);
  ctx.clip();

  if (narrow) {
    ctx.save();
    ctx.filter = "blur(" + Math.max(1, w * 0.055) + "px) brightness(50%)";
    const [sx, sy, iw, ih] = source,
      slice = (ih * w) / h;
    ctx.drawImage(v, sx + (iw - slice) / 2, sy, slice, ih, x - 0.1 * w, y - 0.1 * h, w * 1.2, h * 1.2);
    ctx.restore();
  }
  ctx.drawImage(v, ...source, x + (w - dw) * pan, y + (h - dh) * tilt, dw, dh);
  ctx.restore();
}
function liveClip() {
  return frameAt(p, pos)?.c;
}
function formatPanel() {
  const c = liveClip();
  if (!c)
    return (
      '<p class="hint">' +
      tr("Ajoutez une vidéo à la timeline.") +
      "</p><nav>" +
      b("Importer", "import", "import") +
      b("Lien", "link", "cloud-upload") +
      "</nav>"
    );
  const data = lib[c.src],
    cam = c.layout === "Camera" || (camera && hasCamera(c.layout));
  const ratio = Math.min(1, 768 / Math.max(data.width, data.height));
  const tiles = Object.entries(layouts)
    .map(
      ([id, name]) =>
        '<button class="btn tile" data-act="format:' +
        id +
        '" aria-pressed="' +
        (c.layout === id) +
        '"><canvas width="240" height="140" data-layout="' +
        id +
        '"></canvas><span>' +
        esc(tr(name)) +
        "</span></button>",
    )
    .join("");
  const status = data.framing?.webcam
    ? "Webcam repérée"
    : data.framing?.face
      ? "Visage repéré"
      : "Webcam non repérée";
  return (
    '<nav class="space"><strong>' +
    tr("Disposition") +
    "</strong><small>" +
    tr(status) +
    "</small>" +
    btn("Zone source", "cropFocus", "sliders-3-vertical") +
    "</nav>" +
    '<div class="tile-grid">' +
    tiles +
    "</div>" +
    '<nav class="space"><strong>' +
    tr("Zone source") +
    "</strong>" +
    btn("Réinitialiser la zone", "resetRegion", "clock-rotate-anticlockwise") +
    "</nav>" +
    (hasCamera(c.layout) && c.layout !== "Camera"
      ? '<nav class="regions">' +
        ["video", "cam"]
          .map(
            (k, i) =>
              '<button class="btn" aria-pressed="' +
              (!!i === cam) +
              '" data-act="region:' +
              k +
              '">' +
              tr(i ? "Webcam" : "Vidéo") +
              "</button>",
          )
          .join("") +
        "</nav>"
      : "") +
    '<canvas id="sourceCrop" tabindex="0" style="max-width:' +
    (270 * data.width) / data.height +
    'px" width="' +
    Math.round(data.width * ratio) +
    '" height="' +
    Math.round(data.height * ratio) +
    '" aria-label="' +
    tr(cam ? "Webcam" : "Vidéo") +
    '"></canvas><small>' +
    tr("Déplacez le cadre ou tirez un coin. Maj + glisser pour tracer une nouvelle zone.") +
    "</small>" +
    (p.clips.filter((o) => o.src === c.src).length > 1
      ? b("Appliquer aux plans de cette source", "allFormats")
      : "")
  );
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
  const canvas = $("#sourceCrop");
  if (!canvas || v.readyState < 2) return;
  const key = canvas.dataset.frame;
  if (playing && key && Math.abs(f - Number(key)) < 4) return;
  canvas.dataset.frame = String(f);
  const ctx = canvas.getContext("2d"),
    W = canvas.width,
    H = canvas.height;
  const unit = W / Math.max(100, canvas.clientWidth);
  ctx.drawImage(v, 0, 0, W, H);
  const cam = c.layout === "Camera" || (hasCamera(c.layout) && camera);
  const rect = cropFor(c, cam).map((v, i) => v * (i % 2 ? H : W));
  const [x, y, w, h] = rect;
  ctx.fillStyle = "#0009";
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.rect(x, y, w, h);
  ctx.fill("evenodd");
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = unit * 1.6;
  ctx.strokeRect(x, y, w, h);
  ctx.fillStyle = "#fff";
  for (const a of [x, x + w])
    for (const b of [y, y + h]) ctx.fillRect(a - 4 * unit, b - 4 * unit, 8 * unit, 8 * unit);
  if (playing && canvas.dataset.thumb && Math.abs(f - Number(canvas.dataset.thumb)) < 12) return;
  canvas.dataset.thumb = String(f);
  for (const tile of $$("#library [data-layout]")) {
    const g = tile.getContext("2d"),
      scale = Math.min(tile.width / preview.width, tile.height / preview.height);
    const W = Math.round(preview.width * scale),
      H = Math.round(preview.height * scale);
    g.clearRect(0, 0, tile.width, tile.height);
    g.save();
    g.translate((tile.width - W) / 2, (tile.height - H) / 2);
    const example = {
      ...c,
      layout: tile.dataset.layout,
      transition: "None",
      opacity: 100,
      keys: { ...c.keys, opacity: [] },
    };
    g.beginPath();
    g.rect(0, 0, W, H);
    g.clip();
    scene(g, v, example, f, W, H);
    g.restore();
  }
}
function ensureInset(c) {
  c.insetX ??= 92;
  c.insetY ??= 8;
  c.insetSize ??= 43;
}
function setLayout(c, layout) {
  ensureInset(c);
  c.layout = layout;
  camera = layout === "Camera";
  if (layout !== "Fit" && c.z < 100) c.z = 100;
}
function chooseFormat(action, arg) {
  const c = liveClip();
  if (!c) return;
  if (action === "cropFocus" || (action === "format" && arg === c.layout)) {
    const crop = $("#sourceCrop");
    crop.focus({ preventScroll: true });
    crop.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
    return;
  }
  if (action !== "region") remember();
  if (action === "format") setLayout(c, arg);
  if (action === "region") camera = arg === "cam";
  if (action === "resetRegion") {
    const isCam = c.layout === "Camera" || (hasCamera(c.layout) && camera);
    const defaults = {};
    frameDefaults(defaults, lib[c.src]);
    const keys = isCam ? ["camX", "camY", "camZ", "camRect"] : ["x", "y", "z", "videoRect"];
    for (const k of keys) {
      c[k] = defaults[k];
      delete c.keys[k];
    }
  }
  if (action === "allFormats") {
    for (const o of p.clips)
      if (o.src === c.src && o !== c) {
        for (const k of [
          "layout",
          "split",
          "autoWebcam",
          "camRect",
          "videoRect",
          "x",
          "y",
          "z",
          "camX",
          "camY",
          "camZ",
          "insetX",
          "insetY",
          "insetSize",
        ])
          o[k] = structuredClone(c[k]);
      }
  }
  selected = c.id;
  property = camera ? "camZ" : "z";
  refresh();
}
function cropDown(e) {
  const el = e.currentTarget,
    c = liveClip();
  if (!c || busy || e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  pause();
  const isCam = c.layout === "Camera" || (camera && hasCamera(c.layout));
  const rect = el.getBoundingClientRect(),
    initial = cropFor(c, isCam).slice();
  const point = (ev) => [
    clamp((ev.clientX - rect.x) / rect.width, 0, 1),
    clamp((ev.clientY - rect.y) / rect.height, 0, 1),
  ];
  const [a, b] = point(e),
    [x, y, w, h] = initial;
  const left = Math.abs(a - x) * rect.width < 10,
    right = Math.abs(a - x - w) * rect.width < 10;
  const top = Math.abs(b - y) * rect.height < 10,
    bottom = Math.abs(b - y - h) * rect.height < 10;
  const corner = (left || right) && (top || bottom);
  const target = isCam ? "camRect" : "videoRect";
  const fresh =
    e.shiftKey ||
    (a < x && !corner) ||
    (a > x + w && !corner) ||
    (b < y && !corner) ||
    (b > y + h && !corner);
  let moved = false;
  el.setPointerCapture(e.pointerId);
  el.onpointermove = (ev) => {
    const [u, v] = point(ev);
    if (!moved) {
      if (Math.hypot(u - a, v - b) < 0.004) return;
      remember();
      moved = true;
    }
    if (fresh || corner) {
      const px = fresh ? a : left ? x + w : x,
        py = fresh ? b : top ? y + h : y;
      const width = Math.abs(u - px),
        height = Math.abs(v - py);
      if (width < 0.025 || height < 0.025) return;
      c[target] = [Math.min(u, px), Math.min(v, py), width, height];
    } else c[target] = [clamp(x + u - a, 0, 1 - w), clamp(y + v - b, 0, 1 - h), w, h];
    dirty();
    draw();
  };
  el.onlostpointercapture = () => {
    el.onpointermove = null;
    if (moved) {
      dirty();
      selected = c.id;
      inspector();
      header();
      timeline();
    }
  };
}
if (typeof module !== "undefined")
  module.exports = { frameSlots, hitCamera, frameDefaults, cropFor, layouts, centeredPan, draggedPan };
