"use strict";
// Upscale source pixels, before drawing any captions or compositing the camera.
// An AI frame is never shared between cuts with different source crops.
let srModels = {},
  srOpen = "",
  srCompare = false,
  srSplit = 50,
  srFocus = [0.5, 0.5];
let compute = { gpu: false, strict: false, duty: 100, threads: 0 };
function computeLabel(backend) {
  if (!compute.gpu) return "CPU";
  if (backend === "CPU") return tr("Relais CPU");
  if (backend) return backend;
  return "GPU NVIDIA" + (compute.strict ? " · " + tr("GPU exigé") : "");
}
function setCompute(next) {
  if (JSON.stringify(next) === JSON.stringify(compute)) return false;
  compute = next;
  srFailed.clear();
  srCache.clear();
  return true;
}
async function refreshCompute() {
  const next = await fetch("compute").then((r) => r.json());
  if (!exporting && setCompute(next) && p) {
    stopSRPreview();
    inspector();
    draw();
  }
}
// The native shell sends the settings over its private pipe. Read them back
// from the local service, including on open and after a long render.
window.clipComputeChanged = () => setTimeout(() => refreshCompute().catch(failure), 100);
const srNames = {
  general: "Real-ESRGAN General",
  fast: "ESPCN",
  anime: "Real-ESRGAN AnimeVideo",
  plus: "Real-ESRGAN x4plus",
};
const srNotes = {
  general: "Polyvalent · Visages et vidéos de stream",
  fast: "Rapide · Luminance et petites configurations",
  anime: "Contours nets · Illustration et jeux stylisés",
  plus: "Détails fins · Calcul très lent sur CPU",
};
fields.srModel = Object.keys(srNames);
fields.srQuality = ["eco", "balanced", "fine"];
Object.assign(labels, srNames, { eco: "Économique", balanced: "Équilibrée", fine: "Haute précision" });
msg.gpu =
  "Upscale GPU indisponible. Vérifiez le pilote NVIDIA ou autorisez le relais CPU dans les paramètres.";
msg.nvenc =
  "NVENC indisponible. Vérifiez le pilote NVIDIA et les encodages en cours ou autorisez le relais CPU.";
