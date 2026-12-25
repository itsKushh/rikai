let viewerRequest;
async function followFrames(endpoint, headers, update, offline, active = () => true) {
  let revision = -1;
  for (;;) {
    if (!active()) {
      revision = -1;
      await new Promise((resolve) => window.addEventListener("music-resume", resolve, { once: true }));
      continue;
    }
    try {
      const controller = new AbortController();
      if (endpoint.startsWith("/obs/")) viewerRequest = controller;
      const timer = setTimeout(() => controller.abort(), 16000);
      const response = await fetch(endpoint + "?after=" + revision, {
        headers,
        cache: "no-store",
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      if (response.status === 204) continue;
      if (!response.ok) throw Error();
      const frame = await response.json();
      if (frame.build && frame.build !== document.documentElement.dataset.build) {
        location.reload();
        return;
      }
      if (controller.signal.aborted || !active()) {
        revision = -1;
        continue;
      }
      if (frame.rev !== revision) update(frame, revision < 0);
      revision = frame.rev;
    } catch {
      revision = -1;
      offline();
      if (viewerRequest?.signal.reason === "hidden") continue;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}
if (document.body.classList.contains("obs")) {
  const root = document.querySelector(".music-widget");
  let sequence,
    latest,
    obsVisible;
  // OBS renders off screen. Its source event takes precedence over CEF's
  // document visibility, which can remain hidden even in a live scene.
  const active = () => obsVisible ?? (!!window.obsstudio || !document.hidden);
  function suspend() {
    if (latest) widgetView(root, { ...latest, suspended: true, track: {}, play: "unknown", visible: false });
    latest = null;
    const view = widgetInstances.get(root);
    if (view) stopWidgetMotion(view);
    root.style.opacity = 0;
  }
  function visibility() {
    if (!active()) {
      viewerRequest?.abort("hidden");
      suspend();
    } else window.dispatchEvent(new Event("music-resume"));
  }
  followFrames(
    location.pathname.replace(/\/$/, "") + "/state",
    {},
    (frame, first) => {
      const event = first ? (frame.visible ? "in" : "") : sequence !== frame.sequence ? frame.event : "";
      sequence = frame.sequence;
      latest = frame;
      widgetView(root, frame, event);
    },
    suspend,
    active,
  );
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("obsSourceVisibleChanged", (event) => {
    const visible = typeof event.detail === "boolean" ? event.detail : event.detail?.visible;
    if (typeof visible !== "boolean") return;
    obsVisible = visible;
    visibility();
  });
}
