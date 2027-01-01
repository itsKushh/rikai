const test = require("node:test");
const assert = require("node:assert/strict");
const {
  project,
  videoClip,
  sourceAt,
  frameAt,
  lengthOf,
  put,
  value,
  splitAt,
  removeSpan,
  phrases,
  captions,
  srt,
  parseSrt,
  silenceRanges,
} = require("../ai-worker/clip_assets/engine.js");

function sample() {
  const p = project("Demo");
  p.clips = [videoClip("one", 90), videoClip("two", 60)];
  return p;
}

test("Half-open intervals select exactly one source frame even after a cut at fractional speed", () => {
  const p = sample(),
    a = p.clips[0];
  a.offset = 2;
  a.rate = 0.75;
  const expected = Array.from({ length: 90 }, (_, i) => sourceAt(a, i));
  splitAt(p, 41);
  for (let i = 0; i < 90; i++) {
    const { c, t } = frameAt(p, i);
    assert.equal(sourceAt(c, i - t), expected[i]);
  }
  assert.equal(frameAt(p, 90).c.src, "two");
  assert.equal(frameAt(p, 150), undefined);
});

test("Moving through a cut preserves linear, hold, smooth and custom easing", () => {
  for (const mode of ["linear", "hold", "smooth", "custom"]) {
    const p = sample(),
      c = p.clips[0];
    put(c, "opacity", 0, 12, mode);
    put(c, "opacity", 79, 92);
    c.keys.opacity[0].handles = [0.54, 0.06, 0.65, 0.95];
    assert.equal(value(c, "opacity", 85), 92);
    if (mode === "hold") assert.equal(value(c, "opacity", 78), 12);
    if (mode === "linear") assert.equal(value(c, "opacity", 39.5), 52);
    splitAt(p, 20);
    splitAt(p, 64);
    for (let i = 0; i < 90; i++) {
      const r = frameAt(p, i);
      assert.ok(Math.abs(value(c, "opacity", i) - value(r.c, "opacity", i - r.t)) < 0.01, mode + " " + i);
    }
  }
});

test("Ripple delete moves markers, global keys and audio offsets together", () => {
  const p = sample();
  p.layers = [{ ...videoClip("audio", 80), kind: "audio", t: 30, offset: 10 }];
  p.marks = [30, 50, 100];
  put(p.caption, "z", 108, 130);
  removeSpan(p, 45, 95);
  assert.equal(lengthOf(p), 100);
  assert.deepEqual(p.marks, [30, 50]);
  assert.equal(frameAt(p, 45).c.offset, 5);
  assert.equal(p.caption.keys.z[0].f, 58);
  assert.deepEqual(
    p.layers.map((o) => [o.t, o.n, o.offset]),
    [
      [30, 15, 10],
      [45, 15, 75],
    ],
  );
  removeSpan(p, 0, 100);
  assert.deepEqual(p.layers, []);
  assert.equal(lengthOf(p), 0);
});

test("Speech margins protect pauses and never erase a silent source", () => {
  const p = sample(),
    peaks = Array.from({ length: 150 }, (_, i) => (i >= 50 && i < 100 ? 0 : 170));
  assert.deepEqual(silenceRanges(p, { one: { peaks }, two: { peaks: Array(100).fill(0) } }), [[33, 57]]);
  p.pause = 1200;
  assert.deepEqual(silenceRanges(p, { one: { peaks }, two: {} }), []);
});

test("Timed words survive cuts, speed adjustments and SRT round trip", () => {
  const p = sample();
  p.lines.one = phrases([
    [0, 15, "Hello"],
    [15, 30, "world."],
    [50, 70, "Yes!"],
  ]);
  removeSpan(p, 0, 15);
  p.clips[0].rate = 2;
  assert.deepEqual(
    captions(p).map((l) => l.text),
    ["world.", "Yes!"],
  );
  assert.deepEqual(parseSrt(srt(p)), [
    { a: 0, b: 8, text: "world." },
    { a: 18, b: 28, text: "Yes!" },
  ]);
  assert.deepEqual(parseSrt("broken"), []);
});

