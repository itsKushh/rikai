"use strict";
// Time is always a sequence frame. Source timestamps are resolved at the clip boundary.
const FPS = 30,
  MAX = FPS * 180,
  clamp = (n, a, b) => Math.max(a, Math.min(n, b)),
  uid = () => crypto.randomUUID();
const lengthOf = (p) => p.clips.reduce((s, c) => s + c.n, 0);
function spans(p) {
  let t = 0;
  return p.clips.map((c) => {
    const x = { c, t };
    t += c.n;
    return x;
  });
}
const frameAt = (p, f) => spans(p).find(({ c, t }) => f >= t && f < t + c.n);
const sourceAt = (c, local) => Math.floor(c.offset + local * c.rate + 1e-6);
const base = () => ({
  id: uid(),
  keys: {},
  x: 50,
  y: 50,
  z: 100,
  opacity: 100,
  rotation: 0,
  customBg: false,
  background: "#141416",
  bgAlpha: 82,
  rounding: 29,
  volume: 100,
  fade: 0,
  rate: 1,
  offset: 0,
});
function project(name) {
  return {
    name,
    id: uid(),
    aspect: "9:16",
    clips: [],
    layers: [],
    lines: {},
    marks: [],
    caption: {
      ...base(),
      kind: "caption",
      y: 73,
      size: 5.7,
      style: "Auto",
      motion: "Pop",
      color: "#ffdc55",
      font: "Inter",
      upper: false,
      visible: true,
    },
    threshold: -38,
    pause: 450,
    pad: 100,
    master: 100,
  };
}
const videoClip = (src, n) => ({
  ...base(),
  src,
  n,
  kind: "video",
  layout: "Fill",
  transition: "None",
  transitionFrames: 9,
  camX: 50,
  camY: 20,
  camZ: 180,
  split: 32,
  brightness: 100,
  contrast: 100,
  saturation: 100,
});
const curve = (t, a, b) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
function easeAt(t, k) {
  if (k.mode === "hold") return 0;
  if (k.mode === "linear") return t;
  const [x, y, u, v] = (k.mode === "custom" && k.handles) || [0.33, 0, 0.67, 1];
  let a = 0,
    b = 1;
  for (let i = 0; i < 16; i++) {
    const m = (a + b) / 2;
    if (curve(m, x, u) < t) a = m;
    else b = m;
  }
  return curve((a + b) / 2, y, v);
}
function ease(t, k) {
  if (!k.domain) return easeAt(t, k);
  const [a, b] = k.domain,
    lo = easeAt(a, k),
    hi = easeAt(b, k);
  return Math.abs(hi - lo) < 1e-8 ? 0 : (easeAt(a + t * (b - a), k) - lo) / (hi - lo);
}
function value(o, key, t) {
  const list = o.keys?.[key];
  if (!list?.length) return o[key];
  const j = list.findIndex((k) => k.f >= t);
  if (j === -1) return list.at(-1).v;
  if (!j || list[j].f === t) return list[j].v;
  const a = list[j - 1],
    b = list[j];
  return a.v + (b.v - a.v) * ease((t - a.f) / (b.f - a.f), a);
}
function put(o, key, f, v, mode = "smooth") {
  const list = (o.keys[key] ??= []);
  const point = list.find((k) => k.f === f);
  if (point) point.v = v;
  else list.push({ f, v, mode });
  list.sort((a, b) => a.f - b.f);
}
// Each edge is independent. A split samples the original envelope, including
// a cut in the middle of a fade, without replaying the other edge.
function fadeSpec(o, side) {
  const edge = o.fades?.[side];
  return edge || { frames: 0, depth: 100 };
}
function smoothStep(t) {
  const n = clamp(t, 0, 1);
  return n * n * (3 - 2 * n);
}
function fadeLevel(o, f, audio = false) {
  let level = 1;
  for (const side of ["in", "out"]) {
    const { frames, depth, offset = 0 } = fadeSpec(o, side);
    if (!frames) continue;
    const d = side === "in" ? f : o.n - f - (audio ? 0 : 1);
    level *= 1 - (depth / 100) * (1 - smoothStep((d + offset) / frames));
  }
  return level;
}
function layerPose(o, f) {
  const pose = { x: 0, y: 0, scale: 1, angle: 0, alpha: fadeLevel(o, f), blur: 0 };
  for (const side of ["enter", "exit"]) {
    const incoming = side === "enter",
      fallback = o.motion ?? "Pop";
    const mode = o[side + "Motion"] ?? (incoming ? fallback : fallback === "None" ? "None" : "Fade");
    if (mode === "None") continue;
    const wholeLength = o.n + (o.enterOffset || 0) + (o.exitOffset || 0);
    const duration = Math.min(
      Math.max(1, Math.floor(wholeLength / 2)),
      Math.max(1, o[side + "Frames"] ?? (incoming ? 9 : 7)),
    );
    const time = (incoming ? f : o.n - 1 - f) + (o[side + "Offset"] || 0);
    const t = clamp((time + (incoming || duration === 1 ? 1 : 0.1)) / duration, 0, 1),
      amount = (o[side + "Power"] ?? 100) / 100;
    const u = (1 - t) ** 3,
      spring = Math.sin(t * Math.PI * 2.35) * (1 - t) ** 2;
    pose.alpha *= mode === "Fade" ? smoothStep(t) : 1 - u;
    if (mode === "Pop") pose.scale *= 1 + amount * (-0.48 * u + 0.31 * spring);
    if (mode === "Bounce") pose.y += amount * (2.4 * u - 1.42 * spring);
    if (mode === "Spin") {
      pose.angle += amount * (incoming ? -1 : 1) * (33 * u - 9 * spring);
      pose.scale *= 1 - 0.4 * u;
    }
    if (mode === "Focus") {
      pose.blur = amount * u * 0.4;
      pose.scale *= 1 + 0.24 * u;
    }
    if (mode === "Pulse") pose.scale *= 1 + 0.13 * amount * Math.sin(Math.PI * 2 * t) * (1 - t);
    if (mode === "Slide" || mode === "Up") pose.y += (mode === "Slide" ? 1 : -1) * amount * 2 * u;
    if (mode === "FromLeft" || mode === "FromRight")
      pose.x += (mode === "FromLeft" ? -1 : 1) * amount * 3 * u;
  }
  return pose;
}
function sliceItem(o, from, to) {
  const copy = structuredClone(o);
  copy.n = to - from;
  copy.offset += from * o.rate;
  if (copy.fades?.in) copy.fades.in.offset = (copy.fades.in.offset || 0) + from;
  if (copy.fades?.out) copy.fades.out.offset = (copy.fades.out.offset || 0) + o.n - to;
  if (o.kind !== "video" && o.kind !== "audio") {
    copy.enterOffset = (o.enterOffset || 0) + from;
    copy.exitOffset = (o.exitOffset || 0) + o.n - to;
  }
  for (const [k, list] of Object.entries(o.keys)) {
    if (!list.length) continue;
    const frames = [
      ...new Set([from, ...list.filter((p) => p.f > from && p.f < to).map((p) => p.f), to - 1]),
    ];
    copy.keys[k] = frames.map((f, i) => {
      const next = frames[i + 1],
        a = list.findLast((p) => p.f <= f),
        b = list.find((p) => p.f > f);
      const key = { ...structuredClone(a), f: f - from, v: value(o, k, f), mode: a?.mode || "smooth" };
      if (a && b && next != null && (f > a.f || next < b.f)) {
        const [lo, hi] = a.domain || [0, 1];
        key.domain = [f, next].map((x) => lo + ((hi - lo) * (x - a.f)) / (b.f - a.f));
      }
      return key;
    });
  }
  return copy;
}
function splitAt(p, f) {
  const active = frameAt(p, f);
  if (!active || active.t === f) return;
  const { c, t } = active,
    d = f - t;
  const right = { ...sliceItem(c, d, c.n), id: uid(), transition: "None" };
  p.clips.splice(p.clips.indexOf(c), 1, sliceItem(c, 0, d), right);
  return right;
}
// Ripple deletes also retime stickers, effects, markers and global caption animation.
function removeSpan(p, a, b) {
  if (b <= a) return;
  splitAt(p, b);
  splitAt(p, a);
  p.clips = spans(p)
    .filter(({ t }) => t < a || t >= b)
    .map((x) => x.c);
  const shift = (t) => (t <= a ? t : t >= b ? t - b + a : a);
  p.layers = p.layers.flatMap((o) => {
    const end = o.t + o.n;
    if (end <= a) return [o];
    if (o.t >= b) return [{ ...o, t: shift(o.t) }];
    // A continuous visual overlay must not fade out and pop back in at each silence.
    if (o.kind !== "audio" && o.t < a && end > b) {
      const left = sliceItem(o, 0, a - o.t),
        right = sliceItem(o, b - o.t, o.n);
      for (const [key, list] of Object.entries(right.keys)) {
        for (const point of list) left.keys[key].push({ ...point, f: point.f + left.n });
      }
      left.n += right.n;
      left.exitOffset = right.exitOffset;
      if (right.fades?.out) left.fades.out = right.fades.out;
      return [left];
    }
    const pieces = [];
    if (o.t < a) pieces.push(sliceItem(o, 0, a - o.t));
    if (end > b) pieces.push({ ...sliceItem(o, b - o.t, o.n), id: pieces.length ? uid() : o.id, t: a });
    return pieces;
  });
  p.marks = p.marks.filter((f) => f < a || f >= b).map(shift);
  for (const key of Object.keys(p.caption.keys))
    p.caption.keys[key] = p.caption.keys[key]
      .filter((k) => k.f < a || k.f >= b)
      .map((k) => ({ ...k, f: shift(k.f) }));
}
// A new shot at a playhead divides the underlying source and leaves a gap for its duration.
function insertShot(p, at, shot) {
  if (at < 0 || at > lengthOf(p) || lengthOf(p) + shot.n > MAX) return false;
  splitAt(p, at);
  const index = spans(p).findIndex(({ t }) => t === at);
  p.clips.splice(index < 0 ? p.clips.length : index, 0, shot);
  for (const l of p.layers) if (l.t >= at) l.t += shot.n;
  for (const keys of Object.values(p.caption.keys)) for (const k of keys) if (k.f >= at) k.f += shot.n;
  p.marks = p.marks.map((f) => (f >= at ? f + shot.n : f));
  return true;
}
// Drag previews always use the snapshot from pointer-down, never a previous intermediate trim.
function retimeTracks(p, original, o, edge) {
  const { t, c } = spans(original).find(({ c }) => c.id === o.id);
  const delta = o.n - c.n;
  const temp = {
    clips: original.clips.slice(),
    caption: structuredClone(original.caption),
    marks: original.marks.slice(),
    layers: structuredClone(original.layers),
  };
  if (edge === "speed") {
    const move = (f) =>
      f < t ? f : f >= t + c.n ? f + delta : t + Math.min(o.n - 1, Math.round(((f - t) * o.n) / c.n));
    for (const layer of temp.layers) layer.t = move(layer.t);
    for (const [key, keys] of Object.entries(temp.caption.keys)) {
      const points = new Map();
      for (const k of keys) {
        k.f = move(k.f);
        points.set(k.f, k);
      }
      temp.caption.keys[key] = Array.from(points.values());
    }
    temp.marks = [...new Set(temp.marks.map(move))];
  } else if (delta < 0) {
    const a = edge === "left" ? t : t + o.n;
    removeSpan(temp, a, a - delta);
  } else if (delta > 0) {
    const a = edge === "left" ? t : t + c.n;
    for (const l of temp.layers) if (l.t >= a) l.t += delta;
    for (const keys of Object.values(temp.caption.keys)) for (const k of keys) if (k.f >= a) k.f += delta;
    temp.marks = temp.marks.map((f) => (f >= a ? f + delta : f));
  }
  p.marks = temp.marks;
  p.caption.keys = temp.caption.keys;
  p.layers = temp.layers.filter((l) => l.t < lengthOf(p));
  for (const l of p.layers) l.n = Math.min(l.n, lengthOf(p) - l.t);
}
function silenceRanges(p, library) {
  const result = [],
    threshold = 255 * 10 ** (p.threshold / 20);
  for (const { c, t } of spans(p)) {
    const peaks = library[c.src].peaks;
    if (!peaks?.length || !peaks.some((v) => v > threshold)) continue;
    const guard = Math.round((p.pad * FPS) / 1000);
    let start = 0;
    for (let i = 0; i <= c.n; i++) {
      const a = Math.floor(((c.offset + i * c.rate) * 50) / FPS),
        b = Math.ceil(((c.offset + (i + 1) * c.rate) * 50) / FPS);
      if (i === c.n || peaks.slice(a, b).some((v) => v > threshold)) {
        if (i - start >= (p.pause * FPS) / 1000 && i - start > guard * 2 + 1 && i - start < c.n)
          result.push([t + start + guard, t + i - guard]);
        start = i + 1;
      }
    }
  }
  return result;
}
function phrases(words) {
  const out = [];
  let group = [];
  const flush = () => {
    if (group.length)
      out.push({
        a: group[0][0],
        b: Math.max(group[0][0] + 1, group.at(-1)[1]),
        text: group.map((w) => w[2]).join(" "),
        words: group,
      });
    group = [];
  };
  for (const w of words) {
    if (
      group.length &&
      (group.length >= 5 ||
        w[0] - group.at(-1)[1] > 11 ||
        group.map((v) => v[2]).join(" ").length + w[2].length > 28)
    )
      flush();
    group.push(w);
    if (/[.!?。！？]$/.test(w[2])) flush();
  }
  flush();
  return out;
}
function captions(p) {
  const result = [];
  for (const { c, t } of spans(p))
    for (const line of p.lines[c.src] || []) {
      const a = Math.max(0, Math.ceil((line.a - c.offset) / c.rate)),
        b = Math.min(c.n, Math.ceil((line.b - c.offset) / c.rate));
      if (b <= a) continue;
      const words = line.words?.filter(([s, e]) => e > c.offset && s < c.offset + c.n * c.rate);
      if (line.words && !words.length) continue;
      result.push({
        a: t + a,
        b: t + b,
        line,
        c,
        t,
        words,
        text: words ? words.map((w) => w[2]).join(" ") : line.text,
      });
    }
  return result;
}
function stamp(f) {
  return new Date(Math.round((f * 1000) / FPS)).toISOString().slice(11, 23).replace(".", ",");
}
function srt(p) {
  return captions(p)
    .map(({ a, b, text }, i) => [i + 1, stamp(a) + " --> " + stamp(b), text, ""].join("\n"))
    .join("\n");
}
function parseSrt(text) {
  const time = (m) => Math.round((+m[0] * 3600 + +m[1] * 60 + +m[2] + Number("0." + m[3])) * FPS);
  const lines = [];
  for (const block of text.trim().split(/\r?\n\s*\r?\n/)) {
    const parts = block.split(/\r?\n/),
      i = parts.findIndex((x) => x.includes("-->"));
    if (i < 0) continue;
    const times = Array.from(parts[i].matchAll(/(\d+):(\d+):(\d+)[.,](\d+)/g), (m) => time(m.slice(1)));
    const str = parts
      .slice(i + 1)
      .join(" ")
      .trim();
    if (times.length === 2 && times[1] > times[0] && str) lines.push({ a: times[0], b: times[1], text: str });
  }
  return lines;
}
if (typeof module !== "undefined")
  module.exports = {
    project,
    fadeLevel,
    layerPose,
    videoClip,
    frameAt,
    sourceAt,
    lengthOf,
    put,
    value,
    splitAt,
    removeSpan,
    insertShot,
    retimeTracks,
    phrases,
    captions,
    srt,
    parseSrt,
    silenceRanges,
  };