msg.upscale = "Modèle indisponible. Téléchargez-le dans Upscale IA.";
msg.srFail = "Échec de l’upscale. Vérifiez le modèle et la mémoire disponible.";
const srKey = (o) => (o.kind === "image" ? "picture" : activeCam(o) ? "facecam" : "gameplay");
const srId = (o) => o.id + ":" + srKey(o);
const defaultSR = () => ({
  model: "general",
  quality: "balanced",
  mix: 75,
  sharp: 6,
  preserve: true,
  enabled: false,
});
const srSettings = (o) => o[srKey(o)] || defaultSR();
function srPanel(o) {
  const settings = srSettings(o),
    m = srModels[settings.model];
  if (!m) return "";
  const open = srOpen === o.id;
  const title = o.kind === "image" ? "Image" : regionNames[+activeCam(o)];
  const head =
    '<button class="btn sr-head" data-act="srPanel" aria-expanded="' +
    open +
    '">' +
    icon("brain-nodes") +
    esc(tr("Upscale IA")) +
    "<small>" +
    esc(tr(title)) +
    "</small>" +
    icon("chevron-down") +
    "</button>";
  if (!open) return '<div class="sr-box" data-enabled="' + !!settings.enabled + '">' + head + "</div>";
  const bytes = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(m.size / 1e6);
  const controls =
    field("Modèle", "srModel", srNames[settings.model]) +
    "<small>" +
    tr(srNotes[settings.model]) +
    '</small><nav class="sr-meta"><span>×' +
    m.scale +
    ' · <span id="srBackend">' +
    esc(computeLabel(srCache.get(srId(o))?.backend)) +
    "</span></span><span>" +
    bytes +
    " " +
    tr("Mo") +
    "</span></nav>" +
    (m.ready
      ? toggle("Activer sur cette zone", "srEnabled", settings.enabled)
      : b("Télécharger et activer", "srInstall", "download", "btn primary")) +
    (m.ready && settings.enabled
      ? field("Précision", "srQuality", labels[settings.quality]) +
        toggle("Préserver les couleurs source", "srPreserve", !!settings.preserve) +
        range("Intensité", "srMix", 0, 100, 1, "%", settings.mix) +
        range("Netteté", "srSharp", 0, 100, 1, "%", settings.sharp) +
        range("Réduction du bruit", "srNoise", 0, 100, 1, "%", settings.noise ?? 0) +
        toggle("Comparer avant / après", "srCompare", srCompare) +
        (srCompare
          ? '<div class="sr-detail"><canvas hidden id="srLoupe" data-tip="' +
            esc(tr("Glisser pour inspecter les détails")) +
            '"></canvas><nav><small>' +
            tr("Avant") +
            "</small><small>1:1</small><small>" +
            tr("Après") +
            "</small></nav></div>" +
            range("Séparation", "srSplit", 0, 100, 1, "%", srSplit)
          : "") +
        '<small id="srStatus" role="status"></small><small>' +
        tr("Calcul en pause et à l’export. Lecture fluide sur la source.") +
        "</small>"
      : "");
  return (
    '<div class="sr-box" data-enabled="' +
    !!settings.enabled +
    '">' +
    head +
    '<section class="prefsection sr-options">' +
    controls +
    "</section></div>"
  );
}
function srChange(o, k, v) {
  if (k === "srCompare") {
    srCompare = v;
    return;
  }
  if (k === "srSplit") {
    srSplit = v;
    return;
  }
  const conf = (o[srKey(o)] ??= defaultSR());
  conf[
    {
      srModel: "model",
      srMix: "mix",
      srQuality: "quality",
      srPreserve: "preserve",
      srEnabled: "enabled",
      srSharp: "sharp",
      srNoise: "noise",
    }[k]
  ] = v;
  if (k === "srModel") conf.enabled = !!srModels[v].ready;
  srFailed.clear();
}
async function srToggle(fromFormat) {
  pause();
  await refreshCompute();
  const o = fromFormat ? liveClip() : current();
  if (!o) return;
  if (fromFormat) {
    selected = o.id;
    document.body.classList.remove("large");
    document.body.classList.add("frame-settings");
    setInspectorButton();
    resize();
  }
  srOpen = !fromFormat && srOpen === o.id ? "" : o.id;
  srCompare = false;
  inspector();
  draw();
  if (srOpen) $(".sr-box")?.scrollIntoView({ block: "nearest" });
}
function srInstall(o) {
  const key = srSettings(o).model;
  dialog(
    "Upscale IA",
    "<strong>" +
      esc(srNames[key]) +
      " · " +
      (srModels[key].size / 1e6).toFixed(2) +
      " " +
      tr("Mo") +
      "</strong><p>" +
      tr(
        "Télécharger ce modèle depuis Hugging Face et l’activer sur la zone sélectionnée ? Les images restent sur votre PC.",
      ) +
      "</p>",
    async () => {
      srModels = await task("Upscale IA", () => job("upscale-install", { model: key, consent: true }));
      remember();
      srChange(o, "srEnabled", true);
      refresh();
    },
    "Télécharger et activer",
  );
}
function srJob(o, key, src, crop, width, height, frame) {
  const conf = o[key],
    m = srModels[conf?.model];
  if (!conf?.enabled || !conf.mix || !m) return;
  const [x, y, sw, sh] = crop;
  // For a small webcam, keep original pixels when possible instead of
  // shrinking the source aggressively just to enlarge it again.
  const quality =
    { eco: 1, balanced: conf.preserve ? 1.65 : 1.35, fine: conf.preserve ? 3 : 2 }[conf.quality] || 1;
  const zoom = Math.min(
    1,
    (quality * Math.max(width / sw, height / sh)) / m.scale,
    Math.sqrt(8200000 / (sw * sh)) / m.scale,
    2048 / Math.max(sw, sh),
  );
  const w = Math.max(1, Math.floor(sw * zoom)),
    h = Math.max(1, Math.floor(sh * zoom));
  const id = o.id + ":" + key;
  const hash = JSON.stringify([
    o.src,
    frame,
    x,
    y,
    sw,
    sh,
    w,
    h,
    conf.model,
    conf.sharp,
    conf.noise ?? 0,
    !!conf.preserve,
    compute,
  ]);
  return { id, hash, src, crop, w, h, conf: { ...conf }, m };
}
function srJobs(f) {
  const active = frameAt(p, f),
    jobs = [];
  if (!active) return jobs;
  const { c, t } = active;
  if (c.facecam?.enabled || c.gameplay?.enabled) {
    const v = resource(c.src);
    if (v.readyState >= 2 && !v.seeking) {
      // Fixed reference size keeps the same model input in the monitor and MP4.
      for (const slot of frameSlots(c, f - t, ...dims(p.aspect, 1080))) {
        const [x, y, w, h] = visibleSource(v, c, f - t, slot);
        jobs.push(
          srJob(
            c,
            slot.cam ? "facecam" : "gameplay",
            v,
            [x * v.videoWidth, y * v.videoHeight, w * v.videoWidth, h * v.videoHeight],
            slot.w,
            slot.h,
            sourceAt(c, f - t),
          ),
        );
      }
    }
  }
  for (const o of p.layers) {
    if (o.kind !== "image" || !o.picture?.enabled || f < o.t || f >= o.t + o.n) continue;
    const img = resource(o.src),
      w = img.naturalWidth,
      h = img.naturalHeight;
    if (!w || !h) continue;
    const width = (dims(p.aspect, 1080)[0] * o.size * value(o, "z", f - o.t)) / 10000;
    jobs.push(srJob(o, "picture", img, [0, 0, w, h], width, (width * h) / w, 0));
  }
  return jobs.filter(Boolean);
}
function srInspect(job, image) {
  const panel = $("#srLoupe");
  if (!panel) return;
  panel.hidden = false;
  const w = (panel.width = Math.round(panel.clientWidth * devicePixelRatio));
  const h = (panel.height = Math.round(panel.clientHeight * devicePixelRatio));
  const ctx = panel.getContext("2d"),
    [x, y, sw, sh] = job.crop;
  const zoom = Math.max(1, w / image.width, h / image.height);
  const dw = image.width * zoom,
    dh = image.height * zoom;
  const dx = (w - dw) * srFocus[0],
    dy = (h - dh) * srFocus[1];
  const split = (w * srSplit) / 100;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, split, h);
  ctx.clip();
  ctx.drawImage(job.src, x, y, sw, sh, dx, dy, dw, dh);
  ctx.restore();
  ctx.beginPath();
  ctx.rect(split, 0, w - split, h);
  ctx.clip();
  ctx.drawImage(image, dx, dy, dw, dh);
  ctx.fillStyle = "#fff";
  ctx.fillRect(split, 0, devicePixelRatio, h);
  panel.onpointerdown = (e) => {
    e.preventDefault();
    panel.setPointerCapture(e.pointerId);
    const start = srFocus;
    panel.onpointermove = (move) => {
      if (!panel.hasPointerCapture(e.pointerId)) return;
      srFocus = [
        clamp(start[0] - ((move.clientX - e.clientX) * devicePixelRatio) / Math.max(1, dw - w), 0, 1),
        clamp(start[1] - ((move.clientY - e.clientY) * devicePixelRatio) / Math.max(1, dh - h), 0, 1),
      ];
      draw();
    };
  };
}
const srCache = new Map();
let srTimer,
  srRunning = false,
  srRequest,
  srPending;
