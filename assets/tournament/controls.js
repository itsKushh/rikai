"use strict";
const $ = (s, root = document) => root.querySelector(s),
  $$ = (s, root = document) => [...root.querySelectorAll(s)];
const state = { page: "tournoi", tourTab: "Tableau" };
const icon = (name) =>
  '<i aria-hidden="true" class="ic" style="--art:url(../nucleo/' +
  name +
  '.svg)"></i>';
let choiceAnchor = null,
  toastTimer;
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const action = (label, id, glyph, style = "btn", extra = "") =>
  '<button type="button" class="' +
  style +
  '" data-act="' +
  esc(id) +
  '" ' +
  extra +
  ">" +
  (glyph ? icon(glyph) : "") +
  esc(label) +
  "</button>";
const tool = (label, id, glyph, style = "quiet square") =>
  '<button type="button" data-act="' +
  id +
  '" class="' +
  style +
  '" aria-label="' +
  esc(label) +
  '" data-tip="' +
  esc(label) +
  '">' +
  icon(glyph) +
  "</button>";
const wrap = (content, cls = "") =>
  '<section class="page stage ' + cls + '">' + content + "</section>";
const head = (title, sub = "", end = "") =>
  '<div class="pagehead"><div><h1>' +
  esc(title) +
  "</h1>" +
  (sub ? "<p>" + esc(sub) + "</p>" : "") +
  "</div>" +
  end +
  "</div>";
