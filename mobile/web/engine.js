"use strict";
const Engine = (() => {
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  function point(rect, x, y) {
    const { left, top, width, height } = rect;
    if (width <= 0 || height <= 0) return null;
    const u = (x - left) / width,
      v = (y - top) / height;
    return x >= left && x <= left + width && y >= top && y <= top + height
      ? { u: clamp(u, 0, 1), v: clamp(v, 0, 1) }
      : null;
  }
  function fit(screen, left, top, w, h) {
    const k = Math.min(w / screen.width, h / screen.height);
    const width = screen.width * k,
      height = screen.height * k;
    return {
      left: left + (w - width) / 2,
      top: top + (h - height) / 2,
      width,
      height,
    };
  }
  // Coordinates stay in the stage's own axes even when the OS locks portrait.
  function local(rect, rotated, x, y) {
    return rotated
      ? { x: y - rect.top, y: rect.right - x }
      : { x: x - rect.left, y: y - rect.top };
  }
  function viewport(
    screen,
    w,
    h,
    fill,
    previous,
    ratio = 1,
    dx = 0,
    dy = 0,
    focus,
  ) {
    const fitScale = Math.min(w / screen.width, h / screen.height);
    const fillZoom = Math.max(w / screen.width, h / screen.height) / fitScale;
    const old = previous || { k: fill ? fillZoom : 1, x: 0, y: 0 };
    const k = clamp(old.k * ratio, 1, Math.max(8, fillZoom));
    const width = screen.width * fitScale * k;
    const height = screen.height * fitScale * k;
    // Keep the content under the midpoint of the pinch. Never pan beyond an edge.
    const pan = (offset, movement, cursor, size, extent) => {
      const limit = Math.max(0, (extent - size) / 2);
      const center = (cursor ?? size / 2) - size / 2;
      return clamp(
        center + ((offset + movement - center) * k) / old.k,
        -limit,
        limit,
      );
    };
    const x = pan(old.x, dx, focus?.x, w, width);
    const y = pan(old.y, dy, focus?.y, h, height);
    return {
      zoom: { k, x, y },
      rect: {
        width,
        height,
        left: (w - width) / 2 + x,
        top: (h - height) / 2 + y,
      },
    };
  }
  // Score actual on-screen areas, with a bias for the priority display.
  function layout(screens, w, h, mode = "auto") {
    const n = screens.length;
    if (!n) return [];
    const gap = 6;
    const grid = (items, x, y, width, height, cols) => {
      const rows = Math.ceil(items.length / cols);
      const a = width / cols,
        b = height / rows;
      return items.map((s, i) =>
        fit(
          s,
          x + (i % cols) * a + gap / 2,
          y + Math.floor(i / cols) * b + gap / 2,
          a - gap,
          b - gap,
        ),
      );
    };
    const candidates = Array.from({ length: n }, (_, i) =>
      grid(screens, 0, 0, w, h, i + 1),
    );
    if (mode === "stack") return candidates[0];
    if (mode === "grid") return candidates[Math.ceil(Math.sqrt(n)) - 1];
    if (n > 1)
      for (const f of [0.5, 0.6, 0.67, 0.75]) {
        for (let cols = 1; cols < n; cols++) {
          candidates.push([
            fit(screens[0], 3, 3, w - 6, h * f - 6),
            ...grid(screens.slice(1), 0, h * f, w, h * (1 - f), cols),
          ]);
          candidates.push([
            fit(screens[0], 3, 3, w * f - 6, h - 6),
            ...grid(screens.slice(1), w * f, 0, w * (1 - f), h, cols),
          ]);
        }
      }
    const score = (arr) =>
      arr.reduce(
        (v, r, i) => v + Math.sqrt(r.width * r.height) * (i === 0 ? 1.35 : 1),
        0,
      );
    return candidates.sort((a, b) => score(b) - score(a))[0];
  }
  function gesture(
    send,
    prefs,
    locate,
    zoom,
    swipe,
    haptic,
    canPan = () => false,
  ) {
    let fingers = new Map(),
      mode = "idle",
      count = 0,
      timer,
      frame,
      vx = 0,
      vy = 0,
      rx = 0,
      ry = 0,
      last,
      origin,
      first;
    const center = () => {
      const p = [...fingers.values()];
      return {
        x: p.reduce((s, t) => s + t.x, 0) / p.length,
        y: p.reduce((s, t) => s + t.y, 0) / p.length,
        d: p.length === 2 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0,
      };
    };
    const button = (button, down) => send({ op: "button", button, down });
    const moveTo = (p) => {
      if (!locate) return true;
      const target = locate(p.x, p.y);
      if (!target) return false;
      send({ op: "point", ...target });
      return true;
    };
    function cancel() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      fingers.clear();
      if (mode === "drag") button(0, false);
      mode = "idle";
      count = 0;
      vx = vy = rx = ry = 0;
    }
    const wheel = (x, y) => {
      const sign = prefs.invert ? -1 : 1;
      const k = prefs.scroll * sign;
      rx += x * k;
      ry -= y * k;
      const a = Math.trunc(rx),
        b = Math.trunc(ry);
      rx -= a;
      ry -= b;
      if (a || b)
        send({
          op: "wheel",
          x: clamp(a, -2400, 2400),
          y: clamp(b, -2400, 2400),
        });
    };
    function down(id, x, y) {
      if (!fingers.size) cancel();
      if (mode === "drag") {
        button(0, false);
        mode = "ignore";
      }
      if (mode === "move") mode = "ignore";
      clearTimeout(timer);
      fingers.set(id, { x, y });
      count = Math.max(count, fingers.size);
      origin = last = center();
      if (mode === "ignore" || mode === "ending") return;
      if (count === 1) {
        first = locate?.(x, y);
        if (locate && !first) {
          mode = "ignore";
          return;
        }
        timer = setTimeout(() => {
          if (mode === "tap" && moveTo(origin)) {
            mode = "drag";
            button(0, true);
            haptic();
          }
        }, prefs.hold);
      }
      mode = "tap";
    }
    function move(id, x, y) {
      if (!fingers.has(id) || ["ending", "ignore"].includes(mode)) return;
      fingers.set(id, { x, y });
      const p = center();
      const moved = Math.hypot(p.x - origin.x, p.y - origin.y);
      if (mode === "tap") {
        if (locate && count === 2 && Math.abs(p.d - origin.d) > 7)
          mode = "zoom";
        else if (moved > 6)
          mode =
            count === 1
              ? canPan()
                ? "pan"
                : "move"
              : count === 2
                ? "wheel"
                : "swipe";
        else return;
        clearTimeout(timer);
      }
      const dx = p.x - last.x,
        dy = p.y - last.y;
      if (mode === "pan") zoom(first.id, 1, dx, dy, p);
      if (mode === "zoom") zoom(first.id, p.d / Math.max(1, last.d), dx, dy, p);
      if (mode === "wheel") {
        vx = dx;
        vy = dy;
        wheel(dx, dy);
      }
      if (mode === "move" || mode === "drag") {
        if (locate) moveTo(p);
        else {
          const k = prefs.precise
            ? 0.35
            : prefs.speed *
              (1 + prefs.accel * Math.min(2, Math.hypot(dx, dy) / 24));
          rx += k * dx;
          ry += k * dy;
          const a = Math.trunc(rx),
            b = Math.trunc(ry);
          rx -= a;
          ry -= b;
          if (a || b)
            send({
              op: "move",
              dx: clamp(a, -32767, 32767),
              dy: clamp(b, -32767, 32767),
            });
        }
      }
      last = p;
    }
    function up(id) {
      if (!fingers.has(id)) return;
      clearTimeout(timer);
      if (mode === "tap" && count <= 3) {
        if (!locate || first) {
          if (locate) send({ op: "point", ...first });
          const b = [0, 0, prefs.two, prefs.three][count];
          button(b, true);
          button(b, false);
          haptic();
        }
      } else if (mode === "drag") button(0, false);
      else if (
        mode === "swipe" &&
        count === 3 &&
        Math.abs(last.x - origin.x) > 35
      )
        swipe(last.x > origin.x);
      else if (mode === "wheel" && prefs.inertia) {
        const step = () => {
          vx *= 0.85;
          vy *= 0.85;
          if (Math.hypot(vx, vy) > 0.8) {
            wheel(vx, vy);
            frame = requestAnimationFrame(step);
          }
        };
        frame = requestAnimationFrame(step);
      }
      fingers.delete(id);
      mode = fingers.size ? "ending" : "idle";
    }
    return { down, move, up, cancel };
  }
  return { point, layout, gesture, clamp, viewport, local };
})();
if (typeof module !== "undefined") module.exports = Engine;
