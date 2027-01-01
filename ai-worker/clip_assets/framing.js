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
const isSplit = (layout) => ["Split", "Bottom"].includes(layout);
const presetsInset = {
  Inset: [92, 8, 43],
  Left: [6, 50, 55],
  Right: [94, 50, 55],
};
const isInset = (layout) => Object.hasOwn(presetsInset, layout);
const insetKeys = (layout) =>
  ["X", "Y", "Size"].map(
    (suffix) => (layout === "Left" ? "leftInset" : layout === "Right" ? "rightInset" : "inset") + suffix,
  );
const fullRect = [0, 0, 1, 1];
function frameDefaults(o, asset) {
  const detection = asset.framing;
  o.layout = detection?.webcam ? "Split" : "Fill";
  o.camRect = detection?.rect?.slice() || [0, 0, 0.32, 0.32];
  if (detection?.panel) {
    // A resampled border may lie two analysis pixels outside the camera.
    // Trim that seam inside the measured panel without affecting the exclusion.
    const inset = Math.min(
      o.camRect[3] * asset.height * 0.032,
      Math.ceil(2.5 * Math.max(1, Math.max(asset.width, asset.height) / 1152)),
    );
    const dx = inset / asset.width,
      dy = inset / asset.height;
    const [x, y, w, h] = o.camRect;
    o.camRect = [x + dx, y + dy, w - 2 * dx, h - 2 * dy];
  }
  o.autoWebcam = !!detection?.webcam;
  o.exclusions = exclusionsFor(detection);
  o.videoRect = null;
  o.camX = o.camY = 50;
  o.camZ = 100;
  ensureInset(o);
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
  const sh = Math.round(H * split);
  switch (c.layout) {
    case "Split":
      return [game(0, sh, W, H - sh), cam(0, 0, W, sh)];
    case "Bottom":
      return [game(0, 0, W, H - sh), cam(0, H - sh, W, sh)];
    case "Camera":
      return [cam(0, 0, W, H)];
    case "Left":
    case "Right":
    case "Inset": {
      const [px, py, width] = insetKeys(c.layout).map((k, i) => value(c, k, f) ?? presetsInset[c.layout][i]);
      const w = Math.min((W * clamp(width, 15, 85)) / 100, H * 1.35),
        h = (w * 9) / 16;
      return [
        game(0, 0, W, H),
        cam(((W - w) * clamp(px, 0, 100)) / 100, ((H - h) * clamp(py, 0, 100)) / 100, w, h),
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
// Work in normalized source coordinates. Each cut keeps its own framing so
// re-analyzing the media does not change other cuts or existing projects.
function autoCrop(ratio, exclusions) {
  const fullHeight = Math.min(1, 1 / ratio);
  let best = null,
    merit = -Infinity;
  // Enumerate the free rectangles around the webcam and adjacent stream labels.
  // At most three obstacles, with four ways to separate each from the crop.
  function visit(l, t, r, b, i) {
    if (r - l < 0.035 || b - t < 0.035) return;
    if (i < exclusions.length) {
      const [x, y, w, h] = exclusions[i];
      if (r <= x || l >= x + w || b <= y || t >= y + h) return visit(l, t, r, b, i + 1);
      visit(l, t, Math.min(x, r), b, i + 1);
      visit(Math.max(x + w, l), t, r, b, i + 1);
      visit(l, t, r, Math.min(y, b), i + 1);
      visit(l, Math.max(y + h, t), r, b, i + 1);
      return;
    }
    const available = Math.min(b - t, (r - l) / ratio);
    // Compare the largest possible shot with a perfectly centered one and
    // a small tolerated shift. Never shrink to a sliver to avoid a minor badge.
    for (const delta of [0, 0.025, 1]) {
      const height = Math.min(
        available,
        2 * (0.5 + delta - Math.max(t, 1 - b)),
        (2 * (0.5 + delta - Math.max(l, 1 - r))) / ratio,
      );
      if (height < 0.4 * fullHeight) continue;
      const width = height * ratio;
      const x = clamp(0.5 - width / 2, l, r - width),
        y = clamp(0.5 - height / 2, t, b - height);
      const shift = Math.hypot(x + width / 2 - 0.5, y + height / 2 - 0.5);
      const score = height / fullHeight - 5.3 * shift;
      if (score > merit) {
        best = [x, y, width, height];
        merit = score;
      }
    }
  }
  visit(0, 0, 1, 1, 0);
  if (!best && exclusions.length > 1) return autoCrop(ratio, exclusions.slice(0, 1));
  return best || [(1 - fullHeight * ratio) / 2, (1 - fullHeight) / 2, fullHeight * ratio, fullHeight];
}
function exclusionsFor(detection) {
  if (!detection?.webcam) return [];
  return [detection.rect, ...(detection.avoid || []).slice(0, 2)].map(([x, y, w, h], i) => {
    const px = i ? 0.004 : 0.014,
      py = i ? 0.006 : 0.018;
    return [x - px, y - py, w + 2 * px, h + 2 * py];
  });
}
function visibleSource(v, c, f, slot) {
  const { source, dw, dh, middleX, middleY } = slotProjection(v, c, f, slot);
  const pan = centeredPan(clamp(value(c, slot.cam ? "camX" : "x", f), 0, 100) / 100, middleX);
  const tilt = centeredPan(clamp(value(c, slot.cam ? "camY" : "y", f), 0, 100) / 100, middleY);
  const rw = Math.min(1, slot.w / dw),
    rh = Math.min(1, slot.h / dh);
  const [left, top, w, h] = source;
  return [
    (left + w * (1 - rw) * pan) / v.videoWidth,
    (top + h * (1 - rh) * tilt) / v.videoHeight,
    (w * rw) / v.videoWidth,
    (h * rh) / v.videoHeight,
  ];
}

function slotProjection(v, c, f, { cam, w, h }) {
  const automatic = !cam && !c.videoRect && c.exclusions?.length && c.layout !== "Fit";
  const [left, top, rw, rh] = automatic
    ? autoCrop(((w / h) * v.videoHeight) / v.videoWidth, c.exclusions)
    : cropFor(c, cam);
  const iw = v.videoWidth * rw,
    ih = v.videoHeight * rh;
  const fit = c.layout === "Fit";
  const zoom = value(c, cam ? "camZ" : "z", f) / 100;
  const scale = (fit ? Math.min : Math.max)(w / iw, h / ih) * Math.max(fit ? 0.1 : 1, zoom);
  const center = !automatic && !cam && c.autoWebcam && !c.videoRect && !fit;
  return {
    source: [left * v.videoWidth, top * v.videoHeight, iw, ih],
    dw: iw * scale,
    dh: ih * scale,
    middleX: center ? centerBias(left, rw, w / scale / v.videoWidth) : 0.5,
    middleY: center ? centerBias(top, rh, h / scale / v.videoHeight) : 0.5,
  };
}
function drawSlot(ctx, v, c, f, slot, enhanced) {
  const { x, y, w, h, cam } = slot;
  const { source, dw, dh, middleX, middleY } = slotProjection(v, c, f, slot);
  const pan = centeredPan(clamp(value(c, cam ? "camX" : "x", f), 0, 100) / 100, middleX);
  const tilt = centeredPan(clamp(value(c, cam ? "camY" : "y", f), 0, 100) / 100, middleY);
  ctx.save();
  ctx.beginPath();
  if (cam && isInset(c.layout)) ctx.roundRect(x, y, w, h, h * 0.095);
  else ctx.rect(x, y, w, h);
  ctx.clip();

  const id = c.id + (cam ? ":facecam" : ":gameplay");
  const dx = x + (w - dw) * pan,
    dy = y + (h - dh) * tilt;
  const original = () => ctx.drawImage(v, ...source, dx, dy, dw, dh);
  const processed = enhanced?.get(id);
  if (!processed) original();
  else
    srPaint(
      ctx,
      processed,
      [Math.max(x, dx), Math.max(y, dy), Math.min(w, dw), Math.min(h, dh)],
      id,
      original,
    );
  ctx.restore();
}
function liveClip() {
  return frameAt(p, pos)?.c;
}
function ensureInset(c) {
  for (const [layout, defaults] of Object.entries(presetsInset))
    insetKeys(layout).forEach((key, i) => {
      c[key] ??= defaults[i];
    });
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
  if (action === "format" && arg === c.layout) {
    const crop = $("#sourceCrop");
    crop.focus({ preventScroll: true });
    return;
  }
  if (action !== "region") remember();
  if (action === "format") setLayout(c, arg);
  if (action === "region") camera = arg === "cam";
  if (action === "resetRegion") {
    const isCam = c.layout === "Camera" || (hasCamera(c.layout) && camera);
    const defaults = {};
    frameDefaults(defaults, lib[c.src]);
    const keys = isCam
      ? ["camX", "camY", "camZ", "camRect"]
      : ["x", "y", "z", "videoRect", "autoWebcam", "exclusions"];
    if (isCam && !c.autoWebcam) c.exclusions = defaults.exclusions;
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
          "exclusions",
          "camRect",
          "videoRect",
          "x",
          "y",
          "z",
          "camX",
          "camY",
          "camZ",
          ...Object.keys(presetsInset).flatMap(insetKeys),
        ])
          o[k] = structuredClone(c[k]);
      }
  }
  selected = c.id;
  property = camera ? "camZ" : "z";
  refresh();
}

if (typeof module !== "undefined")
  module.exports = {
    frameSlots,
    hitCamera,
    frameDefaults,
    cropFor,
    layouts,
    centeredPan,
    draggedPan,
    visibleSource,
    autoCrop,
    exclusionsFor,
  };
