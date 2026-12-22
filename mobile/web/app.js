"use strict";
const $ = (s) => document.querySelector(s);
const lang = navigator.language.split("-")[0],
  index = ["en", "es", "ru", "ja", "zh"].indexOf(lang);
document.documentElement.lang = index < 0 && lang !== "fr" ? "en" : lang;
const t = (k) =>
  lang === "fr" ? k : window.strings[k]?.[Math.max(0, index)] || k;
document
  .querySelectorAll("[data-t]")
  .forEach((el) => (el.textContent = t(el.dataset.t)));
const post = (action, body = {}) => {
  const msg = JSON.stringify({ action, ...body });
  if (window.Rikai) window.Rikai.post(msg);
  else window.webkit?.messageHandlers.rikai.postMessage(msg);
};
const prefs = Object.assign(
  {
    speed: 1.6,
    accel: 0.4,
    scroll: 3,
    precise: false,
    invert: false,
    inertia: true,
    hold: 440,
    two: 1,
    three: 2,
    swipe: 0,
    layout: "auto",
    fill: true,
    priority: "",
    mode: 0,
    awake: true,
    reconnect: true,
    haptic: true,
    video: false,
    shortcuts:
      "Ctrl+C, Ctrl+V, Ctrl+X, Ctrl+Z, Ctrl+A, Ctrl+S, Alt+Tab, Alt+F4, Win+D, Win+E, Win+Shift+S",
  },
  JSON.parse(localStorage.getItem("prefs") || "{}"),
);
function save() {
  localStorage.setItem("prefs", JSON.stringify(prefs));
}
function haptic() {
  if (prefs.haptic) post("haptic");
}
function button(parent, label, fn, glyph) {
  const b = document.createElement("button");
  b.className = "btn";
  b.type = "button";
  b.textContent = t(label);
  if (glyph) {
    const i = document.createElement("i");
    i.className = "ic";
    i.style.setProperty("--art", "url(../nucleo/" + glyph + ".svg)");
    b.prepend(i);
  }
  if (fn) b.onclick = fn;
  parent.append(b);
  return b;
}
let errtimer;
function notify(msg) {
  $("#error").textContent = t(msg);
  $("#error").hidden = false;
  clearTimeout(errtimer);
  errtimer = setTimeout(() => ($("#error").hidden = true), 4200);
}
const statusText = (msg) => ($("#status").textContent = t(msg));
let session = null,
  seq = 0,
  saved = null,
  retry = 0,
  connecting = false,
  paused = false,
  manual = false,
  stream,
  attempts = 0,
  found = new Map();
const images = new Map();
let selected = "",
  tab = 0,
  mods = new Set(),
  pending = null,
  raf = 0,
  beat,
  repeat;
