const Tournament = (() => {
  const games = {
    "Rocket League": 7,
    Valorant: 48,
    "Apex Legends": 22,
    "League of Legends": 35,
    "Counter-Strike 2": 40,
    "Overwatch 2": 18,
    Fortnite: 23,
    Personnalisé: 15,
  };
  const formats = {
    single: "Élimination simple",
    double: "Double élimination",
    groups: "Poules puis playoffs",
    league: "Championnat",
    battle: "Battle Royale",
  };
  const uid = () =>
    globalThis.crypto?.randomUUID?.() ||
    "t" + Date.now().toString(36) + Math.random().toString(36).slice(2);
  const localDate = (d) =>
    [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0"),
    ].join("-");
  const limits = (n, a, b) => Number.isInteger(n) && n >= a && n <= b;
  const groupLabel = (i) =>
    i < 26
      ? String.fromCharCode(65 + i)
      : "A" + String.fromCharCode(65 + i - 26);
  const validBO = (n) => limits(n, 1, 999) && n % 2 === 1;
  const validDate = (s) =>
    typeof s === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    localDate(new Date(s + "T12:00:00")) === s;
  const clockValue = (s) => +s.slice(0, 2) * 60 + +s.slice(3);
  const validClock = (s) =>
    typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  function fresh(
    name = "Nouveau tournoi",
    sample = false,
    teamLabel = "Équipe",
  ) {
    const future = new Date();
    future.setDate(future.getDate() + 1);
    const t = {
      id: uid(),
      name,
      game: "Rocket League",
      discipline: "",
      format: sample ? "double" : "single",
      size: 3,
      count: 8,
      bo: 3,
      minutes: 7,
      reset: true,
      groups: 2,
      qualifiers: 2,
      battleMode: "placement",
      heats: 3,
      killValue: 1,
      teams: [],
      days: [{ date: localDate(future), from: "14:00", to: "22:00" }],
      breaks: [],
      prize: 0,
      currency: "EUR",
      awards: [],
      overrides: {},
      scores: {},
      lobbies: {},
      started: null,
    };
    resize(t, teamLabel);
    if (sample) {
      const names = [
        "Atlas",
        "Sillage",
        "Aster",
        "Tempo",
        "Orbite",
        "Mistral",
        "Nova",
        "Éclipse",
      ];
      const players = [
        "Alix",
        "Lou",
        "Sacha",
        "Liv",
        "Noa",
        "Mila",
        "Eden",
        "Nora",
        "Ari",
        "Sol",
        "Malo",
        "Lise",
        "Yuri",
        "Lina",
        "Ezra",
        "Marc",
        "Tao",
        "Maé",
        "Romane",
        "Iris",
        "Éli",
        "Léon",
        "Cléo",
        "Naël",
      ];
      t.teams.forEach((v, i) => {
        v.name = names[i];
        v.players = players.slice(i * 3, i * 3 + 3);
        v.confirmed = true;
      });
      t.breaks = [{ label: "Introduction", minutes: 15, after: 0 }];
      t.prize = 1000;
      t.awards = [
        { kind: "Argent", target: "p1", amount: 70, label: "" },
        { kind: "Argent", target: "p2", amount: 30, label: "" },
      ];
    }
    return t;
  }
  function resize(t, teamLabel = "Équipe") {
    t.teams = Array.from({ length: t.count }, (_, i) => {
      const old = t.teams[i] || {
        name: teamLabel + " " + (i + 1),
        players: [],
        confirmed: false,
      };
      if (old.players.length !== t.size) old.confirmed = false;
      old.players = Array.from(
        { length: t.size },
        (_, j) => old.players[j] || "",
      );
      return old;
    });
    t.groups = Math.min(t.groups, Math.floor(t.count / 2));
    t.qualifiers = Math.max(
      t.groups === 1 ? 2 : 1,
      Math.min(t.qualifiers, Math.floor(t.count / t.groups)),
    );
    t.awards = t.awards.filter(
      (a) =>
        +a.target.slice(1) <= (a.target[0] === "p" ? t.count : t.count - 1),
    );
  }
  const norm = (s) => s.trim().normalize("NFKC").toLocaleLowerCase();
  function issues(t, i) {
    const tm = t.teams[i],
      name = norm(tm.name),
      players = tm.players.map(norm);
    if (!name) return "Nom de l’équipe manquant";
    if (t.teams.some((v, j) => j !== i && norm(v.name) === name))
      return "Nom d’équipe déjà utilisé";
    if (players.some((p) => !p))
      return players.filter((p) => !p).length + " joueur(s) manquant(s)";
    if (new Set(players).size !== players.length)
      return "Joueur inscrit deux fois";
    if (
      t.teams.some(
        (v, j) => j !== i && v.players.some((p) => players.includes(norm(p))),
      )
    )
      return "Joueur inscrit dans une autre équipe";
    return "";
  }
  const ready = (t, i) => t.teams[i].confirmed && !issues(t, i);
  const team = (i) => ({ t: i });
  const advance = (m, win = true) => ({ m: m.id, win });
  function generation(t) {
    const matches = [],
      byId = new Map(),
      groups = [];
    const teams = t.teams.map((_, i) => team(i));
    function create(id, lane, round, a, b, extra = {}) {
      if (!a || !b) return { win: a || b || null, lose: null };
      const m = {
        id,
        lane,
        round,
        a,
        b,
        bo: t.overrides[id] || t.bo,
        ...extra,
      };
      matches.push(m);
      byId.set(id, m);
      return { win: advance(m), lose: advance(m, false) };
    }
    function league(list, lane, prefix) {
      const ring = [...list];
      if (ring.length % 2) ring.push(null);
      for (let r = 1; r < ring.length; r++) {
        for (let i = 0; i < ring.length / 2; i++)
          create(
            prefix + "-" + r + "-" + (i + 1),
            lane,
            r,
            ring[i],
            ring[ring.length - 1 - i],
          );
        ring.splice(1, 0, ring.pop());
      }
    }
    function bracket(list, dbl, lane) {
      let power = 2,
        seeds = [1, 2];
      while (power < list.length) {
        power *= 2;
        seeds = seeds.flatMap((s) => [s, power + 1 - s]);
      }
      let curr = seeds.map((s) => list[s - 1]),
        upper = [],
        r = 0;
      while (curr.length > 1) {
        const next = [],
          losers = [];
        r++;
        for (let i = 0; i < curr.length; i += 2) {
          const x = create(
            "U" + r + "-" + (i / 2 + 1),
            lane,
            r,
            curr[i],
            curr[i + 1],
          );
          next.push(x.win);
          losers.push(x.lose);
        }
        curr = next;
        upper.push(losers);
      }
      if (!dbl) return;
      let lower = upper[0],
        lr = 0;
      for (let u = 1; u < upper.length; u++) {
        const merged = [];
        lr++;
        for (let i = 0; i < lower.length; i += 2)
          merged.push(
            create(
              "L" + lr + "-" + (i / 2 + 1),
              "Lower bracket",
              lr,
              lower[i],
              lower[i + 1],
            ).win,
          );
        const incoming = [...upper[u]].reverse();
        lr++;
        lower = merged.map(
          (v, i) =>
            create(
              "L" + lr + "-" + (i + 1),
              "Lower bracket",
              lr,
              v,
              incoming[i],
            ).win,
        );
      }
      const grand = create("GF", "Grande finale", 1, curr[0], lower[0]);
      if (t.reset)
        create("RESET", "Grande finale", 2, grand.lose, grand.win, {
          conditional: true,
        });
    }
    if (t.format === "league") league(teams, "Championnat", "J");
    else if (t.format === "groups") {
      for (let i = 0; i < t.groups; i++) groups.push([]);
      teams.forEach((v, i) => groups[i % t.groups].push(v));
      groups.forEach((g, i) => league(g, "Poule " + groupLabel(i), "P" + i));
      const places = [];
      for (let p = 0; p < t.qualifiers; p++)
        for (let g = 0; g < t.groups; g++) places.push({ g, p });
      if (places.length > 1) bracket(places, false, "Playoffs");
    } else if (t.format === "battle") {
      for (let i = 0; i < (t.battleMode === "placement" ? 1 : t.heats); i++) {
        const m = {
          id: "BR" + (i + 1),
          lane: "Battle Royale",
          round: i + 1,
          lobby: true,
          bo: 1,
        };
        matches.push(m);
        byId.set(m.id, m);
      }
    } else
      bracket(
        teams,
        t.format === "double",
        t.format === "double" ? "Upper bracket" : "Tableau final",
      );
    return { matches, byId, groups };
  }
  function evaluate(t) {
    const graph = generation(t),
      resolved = new Map(),
      intake = new Map(),
      groupRanks = new Map();
    function standing(list, rows) {
      const stats = new Map(
        list.map((i) => [i, { i, w: 0, l: 0, diff: 0, points: 0 }]),
      );
      for (const row of rows)
        if (row.done) {
          const A = stats.get(row.a),
            B = stats.get(row.b);
          if (!A || !B) continue;
          stats.get(row.winner).w++;
          stats.get(row.loser).l++;
          A.points += row.score[0];
          B.points += row.score[1];
          A.diff += row.score[0] - row.score[1];
          B.diff += row.score[1] - row.score[0];
        }
      return [...stats.values()].sort(
        (a, b) =>
          b.w - a.w || b.diff - a.diff || b.points - a.points || a.i - b.i,
      );
    }
    function resolve(ref) {
      if (ref.t !== undefined) return ref.t;
      if (ref.g !== undefined) {
        if (!groupRanks.has(ref.g)) {
          const groupRows = intake.get("Poule " + groupLabel(ref.g)) || [];
          groupRanks.set(
            ref.g,
            groupRows.every((v) => v.done)
              ? standing(
                  graph.groups[ref.g].map((x) => x.t),
                  groupRows,
                )
              : [],
          );
        }
        return groupRanks.get(ref.g)[ref.p]?.i ?? null;
      }
      return resolved.get(ref.m)?.[ref.win ? "winner" : "loser"] ?? null;
    }
    const rows = graph.matches.map((m) => {
      let row;
      if (m.lobby) {
        row = {
          ...m,
          done: !!t.lobbies[m.id],
          available: m.round === 1 || !!t.lobbies["BR" + (m.round - 1)],
        };
      } else {
        const a = resolve(m.a),
          b = resolve(m.b),
          gf = resolved.get("GF");
        const skip = !!(m.conditional && gf?.done && gf.winner === gf.a);
        const score = t.scores[m.id] || [0, 0],
          need = Math.floor(m.bo / 2) + 1;
        const available = !skip && a !== null && b !== null;
        const done = available && Math.max(...score) === need;
        const first = score[0] > score[1];
        row = {
          ...m,
          refs: [m.a, m.b],
          a,
          b,
          score,
          need,
          skip,
          available,
          done,
          winner: done ? (first ? a : b) : null,
          loser: done ? (first ? b : a) : null,
        };
      }
      resolved.set(m.id, row);
      if (!intake.has(m.lane)) intake.set(m.lane, []);
      intake.get(m.lane).push(row);
      return row;
    });
    const finished = rows.length > 0 && rows.every((r) => r.done || r.skip);
    let ranks = [];
    if (t.format === "battle") {
      ranks = t.teams.map((_, i) => ({
        i,
        points: 0,
        kills: 0,
        best: Infinity,
        latest: Infinity,
      }));
      for (const m of rows)
        if (m.done)
          t.lobbies[m.id].forEach(([place, kills], i) => {
            const v = ranks[i];
            v.points +=
              t.count -
              place +
              1 +
              (t.battleMode === "points" ? kills * t.killValue : 0);
            v.kills += kills;
            v.best = Math.min(v.best, place);
            v.latest = place;
          });
      ranks.sort(
        (a, b) =>
          b.points - a.points ||
          b.kills - a.kills ||
          a.best - b.best ||
          a.latest - b.latest ||
          a.i - b.i,
      );
    } else if (t.format === "league")
      ranks = standing(
        t.teams.map((_, i) => i),
        rows,
      );
    else if (finished) {
      const last = rows.filter((r) => !r.skip).at(-1);
      const winner =
        last.winner ??
        (graph.groups.length
          ? standing(
              graph.groups[0].map((x) => x.t),
              rows,
            )[0]?.i
          : null);
      if (winner != null) ranks.push({ i: winner, rank: 1 });
      let index = 2,
        previous = "",
        rank = 1;
      for (const r of [...rows].reverse()) {
        if (
          !r.done ||
          r.loser == null ||
          ranks.some((x) => x.i === r.loser) ||
          r.lane.startsWith("Poule ")
        )
          continue;
        const k = r.lane + r.round;
        if (k !== previous) {
          rank = index;
          previous = k;
        }
        ranks.push({ i: r.loser, rank });
        index++;
      }
      if (graph.groups.length) {
        const pools = graph.groups.map((g, i) =>
          standing(
            g.map((v) => v.t),
            intake.get("Poule " + groupLabel(i)),
          ),
        );
        const remaining = pools
          .flatMap((g) =>
            g
              .slice(t.qualifiers)
              .map((v, j) => ({ ...v, place: j + t.qualifiers })),
          )
          .sort((a, b) => a.place - b.place || a.i - b.i);
        let lastPlace = -1;
        for (const v of remaining) {
          if (lastPlace !== v.place) {
            lastPlace = v.place;
            rank = ranks.length + 1;
          }
          ranks.push({ i: v.i, rank });
        }
      }
    }
    ranks.forEach((x, i) => (x.rank ??= i + 1));
    return {
      ...graph,
      rows,
      resolved,
      lanes: intake,
      ranks,
      finished,
      standing,
    };
  }
  function schedule(t, model, maximum = true) {
    const events = [];
    for (const [i, m] of model.rows.filter((m) => !m.skip).entries()) {
      if (!maximum && m.conditional && !model.resolved.get("GF")?.done)
        continue;
      const duration =
        (m.lobby
          ? 1
          : m.done
            ? m.score[0] + m.score[1]
            : maximum
              ? m.bo
              : Math.floor(m.bo / 2) + 1 + Math.min(...m.score)) * t.minutes;
      events.push({
        match: m.id,
        number: i + 1,
        label: m.id,
        minutes: duration,
        conditional: !!m.conditional,
      });
    }
    const blocks = [];
    for (let i = 0; i <= events.length; i++) {
      t.breaks.forEach((b) => {
        if (!b.at && Math.min(b.after, events.length) === i)
          blocks.push({ label: b.label, minutes: b.minutes });
      });
      if (events[i]) blocks.push(events[i]);
    }
    const fixed = t.breaks
      .filter((b) => b.at)
      .map((b) => ({
        label: b.label,
        minutes: b.minutes,
        date: b.date,
        start: clockValue(b.at),
        end: clockValue(b.at) + b.minutes,
      }));
    let day = 0,
      cursor = null;
    const total = [...blocks, ...fixed].reduce((n, b) => n + b.minutes, 0);
    for (const block of blocks) {
      while (day < t.days.length) {
        const d = t.days[day];
        cursor ??= clockValue(d.from);
        const reserved = fixed
          .filter((b) => b.date === d.date)
          .sort((a, b) => a.start - b.start);
        for (const slot of reserved)
          if (cursor < slot.end && cursor + block.minutes > slot.start)
            cursor = slot.end;
        if (cursor + block.minutes <= clockValue(d.to)) {
          Object.assign(block, {
            date: d.date,
            start: cursor,
            end: cursor + block.minutes,
          });
          cursor = block.end;
          break;
        }
        day++;
        cursor = null;
      }
    }
    blocks.push(...fixed);
    blocks.sort(
      (a, b) =>
        (a.date || "9999").localeCompare(b.date || "9999") ||
        (a.start ?? 0) - (b.start ?? 0),
    );
    return { blocks, total, overflow: blocks.filter((b) => !b.date).length };
  }
  function prizeError(t) {
    const rows = t.awards.filter((v) => v.kind === "Argent");
    if (t.prize > 0 || rows.length) {
      const sum = rows.reduce((n, r) => n + Math.round(r.amount * 100), 0);
      if (!t.prize) return "Indiquez le montant du cash prize.";
      if (sum !== 10000)
        return "Répartition du cash prize : " + sum / 100 + " % sur 100 %.";
    }
    if (t.awards.some((r) => r.kind !== "Argent" && !r.label.trim()))
      return "Nommez chaque lot physique ou numérique.";
    return "";
  }
  function check(t) {
    const err = (m) => {
      throw Error(m);
    };
    const text = (s, n) => typeof s === "string" && s.length <= n;
    if (
      !t ||
      !text(t.name, 100) ||
      !t.name.trim() ||
      !Object.hasOwn(formats, t.format) ||
      !Object.hasOwn(games, t.game)
    )
      err("Nom, jeu ou format invalide.");
    if (t.discipline !== undefined && !text(t.discipline, 80))
      err("Discipline invalide.");
    if (
      !limits(t.count, 2, 64) ||
      !limits(t.size, 1, 32) ||
      !validBO(t.bo) ||
      !limits(t.minutes, 1, 600) ||
      typeof t.reset !== "boolean" ||
      !limits(t.groups, 1, Math.floor(t.count / 2)) ||
      !limits(
        t.qualifiers,
        t.groups === 1 ? 2 : 1,
        Math.floor(t.count / t.groups),
      )
    )
      err("Configuration du tournoi invalide.");
    if (
      !["placement", "points"].includes(t.battleMode) ||
      !limits(t.heats, 1, 50) ||
      !limits(t.killValue, 0, 100)
    )
      err("Règles Battle Royale invalides.");
    if (
      !Array.isArray(t.teams) ||
      t.teams.length !== t.count ||
      t.teams.some(
        (r) =>
          !r ||
          !text(r.name, 80) ||
          typeof r.confirmed !== "boolean" ||
          !Array.isArray(r.players) ||
          r.players.length !== t.size ||
          r.players.some((p) => !text(p, 80)),
      )
    )
      err("Effectifs invalides.");
    if (
      !Array.isArray(t.days) ||
      !t.days.length ||
      t.days.length > 60 ||
      t.days.some(
        (d, i) =>
          !d ||
          !validDate(d.date) ||
          !validClock(d.from) ||
          !validClock(d.to) ||
          d.to <= d.from ||
          (i && t.days[i - 1].date >= d.date),
      )
    )
      err("Dates ou horaires invalides.");
    if (
      !Array.isArray(t.breaks) ||
      t.breaks.length > 100 ||
      t.breaks.some(
        (b) =>
          !b ||
          !text(b.label, 80) ||
          !b.label.trim() ||
          !limits(b.minutes, 1, 600) ||
          !limits(b.after, 0, 4096),
      )
    )
      err("Pauses invalides.");
    const booked = new Map();
    for (const pause of t.breaks) {
      if (!pause.at && !pause.date) continue;
      const d = t.days.find((d) => d.date === pause.date);
      if (!d || !validClock(pause.at))
        err("La pause doit être dans une journée du tournoi.");
      const start = clockValue(pause.at),
        end = start + pause.minutes;
      const slots = booked.get(d.date) || [];
      if (
        start < clockValue(d.from) ||
        end > clockValue(d.to) ||
        slots.some(([a, b]) => start < b && end > a)
      )
        err("Cette pause chevauche un autre créneau.");
      slots.push([start, end]);
      booked.set(d.date, slots);
    }
    if (
      !Number.isFinite(t.prize) ||
      t.prize < 0 ||
      t.prize > 1e9 ||
      !["EUR", "USD", "GBP", "CHF", "CAD"].includes(t.currency) ||
      !Array.isArray(t.awards) ||
      t.awards.length > 256 ||
      t.awards.some(
        (a) =>
          !a ||
          !["Argent", "Physique", "Numérique"].includes(a.kind) ||
          !text(a.label, 100) ||
          typeof a.target !== "string" ||
          !/^([pt])\d{1,2}$/.test(a.target) ||
          !limits(
            +a.target.slice(1),
            a.target[0] === "p" ? 1 : 0,
            t.count - (a.target[0] === "t" ? 1 : 0),
          ) ||
          !Number.isFinite(a.amount) ||
          a.amount < 0 ||
          a.amount > 100,
      )
    )
      err("Récompenses invalides.");
    if (
      ![t.overrides, t.scores, t.lobbies].every(
        (v) => v && Object.getPrototypeOf(v) === Object.prototype,
      )
    )
      err("Tableau invalide.");
    const graph = generation(t);
    if (
      Object.entries(t.overrides).some(
        ([k, v]) =>
          !graph.byId.has(k) || graph.byId.get(k).lobby || !validBO(v),
      )
    )
      err("BO de match invalide.");
    if (
      t.started !== null &&
      (!text(t.started, 32) || !Number.isFinite(Date.parse(t.started)))
    )
      err("Début du tournoi invalide.");
    for (const [k, s] of Object.entries(t.scores)) {
      const m = graph.byId.get(k);
      if (!m || m.lobby || !t.started || !Array.isArray(s) || s.length !== 2)
        err("Score invalide.");
      const need = Math.ceil(m.bo / 2);
      if (!s.every((x) => limits(x, 0, need)) || s.every((x) => x === need))
        err("Score incompatible avec le BO.");
    }
    for (const [k, s] of Object.entries(t.lobbies)) {
      if (
        !graph.byId.get(k)?.lobby ||
        !t.started ||
        !Array.isArray(s) ||
        s.length !== t.count ||
        s.some(
          (v) =>
            !Array.isArray(v) ||
            v.length !== 2 ||
            !limits(v[0], 1, t.count) ||
            !limits(v[1], 0, 999),
        ) ||
        new Set(s.map((v) => v[0])).size !== t.count
      )
        err("Classement de manche invalide.");
    }
    if (t.started && (t.teams.some((v, i) => !ready(t, i)) || prizeError(t)))
      err("Inscriptions ou récompenses non validées.");
    if (
      evaluate(t).rows.some(
        (r) =>
          !r.available &&
          (Object.hasOwn(t.scores, r.id) || Object.hasOwn(t.lobbies, r.id)),
      )
    )
      err("Résultat sans adversaires qualifiés.");
    return t;
  }
  return {
    games,
    formats,
    groupLabel,
    uid,
    localDate,
    validDate,
    clockValue,
    validClock,
    limits,
    validBO,
    fresh,
    resize,
    ready,
    issues,
    evaluate,
    schedule,
    prizeError,
    check,
  };
})();
