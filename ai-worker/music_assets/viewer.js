async function followFrames(endpoint, headers, update, offline) {
  let revision = -1;
  for (;;) {
    try {
      const response = await fetch(endpoint + "?after=" + revision, {
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(16000),
      });
      if (response.status === 204) continue;
      if (!response.ok) throw Error();
      const frame = await response.json();
      if (frame.build && frame.build !== document.documentElement.dataset.build) {
        location.reload();
        return;
      }
      if (frame.rev !== revision) update(frame, revision < 0);
      revision = frame.rev;
    } catch {
      revision = -1;
      offline();
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}
if (document.body.classList.contains("obs")) {
  const root = document.querySelector(".music-widget");
  let sequence, latest;
  followFrames(
    location.pathname + "/state",
    {},
    (frame, first) => {
      const event = first ? (frame.visible ? "in" : "") : sequence !== frame.sequence ? frame.event : "";
      sequence = frame.sequence;
      latest = frame;
      widgetView(root, frame, event);
    },
    () => {
      if (latest) widgetView(root, { ...latest, track: {}, play: "unknown", visible: false });
      latest = null;
      const view = widgetInstances.get(root);
      if (view) stopWidgetMotion(view);
      root.style.opacity = 0;
    },
  );
  window.addEventListener("obsSourceVisibleChanged", (event) => {
    if (event.detail?.visible && latest?.visible) widgetView(root, latest, "in");
  });
}
