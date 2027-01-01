"use strict";
// One compositor for the monitor and export. Everything is measured in output pixels.
const elements = new Map(),
  buffers = new Map();
const mediaUrl = (id, name) => "media/" + id + "/" + name;
function resource(src) {
  if (elements.has(src)) return elements.get(src);
  const still = lib[src].kind === "image",
    v = still ? new Image() : document.createElement("video");
  v.onloadeddata =
    v.onload =
    v.onseeked =
      () => {
        if (!playing && !exporting) draw();
      };
  if (!still) {
    v.preload = "auto";
    v.muted = true;
    v.playsInline = true;
  }
  v.src = mediaUrl(src, still ? "image.png" : "video.mp4");
  elements.set(src, v);
  return v;
}
function loaded(v, event) {
  return new Promise((ok, fail) => {
    const finish = (e) => {
      clearTimeout(timer);
      v.removeEventListener(event, finish);
      v.removeEventListener("error", finish);
      e?.type === event ? ok() : fail(Error("process"));
    };
    const timer = setTimeout(finish, 15000);
    v.addEventListener(event, finish);
    v.addEventListener("error", finish);
  });
}
function dims(aspect, size) {
  const [x, y] = aspect.split(":").map(Number),
    ratio = size / Math.min(x, y);
  return [Math.round(x * ratio), Math.round(y * ratio)];
}
function fill(ctx, v, x, y, w, h, pan, tilt, zoom) {
  const iw = v.videoWidth,
    ih = v.videoHeight;
  const scale = Math.max(w / iw, h / ih) * Math.max(1, zoom / 100);
  const sw = w / scale,
    sh = h / scale;
  ctx.drawImage(
    v,
    ((iw - sw) * clamp(pan, 0, 100)) / 100,
    ((ih - sh) * clamp(tilt, 0, 100)) / 100,
    sw,
    sh,
    x,
    y,
    w,
    h,
  );
}
let shotBuffer;
function scene(ctx, v, c, f, W, H, enhanced) {
  const get = (k) => value(c, k, f);
  ctx.save();
  const u = clamp((f + 1) / Math.min(c.n, c.transitionFrames || 9), 0, 1);
  const tail = (1 - u) ** 3;
  const alpha =
    clamp(get("opacity") / 100, 0, 1) * fadeLevel(c, f) * (c.transition === "Fade" ? 1 - tail : 1);
  // Composite a picture-in-picture or blurred backdrop before fading the shot.
  // Otherwise the gameplay shines through the fading camera.
  const target = ctx;
  if (alpha < 1 && (isInset(c.layout) || c.layout === "Fit")) {
    shotBuffer ??= document.createElement("canvas");
    if (shotBuffer.width !== W || shotBuffer.height !== H) {
      shotBuffer.width = W;
      shotBuffer.height = H;
    }
    ctx = shotBuffer.getContext("2d");
    ctx.save();
    ctx.clearRect(0, 0, W, H);
  } else ctx.globalAlpha = alpha;
  if (c.transition === "Punch" && tail) {
    ctx.translate(W / 2, H / 2);
    ctx.scale(1 + tail * 0.35, 1 + tail * 0.35);
    ctx.translate(-W / 2, -H / 2);
  }
  if (c.transition === "Iris" && tail) {
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, Math.hypot(W, H) * 0.5 * (1 - tail), 0, 2 * Math.PI);
    ctx.clip();
  }
  if (get("brightness") !== 100 || get("contrast") !== 100 || get("saturation") !== 100)
    ctx.filter =
      "brightness(" +
      get("brightness") +
      "%) contrast(" +
      get("contrast") +
      "%) saturate(" +
      get("saturation") +
      "%)";
  if (c.layout === "Fit") {
    ctx.save();
    ctx.filter = "blur(" + W * 0.024 + "px) brightness(50%)";
    fill(ctx, v, -0.07 * W, -0.07 * H, W * 1.14, H * 1.14, 50, 50, 100);
    ctx.restore();
  }
  for (const slot of frameSlots(c, f, W, H)) drawSlot(ctx, v, c, f, slot, enhanced);
  ctx.restore();
  if (ctx !== target) {
    target.globalAlpha = alpha;
    target.drawImage(shotBuffer, 0, 0);
    target.restore();
  }
}
const themes = {
  Focus: { weight: 850, outline: 0.105, active: true },
  Studio: { weight: 720, bg: "#101016db" },
  Karaoké: { weight: 850, highlight: true },
  Cinéma: { weight: 600, outline: 0.025 },
  Impact: { weight: 950, outline: 0.14, active: true },
  Minimal: { weight: 540 },
  Twitch: { weight: 780, bg: "#7941e5" },
  Live: { weight: 800, bg: "#d83252" },
};
function shape(ctx, x, y, w, h, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}
function overlay(ctx, o, f, W, H, line, selected, enhanced) {
  const get = (k) => value(o, k, f);
  const x = (W * get("x")) / 100,
    y = (H * get("y")) / 100;
  const fast = line && line.text.length * FPS > 17 * (line.b - line.a);
  const preset =
    o.style === "Auto" ? (fast ? "Studio" : line?.words?.length === 1 ? "Impact" : "Focus") : o.style;
  const size = (W * o.size) / 100,
    style = themes[preset] || themes.Focus;
  const time = line ? selected - line.a : f,
    remaining = line ? line.b - selected : o.n - f;
  const enter = clamp((time + 1) / 7, 0, 1),
    exit = clamp(remaining / 6, 0, 1);
  const pose =
    line || (!o.enterMotion && !o.exitMotion)
      ? { scale: 1, x: 0, y: 0, angle: 0, alpha: line ? 1 : fadeLevel(o, f), blur: 0 }
      : layerPose(o, f);
  if (line || (!o.enterMotion && !o.exitMotion)) {
    const motion = o.motion ?? "Pop";
    if (motion === "Pop") pose.scale = 1 - 0.28 * (1 - enter) ** 2 + 0.09 * Math.sin(enter * Math.PI);
    if (motion === "Slide") pose.y = (1 - enter) ** 3;
    if (motion === "Pulse") pose.scale = 1 + 0.04 * Math.sin(time * 0.17);
    if (motion !== "None") pose.alpha *= Math.min(exit, enter * 2);
  }
  const scale = (get("z") / 100) * pose.scale,
    angle = get("rotation") + pose.angle;
  const unit = o.kind === "image" ? size * 0.18 : size,
    dx = unit * pose.x,
    dy = unit * pose.y;
  ctx.save();
  ctx.translate(x + dx, y + dy);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.scale(scale, scale);
  if (pose.blur) ctx.filter = "blur(" + pose.blur * unit + "px)";
  ctx.globalAlpha = clamp(get("opacity") / 100, 0, 1) * pose.alpha;
  let w, h;
  if (o.kind === "image") {
    const img = resource(o.src);
    w = (W * o.size) / 100;
    h = (w * lib[o.src].height) / lib[o.src].width;
    if (img.naturalWidth) {
      const id = o.id + ":picture",
        dest = [-w / 2, -h / 2, w, h];
      srPaint(ctx, enhanced?.get(id), dest, id, () => ctx.drawImage(img, ...dest));
    }
  } else {
    const text = !exporting && inlineEdit?.o === o ? inlineEdit.input.value : line ? line.text : o.text;
    const tokens = (o.upper ? text.toLocaleUpperCase(locale) : text)
      .replace(/\n/g, " \n ")
      .split(/[^\S\n]+/)
      .filter(Boolean);
    const src = line ? sourceAt(line.c, selected - line.t) : 0;
    let hot = line?.words?.findIndex(([start, end]) => src >= start && src < end) ?? -1;
    if (line && !line.words) hot = Math.floor((tokens.length * time) / (line.b - line.a));
    const font = style.weight + " " + size + 'px "' + o.font + '", sans-serif';
    ctx.font = font;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.lineJoin = "round";
    const space = ctx.measureText(" ").width;
    const rows = [{ w: 0, words: [] }];
    tokens.forEach((s, i) => {
      if (s === "\n") {
        rows.push({ w: 0, words: [] });
        return;
      }
      const width = Math.min(W * 0.88, ctx.measureText(s).width);
      let row = rows.at(-1);
      if (row.w && row.w + space + width > W * 0.88) {
        row = { w: 0, words: [] };
        rows.push(row);
      }
      if (row.w) row.w += space;
      row.words.push({ s, i, x: row.w, width });
      row.w += width;
    });
    const step = size * 1.26;
    w = Math.max(...rows.map((r) => r.w)) + size * 0.56;
    h = rows.length * step + size * 0.22;
    const bg = o.customBg ? o.background : style.bg;
    if (bg) {
      ctx.save();
      ctx.globalAlpha *= o.customBg ? o.bgAlpha / 100 : 1;
      shape(ctx, -w / 2, -h / 2, w, h, (size * (o.rounding ?? 29)) / 100, bg);
      ctx.restore();
    }
    rows.forEach((row, j) => {
      const y = (j - (rows.length - 1) / 2) * step + size * 0.055;
      for (const word of row.words) {
        const x = word.x - row.w / 2,
          active = word.i === hot;
        if (active && style.highlight)
          shape(
            ctx,
            x - space * 0.46,
            y - size * 0.63,
            word.width + space * 0.92,
            size * 1.15,
            size * 0.16,
            o.color,
          );
        ctx.shadowColor = "#000a";
        ctx.shadowBlur = size * 0.13;
        ctx.shadowOffsetY = size * 0.04;
        if (style.outline) {
          ctx.lineWidth = style.outline * size;
          ctx.strokeStyle = "#121217";
          ctx.strokeText(word.s, x, y, W * 0.88);
        }
        ctx.fillStyle =
          active && style.highlight
            ? "#101014"
            : line && (style.active || style.highlight)
              ? active && style.active
                ? o.color
                : "#ffffff"
              : o.color;
        ctx.fillText(word.s, x, y, W * 0.88);
        ctx.shadowColor = "transparent";
      }
    });
  }
  ctx.restore();
  return { o, x: x + dx, y: y + dy, w: w * scale, h: h * scale, angle, scale, weight: style.weight };
}
function compose(canvas, f, lines, guide = false, enhanced) {
  const ctx = canvas.getContext("2d", { alpha: false }),
    W = canvas.width,
    H = canvas.height;
  ctx.fillStyle = "#101012";
  ctx.fillRect(0, 0, W, H);
  const active = frameAt(p, f),
    boxes = [];
  if (!active) return boxes;
  const { c, t } = active,
    v = resource(c.src);
  if (v.readyState >= 2) scene(ctx, v, c, f - t, W, H, enhanced);
  for (const o of p.layers)
    if (o.kind !== "audio" && f >= o.t && f < o.t + o.n)
      boxes.push(overlay(ctx, o, f - o.t, W, H, null, f, enhanced));
  const line = lines.find((l) => l.a <= f && l.b > f);
  if (line && p.caption.visible) boxes.push(overlay(ctx, p.caption, f, W, H, line, f));
  if (guide) {
    ctx.save();
    ctx.strokeStyle = "#ffffffaa";
    ctx.lineWidth = W / 510;
    ctx.setLineDash([W / 60, W / 75]);
    ctx.strokeRect(W * 0.06, H * 0.09, W * 0.81, H * 0.7);
    ctx.restore();
  }
  return boxes;
}
async function seekExact(f) {
  const { c, t } = frameAt(p, f),
    v = resource(c.src);
  if (v.seeking) await loaded(v, "seeked");
  if (v.readyState < 2) await loaded(v, "canplay");
  const time = (sourceAt(c, f - t) + 0.3) / FPS;
  if (Math.abs(v.currentTime - time) > 0.0005) {
    const done = loaded(v, "seeked");
    v.currentTime = time;
    await done;
  } else if (v.seeking) await loaded(v, "seeked");
}
let audioContext = null,
  sources = [],
  playing = false,
  exporting = false,
  startPosition = 0,
  epoch = 0,
  playToken = 0;
