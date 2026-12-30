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
