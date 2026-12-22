const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../web/engine");
global.cancelAnimationFrame = () => {};
function setup(video = false, pan = false) {
  const commands = [],
    zooms = [];
  const pad = engine.gesture(
    (c) => commands.push(c),
    { hold: 10, scroll: 3, speed: 1, accel: 0, two: 1, three: 2 },
    video
      ? (x, y) => (x < 0 ? null : { id: "a", u: x / 100, v: y / 100 })
      : null,
    (...args) => zooms.push(args),
    () => {},
    () => {},
    () => pan,
  );
  return { commands, pad, zooms };
}
test("single, double, secondary and middle clicks", () => {
  for (const n of [1, 2, 3]) {
    const { pad, commands } = setup();
    for (let j = 0; j < 2; j++) {
      for (let i = 0; i < n; i++) pad.down(i, 10 * i, 10);
      for (let i = 0; i < n; i++) pad.up(i);
    }
    assert.deepEqual(
      commands.map((c) => [c.button, c.down]),
      [true, false, true, false].map((d) => [n - 1, d]),
    );
  }
});
test("hold, drag, cancel and loss of focus release once", async () => {
  for (const finish of ["up", "cancel"]) {
    const { pad, commands } = setup();
    pad.down(1, 10, 10);
    await new Promise((r) => setTimeout(r, 25));
    pad.move(1, 30, 30);
    pad[finish](1);
    pad.cancel();
    assert.deepEqual(commands, [
      { op: "button", button: 0, down: true },
      { op: "move", dx: 20, dy: 20 },
      { op: "button", button: 0, down: false },
    ]);
  }
});
test("two-axis wheel excludes taps and motion", () => {
  const { pad, commands } = setup();
  pad.down(1, 10, 10);
  pad.down(2, 20, 20);
  pad.move(1, 40, 40);
  pad.move(2, 50, 50);
  pad.up(2);
  pad.up(1);
  assert.equal(commands.length, 2);
  assert.ok(commands.every((c) => c.op === "wheel" && c.x && c.y));
});
test("pinch out and in, margins and cancellation never click", () => {
  const { pad, commands, zooms } = setup(true);
  pad.down(1, 10, 10);
  pad.down(2, 40, 10);
  pad.move(1, 1, 10);
  pad.move(1, 20, 10);
  pad.up(2);
  pad.up(1);
  assert.ok(zooms[0][1] > 1 && zooms[1][1] < 1);
  pad.down(1, -2, 10);
  pad.up(1);
  pad.down(1, 30, 30);
  pad.cancel();
  pad.up(1);
  assert.deepEqual(commands, []);
});
test("one to five displays, corners, center, blank margins and transformed bounds", () => {
  const configs = [
    [1920, 1080],
    [2560, 1440],
    [3840, 2160],
    [5120, 1440],
    [1080, 1920],
  ];
  for (const [w, h] of [
    [320, 450],
    [400, 640],
    [800, 230],
    [1024, 680],
  ]) {
    for (const shape of [
      configs,
      configs.slice().reverse(),
      Array(3).fill(configs[0]),
    ]) {
      for (let n = 1; n <= shape.length; n++) {
        const monitors = shape
          .slice(0, n)
          .map(([width, height]) => ({ width, height }));
        for (const mode of ["auto", "grid", "stack"]) {
          const rects = engine.layout(monitors, w, h, mode);
          for (const [i, r] of rects.entries()) {
            assert.ok(
              r.width > 0 &&
                r.height > 0 &&
                Math.abs(
                  r.width / r.height - monitors[i].width / monitors[i].height,
                ) < 1e-8,
            );
            assert.ok(
              r.left >= 0 &&
                r.top >= 0 &&
                r.left + r.width <= w &&
                r.top + r.height <= h,
            );
            for (const b of rects.slice(i + 1))
              assert.ok(
                r.left + r.width <= b.left ||
                  r.top + r.height <= b.top ||
                  b.left + b.width <= r.left ||
                  b.top + b.height <= r.top,
              );
            for (const z of [1, 1.25, 1.5, 2, 5]) {
              const a = {
                width: r.width * z,
                height: r.height * z,
                left: r.left - 110,
                top: r.top - 25,
              };
              for (const [u, v] of [
                [0, 0],
                [1, 1],
                [0, 1],
                [1, 0],
                [0.5, 0.5],
              ]) {
                const p = engine.point(
                  a,
                  a.left + a.width * u,
                  a.top + a.height * v,
                );
                assert.ok(
                  p && Math.abs(p.u - u) < 1e-9 && Math.abs(p.v - v) < 1e-9,
                );
              }
              assert.equal(engine.point(a, a.left - 1, a.top + 2), null);
            }
          }
        }
      }
    }
  }
});
test("fit and fill respect aspect ratios and pan stops at every edge", () => {
  for (const [width, height] of [
    [3840, 2160],
    [5120, 1440],
    [1080, 1920],
  ]) {
    for (const [w, h] of [
      [390, 844],
      [844, 390],
      [320, 568],
    ]) {
      const view = (...args) =>
        engine.viewport({ width, height }, w, h, ...args);
      const full = view(true);
      assert.ok(full.rect.width >= w - 1e-6 && full.rect.height >= h - 1e-6);
      assert.ok(
        Math.abs(full.rect.width / full.rect.height - width / height) < 1e-6,
      );
      const fit = view(false);
      assert.ok(fit.rect.width <= w + 1e-6 && fit.rect.height <= h + 1e-6);
      assert.deepEqual(view(true, full.zoom, 0.001).rect, fit.rect);
      const start = view(true, full.zoom, 1, 10000, 10000).rect;
      const end = view(true, full.zoom, 1, -10000, -10000).rect;
      assert.ok(Math.abs(start.left) < 1e-6 && Math.abs(start.top) < 1e-6);
      assert.ok(Math.abs(end.left + end.width - w) < 1e-6);
      assert.ok(Math.abs(end.top + end.height - h) < 1e-6);
    }
  }
});
test("pinch anchor and rotated coordinates match the desktop point", () => {
  const p = engine.local({ right: 410, top: 10 }, true, 250, 210);
  assert.deepEqual(p, { x: 200, y: 160 });
  const screen = { width: 3840, height: 2160 };
  const full = engine.viewport(screen, 800, 450, true);
  const enlarged = engine.viewport(
    screen,
    800,
    450,
    true,
    full.zoom,
    2,
    0,
    0,
    p,
  );
  const point = (v) => engine.point(v.rect, p.x, p.y);
  assert.deepEqual(point(full), point(enlarged));
});
test("panning is local, holding still starts a Windows drag while zoomed", async () => {
  const { pad, commands, zooms } = setup(true, true);
  pad.down(1, 10, 10);
  pad.move(1, 40, 15);
  pad.up(1);
  assert.deepEqual(zooms[0].slice(0, 4), ["a", 1, 30, 5]);
  assert.deepEqual(commands, []);
  pad.down(1, 10, 10);
  await new Promise((resolve) => setTimeout(resolve, 25));
  pad.move(1, 40, 15);
  pad.up(1);
  assert.deepEqual(
    commands.map((c) => c.op),
    ["point", "button", "point", "button"],
  );
  assert.equal(commands.at(-1).down, false);
});
