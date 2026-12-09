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

// A spoken sentence is a transaction. Invalid changes must leave the previous
// registered teams, prizes and completed matches intact.
const Voice = require("../assets/tournament/voice.js");
const source = T.fresh("Exemple", true);
const edit = (t, patch) => Voice.apply(t, patch, T, "Équipe").item;
let named = edit(source, {
  create: "Coupe Lune",
  settings: { game: "Rocket League", size: 2, count: 2 },
});
assert.notEqual(named.id, source.id);
assert.deepEqual(
  [named.size, named.count, named.game],
  [2, 2, "Rocket League"],
);
named = edit(named, {
  settings: { size: 3, game: "Valorant", format: "double", reset: true, bo: 1 },
});
assert.equal(named.minutes, T.games.Valorant);
named = edit(named, {
  settings: { prize: 500, currency: "EUR" },
  awards: [
    { kind: "Argent", target: "p1", amount: 70 },
    { kind: "Argent", target: "p2", amount: 30 },
    { kind: "Physique", target: "p1", label: "Trophée" },
    { kind: "Numérique", target: "t1", label: "Abonnement" },
  ],
});
assert.equal(T.prizeError(named), "");
named = edit(named, {
  days: [
    { number: 1, date: "2027-01-15", from: "12:00", to: "18:00" },
    { date: "2027-01-16", from: "10:00", to: "14:00" },
  ],
  breaks: [
    { label: "Introduction", after: 0, minutes: 10 },
    { label: "Pause technique", after: 2, minutes: 5 },
  ],
});
named = edit(named, { breaks: [{ number: 2, minutes: 7 }] });
assert.equal(named.breaks[1].minutes, 7);
assert.equal(named.days.length, 2);
assert.throws(() => edit(named, { breaks: [{ number: 3, remove: true }] }));
assert.throws(() => edit(named, { settings: { bo: 2, prize: 999 } }));
assert.equal(named.prize, 500);
named = edit(named, {
  teams: [
    { number: 1, name: "A", players: ["A1", "A2", "A3"], confirmed: true },
    { number: 2, name: "B", players: ["B1", "B2", "B3"], confirmed: true },
  ],
});
named = edit(named, {
  members: [{ team: 1, number: 2, name: "Alix" }],
  matches: [{ id: "GF", bo: 3 }],
});
assert.deepEqual(named.teams[0].players, ["A1", "Alix", "A3"]);
named = edit(named, { start: true });
assert.throws(() => edit(named, { settings: { size: 2 } }));
named = edit(named, {
  matches: [
    { id: "U1-1", score: [1, 0] },
    { id: "GF", score: [0, 2] },
    { id: "RESET", score: [1, 0] },
  ],
});
assert.ok(T.evaluate(named).finished);
assert.throws(() => edit(named, { matches: [{ id: "U1-1", score: [0, 1] }] }));
const battle = edit(source, {
  create: "BR",
  settings: {
    format: "battle",
    count: 2,
    size: 1,
    heats: 2,
    battleMode: "points",
    killValue: 3,
  },
  teams: [
    { number: 1, players: ["A"], confirmed: true },
    { number: 2, players: ["B"], confirmed: true },
  ],
  start: true,
});
const heat = T.evaluate(battle).rows[0].id;
assert.deepEqual(
  edit(battle, {
    matches: [
      {
        id: heat,
        lobby: [
          [1, 2],
          [2, 1],
        ],
      },
    ],
  }).lobbies[heat],
  [
    [1, 2],
    [2, 1],
  ],
);
assert.equal(source.name, "Exemple");
console.log(
  "Transactional voice setup, payouts, schedule, rosters and scores verified.",
);
const paid = edit(source, {
  awards: [{ kind: "Physique", label: "Coupe", target: "p1" }],
  settings: { prize: 100 },
});
const shares = [
  { target: "p1", amount: 50 },
  { target: "p2", amount: 30 },
  { target: "p3", amount: 20 },
];
const split = edit(paid, { cashSplit: shares });
assert.equal(T.prizeError(split), "");
assert.deepEqual(
  split.awards.filter((a) => a.kind === "Argent").map((a) => a.amount),
  [50, 30, 20],
);
assert.ok(split.awards.some((a) => a.label === "Coupe"));
assert.throws(() => edit(paid, { cashSplit: [{ target: "p5", amount: 33 }] }));
const single = edit(source, {
  settings: { format: "single", bo: 1 },
  series: [
    { stage: "semi", bo: 5 },
    { stage: "final", bo: 7 },
    { stage: "quarter", teams: ["Atlas", "Éclipse"], bo: 3 },
  ],
});
assert.deepEqual(single.overrides, {
  "U2-1": 5,
  "U2-2": 5,
  "U3-1": 7,
  "U1-1": 3,
});
const timed = edit(single, {
  breaks: [
    {
      date: single.days[0].date,
      at: "15:00",
      minutes: 20,
      label: "Pause",
      after: 0,
    },
  ],
});
for (const maximum of [true, false]) {
  const plan = T.schedule(timed, T.evaluate(timed), maximum);
  assert.ok(plan.blocks.some((b) => b.label === "Pause" && b.start === 900));
  assert.ok(
    plan.blocks
      .filter((b) => b.match && b.date === single.days[0].date)
      .every((b) => b.end <= 900 || b.start >= 920),
  );
}
assert.throws(() =>
  edit(timed, {
    breaks: [
      {
        date: single.days[0].date,
        at: "15:10",
        minutes: 10,
        label: "Collision",
        after: 0,
      },
    ],
  }),
);