function emit(command) {
  if (session)
    post("send", { packet: { sid: session.sid, seq: ++seq, command } });
}
function flush() {
  cancelAnimationFrame(raf);
  raf = 0;
  if (pending) emit(pending);
  pending = null;
}
function send(c) {
  if (!session) return;
  if (c.op === "move" || c.op === "point") {
    if (pending && pending.op === c.op && c.op === "move") {
      c.dx = Engine.clamp(c.dx + pending.dx, -32767, 32767);
      c.dy = Engine.clamp(c.dy + pending.dy, -32767, 32767);
    }
    pending = c;
    if (!raf) raf = requestAnimationFrame(flush);
  } else {
    flush();
    emit(c);
  }
}
function closeCamera() {
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  $("#camera").hidden = true;
  $("#camera").srcObject = null;
  $("#scan").textContent = t("Scanner le QR code");
}
function pair(host, pin, secret) {
  host = host.trim();
  pin = pin.trim().toLowerCase();
  secret = secret.trim().toLowerCase();
  if (
    !/^([0-9]{1,3}\.){3}[0-9]{1,3}$/.test(host) ||
    !/^([a-f0-9]{24}|[a-f0-9]{64})$/.test(pin) ||
    !/^[a-f0-9]{12}$/.test(secret)
  )
    return notify("Code invalide ou expiré");
  closeCamera();
  $("#code").value = "";
  $("#pin").value = "";
  start({ host, pin, secret, name: $("#name").value.trim() || "Rikai" });
}
function start(data) {
  if (connecting || paused || session) return;
  clearTimeout(retry);
  manual = false;
  connecting = true;
  closeCamera();
  $("#stop").hidden = false;
  statusText(data.secret ? "Confirmez sur le PC" : "Connexion…");
  post("connect", data);
}
function resume() {
  if (!saved) return;
  const address = $("#host").value.trim();
  const host =
    (address !== saved.host && address) ||
    found.get("Rikai-" + saved.prefix) ||
    saved.host;
  start({ host });
}
function reset() {
  clearInterval(beat);
  clearTimeout(retry);
  closeCamera();
  session = null;
  pending = null;
  connecting = false;
  cancel();
  for (const image of images.values()) {
    image.removeAttribute("src");
    image.remove();
  }
  images.clear();
  clearTimeout(resizeTimer);
  lastWatch = "";
  zoomState = null;
  screenMode(false);
  selected = "";
  $("#typing").value = "";
  $("#stop").hidden = true;
  $("#pair").hidden = false;
  $("#online").hidden = true;
  post("awake", { on: false });
  statusText("Déconnecté");
}
window.receive = (e) => {
  switch (e.event) {
    case "saved":
      if (session || connecting) break;
      saved = e;
      $("#host").value = e.host;
      $("#known").hidden = false;
      $("#resume").textContent = t("Reconnecter") + " · " + e.host;
      if (prefs.reconnect && !manual) resume();
      break;
    case "found":
      if (
        !/^Rikai-[a-f0-9]{12}/.test(e.name) ||
        (found.size >= 24 && !found.has(e.name))
      )
        break;
      found.set(e.name, e.host);
      $("#near").replaceChildren();
      for (const [name, host] of found)
        button($("#near"), host, () => ($("#host").value = host));
      break;
    case "empty":
      saved = null;
      $("#known").hidden = true;
      break;
    case "connected":
      if (!connecting || e.version !== 1 || e.codec !== "jpeg") {
        post("stop");
        reset();
        break;
      }
      connecting = false;
      seq = 0;
      attempts = 0;
      session = e;
      $("#pair").hidden = true;
      $("#online").hidden = false;
      saved = { host: $("#host").value, prefix: "" };
      statusText("Session active");
      post("awake", { on: prefs.awake });
      beat = setInterval(() => send({ op: "ping" }), 2000);
      selected = displays()[0]?.id || "";
      build();
      navigate(prefs.mode);
      break;
    case "ping":
      send({ op: "pong", nonce: e.nonce });
      if (Number.isFinite(e.latency))
        $("#status").textContent =
          (e.latency > 100 ? t("Latence élevée") + " · " : "") +
          e.latency +
          " ms";
      break;
    case "frame": {
      const img = images.get(e.id);
      if (!session || !img) {
        send({ op: "ready" });
        break;
      }
      const sid = session.sid;
      img.src = "data:image/jpeg;base64," + e.data;
      img
        .decode()
        .then(() => {
          if (session?.sid !== sid) return;
          img.dataset.loaded = "1";
          if (!selected || e.id === selected) img.style.opacity = 1;
        })
        .catch(() => {
          if (session?.sid !== sid) return;
          delete img.dataset.loaded;
          img.style.opacity = 0;
          notify("Capture indisponible");
        })
        .finally(() => {
          if (session?.sid === sid) send({ op: "ready" });
        });
      break;
    }
    case "capture_error":
      lastWatch = "";
      for (const image of images.values()) {
        image.removeAttribute("src");
        delete image.dataset.loaded;
        image.style.opacity = 0;
      }
      notify("Capture indisponible");
      break;
    case "refused":
      manual = true;
      notify("Association refusée ou expirée");
      break;
    case "closed":
      reset();
      if (manual || !prefs.reconnect) post("load");
      if (!manual && !paused) {
        notify("Connexion interrompue");
        post("discover");
        if (saved && prefs.reconnect)
          retry = setTimeout(
            () => post("load"),
            Math.min(30000, 2000 * 2 ** attempts++),
          );
      }
      break;
    case "background":
      paused = true;
      reset();
      break;
    case "resume":
      paused = false;
      post("discover");
      post("load");
      break;
    case "qr":
      parseQR(e.data);
      break;
  }
};
function parseQR(value) {
  const [prefix, ip, pin, code] = value.split("|");
  if (prefix !== "rikai1" || !code) return notify("Code invalide ou expiré");
  pair(ip, pin, code);
}
$("#scan").onclick = async () => {
  if (stream) {
    closeCamera();
    return;
  }
  if (window.webkit?.messageHandlers.rikai) {
    post("scan");
    return;
  }
  try {
    const video = $("#camera");
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment" },
      audio: false,
    });
    video.hidden = false;
    video.srcObject = stream;
    await video.play();
    $("#scan").textContent = t("Annuler");
    const canvas = document.createElement("canvas"),
      ctx = canvas.getContext("2d", { willReadFrequently: true });
    const source = stream;
    function scan() {
      if (!source || source !== stream) return;
      const w = (canvas.width = 540),
        h = (canvas.height = Math.round(
          (w * video.videoHeight) / video.videoWidth,
        ));
      ctx.drawImage(video, 0, 0, w, h);
      const qr = jsQR(ctx.getImageData(0, 0, w, h).data, w, h);
      if (qr) {
        closeCamera();
        parseQR(qr.data);
      } else setTimeout(scan, 150);
    }
    scan();
  } catch {
    closeCamera();
    notify("Caméra indisponible");
  }
};
$("#name").value = window.Rikai ? "Android" : "iPhone";
$("#pair form").onsubmit = (e) => {
  e.preventDefault();
  pair($("#host").value, $("#pin").value, $("#code").value);
};
$("#resume").onclick = resume;
$("#forget").onclick = () => {
  manual = true;
  reset();
  post("forget");
  $("#host").value = "";
};
$("#stop").onclick = () => {
  manual = true;
  cancel();
  post("stop");
  reset();
  post("load");
  post("discover");
};
const stage = $("#stage");
const tools = $("#tools"),
  drawer = $("#drawer");