test("Insertions and edge trims preserve the positions of later effects", () => {
  const { insertShot, retimeTracks } = require("../ai-worker/clip_assets/engine.js");
  const p = sample();
  p.marks = [3, 95];
  p.layers = [{ ...videoClip("bell", 9), kind: "audio", t: 100 }];
  const shot = videoClip("insert", 25);
  assert.equal(insertShot(p, 40, shot), true);
  assert.equal(lengthOf(p), 175);
  assert.equal(p.layers[0].t, 125);
  assert.equal(p.clips[2].offset, 40);
  const prior = structuredClone(p);
  shot.n = 5;
  retimeTracks(p, prior, shot, "right");
  assert.equal(p.layers[0].t, 105);
  shot.n = 50;
  retimeTracks(p, prior, shot, "speed");
  assert.deepEqual(p.marks, [3, 145]);
  assert.equal(insertShot(p, 1, videoClip("long", 5400)), false);
});

test("A silence inside a sticker preserves the animation without a second entrance", () => {
  const p = sample(),
    o = { ...videoClip("badge", 110), kind: "widget", t: 10 };
  p.layers = [o];
  put(o, "z", 0, 100);
  put(o, "z", 100, 155);
  removeSpan(p, 30, 70);
  assert.equal(p.layers.length, 1);
  assert.equal(p.layers[0].n, 70);
  for (let i = 0; i < 70; i++) {
    assert.ok(Math.abs(value(p.layers[0], "z", i) - value(o, "z", i < 20 ? i : i + 40)) < 0.01);
  }
});

// Load the two classic scripts in their browser order using a DOM-free context.
const { readFileSync } = require("node:fs");
const sandbox = { module: {}, crypto: require("node:crypto").webcrypto };
for (const name of ["engine", "framing"])
  require("node:vm").runInNewContext(
    readFileSync(require.resolve("../ai-worker/clip_assets/" + name + ".js"), "utf8"),
    sandbox,
  );
const { frameSlots, hitCamera, frameDefaults, cropFor, layouts, centeredPan, draggedPan } =
  sandbox.module.exports;

test("A detected webcam is absent from gameplay, with independent manual crops and a full-source fit", () => {
  for (const rect of [
    [0.01, 0.015, 0.32, 0.29],
    [0.71, 0.66, 0.28, 0.33],
    [0.4, 0, 0.2, 0.29],
  ]) {
    const c = videoClip("in", 120);
    frameDefaults(c, { framing: { webcam: true, rect }, width: 1280, height: 720 });
    assert.equal(c.layout, "Split");
    const [x, y, w, h] = cropFor(c, false);
    assert.ok(w * h > 0.5);
    assert.ok(x + w < rect[0] || y + h < rect[1] || x > rect[0] + rect[2] || y > rect[1] + rect[3]);
    c.layout = "Fit";
    assert.deepEqual([...cropFor(c, false)], [0, 0, 1, 1]);
    c.videoRect = [0.05, 0.05, 0.8, 0.85];
    c.layout = "Inset";
    assert.deepEqual(cropFor(c, false), c.videoRect);
    assert.deepEqual(cropFor(c, true), rect);
  }
  for (const bias of [0.04, 0.21, 0.5, 0.75, 0.96]) {
    const after = draggedPan(50, -1, -100, bias);
    assert.ok(Math.abs(centeredPan(after / 100, bias) - bias - 0.01) < 1e-6);
  }
  const plain = videoClip("in", 120);
  frameDefaults(plain, {});
  assert.equal(plain.layout, "Fill");
  assert.deepEqual([...cropFor(plain, false)], [0, 0, 1, 1]);
});

