"use strict";
fields.enterMotion = fields.exitMotion = [
  "None",
  "Fade",
  "Pop",
  "Bounce",
  "Slide",
  "Up",
  "FromLeft",
  "FromRight",
  "Spin",
  "Focus",
  "Pulse",
];
Object.assign(labels, {
  Bounce: "Rebond",
  Slide: "Glissement",
  Up: "Haut",
  FromLeft: "Gauche",
  FromRight: "Droite",
  Spin: "Pivot",
  Focus: "Focus",
});
function motionPanel(o, side) {
  const incoming = side === "enter",
    k = side + "Motion";
  const limit = Math.min(
    120,
    Math.max(1, Math.floor((o.n + (o.enterOffset || 0) + (o.exitOffset || 0)) / 2)),
  );
  const motion = o[k] ?? (incoming ? o.motion || "Pop" : o.motion === "None" ? "None" : "Fade");
  return section(
    incoming ? "Animation d’entrée" : "Animation de sortie",
    field("Animation", k, labels[motion] || motion) +
      (motion === "None"
        ? ""
        : range(
            "Durée",
            side + "Frames",
            1,
            limit,
            1,
            "i",
            Math.min(limit, o[side + "Frames"] ?? (incoming ? 9 : 7)),
          ) +
          (motion === "Fade"
            ? ""
            : range("Amplitude", side + "Power", 0, 180, 1, "%", o[side + "Power"] ?? 100))),
  );
}
function changeMotion(o, k, v) {
  const side = k.startsWith("enter") ? "enter" : "exit";
  // Preserve old projects until the user actually edits a preset.
  o.enterMotion ??= o.motion || "Pop";
  o.exitMotion ??= o.motion === "None" ? "None" : "Fade";
  o[side + "Offset"] = 0;
  o[k] = v;
}
const fadeTitle = (side) => tr(side === "in" ? "Fondu d’entrée" : "Fondu de sortie");
function fadeMarkers(o) {
  if (o.kind === "caption") return "";
  return ["in", "out"]
    .map((side) => {
      const v = fadeSpec(o, side),
        offset = v.offset || 0,
        frames = Math.max(0, Math.min(o.n, v.frames - offset));
      const pct = (frames / o.n) * 100;
      const hint = fadeTitle(side) + " · " + frames + " i · " + v.depth + " %";
      const depth = v.frames ? v.depth * (1 - smoothStep(offset / v.frames)) : 0;
      return (
        '<div class="fade-shade ' +
        side +
        '" style="width:' +
        pct +
        "%;height:" +
        depth +
        '%"></div>' +
        '<div class="fade-grip ' +
        side +
        '" data-fade="' +
        side +
        '" data-tip="' +
        esc(hint) +
        '" style="--fade:' +
        pct +
        '%"></div>'
      );
    })
    .join("");
}
function fadePanel(o) {
  const items = ["in", "out"].map((side) => {
    const v = fadeSpec(o, side);
    return (
      range(
        fadeTitle(side),
        side + "FadeFrames",
        0,
        Math.max(o.n - 1, 1),
        1,
        "i",
        clamp(v.frames - (v.offset || 0), 0, o.n - 1),
      ) + range("Intensité", side + "FadeDepth", 0, 100, 1, "%", v.depth)
    );
  });
  return (
    '<details class="edge-settings"' +
    (openFades === o.id ? " open" : "") +
    "><summary>" +
    tr("Fondus") +
    icon("chevron-down") +
    "</summary>" +
    '<div class="stack">' +
    items.join("") +
    "</div></details>"
  );
}
let openFades = "",
  fadeBadge;
function setFade(o, side, frames, depth) {
  (o.fades ??= {})[side] = { frames: clamp(frames, 0, Math.max(0, o.n - 1)), depth: clamp(depth, 0, 100) };
}
function startFade(e, o, t) {
  const side = e.target.dataset.fade,
    h = e.target.closest(".block").getBoundingClientRect().height;
  const { frames, depth, offset = 0 } = fadeSpec(o, side);
  pause();
  select(o);
  drag = {
    fade: side,
    o,
    t,
    x: e.clientX,
    y: e.clientY,
    h,
    depth,
    frames: clamp(frames - offset, 0, o.n - 1),
  };
}
function dragFade(e, d) {
  const { o, fade: side } = d;
  const dx = e.clientX - d.x,
    dy = e.clientY - d.y;
  if (!d.moved) {
    if (Math.hypot(dx, dy) < 2) return;
    remember();
    d.moved = true;
    fadeBadge = document.createElement("div");
    fadeBadge.className = "hint fade-badge";
    document.body.append(fadeBadge);
  }
  const frames = Math.round(d.frames + (dx / scale) * (side === "in" ? 1 : -1)),
    depth = Math.round(d.depth + (dy * 100) / d.h);
  setFade(o, side, frames, depth);
  const v = fadeSpec(o, side);
  fadeBadge.textContent =
    fadeTitle(side) + " · " + v.frames + " i · " + (v.frames / FPS).toFixed(2) + " s · " + v.depth + " %";
  fadeBadge.style.top = Math.max(4, e.clientY - 39) + "px";
  fadeBadge.style.left =
    clamp(e.clientX - fadeBadge.offsetWidth / 2, 4, innerWidth - fadeBadge.offsetWidth - 4) + "px";
  pos = clamp(d.t + (side === "in" ? 0 : o.n - 1), 0, lengthOf(p) - 1);
  timeline();
  draw();
  dirty();
}

