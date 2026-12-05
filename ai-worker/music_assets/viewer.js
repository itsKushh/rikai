async function followFrames(endpoint, headers, update, offline) {
  let revision = -1;
  for (;;) {
    try {
      const response = await fetch(endpoint + "?after=" + revision, {
        headers,
        cache: "no-store",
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
  let sequence;
  followFrames(
    location.pathname + "/state",
    {},
    (frame, first) => {
      const event = !first && sequence !== frame.sequence ? frame.event : "";
      sequence = frame.sequence;
      widgetView(root, frame);
      if (
        event ||
        !root.getAnimations().some((a) => a.id === "rikai-widget-motion")
      )
        animateWidget(
          root,
          event,
          frame.cfg[{ in: "enter", out: "exit", change: "change" }[event]],
          frame.cfg.duration,
          frame.visible,
        );
    },
    () => {
      root.style.opacity = 0;
    },
  );
}