{
  let event = edit(T.fresh("Dictée"), {
    settings: { count: 16, format: "single" },
  });
  for (const [stage, bo, id, count] of [
    ["quarter", 5, "U2-1", 4],
    ["eighth", 1, "U1-1", 8],
    ["final", 7, "U4-1", 1],
    ["semi", 3, "U3-1", 2],
  ]) {
    const next = Voice.apply(event, { series: [{ stage, bo }] }, T, "Équipe");
    assert.equal(next.tab, "Tableau");
    assert.equal(next.matchId, id);
    event = next.item;
    assert.equal(
      Object.keys(event.overrides).filter(
        (k) =>
          k.split("-")[0] === id.split("-")[0] && event.overrides[k] === bo,
      ).length,
      count,
    );
  }
  const short = edit(T.fresh("Huit équipes"), {
    settings: { count: 8, format: "single" },
  });
  assert.throws(
    () => edit(short, { series: [{ stage: "eighth", bo: 1 }] }),
    /huitièmes/,
  );
  assert.equal(
    Voice.apply(short, { series: [{ stage: "semi", bo: 3 }] }, T, "Équipe")
      .matchId,
    "U2-1",
  );
  const long = edit(T.fresh("Championnat"), {
    settings: { count: 24, format: "league" },
  });
  assert.equal(Voice.context(long, T).matches.length, 100);
  const match = Voice.apply(
    long,
    { matches: [{ number: 115, bo: 7 }] },
    T,
    "Équipe",
  );
  const plan = T.schedule(match.item, T.evaluate(match.item)).blocks.filter(
    (b) => b.match,
  );
  assert.equal(plan[114].match, match.matchId);
  assert.equal(plan[114].number, 115);
  let two = make(2, "single");
  two.bo = 7;
  two.scores = { "U1-1": [4, 2] };
  two.breaks = [{ label: "Bilan", minutes: 5, after: 1 }];
  const blocks = T.schedule(two, T.evaluate(two)).blocks;
  assert.deepEqual(
    blocks.map((b) => b.number),
    [1, undefined],
  );
  assert.equal(blocks[0].minutes, 6 * two.minutes);
  event = edit(event, {
    days: [{ number: 1, date: "2027-01-21", from: "12:00", to: "17:00" }],
    breaks: [
      {
        label: "Pause technique",
        minutes: 10,
        date: "2027-01-21",
        at: "13:00",
        after: 0,
      },
    ],
  });
  event = edit(event, { days: [{ number: 1, date: "2027-01-22" }] });
  assert.equal(event.breaks[0].date, event.days[0].date);
  event = edit(event, { breaks: [{ number: 1, after: 5, date: "", at: "" }] });
  assert.equal(event.breaks[0].after, 5);
  assert.deepEqual(
    edit(event, { breaks: [{ number: 1, remove: true }] }).breaks,
    [],
  );
  assert.throws(
    () => edit(event, { days: [{ number: 1, remove: true }] }),
    /journée/,
  );
  event = edit(event, { addTeam: { name: "Étoiles" } });
  assert.equal(event.teams.at(-1).name, "Étoiles");
  event = edit(event, {
    awards: [{ target: "t16", kind: "Physique", label: "Gants" }],
  });
  event = edit(event, { removeTeam: 1 });
  assert.equal(event.awards[0].target, "t15");
}