const srFailed = new Map();
function stopSRPreview() {
  if (!srRunning || !srRequest || srRequest.signal.aborted) return;
  srRequest.abort();
  post("upscale-stop").catch(() => {});
}
async function srCompute(j) {
  if (!j.m.ready) throw Error("upscale");
  const { w, h, src, crop, conf } = j;
  const started = performance.now();
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, ...crop, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h);
  const params = new URLSearchParams({
    model: conf.model,
    w,
    h,
    sharp: conf.sharp,
    noise: conf.noise ?? 0,
    preserve: +!!conf.preserve,
  });
  const controller = new AbortController();
  srRequest = controller;
  try {
    const res = await fetch("upscale?" + params, {
      method: "POST",
      headers: { "X-Rikai": "clip" },
      body: pixels.data,
      signal: controller.signal,
    });
    if (!res.ok) {
      const code = (await res.json()).error;
      if (code === "upscale") srModels[conf.model].ready = false;
      throw Error(code === "upscale" || code === "gpu" ? code : cancelled ? "cancel" : "srFail");
    }
    const data = new Uint8ClampedArray(await res.arrayBuffer());
    canvas.width = w * j.m.scale;
    canvas.height = h * j.m.scale;
    ctx.putImageData(new ImageData(data, canvas.width, canvas.height), 0, 0);
    return {
      hash: j.hash,
      canvas,
      backend: res.headers.get("X-Rikai-Backend") || "CPU",
      seconds: (performance.now() - started) / 1000,
    };
  } finally {
    if (srRequest === controller) srRequest = null;
  }
}
function srPaint(ctx, processed, dest, id, original) {
  const [x, y, w, h] = dest;
  if (!processed) return original();
  const compare =
    !exporting &&
    !document.body.classList.contains("large") &&
    (tab !== "format" || document.body.classList.contains("frame-settings")) &&
    srCompare &&
    srOpen === selected &&
    id === srId(current());
  ctx.save();
  if (compare) {
    const split = x + (w * srSplit) / 100;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, split - x, h);
    ctx.clip();
    original();
    ctx.restore();
    ctx.beginPath();
    ctx.rect(split, y, x + w - split, h);
    ctx.clip();
    ctx.drawImage(processed, x, y, w, h);
    ctx.fillStyle = "#fff";
    ctx.fillRect(split, y, Math.max(1, w / 300), h);
  } else ctx.drawImage(processed, x, y, w, h);
  ctx.restore();
}
function srMix(j, result) {
  if (j.conf.mix === 100) return result.canvas;
  if (result.mix === j.conf.mix) return result.blend;
  const out = (result.blend ??= document.createElement("canvas"));
  out.width = result.canvas.width;
  out.height = result.canvas.height;
  const ctx = out.getContext("2d"),
    blend = j.conf.mix / 100;
  ctx.globalAlpha = 1 - blend;
  ctx.drawImage(j.src, ...j.crop, 0, 0, out.width, out.height);
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = blend;
  ctx.drawImage(result.canvas, 0, 0);
  result.mix = j.conf.mix;
  return out;
}
function srStatus(label) {
  const el = $("#srStatus");
  if (el) el.textContent = label;
}
function srPreview(f) {
  clearTimeout(srTimer);
  const images = new Map();
  const loupe = $("#srLoupe");
  if (loupe) loupe.hidden = true;
  if (playing) {
    stopSRPreview();
    srStatus(tr("Source en lecture"));
    return images;
  }
  const jobs = srJobs(f);
  if (srRunning && !jobs.some((j) => j.hash === srPending)) stopSRPreview();
  let next,
    status = "";
  for (const j of jobs) {
    const result = srCache.get(j.id);
    if (result?.hash === j.hash) {
      images.set(j.id, srMix(j, result));
      if (j.id === srId(current())) {
        if (loupe) srInspect(j, images.get(j.id));
        const info = $("#srBackend");
        if (info) info.textContent = computeLabel(result.backend);
        status =
          tr("Aperçu IA") +
          " · " +
          result.canvas.width +
          " × " +
          result.canvas.height +
          " · " +
          result.seconds.toLocaleString(locale, { maximumFractionDigits: 2 }) +
          " s";
      }
    } else if (srFailed.has(j.hash) || !j.m.ready)
      status = tr(j.m.ready ? msg[srFailed.get(j.hash)] || msg.srFail : msg.upscale);
    else next ??= j;
  }
  for (const id of srCache.keys()) if (!jobs.some((j) => j.id === id)) srCache.delete(id);
  srStatus(next ? tr("Calcul de l’aperçu…") : status);
  if (next && !srRunning && !drag && !dragCrop) {
    srTimer = setTimeout(async () => {
      if (playing || exporting || busy || f !== pos) return;
      srRunning = true;
      srPending = next.hash;
      try {
        const result = await srCompute(next);
        if (!exporting) srCache.set(next.id, result);
      } catch (e) {
        if (e.name !== "AbortError") {
          srFailed.set(next.hash, e.message);
          failure(e);
          if (!next.m.ready) inspector();
        }
      } finally {
        srRunning = false;
        if (!playing && !exporting) draw();
      }
    }, 180);
  }
  return images;
}
async function srExport(f, backends) {
  const images = new Map(),
    jobs = srJobs(f);
  for (const id of srCache.keys()) if (!jobs.some((j) => j.id === id)) srCache.delete(id);
  for (const j of jobs) {
    if (cancelled) throw Error("cancel");
    let result = srCache.get(j.id);
    if (result?.hash !== j.hash) {
      result = await srCompute(j);
      srCache.set(j.id, result);
    }
    backends.add(result.backend);
    images.set(j.id, srMix(j, result));
  }
  return images;
}