test("All layouts cover the output without spill, including animated insets and legacy shots", () => {
  for (const [w, h] of [
    [720, 1280],
    [1080, 1350],
    [720, 720],
    [1920, 1080],
  ]) {
    const c = videoClip("in", 90);
    for (c.layout of Object.keys(layouts)) {
      const slots = frameSlots(c, 0, w, h);
      for (const box of slots) {
        assert.ok(
          box.w > 0 &&
            box.h > 0 &&
            box.x >= 0 &&
            box.y >= 0 &&
            box.x + box.w <= w + 1e-6 &&
            box.y + box.h <= h + 1e-6,
        );
        if (box.cam) assert.ok(hitCamera(c, 0, box.x + box.w / 2, box.y + box.h / 2, w, h));
      }
      if (["Inset", "Left", "Right"].includes(c.layout)) {
        const [game, cam] = slots;
        assert.equal(game.w * game.h, w * h);
        assert.ok(Math.abs(cam.w / cam.h - 16 / 9) < 1e-8);
        if (c.layout !== "Inset") {
          assert.ok(cam.w > 0.43 * w);
          assert.equal(cam.x + cam.w / 2 < w / 2, c.layout === "Left");
        }
      } else
        assert.equal(
          slots.reduce((a, b) => a + b.w * b.h, 0),
          w * h,
        );
    }
    c.layout = "Inset";
    put(c, "insetX", 0, 0, "linear");
    put(c, "insetX", 60, 100);
    const mid = frameSlots(c, 30, w, h)[1];
    assert.ok(Math.abs(mid.x + mid.w / 2 - w / 2) < 0.01);
  }
});

test("The source box matches the output aspect and leaves the facecam and its label out of the game", () => {
  const { visibleSource, exclusionsFor, autoCrop } = sandbox.module.exports;
  const media = {
    width: 1920,
    height: 1080,
    framing: { webcam: true, panel: true, rect: [0.05, 0.39, 0.22, 0.22], avoid: [[0.05, 0.31, 0.25, 0.08]] },
  };
  const c = videoClip("in", 120),
    v = { videoWidth: 1920, videoHeight: 1080 };
  frameDefaults(c, media);
  const original = structuredClone(c.camRect);
  const regions = frameSlots(c, 0, 720, 1280);
  const [x, y, w, h] = visibleSource(v, c, 0, regions[0]);
  assert.ok(x > 0.3 && y > 0, "leave the stream alert out, including the space after the text");
  assert.ok(Math.abs(x + w / 2 - 0.5) < 0.001 && Math.abs(y + h / 2 - 0.5) < 0.001);
  assert.ok(Math.abs(((w / h) * 1920) / 1080 - regions[0].w / regions[0].h) < 1e-6);
  const camera = visibleSource(v, c, 0, regions[1]);
  assert.ok(
    camera[0] > 0.05 && camera[1] > 0.39 && camera[0] + camera[2] < 0.27 && camera[1] + camera[3] < 0.61,
  );
  c.camRect = [0.1, 0.4, 0.12, 0.12];
  assert.deepEqual([...visibleSource(v, c, 0, regions[0])], [x, y, w, h]);
  c.camRect = original;
  put(c, "z", 0, 100);
  put(c, "z", 60, 200);
  const zoomed = visibleSource(v, c, 60, regions[0]);
  assert.ok(Math.abs(zoomed[2] * 2 - w) < 1e-6);
  assert.ok(Math.abs(zoomed[3] * 2 - h) < 1e-6);
  for (const ratio of [0.16, 0.315, 0.46, 0.6, 1, 1.77, 3.2]) {
    for (const rect of [
      [0, 0, 0.24, 0.33],
      [0.72, 0.4, 0.27, 0.25],
      [0.38, 0.76, 0.21, 0.23],
      [0, 0.21, 0.15, 0.25],
    ]) {
      const avoid = exclusionsFor({ webcam: true, rect });
      const [l, t, w, h] = autoCrop(ratio, avoid);
      assert.ok(l >= -1e-6 && t >= -1e-6 && l + w <= 1.00001 && t + h <= 1.00001);
      assert.ok(Math.abs(w / h - ratio) < 1e-6);
      const [x, y, rw, rh] = rect;
      assert.ok(l + w <= x || l >= x + rw || t + h <= y || t >= y + rh);
    }
  }
});

