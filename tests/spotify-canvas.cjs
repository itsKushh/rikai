// Exercise the optional extension without a Spotify account or a network connection.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const script = fs.readFileSync(
  path.join(__dirname, "../ai-worker/music_assets/rikai-canvas.js"), "utf8",
);
const uri = "spotify:track:" + "a".repeat(22);
const url = "https://canvaz.scdn.co/upload/artist/a/video/a.cnvs.mp4";

function setup(status, resolve) {
  let timer, changed;
  const posts = [];
  const player = {
    data: { item: { uri } },
    addEventListener(event, callback) {
      assert.equal(event, "songchange");
      changed = callback;
    },
  };
  vm.runInNewContext(script, {
    Spicetify: {
      Player: player,
      GraphQL: { Definitions: { canvas: "canvas" }, Request: resolve },
    },
    setTimeout(callback) { timer = callback; },
    clearTimeout() { timer = null; },
    AbortSignal,
    async fetch(endpoint, options) {
      assert.equal(endpoint, "http://127.0.0.1:43821/api/canvas");
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers["X-Rikai-Canvas"], "__CANVAS_KEY__");
      posts.push(JSON.parse(options.body));
      return { status, ok: true };
    },
  });
  return { posts, player, changed, run: () => timer() };
}

test("only submit the Canvas requested for the active Spotify track", async () => {
  const client = setup(202, async (query, { trackUri }) => {
    assert.equal(query, "canvas");
    assert.equal(trackUri, uri);
    return { data: { trackUnion: { uri, canvas: { url } } } };
  });
  await client.run();
  assert.deepEqual(client.posts, [{ uri }, { uri, url }]);
});

test("do not request Canvas if Rikai declines or playback is a podcast", async () => {
  let queries = 0;
  const client = setup(204, async () => queries++);
  await client.run();
  client.player.data.item.uri = uri.replace("track", "episode");
  client.changed();
  await client.run();
  assert.equal(queries, 0);
  assert.deepEqual(client.posts, [{ uri }]);
});

test("discard a late reply after a skip", async () => {
  const client = setup(202, async () => {
    client.player.data.item.uri = "spotify:track:" + "b".repeat(22);
    client.changed();
    return { data: { trackUnion: { uri, canvas: { url } } } };
  });
  await client.run();
  assert.deepEqual(client.posts, [{ uri }]);
});