// Use pointer capture rather than a WebView drag image. The canvas follows
// CSS zoom and sequence aspect and uses the same layer renderer as the MP4.
let placement = null;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function pointOnMat(e) {
  const [x, y] = coords(e);
  if (!(x >= 0 && x <= preview.width && y >= 0 && y <= preview.height)) return;
  return { x: (x * 100) / preview.width, y: (y * 100) / preview.height };
}
function placeStart(e) {
  if (e.button !== 0 || !p || !p.clips.length || busy || modal.open) return;
  const item = e.target.closest("[data-act]"),
    asset = e.target.closest("[data-asset]");
  const [act, id] = (item?.dataset.act || "").split(":");
  const existing = act === "select" && p.layers.find((o) => o.id === id && o.kind !== "audio");
  let layer;
  if (existing) layer = structuredClone(existing);
  else if (act === "text") layer = newLayer(null, "text");
  else if (act === "widget") layer = newLayer(null, "widget", tr(widgets[id]), id);
  else if (lib[asset?.dataset.asset]?.kind === "image" && act !== "forget") {
    layer = newLayer(asset.dataset.asset, "image");
    resource(layer.src);
  } else return;
  placement = { id: e.pointerId, x: e.clientX, y: e.clientY, origin: item || asset, layer, existing };
}
function placeMove(e) {
  const d = placement;
  if (!d || d.id !== e.pointerId) return;
  if (!d.ghost) {
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
    pause();
    d.origin.setPointerCapture(e.pointerId);
    d.origin.classList.add("placing");
    const canvas = (d.ghost = document.createElement("canvas"));
    canvas.id = "dropGhost";
    canvas.width = preview.width;
    canvas.height = preview.height;
    $("#mat").append(canvas);
    d.label = document.createElement("div");
    d.label.className = "hint drag-label";
    d.label.textContent = d.layer.kind === "image" ? assetName(lib[d.layer.src]) : d.layer.text;
    document.body.append(d.label);
    document.body.classList.add("drag-asset");
  }
  const point = pointOnMat(e);
  d.label.hidden = !!point;
  d.ghost.hidden = !point;
  if (!point) {
    d.label.style.left = Math.min(e.clientX + 14, innerWidth - d.label.offsetWidth - 5) + "px";
    d.label.style.top = Math.max(2, e.clientY - 30) + "px";
    return;
  }
  const g = d.ghost.getContext("2d"),
    W = preview.width,
    H = preview.height;
  g.clearRect(0, 0, W, H);
  const old = d.layer,
    copy = {
      ...old,
      ...point,
      keys: { ...old.keys, x: [], y: [] },
      opacity: 100,
      enterMotion: "None",
      exitMotion: "None",
      fades: null,
    };
  const box = overlay(g, copy, local(old), W, H, null, pos);
  g.save();
  g.translate(box.x, box.y);
  g.rotate((box.angle * Math.PI) / 180);
  g.lineWidth = Math.max(1, W / 420);
  g.strokeStyle = "#fff";
  g.setLineDash([W / 60, W / 100]);
  g.strokeRect(-box.w / 2, -box.h / 2, box.w, box.h);
  g.restore();
}
function placeEnd(e) {
  const d = placement;
  if (!d || (e.pointerId != null && d.id !== e.pointerId)) return;
  placement = null;
  if (!d.ghost) return;
  d.ghost.remove();
  d.label.remove();
  d.origin.classList.remove("placing");
  document.body.classList.remove("drag-asset");
  if (e.type !== "pointerup") return;
  // Suppress only the synthetic click following this pointer release.
  const swallow = (ev) => {
    if (ev.target === d.origin || d.origin.contains(ev.target)) ev.stopImmediatePropagation();
  };
  document.addEventListener("click", swallow, true);
  setTimeout(() => document.removeEventListener("click", swallow, true), 0);
  const point = pointOnMat(e),
    lane = document.elementFromPoint(e.clientX, e.clientY)?.closest("#lanes");
  if (!point && (!lane || d.existing)) return;
  remember();
  const o = d.existing || d.layer;
  if (!d.existing) {
    if (lane) pos = frameFrom(e);
    o.t = pos;
    o.n = Math.min(lengthOf(p) - pos, 120);
    p.layers.push(o);
  } else pos = clamp(pos, o.t, o.t + o.n - 1);
  if (point) {
    update(o, "x", point.x);
    update(o, "y", point.y);
  }
  selected = o.id;
  camera = false;
  property = "z";
  refresh();
  if (!reducedMotion())
    $("#handles").animate([{ scale: ".94" }, { scale: "1.035", offset: 0.63 }, { scale: "1" }], {
      duration: 245,
      easing: "cubic-bezier(.22,.74,.18,1)",
    });
}
$("#library").addEventListener("pointerdown", placeStart);
$("#library").addEventListener("dragstart", (e) => {
  if (placement) e.preventDefault();
});
window.addEventListener("pointermove", placeMove);
for (const event of ["pointerup", "pointercancel", "blur"]) window.addEventListener(event, placeEnd);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && placement) placeEnd(e);
});