test("Changing a layout does not overwrite manual source regions or inspector keys", () => {
  const { visibleSource } = sandbox.module.exports;
  const v = { videoWidth: 1280, videoHeight: 720 },
    c = videoClip("in", 60);
  frameDefaults(c, {});
  c.videoRect = [0.22, 0.1, 0.38, 0.77];
  c.camRect = [0.04, 0.23, 0.13, 0.14];
  put(c, "camZ", 0, 100);
  put(c, "camZ", 30, 220);
  for (const layout of Object.keys(layouts)) {
    c.layout = layout;
    for (const slot of frameSlots(c, 15, 1080, 1920)) {
      const [x, y, w, h] = visibleSource(v, c, 15, slot);
      const [l, t, rw, rh] = slot.cam ? c.camRect : c.videoRect;
      assert.ok(x >= l - 1e-6 && y >= t - 1e-6 && x + w <= l + rw + 1e-6 && y + h <= t + rh + 1e-6);
    }
  }
  assert.equal(c.keys.camZ.length, 2);
});

test("Edge fades are independent, with audio ending on the following sample boundary", () => {
  const { fadeLevel } = require("../ai-worker/clip_assets/engine.js");
  const clip = videoClip("game", 31);
  assert.equal(fadeLevel(clip, 0), 1);
  clip.fades = { in: { frames: 10, depth: 60 }, out: { frames: 8, depth: 100 } };
  assert.equal(fadeLevel(clip, 0), 0.4);
  assert.equal(fadeLevel(clip, 5), 0.7);
  assert.equal(fadeLevel(clip, 15), 1);
  assert.equal(fadeLevel(clip, 26), 0.5);
  assert.equal(fadeLevel(clip, 30), 0);
  assert.equal(fadeLevel(clip, 31, true), 0);
  assert.equal(fadeLevel(clip, 27, true), 0.5);
  const p = project("Cut");
  p.clips = [clip];
  splitAt(p, 6);
  splitAt(p, 28);
  for (let f = 0; f < 31; f++) {
    const { c, t } = frameAt(p, f);
    assert.equal(fadeLevel(c, f - t), fadeLevel(clip, f));
    assert.equal(fadeLevel(c, f - t, true), fadeLevel(clip, f, true));
  }
});

test("Every layer entrance and exit returns to its rest pose and survives splitting", () => {
  const { layerPose } = require("../ai-worker/clip_assets/engine.js");
  for (const mode of [
    "None",
    "Pop",
    "Bounce",
    "Slide",
    "Up",
    "FromLeft",
    "FromRight",
    "Spin",
    "Focus",
    "Pulse",
    "Fade",
  ]) {
    const o = {
      ...videoClip("test", 60),
      kind: "widget",
      enterMotion: mode,
      exitMotion: mode,
      enterPower: 180,
      exitPower: 140,
      enterFrames: 20,
      exitFrames: 15,
    };
    const p = project("Cuts");
    p.clips = [o];
    const pose = layerPose(o, 28);
    assert.equal(pose.scale, 1);
    assert.equal(pose.alpha, 1);
    splitAt(p, 8);
    splitAt(p, 50);
    for (let f = 0; f < 60; f++) {
      const { c, t } = frameAt(p, f),
        transformed = layerPose(o, f);
      assert.deepEqual(layerPose(c, f - t), transformed);
      assert.ok(transformed.scale > 0 && transformed.alpha >= 0 && transformed.alpha <= 1);
      assert.ok(Object.values(transformed).every(Number.isFinite));
    }
  }
});
