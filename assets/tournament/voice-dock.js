"use strict";

// The dock lives beside #main so repainting a bracket never replaces the meter or its controls.
const VoiceDock = (() => {
  const dock = document.getElementById("voice-dock");
  const status = dock.querySelector(".tn-voice-status");
  const feed = dock.querySelector(".tn-voice-feed");
  const actions = dock.querySelector(".tn-voice-decisions");
  const stop = dock.querySelector('[data-dock="stop"]');
  const meter = dock.querySelector(".tn-voice-meter");
  const bars = Array.from({ length: 9 }, () =>
    meter.firstElementChild.appendChild(document.createElement("i")),
  );
  const samples = new Array(bars.length).fill(0);
  let session = null,
    phase = "",
    closeTimer,
    fadeTimer,
    silenceTimer;
  let proposal = null,
    nativeNew = false,
    waiting = null,
    waitTimer;

  function send(op, data = {}) {
    if (session !== null)
      window.ipc?.postMessage(
        "tournament-dock:" + JSON.stringify({ session, op, ...data }),
      );
  }
  function text(message) {
    if (status.textContent !== message) status.textContent = message;
  }
  function label(button, value) {
    button.setAttribute("aria-label", value);
    button.dataset.tip = value;
  }
  function controls() {
    const canConfigure = phase === "models";
    actions.hidden = !proposal && !canConfigure;
    for (const [op, title] of [
      ["approve", "Approuver"],
      ["keep", "Conserver le format"],
      ["models", "Configurer les modèles"],
    ]) {
      const button = actions.querySelector('[data-dock="' + op + '"]');
      button.hidden = op === "models" ? !canConfigure : !proposal;
      button.textContent = tt(title);
    }
    const finish = phase === "listening";
    label(stop, tt(finish ? "Terminer la dictée" : "Fermer"));
    stop.classList.toggle("is-stop", finish);
    dock.setAttribute("aria-label", tt("Configuration vocale"));
    const trigger = document.querySelector('[data-act="tn:voice"]');
    trigger?.setAttribute("aria-pressed", String(session !== null));
  }
  function quiet() {
    clearTimeout(silenceTimer);
    samples.fill(0);
    meter.style.setProperty("--meter-width", "0px");
    meter.classList.remove("speaking");
  }
  function level(value) {
    const amplitude = Math.min(1, Math.max(0, value / 100));
    clearTimeout(silenceTimer);
    if (!amplitude) {
      silenceTimer = setTimeout(quiet, 150);
      return;
    }
    samples.shift();
    samples.push(amplitude);
    const peak = Math.max(...samples);
    meter.style.setProperty("--meter-width", Math.round(32 + 46 * peak) + "px");
    meter.classList.add("speaking");
    bars.forEach(
      (bar, i) =>
        (bar.style.transform = "scaleY(" + Math.max(0.1, samples[i]) + ")"),
    );
    silenceTimer = setTimeout(quiet, 420);
  }
  function clear() {
    clearTimeout(waitTimer);
    clearTimeout(closeTimer);
    proposal = waiting = null;
    nativeNew = false;
    session = null;
    quiet();
    dock.inert = true;
    dock.classList.remove("shown");
    document.body.classList.remove("tn-dictating");
    controls();
    fadeTimer = setTimeout(() => {
      if (session === null) dock.hidden = true;
    }, 180);
  }
  function cancel() {
    send("close");
    clear();
  }
  // Only an uncommitted manual change should hold the next spoken command.
  let dirty = null;
  document.addEventListener("input", (event) => {
    if (
      event.target.matches(
        "#main input:not([type=checkbox]), #main textarea, #main [contenteditable=true]",
      )
    )
      dirty = event.target;
  });
  document.addEventListener("focusout", (event) => {
    if (event.target === dirty) {
      dirty = null;
      setTimeout(resume, 0);
    }
  });
  function ready() {
    return (
      !nativeNew &&
      !document.querySelector("#tour-dialog[data-form-id], .popover") &&
      !(dirty && dirty === document.activeElement)
    );
  }
  function resume() {
    clearTimeout(waitTimer);
    if (!waiting) return;
    if (!ready()) {
      waitTimer = setTimeout(resume, 140);
      return;
    }
    const run = waiting;
    waiting = null;
    run();
  }
  function defer(sequence, run) {
    if (ready()) return false;
    waiting = run;
    send("hold", { sequence });
    text(tt("En attente de la fin de votre saisie…"));
    resume();
    return true;
  }
  function confirm(sequence, reason) {
    proposal = sequence;
    send("hold", { sequence });
    text(reason);
    controls();
  }
  function feedback(value) {
    const row = document.createElement("div");
    row.textContent = value;
    if (feed.childElementCount >= 2) feed.firstElementChild.remove();
    feed.appendChild(row);
    if (!proposal && !waiting && phase !== "finishing") text("");
  }
  function receive(id, event, data) {
    if (event === "open") {
      clearTimeout(closeTimer);
      clearTimeout(fadeTimer);
      session = id;
      phase = "loading";
      nativeNew = false;
      waiting = proposal = null;
      feed.replaceChildren();
      quiet();
      dock.hidden = false;
      dock.inert = false;
      dock.getBoundingClientRect();
      dock.classList.add("shown");
      document.body.classList.add("tn-dictating");
      text(data);
      controls();
      return;
    }
    if (session !== id) return;
    if (event === "level") {
      if (phase === "listening" || phase === "loading") level(data);
      return;
    }
    if (event === "editorUnlocked") {
      nativeNew = false;
      setTimeout(resume, 0);
      return;
    }
    if (event === "close") {
      clear();
      return;
    }
    if (event === "feedback") {
      feedback(data);
      return;
    }
    if (event === "ready") {
      phase = "listening";
      if (!proposal && !waiting) text(tt("Écoute en direct"));
    } else if (
      event === "models" ||
      event === "error" ||
      event === "finishing" ||
      event === "done"
    ) {
      phase = event;
      quiet();
      if (event !== "finishing") proposal = null;
      if (!proposal) text(event === "done" ? tt("Dictée terminée") : data);
      if (event === "done") closeTimer = setTimeout(cancel, 4000);
    } else if (!proposal && !waiting && phase !== "finishing") {
      if (event === "heard" && data) text("« " + data + " »");
      else if (event === "thinking")
        text(tt("Analyse de la consigne…") + " " + data);
      else if (event === "status") text(data);
    }
    controls();
  }

  dock.addEventListener("click", (e) => {
    const op = e.target.closest("button")?.dataset.dock;
    if (op === "models") send("models");
    if (op === "stop") {
      if (phase === "listening") send("finish");
      else cancel();
    }
    if ((op === "keep" || op === "approve") && proposal !== null) {
      const seq = proposal;
      proposal = null;
      controls();
      text("");
      TourUI.decideVoice(session, seq, op === "approve");
    }
  });
  return {
    receive,
    defer,
    confirm,
    send,
    cancel,
    controls,
    get session() {
      return session;
    },
    lockNew() {
      nativeNew = session !== null;
    },
  };
})();
