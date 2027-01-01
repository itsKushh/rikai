"use strict";
// Shared WebView controls. Each editor supplies its current cfg, tr, esc and icon.
function button(label, act, glyph = "", style = "btn", raw = false) {
  return (
    '<button type="button" class="' +
    style +
    '" data-act="' +
    act +
    '">' +
    (glyph ? icon(glyph) : "") +
    esc(raw ? label : tr(label)) +
    "</button>"
  );
}
function tool(label, act, glyph) {
  return (
    '<button class="quiet square" data-act="' +
    act +
    '" aria-label="' +
    esc(tr(label)) +
    '" data-tip="' +
    esc(tr(label)) +
    '">' +
    icon(glyph) +
    "</button>"
  );
}
function field(label, k, value = cfg[k]) {
  return (
    '<div class="field"><span>' +
    esc(tr(label)) +
    '</span><button class="choice" data-choice="' +
    k +
    '" aria-label="' +
    esc(tr(label)) +
    '" aria-haspopup="listbox" aria-expanded="false"><span>' +
    esc(k === "font" ? value : tr(value)) +
    "</span>" +
    icon("chevron-down") +
    "</button></div>"
  );
}
function toggle(label, k, checked = cfg[k]) {
  return (
    '<label class="graphics"><input type="checkbox" role="switch" data-check="' +
    k +
    '" ' +
    (checked ? "checked " : "") +
    "><span>" +
    esc(tr(label)) +
    "</span></label>"
  );
}
function range(label, k, min, max, step, unit, value = cfg[k]) {
  return (
    '<div class="budget"><span><label for="range-' +
    k +
    '">' +
    esc(tr(label)) +
    '</label><span class="slider-number"><input type="number" aria-label="' + esc(tr(label)) +
    '" data-number="' + k + '" min="' + min + '" max="' + max + '" step="' + step +
    '" value="' + value + '">' + unit + '</span></span><input id="range-' +
    k +
    '" type="range" min="' +
    min +
    '" max="' +
    max +
    '" step="' +
    step +
    '" value="' +
    value +
    '" data-range="' +
    k +
    '" data-unit="' +
    unit +
    '" style="--fill:' +
    (100 * (value - min)) / (max - min || 1) +
    '%"></div>'
  );
}
function textField(label, k) {
  return (
    '<label class="field">' +
    esc(tr(label)) +
    '<input maxlength="100" data-text="' +
    k +
    '" value="' +
    esc(cfg[k]) +
    '"></label>'
  );
}
function section(title, body) {
  return (
    '<section class="prefsection"><h3>' +
    esc(tr(title)) +
    "</h3>" +
    body +
    "</section>"
  );
}

function syncPill(root = document) {
  const t = root.querySelector(".tab[aria-selected=true]"),
    p = root.querySelector(".strip-pill");
  if (t && p) {
    p.style.transform = "translateX(" + t.offsetLeft + "px)";
    p.style.width = t.offsetWidth + "px";
  }
}

function activateTab(button, panel) {
  const strip = button.closest(".tabs");
  for (const t of strip.querySelectorAll("[role=tab]")) {
    const active = t === button;
    t.tabIndex = active ? 0 : -1;
    t.setAttribute("aria-selected", String(active));
  }
  panel.setAttribute("aria-labelledby", button.id);
  syncPill(strip);
}

document.addEventListener("contextmenu", (e) => e.preventDefault());

function installTooltips() {
  let tipTimer;
  const hint = document.createElement("div");
  hint.className = "hint";
  hint.hidden = true;
  hint.setAttribute("role", "tooltip");
  document.body.append(hint);
  function hideTip() {
    clearTimeout(tipTimer);
    hint.hidden = true;
  }
  document.addEventListener("pointerover", (e) => {
    const target = e.target.closest("[data-tip]");
    if (!target) return;
    hideTip();
    tipTimer = setTimeout(() => {
      if (!target.isConnected) return;
      (target.closest("dialog[open]") || document.body).append(hint);
      hint.textContent = target.dataset.tip;
      hint.hidden = false;
      const b = target.getBoundingClientRect();
      hint.style.left =
        Math.max(
          5,
          Math.min(
            innerWidth - hint.offsetWidth - 5,
            b.left + (b.width - hint.offsetWidth) / 2,
          ),
        ) + "px";
      hint.style.top =
        (b.bottom + hint.offsetHeight + 8 <= innerHeight
          ? b.bottom + 6
          : b.top - hint.offsetHeight - 6) + "px";
    }, 425);
  });
  for (const event of ["pointerout", "pointerdown", "scroll", "resize", "blur", "keydown", "dragstart"])
    window.addEventListener(event, hideTip, true);
}