let immersive = false,
  landscape = false,
  turned = false,
  zoomState = null;
const homes = ["#choose", "#mouse", "#media", "nav", "header"].map(
  (selector) => {
    const node = $(selector);
    const marker = document.createComment(selector);
    node.before(marker);
    return { node, marker };
  },
);
function label(el, text) {
  el.title = t(text);
  el.setAttribute("aria-label", t(text));
}
label($("#menu"), "Commandes");
label($("#dismiss"), "Fermer");
function menu(open) {
  if (open) cancel();
  $("#shade").hidden = drawer.hidden = !open;
  $("#menu").setAttribute("aria-expanded", String(open));
  tools.hidden = !immersive || open;
  if (open) {
    drawer.scrollTop = 0;
    $("#dismiss").focus({ preventScroll: true });
  }
}
// Slide the toolbar out of the way without sending a pointer event to Windows.
let sliding = null;
const toolbarY = (e) => (turned ? -e.clientX : e.clientY);
tools.onpointerdown = (e) => {
  if (!e.isPrimary) return;
  const target = e.target.closest("button") || tools;
  target.setPointerCapture(e.pointerId);
  sliding = { id: e.pointerId, start: toolbarY(e), top: tools.offsetTop };
};
tools.onpointermove = (e) => {
  if (sliding?.id !== e.pointerId) return;
  const delta = toolbarY(e) - sliding.start;
  if (!sliding.moved && Math.abs(delta) < 8) return;
  sliding.moved = true;
  tools.style.bottom = "auto";
  tools.style.top =
    Engine.clamp(
      sliding.top + delta,
      0,
      stage.clientHeight - tools.offsetHeight,
    ) + "px";
};
tools.onlostpointercapture = (e) => {
  if (sliding?.id !== e.pointerId || !sliding.moved) return;
  tools.classList.toggle(
    "bottom",
    tools.offsetTop + tools.offsetHeight / 2 > stage.clientHeight / 2,
  );
  tools.style.top = "";
  tools.style.bottom = "";
};
tools.addEventListener(
  "click",
  (e) => {
    if (sliding?.moved && e.detail) e.stopPropagation();
    sliding = null;
  },
  true,
);
$("#menu").onclick = () => menu(true);
$("#shade").onclick = $("#dismiss").onclick = () => menu(false);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && immersive) menu(false);
});
function screenMode(on) {
  if (immersive !== on) {
    immersive = on;
    document.body.classList.toggle("immersive", on);
    for (const { node, marker } of homes) {
      if (on) drawer.append(node);
      else marker.after(node);
    }
    post("immersive", { on });
  }
  if (!on) landscape = false;
  menu(false);
  fitKeyboard();
}
function fitKeyboard() {
  const v = window.visualViewport;
  const h = v?.height || innerHeight;
  const next = immersive && landscape && h > innerWidth;
  if (turned !== next) {
    turned = next;
    zoomState = null;
    document.body.classList.toggle("turned", turned);
  }
  document.body.style.height = h + "px";
  document.body.style.setProperty("--view-height", h + "px");
  document.body.style.transform = "translateY(" + (v?.offsetTop || 0) + "px)";
  $("#rotate").hidden = h <= innerWidth && !landscape;
  $("#rotate").setAttribute("aria-pressed", String(landscape));
  label($("#rotate"), landscape ? "Rotation automatique" : "Mode paysage");
}
window.visualViewport?.addEventListener("resize", fitKeyboard);
window.visualViewport?.addEventListener("scroll", fitKeyboard);
window.addEventListener("resize", fitKeyboard);
fitKeyboard();
$("#rotate").onclick = () => {
  cancel();
  landscape = !landscape;
  fitKeyboard();
  watch();
};
function setFill(fill) {
  cancel();
  prefs.fill = fill;
  save();
  zoomState = null;
  menu(false);
  watch();
}
const whole = button($("#viewOptions"), "Écran entier", () => setFill(false));
const fill = button($("#viewOptions"), "Remplir", () => setFill(true));
$("#fit").onclick = () => setFill(zoomState?.k <= 1.001);