function audioItems() {
  return [...spans(p).map(({ c, t }) => ({ ...c, t })), ...p.layers.filter((o) => o.kind === "audio")].filter(
    (o) => lib[o.src].audio,
  );
}
async function decodeAudio(context, items) {
  const used = new Set(items.map((o) => o.src));
  for (const k of buffers.keys()) if (!used.has(k)) buffers.delete(k);
  for (const key of used) {
    if (!buffers.has(key)) {
      const response = await fetch(mediaUrl(key, "audio.wav"));
      if (!response.ok) throw Error("process");
      buffers.set(key, await context.decodeAudioData(await response.arrayBuffer()));
    }
  }
}
function schedule(context, items, from, start) {
  const nodes = [];
  // Build one shared attenuation envelope from the speech timings.
  const speech = new Float32Array(lengthOf(p));
  if (items.some((o) => o.duck))
    for (const l of captions(p)) {
      for (let i = Math.max(0, l.a - 5); i < Math.min(speech.length, l.b + 9); i++) {
        speech[i] = Math.max(speech[i], Math.min(1, (i - l.a + 5) / 5, (l.b + 9 - i) / 9));
      }
    }
  for (const o of items) {
    const skip = Math.max(0, from - o.t),
      end = Math.min(o.n, lengthOf(p) - o.t);
    if (skip >= end) continue;
    const when = start + Math.max(0, o.t - from) / FPS;
    const node = context.createBufferSource(),
      gain = context.createGain();
    node.buffer = buffers.get(o.src);
    node.playbackRate.value = o.rate;
    node.connect(gain);
    const level = context.createGain();
    gain.connect(level);
    level.connect(context.destination);
    node.rikaiClip = o.id;
    node.rikaiLevel = level.gain;
    level.gain.value = o.muted ? 0 : o.keys.volume?.length ? 1 : o.volume / 100;
    const fade = Math.min((o.fade / 1000) * FPS, o.n / 2);
    const amp = (f) =>
      (((o.keys.volume?.length ? clamp(value(o, "volume", f), 0, 180) : 100) * p.master) / 10000) *
      (o.duck ? 1 - 0.72 * (speech[o.t + f] || 0) : 1) *
      fadeLevel(o, f, true) *
      (fade ? clamp(Math.min(f, o.n - f) / fade, 0, 1) : 1);
    gain.gain.setValueAtTime(amp(skip), when);
    if (o.keys.volume?.length || o.duck || o.fades) {
      for (let k = skip + 1; k <= end; k++)
        gain.gain.linearRampToValueAtTime(amp(k), when + (k - skip) / FPS);
    } else
      for (const k of [fade, o.n - fade, end])
        if (k > skip && k <= end) gain.gain.linearRampToValueAtTime(amp(k), when + (k - skip) / FPS);
    node.start(when, (o.offset + skip * o.rate) / FPS);
    node.stop(when + (end - skip) / FPS);
    nodes.push(node);
  }
  return nodes;
}
async function mix(total) {
  const context = new OfflineAudioContext(2, total * 1600, 48000),
    items = audioItems();
  await decodeAudio(context, items);
  schedule(context, items, 0, 0);
  const b = await context.startRendering(),
    left = b.getChannelData(0),
    right = b.getChannelData(1);
  const pcm = new Int16Array(b.length * 2);
  for (let i = 0; i < b.length; i++) {
    pcm[i * 2] = clamp(left[i], -1, 1) * 32767;
    pcm[i * 2 + 1] = clamp(right[i], -1, 1) * 32767;
  }
  return pcm;
}
function pause() {
  audition?.pause();
  playToken++;
  playing = false;
  for (const n of sources) n.stop();
  sources = [];
  for (const v of elements.values()) v.pause?.();
  if (document.querySelector("#play")) playIcon();
}
async function play() {
  if (playing) {
    pause();
    inspector();
    draw();
    return;
  }
  if (!lengthOf(p)) return;
  audition?.pause();
  const token = ++playToken;
  audioContext ??= new AudioContext({ sampleRate: 48000 });
  await audioContext.resume();
  if (pos >= lengthOf(p) - 1) pos = 0;
  const items = audioItems();
  await decodeAudio(audioContext, items);
  if (token !== playToken) return;
  playing = true;
  startPosition = pos;
  epoch = audioContext.currentTime + 0.04;
  sources = schedule(audioContext, items, pos, epoch);
  playIcon();
  function tick() {
    if (token !== playToken) return;
    const f = Math.max(startPosition, Math.floor(startPosition + (audioContext.currentTime - epoch) * FPS));
    if (f >= lengthOf(p)) {
      pos = lengthOf(p) - 1;
      pause();
      inspector();
      draw();
      return;
    }
    if (f !== pos || f === startPosition) {
      pos = f;
      draw();
    }
    requestAnimationFrame(tick);
  }
  tick();
}
async function exportMovie(size) {
  pause();
  exporting = true;
  clearTimeout(srTimer);
  if (srRunning) {
    srRequest?.abort();
    await post("cancel").catch(() => {});
  }
  const total = lengthOf(p),
    canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = dims(p.aspect, size);
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: !compute.gpu });
  const lines = captions(p);
  const label = document.createElement("small");
  $("#progress").after(label);
  try {
    for (const o of p.layers.filter((o) => o.kind === "image")) await resource(o.src).decode();
    const pcm = await mix(total);
    async function render(retry) {
      if (cancelled) throw Error("cancel");
      const start = await post("begin", pcm, {
        w: canvas.width,
        h: canvas.height,
        frames: total,
        retry: +retry,
      });
      setCompute(start.compute);
      if (compute.gpu) {
        for (const [id, entry] of srCache) if (entry.backend === "CPU") srCache.delete(id);
      }
      const backends = new Set();
      const describe = () => {
        label.textContent =
          "H.264 · " +
          computeLabel(start.encoder) +
          (backends.size
            ? "   /   " + tr("Upscale IA") + " · " + [...backends].map(computeLabel).join(" + ")
            : "");
      };
      describe();
      await seekExact(0);
      const started = performance.now();
      let pending = Promise.resolve();
      try {
        for (let i = 0; i < total; i++) {
          if (cancelled) throw Error("cancel");
          const images = await srExport(i, backends);
          if (cancelled) throw Error("cancel");
          compose(canvas, i, lines, false, images);
          // Keep the previous encode in flight during seek, inference and composition.
          // One raw frame at most in transit. No intermediate JPEG or chroma loss.
          const failure = await pending;
          if (failure) throw failure;
          if (cancelled) throw Error("cancel");
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          pending = post("frame", new Blob([data]), { i }).then(
            () => null,
            (err) => err,
          );
          if (i + 1 < total) await seekExact(i + 1);
          describe();
          progress(i / total);
          if (i >= 2 && i + 1 < total) {
            const seconds = Math.ceil(((performance.now() - started) / 1000 / (i + 1)) * (total - i - 1));
            const eta = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
              .map((n) => String(n).padStart(2, "0"))
              .join(":");
            $("#percent").textContent += " · ≈ " + eta;
          }
        }
        const failure = await pending;
        if (failure) throw failure;
        if (cancelled) throw Error("cancel");
        const result = await post("finish");
        progress(1);
        return { ...result, renderer: label.textContent };
      } finally {
        await pending;
      }
    }
    try {
      return await render(false);
    } catch (e) {
      if (e.message !== "retryEncoder" || cancelled || compute.strict) throw e;
      // A stream cannot change codec mid-file. Start once more in software.
      await post("abort");
      progress(0);
      return await render(true);
    }
  } catch (e) {
    await post("abort").catch(() => {});
    throw cancelled ? Error("cancel") : e;
  } finally {
    exporting = false;
    await refreshCompute().catch(() => {});
    draw();
  }
}