function notify(msg) {
  const el = $("#notice");
  el.textContent = tt(msg);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 4200);
}
function field(label, key, disabled = false) {
  const items = TourUI.choices(key);
  const current = items.find((o) => o.v === TourUI.value(key)) || items[0];
  return (
    '<div class="field"><span>' +
    esc(label) +
    '</span><button type="button" class="choice" aria-label="' +
    esc(label + " · " + current.label) +
    '" aria-haspopup="listbox" aria-expanded="false" data-choice="' +
    key +
    '" ' +
    (disabled ? "disabled" : "") +
    "><span>" +
    esc(current.label) +
    "</span>" +
    icon("chevron-down") +
    "</button></div>"
  );
}
function popover(anchor, role, content) {
  closeChoices(false);
  choiceAnchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
  const pop = document.createElement("div");
  pop.className = "popover";
  pop.setAttribute("role", role);
  pop.setAttribute(
    "aria-label",
    anchor.getAttribute("aria-label") || anchor.textContent.trim(),
  );
  pop.innerHTML = content;
  (anchor.closest("dialog") || document.body).append(pop);
  const b = anchor.getBoundingClientRect();
  const width = Math.min(
    innerWidth - 16,
    Math.max(role === "menu" ? 253 : 155, b.width),
  );
  pop.style.width = width + "px";
  pop.style.left =
    Math.max(
      8,
      Math.min(
        role === "menu" ? b.right - width : b.left,
        innerWidth - width - 8,
      ),
    ) + "px";
  pop.style.top =
    (b.bottom + 5 + pop.offsetHeight <= innerHeight
      ? b.bottom + 5
      : Math.max(8, b.top - 5 - pop.offsetHeight)) + "px";
  ($("[aria-selected=true]", pop) || $("button", pop))?.focus({
    preventScroll: true,
  });
}
function openChoices(button) {
  if (choiceAnchor === button) {
    closeChoices();
    return;
  }
  const key = button.dataset.choice;
  popover(
    button,
    "listbox",
    TourUI.choices(key)
      .map(
        ({ v, label }) =>
          '<button role="option" aria-selected="' +
          (TourUI.value(key) === v) +
          '" data-pick="' +
          esc(v) +
          '">' +
          esc(label) +
          (TourUI.value(key) === v ? icon("check") : "") +
          "</button>",
      )
      .join(""),
  );
}
function closeChoices(restore = true) {
  const pop = $(".popover");
  if (!pop) return;
  pop.remove();
  choiceAnchor?.setAttribute("aria-expanded", "false");
  if (restore) choiceAnchor?.focus();
  choiceAnchor = null;
}
function syncStrips() {
  for (const bar of $$("[data-strip]")) {
    const active = $("[aria-selected=true]", bar);
    if (!active) continue;
    const pill = $(".strip-pill", bar);
    pill.style.transform = "translateX(" + active.offsetLeft + "px)";
    pill.style.width = active.offsetWidth + "px";
  }
}
function saveBlob(blob, name) {
  const a = document.createElement("a");
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 20000);
}
function strip(key, items) {
  return (
    '<div class="strip-scroll"><div class="tabs strip" data-strip="' +
    key +
    '" role="tablist" aria-label="Tournoi"><i class="strip-pill" aria-hidden="true"></i>' +
    items
      .map(([title, glyph], i) => {
        const active = state[key] === title;
        return (
          '<button type="button" role="tab" id="' +
          key +
          "-" +
          i +
          '" class="tab" data-group="' +
          key +
          '" data-name="' +
          esc(title) +
          '" aria-selected="' +
          active +
          '" aria-controls="' +
          key +
          '-panel" tabindex="' +
          (active ? 0 : -1) +
          '">' +
          (glyph ? icon(glyph) : "") +
          esc(tt(title)) +
          "</button>"
        );
      })
      .join("") +
    "</div></div>"
  );
}
function setTab(button) {
  const changed = state.tourTab !== button.dataset.name;
  state.tourTab = button.dataset.name;
  if (changed) TourUI.tabChanged();
  const bar = button.closest("[role=tablist]");
  for (const tab of $$("[role=tab]", bar)) {
    tab.setAttribute("aria-selected", tab === button);
    tab.tabIndex = tab === button ? 0 : -1;
  }
  const panel = $("#tourTab-panel");
  panel.setAttribute("aria-labelledby", button.id);
  panel.innerHTML = TourUI.pane();
  syncStrips();
  TourUI.after();
  button.focus({ preventScroll: true });
  button.scrollIntoView({ block: "nearest", inline: "nearest" });
}
document.addEventListener("click", (event) => {
  const target = event.target.closest("button");
  if (!event.target.closest(".popover,[data-choice]")) closeChoices(false);
  if (!target || target.disabled) return;
  if (target.dataset.choice) openChoices(target);
  else if (target.hasAttribute("data-pick")) {
    const key = choiceAnchor?.dataset.choice;
    if (
      key &&
      TourUI.choices(key).some((item) => item.v === target.dataset.pick)
    ) {
      closeChoices(false);
      TourUI.selectValue(key, target.dataset.pick);
    }
  } else if (target.dataset.group) setTab(target);
});
document.addEventListener("keydown", (e) => {
  const pop = $(".popover"),
    tab = e.target.closest("[role=tab]");
  if (pop) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeChoices();
      return;
    }
    if (e.key === "Tab") {
      closeChoices();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const items = $$("button", pop),
      i = items.indexOf(document.activeElement);
    items[
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? items.length - 1
          : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length
    ].focus();
  } else if (
    tab &&
    ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)
  ) {
    e.preventDefault();
    const list = $$("[role=tab]", tab.parentElement),
      i = list.indexOf(tab);
    setTab(
      list[
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? list.length - 1
            : (i + (e.key === "ArrowLeft" ? -1 : 1) + list.length) % list.length
      ],
    );
  }
});
function render() {
  closeChoices(false);
  $("#main").innerHTML = TourUI.page();
  syncStrips();
  TourUI.after();
}
let hintTimer;
function hideHint() {
  clearTimeout(hintTimer);
  $("#hint").hidden = true;
}
function hint(target) {
  hideHint();
  if (!target) return;
  hintTimer = setTimeout(() => {
    if (!target.isConnected) return;
    const h = $("#hint"),
      b = target.getBoundingClientRect();
    h.textContent = target.dataset.tip;
    h.hidden = false;
    h.style.left =
      Math.max(
        5,
        Math.min(
          innerWidth - h.offsetWidth - 5,
          b.left + (b.width - h.offsetWidth) / 2,
        ),
      ) + "px";
    h.style.top =
      (b.bottom + h.offsetHeight + 8 <= innerHeight
        ? b.bottom + 6
        : b.top - h.offsetHeight - 6) + "px";
  }, 425);
}
document.addEventListener("pointerover", (e) =>
  hint(e.target.closest("[data-tip]")),
);
document.addEventListener("pointerout", hideHint);
document.addEventListener("pointerdown", hideHint);
window.addEventListener("resize", () => {
  syncStrips();
  hideHint();
  closeChoices(false);
});