function locate(x, y) {
  const area = stage.getBoundingClientRect();
  for (const [id, img] of [...images].reverse()) {
    if ((selected && selected !== id) || !img.dataset.loaded) continue;
    const rect = img.getBoundingClientRect();
    const pos = Engine.local(
      area,
      turned,
      turned ? rect.right : rect.left,
      rect.top,
    );
    const w = turned ? rect.height : rect.width,
      h = turned ? rect.width : rect.height;
    if (!img.naturalWidth || !img.naturalHeight) continue;
    const k = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    const width = img.naturalWidth * k,
      height = img.naturalHeight * k;
    const hit = Engine.point(
      {
        left: pos.x + (w - width) / 2,
        top: pos.y + (h - height) / 2,
        width,
        height,
      },
      x,
      y,
    );
    if (hit) return { id, ...hit };
  }
  return null;
}
function position(img, rect) {
  for (const [key, value] of Object.entries(rect))
    img.style[key] = value + "px";
}
function zoom(id, ratio, dx, dy, p) {
  if (!session) return;
  if (!immersive || !selected) {
    if (ratio > 1) {
      selected = id;
      zoomState = null;
      navigate(0);
    }
    return;
  }
  const screen = session.screens.find((s) => s.id === id);
  const view = Engine.viewport(
    screen,
    stage.clientWidth,
    stage.clientHeight,
    prefs.fill,
    zoomState,
    ratio,
    dx,
    dy,
    p,
  );
  zoomState = view.zoom;
  position(images.get(id), view.rect);
  showFit(zoomState.k > 1.001);
  if (ratio !== 1) scheduleWatch();
}
function showFit(magnified) {
  label($("#fit"), magnified ? "Écran entier" : "Remplir");
  whole.classList.toggle("primary", !magnified);
  fill.classList.toggle("primary", magnified);
}
function attach(el, lookup) {
  const g = Engine.gesture(
    (c) => {
      if (session?.rights.mouse) send(c);
    },
    prefs,
    lookup,
    zoom,
    (right) => {
      if (!prefs.swipe && session.rights.mouse) {
        const button = right ? 4 : 3;
        send({ op: "button", button, down: true });
        send({ op: "button", button, down: false });
      } else navigate((tab + (right ? 1 : 3)) % 4);
    },
    haptic,
    () => !!lookup && immersive && zoomState?.k > 1,
  );
  const point = (e) =>
    Engine.local(
      el.getBoundingClientRect(),
      !!lookup && turned,
      e.clientX,
      e.clientY,
    );
  el.onpointerdown = (e) => {
    el.setPointerCapture(e.pointerId);
    const p = point(e);
    g.down(e.pointerId, p.x, p.y);
  };
  el.onpointermove = (e) => {
    const p = point(e);
    g.move(e.pointerId, p.x, p.y);
  };
  el.onpointerup = (e) => g.up(e.pointerId);
  el.onpointercancel = g.cancel;
  return g;
}
const direct = attach(stage, locate),
  pad = attach($("#pad"), null);
