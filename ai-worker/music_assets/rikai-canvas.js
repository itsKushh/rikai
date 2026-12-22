// Optional Spicetify extension. Rikai personalizes this file on the user's PC.
// The local key can only submit a Spotify Canvas for the current track.
(function startRikai() {
  const api = globalThis.Spicetify;
  if (!api?.Player?.addEventListener || !api?.GraphQL?.Request) {
    setTimeout(startRikai, 1500);
    return;
  }
  const current = () => api.Player.data?.item?.uri;
  const submit = (uri, url) => fetch("http://127.0.0.1:43821/api/canvas", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Rikai-Canvas": "__CANVAS_KEY__" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal: AbortSignal.timeout(4000),
    body: JSON.stringify({ uri, url }),
  });

  let timer, generation = 0;
  async function check(version) {
    const uri = current();
    let delay = 4000;
    try {
      if (!/^spotify:track:[A-Za-z0-9]{22}$/.test(uri)) return;
      // Only ask Spotify when the local widget is active and needs this track.
      const request = await submit(uri);
      if (request.status !== 202 || current() !== uri || version !== generation) return;
      const query = api.GraphQL.Definitions?.canvas;
      if (!query) { delay = 60000; return; }
      const result = await api.GraphQL.Request(query, { trackUri: uri });
      if (version !== generation || current() !== uri) return;
      const track = result?.data?.trackUnion;
      if (track?.uri && track.uri !== uri) return;
      const url = track?.canvas?.url;
      if (typeof url === "string" && url.startsWith("https://canvaz.scdn.co/upload/")) {
        if (!(await submit(uri, url)).ok) delay = 60000;
      } else {
        delay = 60000;
      }
    } catch {
      // Rikai may be closed. Never log playback data or the pairing key.
      delay = 10000;
    } finally {
      if (version === generation) timer = setTimeout(() => check(version), delay);
    }
  }
  function changed() {
    clearTimeout(timer);
    const version = ++generation;
    timer = setTimeout(() => check(version), 500);
  }
  api.Player.addEventListener("songchange", changed);
  changed();
})();