// Keep the real canvas as the text renderer. The transparent textarea provides
// the native caret, clipboard, selection and IME. Drafts never enter autosave.
let inlineEdit = null;
function editInline(e) {
  if (busy || playing || inlineEdit || e.target.matches("#handles i")) return;
  const box = overlayAt(...coords(e));
  if (!box || !["widget", "text", "caption"].includes(box.o.kind)) return;
  const o = box.o,
    cue = o.kind === "caption" ? lines.find((l) => pos >= l.a && pos < l.b) : null;
  const input = document.createElement("textarea");
  input.id = "layerText";
  input.maxLength = cue ? 500 : 200;
  input.value = cue ? cue.line.text : o.text;
  input.setAttribute("aria-label", tr(cue ? "Sous-titres" : "Texte"));
  input.spellcheck = false;
  const session = (inlineEdit = { o, cue, input });
  input.onpointerdown = (e) => e.stopPropagation();
  input.oninput = () => {
    const field = $('#inspector [data-text="text"]');
    if (field) field.value = input.value;
    draw();
  };
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
      e.preventDefault();
      finishInline(e.key !== "Escape");
    }
  };
  input.onblur = () => {
    if (inlineEdit === session) finishInline(true);
  };
  $("#mat").append(input);
  draw();
  input.focus({ preventScroll: true });
  input.select();
}
function positionInline(box) {
  if (!inlineEdit || !box || box.o.id !== inlineEdit.o.id) return;
  const { input, o } = inlineEdit,
    factor = preview.clientWidth / preview.width;
  const size = ((preview.clientWidth * o.size) / 100) * box.scale;
  const w = Math.min(preview.clientWidth * 0.95, Math.max(28, box.w * factor - size * 0.46));
  Object.assign(input.style, {
    width: w + "px",
    height: Math.max(16, box.h * factor) + "px",
    left: (box.x / preview.width) * 100 + "%",
    top: (box.y / preview.height) * 100 + "%",
    transform: "translate(-50%,-50%) rotate(" + box.angle + "deg)",
    font: box.weight + " " + size + 'px/1.26 "' + o.font + '", sans-serif',
    textTransform: o.upper ? "uppercase" : "none",
  });
}
function finishInline(commit) {
  if (!inlineEdit) return;
  const { input, o, cue } = inlineEdit,
    text = input.value.trim();
  inlineEdit = null;
  input.remove();
  const panel = $('#inspector [data-text="text"]');
  if (panel && (!commit || !text || text === o.text)) panel.value = o.text;
  if (commit && text && text !== (cue ? cue.line.text : o.text)) {
    remember();
    if (cue) {
      cue.line.text = text;
      delete cue.line.words;
      lines = captions(p);
    } else o.text = text;
    // Do not tear down the inspector button that caused blur.
    const field = $('#inspector [data-text="text"]');
    if (field) field.value = text;
    const label = $('#library [data-act="select:' + o.id + '"]');
    if (label) label.textContent = text;
    if (cue)
      for (const [i, row] of lines.entries()) {
        const field = $('[data-line="' + i + '"]');
        if (field) field.value = row.line.text;
      }
    $('[data-act="undo"]').disabled = false;
    $('[data-act="redo"]').disabled = true;
    timeline();
  }
  draw();
}
$("#mat").addEventListener("dblclick", editInline);