function cancel() {
  clearInterval(repeat);
  direct.cancel();
  pad.cancel();
  mods.clear();
  document
    .querySelectorAll(".held")
    .forEach((b) => b.classList.remove("active", "held"));
  send({ op: "release" });
}
window.addEventListener("blur", cancel);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) cancel();
});
function displays() {
  return session.screens
    .slice()
    .sort(
      (a, b) =>
        Number(b.id === prefs.priority) - Number(a.id === prefs.priority) ||
        Number(!!b.primary) - Number(!!a.primary),
    );
}
let resizeTimer,
  lastWatch = "",
  lastSize = "";
function place() {
  if (!session || stage.hidden || !stage.clientHeight || !stage.clientWidth)
    return;
  const all = displays();
  const w = stage.clientWidth,
    h = stage.clientHeight;
  const size = w + "x" + h;
  if (size !== lastSize) {
    zoomState = null;
    lastSize = size;
    direct.cancel();
  }
  const single = immersive && !!selected;
  stage.classList.toggle("single", single);
  $("#fit").hidden = $("#viewOptions").hidden = $("#panHint").hidden = !single;
  const positions = Engine.layout(
    selected ? all.filter((s) => s.id === selected) : all,
    w,
    h,
    prefs.layout,
  );
  all.forEach((s, i) => {
    const img = images.get(s.id);
    const visible = !selected || selected === s.id;
    img.style.opacity = visible && img.dataset.loaded ? 1 : 0;
    if (!visible) return;
    if (single) zoom(s.id, 1, 0, 0);
    else position(img, positions[selected ? 0 : i]);
  });
  for (const b of $("#choose").children)
    b.classList.toggle("primary", b.dataset.id === selected);
}
function scheduleWatch() {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(watch, 240);
}
function watch() {
  clearTimeout(resizeTimer);
  if (!session) return;
  place();
  const ids = stage.hidden
    ? []
    : selected
      ? [selected]
      : displays().map((m) => m.id);
  const width = Engine.clamp(
    Math.round(
      (immersive && selected
        ? images.get(selected).offsetWidth
        : stage.clientWidth) * devicePixelRatio,
    ),
    320,
    2560,
  );
  const signature = JSON.stringify([ids, ids.length ? width : 0]);
  if (lastWatch === signature) return;
  lastWatch = signature;
  send({ op: "watch", ids, width });
}
new ResizeObserver(() => {
  place();
  if (session && !stage.hidden) scheduleWatch();
}).observe(stage);
function navigate(i) {
  if (!session || $("nav").children[i]?.disabled) return;
  cancel();
  tab = i;
  zoomState = null;
  screenMode(tab === 0 && session.rights.view);
  prefs.mode = i;
  save();
  const r = session.rights;
  $("#online").classList.toggle("writing", tab === 2);
  $("#screens").hidden = tab === 3;
  $("#keys").hidden = tab !== 2 || !r.keyboard;
  $("#options").hidden = tab !== 3;
  $("#pad").hidden = tab !== 1;
  stage.hidden = tab === 3 || !r.view || (tab === 1 && !prefs.video);
  if (tab === 0 && !session.screens.length) notify("Capture indisponible");
  $("#choose").hidden = stage.hidden;
  $("#mouse").hidden = !r.mouse || tab === 2;
  $("#media").hidden = !r.media || tab === 3;
  if (tab === 1 && !stage.hidden) stage.style.flex = ".7";
  else stage.style.flex = "";
  document
    .querySelectorAll("nav button")
    .forEach((b, j) => b.classList.toggle("active", j === tab));
  if (tab === 3) preferences();
  watch();
  if (tab === 2 && r.keyboard) $("#typing").focus();
}
function choose(id) {
  cancel();
  selected = id;
  zoomState = null;
  menu(false);
  watch();
}
const codes = {
  Ctrl: 17,
  Shift: 16,
  Alt: 18,
  Win: 91,
  Esc: 27,
  Tab: 9,
  "↵": 13,
  "⌫": 8,
  Del: 46,
  Space: 32,
  "←": 37,
  "↑": 38,
  "→": 39,
  "↓": 40,
  Home: 36,
  End: 35,
  PgUp: 33,
  PgDn: 34,
};
for (let n = 1; n <= 12; n++) codes["F" + n] = 111 + n;
function key(key, down) {
  send({ op: "key", key, down });
}
function press(k) {
  key(k, true);
  key(k, false);
}
function chord(label) {
  const list = label
    .split("+")
    .map(
      (v) =>
        codes[v] || (/^[a-z0-9]$/i.test(v) ? v.toUpperCase().charCodeAt(0) : 0),
    );
  if (!list.every(Number.isInteger) || list.includes(0) || list.length > 5)
    return;
  cancel();
  list.forEach((v) => key(v, true));
  list.reverse().forEach((v) => key(v, false));
}
function favorites() {
  $("#favorites").replaceChildren();
  for (const text of prefs.shortcuts.split(",").slice(0, 24))
    button($("#favorites"), text.trim(), () => chord(text.trim()));
}
$("#keys form").onsubmit = (e) => {
  e.preventDefault();
  const field = $("#typing"),
    value = field.value;
  if (!value) press(13);
  else if (mods.size && /^[a-z0-9]$/i.test(value))
    press(value.toUpperCase().charCodeAt(0));
  else {
    cancel();
    for (const chunk of value.match(/[\s\S]{1,256}/gu))
      send({ op: "text", text: chunk });
  }
  field.value = "";
  field.focus();
};
$("#typing").maxLength = 2048;
$("#typing").placeholder = t("Saisir du texte");
$("#typing").onbeforeinput = (e) => {
  if (e.inputType === "deleteContentBackward" && !e.target.value) press(8);
};
function build() {
  for (const id of ["nav", "#mouse", "#choose", "#special", "#media"])
    $(id).replaceChildren();
  const r = session.rights;
  [
    ["Écrans", "layout-sidebar", r.view],
    ["Pavé tactile", "applications", r.mouse],
    ["Clavier", "text", r.keyboard],
    ["Paramètres", "sliders-3-vertical", true],
  ].forEach(([name, icon, allowed], i) => {
    const b = button($("nav"), name, () => navigate(i), icon);
    b.className = "tab";
    b.disabled = !allowed;
  });
  if ($("nav").children[prefs.mode]?.disabled)
    prefs.mode = [r.view, r.mouse, r.keyboard, true].indexOf(true);
  button($("#choose"), "Tous", () => choose("")).dataset.id = "";
  for (const [i, m] of session.screens.entries()) {
    const img = document.createElement("img");
    img.draggable = false;
    img.alt = "";
    stage.append(img);
    images.set(m.id, img);
    button($("#choose"), t("Écran") + " " + (i + 1), () =>
      choose(m.id),
    ).dataset.id = m.id;
  }
  for (const [i, name] of ["Gauche", "Droit", "Milieu", "‹", "›"].entries()) {
    const b = button($("#mouse"), name);
    b.onpointerdown = (e) => {
      b.setPointerCapture(e.pointerId);
      send({ op: "button", button: i, down: true });
      haptic();
    };
    b.onlostpointercapture = () =>
      send({ op: "button", button: i, down: false });
  }
  for (const [name, code] of Object.entries(codes)) {
    const b = button($("#special"), name);
    b.onpointerdown = (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      if ([16, 17, 18, 91].includes(code)) {
        const down = !mods.has(code);
        if (down) mods.add(code);
        else mods.delete(code);
        key(code, down);
        b.classList.toggle("held", down);
        b.classList.toggle("active", down);
      } else {
        press(code);
        clearInterval(repeat);
        repeat = setInterval(() => press(code), 145);
      }
    };
    b.onlostpointercapture = () => clearInterval(repeat);
  }
  favorites();
  for (const [name, key, icon] of [
    ["⏮", 177, "arrow"],
    ["⏯", 179, "media-play"],
    ["⏭", 176, "arrow"],
    ["−", 174, "minus"],
    ["+", 175, "plus"],
    ["🔇", 173, "volume-up"],
  ]) {
    const b = button($("#media"), "", () => send({ op: "media", key }), icon);
    b.setAttribute("aria-label", name);
  }
  const vol = document.createElement("input");
  vol.type = "range";
  vol.setAttribute("aria-label", t("Volume"));
  vol.oninput = () => send({ op: "volume", level: +vol.value });
  $("#media").append(vol);
}
function preferences() {
  const target = $("#prefs");
  target.replaceChildren();
  function setting(key, label, limits, options) {
    const l = document.createElement("label"),
      span = document.createElement("span");
    const input = document.createElement(options ? "select" : "input");
    l.className = "field";
    span.textContent = t(label);
    if (options) {
      for (const [value, name] of Object.entries(options))
        input.add(new Option(t(name), value));
      input.value = prefs[key];
    } else if (limits) {
      input.type = "range";
      [input.min, input.max, input.step] = limits;
      input.value = prefs[key];
      span.textContent += " · " + input.value;
    } else if (key === "shortcuts") {
      input.value = prefs[key];
      input.maxLength = 280;
    } else {
      l.className = "check";
      input.type = "checkbox";
      input.checked = prefs[key];
    }
    input.oninput = () => {
      prefs[key] =
        input.type === "checkbox"
          ? input.checked
          : typeof prefs[key] === "number"
            ? +input.value
            : input.value;
      if (limits) span.textContent = t(label) + " · " + input.value;
      if (key === "priority") selected = displays()[0]?.id || "";
      if (key === "shortcuts") favorites();
      if (key === "awake") post("awake", { on: input.checked });
      save();
    };
    l.append(span, input);
    target.append(l);
  }
  setting("speed", "Sensibilité", [0.2, 4, 0.1]);
  setting("accel", "Accélération", [0, 2, 0.1]);
  setting("precise", "Mode précision");
  setting("scroll", "Défilement", [0.5, 8, 0.5]);
  setting("invert", "Inverser le défilement");
  setting("inertia", "Inertie");
  setting("hold", "Appui prolongé (ms)", [200, 1000, 20]);
  const buttons = ["Gauche", "Droit", "Milieu"];
  setting("two", "Deux doigts", null, buttons);
  setting("three", "Trois doigts", null, buttons);
  setting("swipe", "Balayage à trois doigts", null, ["Navigation", "Onglets"]);
  setting("layout", "Disposition", null, {
    auto: "Automatique",
    stack: "Pile",
    grid: "Grille",
  });
  setting("priority", "Écran prioritaire", null, {
    "": "Principal",
    ...Object.fromEntries(
      session.screens.map((m, i) => [m.id, t("Écran") + " " + (i + 1)]),
    ),
  });
  setting("video", "Vidéo sur le pavé tactile");
  setting("shortcuts", "Raccourcis favoris");
  setting("awake", "Garder l’écran allumé");
  setting("reconnect", "Reconnexion automatique");
  setting("haptic", "Vibrations");
}
document.documentElement.classList.toggle(
  "light",
  matchMedia("(prefers-color-scheme:light)").matches,
);
post("discover");
post("load");
