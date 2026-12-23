"use strict";
// The graph, keyboard controls and numeric inputs edit the same percentages.
// The middle handle splits the cubic into two segments with a shared tangent.
function curveEditor(values) {
  const numbers = ["x1", "y1", "x2", "y2"]
    .map(
      (k, i) =>
        '<label class="slider-number">' +
        k.toUpperCase() +
        '<input type="number" step="1" data-curve-number="' +
        k +
        '" data-number="_' +
        k +
        '" min="' +
        (i % 2 ? -100 : 0) +
        '" max="' +
        (i % 2 ? 200 : 100) +
        '" value="' +
        (values[k] ?? [20, 76, 25, 100][i]) +
        '"></label>',
    )
    .join("");
  const dots = [
    ["start", "Départ"],
    ["end", "Arrivée"],
    ["mid", "Point intermédiaire"],
    ["in", "Tangente gauche"],
    ["out", "Tangente droite"],
  ]
    .map(
      ([id, label]) =>
        '<circle data-point="' +
        id +
        '" tabindex="0" role="button" aria-label="' +
        esc(tr(label)) +
        '" r="5"><title>' +
        esc(tr(label)) +
        "</title></circle>",
    )
    .join("");
  return (
    '<div class="curve-panel"><div class="line"><small>' +
    esc(tr("Progression")) +
    "</small><output></output></div>" +
    '<svg class="curve-plot" viewBox="0 0 320 198" role="group" aria-label="' +
    esc(tr("Courbe de Bézier")) +
    '"><path class="grid"/><path class="reference"/><path class="tangents"/><path class="spline"/>' +
    dots +
    "</svg>" +
    '<div class="line"><button type="button" class="link" data-knot></button><small>' +
    esc(tr("Temps")) +
    ' →</small></div><div class="curve-numbers">' +
    numbers +
    "</div></div>"
  );
}
const bounded = (n, a, b) => Math.max(a, Math.min(b, Math.round(n)));
function drawCurve(axes) {
  const panel = $(".curve-panel");
  if (!panel) return;
  const m = motionValues(),
    { start, end, mid, left, right } = curvePoints(m);
  const svg = panel.querySelector("svg");
  const ys = [start, end, mid, left, right].map((p) => p[1]);
  const low = axes?.low ?? Math.min(-16, ...ys),
    high = axes?.high ?? Math.max(116, ...ys);
  svg.dataset.low = low;
  svg.dataset.high = high;
  const xy = ([x, y]) => [16 + 2.88 * x, 12 + ((high - y) * 174) / (high - low)];
  const A = xy([0, 0]),
    B = xy([100, 100]);
  const path = (name, d) => svg.querySelector("." + name).setAttribute("d", d);
  path("grid", [0, 25, 50, 75, 100].map((n) => "M" + xy([n, low]) + "V12M" + xy([0, n]) + "H304").join(""));
  path("reference", "M" + A + "L" + B);
  const split = m.mx != null;
  path(
    "tangents",
    "M" + A + "L" + xy(start) + "M" + B + "L" + xy(end) + (split ? "M" + xy(left) + "L" + xy(right) : ""),
  );
  path(
    "spline",
    "M" +
      A +
      "C" +
      xy(start) +
      " " +
      (split ? xy(left) + " " + xy(mid) + " C" + xy(right) + " " : "") +
      xy(end) +
      " " +
      B,
  );
  for (const [id, p] of Object.entries({ start, end, mid, in: left, out: right })) {
    const dot = svg.querySelector('[data-point="' + id + '"]');
    dot.style.display = !split && (id === "in" || id === "out") ? "none" : "";
    const [x, y] = xy(p);
    dot.setAttribute("cx", x);
    dot.setAttribute("cy", y);
    dot.dataset.x = p[0];
    dot.dataset.y = p[1];
  }
  panel.querySelector("[data-knot]").textContent = tr(
    split ? "Retirer le point intermédiaire" : "Ajouter un point intermédiaire",
  );
  panel.querySelectorAll("[data-curve-number]").forEach((el, i) => {
    if (el !== document.activeElement) el.value = m[el.dataset.curveNumber] ?? [20, 76, 25, 100][i];
  });
  const p = curveDrag?.point || svg.querySelector(":focus") || svg.querySelector('[data-point="mid"]');
  panel.querySelector("output").textContent =
    "X " + Math.round(p.dataset.x) + " %   Y " + Math.round(p.dataset.y) + " %";
}
function splitCurve(m) {
  const {
    start: [x, y],
    end: [u, v],
    mid: [mx, my],
  } = curvePoints(m);
  return {
    ...m,
    x1: Math.round(x / 2),
    y1: Math.round(y / 2),
    x2: Math.round((u + 100) / 2),
    y2: Math.round((v + 100) / 2),
    mx: bounded(mx, 5, 95),
    my: Math.round(my),
    tx: Math.round((100 - x + u) / 8),
    ty: Math.round((100 - y + v) / 8),
  };
}
function movePoint(point, x, y) {
  const id = point.dataset.point;
  let m = { ...motionValues() };
  if (id === "mid" && m.mx == null) m = splitCurve(m);
  if (id === "mid") {
    m.mx = bounded(x, 5, 95);
    m.my = bounded(y, -100, 200);
    m.x1 = Math.min(m.x1, m.mx);
    m.x2 = Math.max(m.x2, m.mx);
    m.tx = Math.min(m.tx, m.mx, 100 - m.mx);
  } else if (id === "in" || id === "out") {
    const sign = id === "in" ? -1 : 1;
    m.tx = bounded((x - m.mx) * sign, 0, Math.min(m.mx, 100 - m.mx));
    m.ty = bounded((y - m.my) * sign, -150, 150);
  } else {
    const n = id === "start" ? 1 : 2;
    m["x" + n] = bounded(x, n === 1 ? 0 : (m.mx ?? 0), n === 1 ? (m.mx ?? 100) : 100);
    m["y" + n] = bounded(y, -100, 200);
  }
  saveMotion(m);
  drawCurve(curveDrag);
}
let curveDrag;
function dragCurve(e) {
  if (!curveDrag || curveDrag.id !== e.pointerId) return;
  const { point, matrix, low, high } = curveDrag;
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix);
  movePoint(point, (p.x - 16) / 2.88, high - ((p.y - 12) * (high - low)) / 174);
}
document.addEventListener("pointerdown", (e) => {
  const point = e.target.closest("[data-point]");
  if (!point || e.button !== 0) return;
  const svg = point.ownerSVGElement;
  e.preventDefault();
  point.focus({ preventScroll: true });
  point.setPointerCapture(e.pointerId);
  curveDrag = {
    point,
    id: e.pointerId,
    low: +svg.dataset.low,
    high: +svg.dataset.high,
    matrix: svg.getScreenCTM().inverse(),
  };
  drawCurve(curveDrag);
});
document.addEventListener("pointermove", dragCurve);
document.addEventListener("lostpointercapture", (e) => {
  if (curveDrag?.id !== e.pointerId) return;
  curveDrag = null;
  drawCurve();
});
document.addEventListener("keydown", (e) => {
  const p = e.target.closest("[data-point]");
  if (!p) return;
  const dir = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
  if (!dir) return;
  e.preventDefault();
  e.stopPropagation();
  const step = e.shiftKey ? 10 : 1;
  movePoint(p, +p.dataset.x + dir[0] * step, +p.dataset.y + dir[1] * step);
});
document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-knot]")) return;
  const { mx, my, tx, ty, ...rest } = motionValues();
  saveMotion(
    mx == null
      ? splitCurve(rest)
      : {
          ...rest,
          x1: Math.min(100, (rest.x1 ?? 10) * 2),
          y1: bounded((rest.y1 ?? 38) * 2, -100, 200),
          x2: Math.max(0, (rest.x2 ?? 63) * 2 - 100),
          y2: bounded((rest.y2 ?? 100) * 2 - 100, -100, 200),
        },
  );
  drawCurve();
});
document.addEventListener("change", (e) => {
  const key = e.target.dataset.curveNumber;
  if (!key) return;
  const input = e.target,
    m = motionValues(),
    mid = m.mx;
  const lo = key === "x2" && mid != null ? mid : +input.min;
  const hi = key === "x1" && mid != null ? mid : +input.max;
  if (input.value !== "") saveMotion({ ...m, [key]: bounded(+input.value, lo, hi) });
  input.value = motionValues()[key] ?? { x1: 20, y1: 76, x2: 25, y2: 100 }[key];
  drawCurve();
});
