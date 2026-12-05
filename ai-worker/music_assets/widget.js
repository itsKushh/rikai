const widgetEase = "cubic-bezier(.2,.76,.25,1)";
const widgetMotions = ["Fondu", "Glissement", "Échelle", "Aucune"];
function widgetArt(value) {
  if (typeof value !== "string") return "";
  if (/^\/asset\/cover[0-2]\.jpg$/.test(value)) return value;
  if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value))
    return value;
  try {
    const u = new URL(value);
    return u.protocol === "https:" &&
      [
        "i.scdn.co",
        "image-cdn-ak.spotifycdn.com",
        "image-cdn-fa.spotifycdn.com",
      ].includes(u.hostname)
      ? u.href
      : "";
  } catch {
    return "";
  }
}
function widgetLink(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && u.hostname === "open.spotify.com"
      ? u.href
      : "";
  } catch {
    return "";
  }
}
function widgetView(root, model) {
  const { track: t, cfg: c } = model,
    cover = root.querySelector(".mw-cover"),
    art = widgetArt(t.art),
    url = widgetLink(t.url);
  if (!cover)
    root.innerHTML =
      '<div class="mw-cover"><img alt=""><span aria-hidden="true">♫</span></div><div class="mw-info"><div class="mw-image"></div><div class="mw-copy"><strong></strong><span></span><a class="mw-credit" target="_blank" rel="noopener noreferrer">Spotify ↗</a></div></div>';
  root.dataset.tone = c.tone;
  root.dataset.glow = String(!!c.glow);
  const safeHex = (v) => (/^#[a-f0-9]{6}$/i.test(v) ? v : "#777789");
  root.style.setProperty("--mw-tint", safeHex(c.dynamic ? t.tint : c.color));
  const safeFont = String(c.font || "Inter")
    .replace(/["\\;\n\r]/g, "")
    .slice(0, 100);
  root.style.setProperty("--mw-font", '"' + safeFont + '"');
  root.style.setProperty(
    "--mw-gap",
    Math.min(16, Math.max(0, Number(c.gap) || 0)) + "px",
  );
  root.style.setProperty(
    "--mw-size",
    Math.min(28, Math.max(14, Number(c.size) || 21)) + "px",
  );
  root.style.setProperty(
    "--mw-artist-size",
    Math.min(18, Math.max(10, Number(c.artistSize) || 14)) + "px",
  );
  const img = root.querySelector("img");
  if (art) {
    if (img.getAttribute("src") !== art) img.src = art;
  } else img.removeAttribute("src");
  img.hidden = !art;
  root.querySelector(".mw-cover span").hidden = !!art;
  root.querySelector(".mw-cover").dataset.spotify = String(
    !!t.spotify || !!url,
  );
  root.dataset.blur = String(!!c.blur && !!art && !t.spotify && !url);
  root.querySelector(".mw-image").style.backgroundImage =
    art && !t.spotify && !url ? 'url("' + art + '")' : "none";
  root.querySelector("strong").textContent = t.title;
  root.querySelector(".mw-copy span").textContent = t.artist;
  const credit = root.querySelector(".mw-credit");
  credit.hidden = !url;
  if (url) credit.href = url;
  else credit.removeAttribute("href");
}
function animateWidget(root, type, style, ms, visible) {
  for (const animation of root.getAnimations()) {
    if (animation.id === "rikai-widget-motion") animation.cancel();
  }
  root.style.opacity = visible ? "1" : "0";
  if (
    !type ||
    style === "Aucune" ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;
  const off = { opacity: 0 },
    on = { opacity: 1, transform: "none" };
  if (style === "Glissement")
    off.transform = "translateX(" + (type === "out" ? "15" : "-15") + "px)";
  if (style === "Échelle") off.transform = "scale(.95)";
  const frames = type === "out" ? [on, off] : [off, on];
  root.animate(frames, {
    id: "rikai-widget-motion",
    duration: Math.min(1000, Math.max(100, ms)),
    easing: widgetEase,
  });
}
