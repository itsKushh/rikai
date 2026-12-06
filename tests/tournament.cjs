const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const T = new Function(
  fs.readFileSync(
    path.join(__dirname, "../assets/tournament/engine.js"),
    "utf8",
  ) + ";return Tournament",
)();
let trials = 0,
  steps = 0;
function make(n, fmt) {
  const t = T.fresh("Essai");
  Object.assign(t, { count: n, size: 1, format: fmt });
  T.resize(t);
  t.teams.forEach((v, i) => {
    v.players = ["P" + i];
    v.confirmed = true;
  });
  t.started = new Date().toISOString();
  return t;
}
for (const fmt of Object.keys(T.formats)) {
  for (const n of [
    2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 16, 19, 24, 31, 32, 33, 48, 63, 64,
  ]) {
    for (const z of [0, 1]) {
      const t = make(n, fmt);
      t.battleMode = z ? "points" : "placement";
      t.groups = Math.min(z ? 3 : 2, Math.floor(n / 2));
      t.qualifiers = t.groups === 1 ? 2 : 1 + (z ? 1 : 0);
      T.resize(t);
      t.reset = true;
      t.overrides = {};
      const graph = T.evaluate(t);
      const max = T.schedule(t, graph),
        min = T.schedule(t, graph, false);
      assert(max.total >= min.total);
      for (const g of graph.rows) {
        let r =
          fmt === "league" || g.lane.startsWith("Poule ")
            ? g
            : T.evaluate(t).resolved.get(g.id);
        if (r.skip) continue;
        assert(r.available, `${fmt} ${n} ${r.id}`);
        if (r.lobby) t.lobbies[r.id] = t.teams.map((_, i) => [n - i, i % 7]);
        else {
          assert.notEqual(r.a, r.b);
          t.scores[r.id] = (r.id === "GF" ? z : r.round % 2)
            ? [0, r.need]
            : [r.need, 0];
        }
        steps++;
      }
      const end = T.evaluate(t);
      assert(end.finished);
      assert.equal(new Set(end.ranks.map((x) => x.i)).size, n, fmt + " " + n);
      assert.equal(end.ranks[0].rank, 1);
      T.check(t);
      if (fmt === "double") {
        assert.equal(end.rows.length, 2 * n - 1);
        assert.equal(end.rows.at(-1).skip, !z);
      }
      trials++;
    }
  }
}
const t = make(2, "double");
t.overrides["U1-1"] = 13;
t.days = [
  { date: "2027-01-03", from: "09:00", to: "10:40" },
  { date: "2027-01-04", from: "10:00", to: "16:00" },
];
t.breaks = [{ label: "Intro", minutes: 10, after: 0 }];
let p = T.schedule(t, T.evaluate(t));
assert.equal(p.blocks[1].date, "2027-01-04");
assert(!p.overflow);
assert.throws(() => T.check({ ...t, scores: { GF: [1, 1] } }));
console.log({ trials, steps });
