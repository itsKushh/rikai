"use strict";
for (const [key, value] of Object.entries(window.rikaiControls || {}))
  document.documentElement.style.setProperty("--control-" + key, value + "px");
let pdfLibrary;
function loadPdf() {
  return (pdfLibrary ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "pdf-lib.min.js";
    script.onload = () => resolve(window.PDFLib);
    script.onerror = () => {
      pdfLibrary = null;
      script.remove();
      reject(new Error("PDF"));
    };
    document.head.append(script);
  }));
}
function applyTournamentTheme(light, language = window.rikaiLocale || "fr") {
  document.documentElement.classList.toggle("light", !!light);
  window.rikaiLocale = language;
  if (document.documentElement.lang !== language) {
    document.documentElement.lang = language;
    render();
    TourUI.translateDialog();
  }
}
applyTournamentTheme(window.rikaiLight);
document.addEventListener("pointerover", (event) => {
  if (
    event.target.closest('[data-act="tn:new"],[data-act="tn:voice"]') &&
    !event.relatedTarget?.closest?.('[data-act="tn:new"],[data-act="tn:voice"]')
  )
    window.ipc?.postMessage("tournament-prepare");
});
const tournamentDialog = document.querySelector("#tour-dialog");
new MutationObserver(() =>
  window.ipc?.postMessage(
    tournamentDialog.open
      ? "tournament-dialog:open"
      : "tournament-dialog:closed",
  ),
).observe(tournamentDialog, { attributes: true, attributeFilter: ["open"] });
document.addEventListener("keydown", (event) => {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.isComposing ||
    tournamentDialog.open ||
    $(".popover") ||
    event.target.closest("input,textarea,[contenteditable=true]")
  )
    return;
  const aliases = {
    " ": "space",
    Escape: "escape",
    ArrowDown: "down",
    ArrowUp: "up",
    ArrowLeft: "left",
    ArrowRight: "right",
  };
  const key = [
    event.ctrlKey && "ctrl",
    event.altKey && "alt",
    event.metaKey && "win",
    event.shiftKey && "shift",
    aliases[event.key] || event.key.toLowerCase(),
  ]
    .filter(Boolean)
    .join("-");
  if (window.rikaiKeys?.includes(key)) {
    event.preventDefault();
    window.ipc?.postMessage("shortcut:" + key);
  }
});
render();
document.fonts.ready.then(() => {
  syncStrips();
  TourUI.after();
  window.ipc?.postMessage("editor-ready");
});
