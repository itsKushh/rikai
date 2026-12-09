"use strict";

// Interpret a bounded edit on a copy. The same validator as JSON import checks
// the complete result before the editor replaces or persists the active event.
const TournamentVoice = (() => {
  const formatFields = [
    "name",
    "game",
    "discipline",
    "format",
    "size",
    "count",
    "bo",
    "minutes",
    "reset",
    "groups",
    "qualifiers",
    "battleMode",
    "heats",
    "killValue",
  ];
  const keys = (value, allowed) => {
    if (
      !value ||
      Array.isArray(value) ||
      typeof value !== "object" ||
      Object.keys(value).some((k) => !allowed.includes(k))
    )
      throw Error("Consigne non reconnue.");
  };
  function editRows(list, changes, fields, defaults, removable = true) {
    if (!Array.isArray(changes) || changes.length > 256)
      throw Error("Consigne non reconnue.");
    // Indices refer to the list as it was before this utterance.
    const removed = new Set();
    const originalLength = list.length;
    for (const change of changes) {
      keys(change, ["number", "remove", ...fields]);
      const { number, remove, ...values } = change;
      const i = number === undefined ? list.length : number - 1;
      if (
        (number !== undefined && !Number.isInteger(number)) ||
        i < 0 ||
        (number !== undefined && i >= originalLength) ||
        (!removable && i >= list.length)
      )
        throw Error("Élément introuvable.");
      if (remove === true) {
        if (!removable || i >= list.length || number === undefined)
          throw Error("Élément introuvable.");
        removed.add(i);
      } else {
        list[i] = { ...(list[i] ?? defaults), ...values };
      }
    }
    return list.filter((_, i) => !removed.has(i));
  }
  function context(t, engine) {
    const m = engine.evaluate(t);
    const matches = m.rows.filter((row) => !row.skip);
    return {
      today: engine.localDate(new Date()),
      name: t.name,
      started: !!t.started,
      settings: Object.fromEntries(
        [...formatFields, "prize", "currency"].map((k) => [k, t[k]]),
      ),
      teams: t.teams.map((x) => x.name),
      rosters: t.teams.flatMap((team, i) =>
        team.players.some(Boolean)
          ? [{ team: i + 1, players: team.players, confirmed: team.confirmed }]
          : [],
      ),
      days: t.days,
      breaks: t.breaks,
      awards: t.awards,
      matchCount: matches.length,
      matches: matches.slice(0, 100).map((row, i) => ({
        number: i + 1,
        id: row.id,
        lane: row.lane,
        round: row.round,
        bo: row.bo,
        teams: [row.a, row.b].map((n) =>
          typeof n === "number" ? n + 1 : null,
        ),
      })),
      finals: m.rows.slice(-6).map((row) => row.id),
    };
  }
  function apply(current, command, engine, teamLabel) {
    keys(command, [
      "create",
      "cashSplit",
      "series",
      "settings",
      "teams",
      "members",
      "addTeam",
      "removeTeam",
      "days",
      "breaks",
      "awards",
      "matches",
      "start",
    ]);
    if (!Object.keys(command).length) throw Error("Consigne non reconnue.");
    const fresh = typeof command.create === "string" && command.create.trim();
    if ("create" in command && !fresh) throw Error("Indiquez un nom.");
    const t = fresh
      ? engine.fresh(fresh, false, teamLabel)
      : structuredClone(current);
    const settings = command.settings ?? {};
    keys(settings, [...formatFields, "prize", "currency"]);
    if (
      t.started &&
      (Object.keys(settings).some((k) => k !== "name" && k !== "discipline") ||
        command.teams ||
        command.members ||
        command.addTeam ||
        command.removeTeam ||
        command.awards ||
        command.cashSplit ||
        command.series)
    )
      throw Error("Le tournoi a déjà commencé.");
    let tab = "Format",
      matchId = null;
    if ("game" in settings && settings.game !== t.game)
      t.minutes = engine.games[settings.game];
    if (
      ["size", "count", "groups", "qualifiers", "format"].some(
        (k) => k in settings && settings[k] !== t[k],
      )
    )
      t.overrides = {};
    Object.assign(t, settings);
    // Check bounds before resizing or generating a bracket.
    if (
      !Number.isInteger(t.size) ||
      t.size < 1 ||
      t.size > 32 ||
      !Number.isInteger(t.count) ||
      t.count < 2 ||
      t.count > 64
    )
      throw Error("Configuration du tournoi invalide.");
    engine.resize(t, teamLabel);
    if (!t.reset) delete t.overrides.RESET;
    if ("addTeam" in command || "removeTeam" in command) {
      if (
        "count" in settings ||
        ("addTeam" in command && "removeTeam" in command)
      )
        throw Error("Configuration du tournoi invalide.");
      if ("addTeam" in command) {
        const team = command.addTeam;
        keys(team, ["name", "players"]);
        if (
          typeof team.name !== "string" ||
          !team.name.trim() ||
          t.count >= 64 ||
          (team.players !== undefined &&
            (!Array.isArray(team.players) || team.players.length > t.size))
        )
          throw Error("Effectifs invalides.");
        t.teams.push({
          name: team.name.trim(),
          players: team.players || [],
          confirmed: false,
        });
        t.count++;
      } else {
        const number = command.removeTeam;
        if (!engine.limits(number, 1, t.count) || t.count <= 2)
          throw Error("Effectifs invalides.");
        t.teams.splice(number - 1, 1);
        t.count--;
        t.awards = t.awards.filter((a) => a.target !== "t" + (number - 1));
        for (const a of t.awards)
          if (a.target.startsWith("t") && +a.target.slice(1) >= number)
            a.target = "t" + (+a.target.slice(1) - 1);
      }
      t.overrides = {};
      engine.resize(t, teamLabel);
      tab = "Équipes";
    }
    if (command.teams) {
      t.teams = editRows(
        t.teams,
        command.teams,
        ["name", "players", "confirmed"],
        {},
        false,
      );
      for (const change of command.teams) {
        const i = change.number - 1;
        if (Array.isArray(change.players) && change.players.length < t.size)
          t.teams[i].players = change.players.concat(
            Array(t.size - change.players.length).fill(""),
          );
      }
      tab = "Équipes";
    }
    if (command.members) {
      if (!Array.isArray(command.members) || command.members.length > 256)
        throw Error("Consigne non reconnue.");
      for (const member of command.members) {
        keys(member, ["team", "number", "name"]);
        if (
          !engine.limits(member.team, 1, t.count) ||
          !engine.limits(member.number, 1, t.size) ||
          typeof member.name !== "string"
        )
          throw Error("Élément introuvable.");
        t.teams[member.team - 1].players[member.number - 1] =
          member.name.trim();
        if (!member.name.trim()) t.teams[member.team - 1].confirmed = false;
      }
      tab = "Équipes";
    }
    if (
      (command.teams || command.members) &&
      t.teams.some((team, i) => team.confirmed && engine.issues(t, i))
    )
      throw Error("Effectifs invalides.");
    if (command.days) {
      const dates = new Map(t.days.map((d, i) => [i + 1, d.date]));
      t.days = editRows(t.days, command.days, ["date", "from", "to"], {
        from: "14:00",
        to: "22:00",
      });
      if (!t.days.length) throw Error("Conservez au moins une journée.");
      const moved = new Map(
        command.days
          .filter((d) => d.number && !d.remove && d.date)
          .map((d) => [dates.get(d.number), d.date]),
      );
      for (const pause of t.breaks) {
        if (moved.has(pause.date)) pause.date = moved.get(pause.date);
      }
      t.days.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    }
    if (command.breaks)
      t.breaks = editRows(
        t.breaks,
        command.breaks,
        ["label", "minutes", "after", "date", "at"],
        { after: 0 },
      );
    if (command.days || command.breaks) tab = "Planning";
    if (command.awards)
      t.awards = editRows(
        t.awards,
        command.awards,
        ["kind", "target", "amount", "label"],
        { kind: "Argent", label: "", amount: 0 },
      );
    if (command.cashSplit) {
      const shares = command.cashSplit;
      if (
        !Array.isArray(shares) ||
        !shares.length ||
        shares.length > t.count ||
        shares.some(
          (a) =>
            !/^p[1-9]\d*$/.test(a.target) ||
            +a.target.slice(1) > t.count ||
            !Number.isFinite(a.amount) ||
            a.amount <= 0,
        ) ||
        new Set(shares.map((a) => a.target)).size !== shares.length ||
        shares.reduce((n, a) => n + Math.round(a.amount * 100), 0) !== 10000
      )
        throw Error("La répartition doit totaliser 100 %.");
      t.awards = t.awards
        .filter((a) => a.kind !== "Argent")
        .concat(
          shares.map((a) => ({
            target: a.target,
            amount: a.amount,
            kind: "Argent",
            label: "",
          })),
        );
    }
    if (
      command.awards?.some(
        (a) => a.kind === "Argent" || ("amount" in a && !a.kind),
      )
    ) {
      const cash = t.awards.filter((a) => a.kind === "Argent");
      if (
        new Set(cash.map((a) => a.target)).size !== cash.length ||
        cash.reduce((n, a) => n + Math.round(a.amount * 100), 0) > 10000
      )
        throw Error("La répartition doit totaliser 100 %.");
    }
    if (
      command.cashSplit ||
      command.awards ||
      "prize" in settings ||
      "currency" in settings
    )
      tab = "Récompenses";
    if (command.start === true && !t.started) {
      t.started = new Date().toISOString();
      tab = "Tableau";
    }
    if (command.series) {
      if (
        !Array.isArray(command.series) ||
        !command.series.length ||
        command.series.length > 128 ||
        t.started
      )
        throw Error("BO de match invalide.");
      const m = engine.evaluate(t);
      const normalize = (name) =>
        name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();
      for (const spec of command.series) {
        keys(spec, ["stage", "lane", "teams", "bo"]);
        if (!engine.validBO(spec.bo)) throw Error("BO de match invalide.");
        const stage = spec.stage;
        const upper = m.rows.filter((r) => r.id.startsWith("U"));
        const lower = spec.lane === "lower";
        const bracket = lower
          ? m.rows.filter((r) => r.id.startsWith("L"))
          : upper;
        const last = bracket.reduce((n, r) => Math.max(n, r.round), 0);
        const offset = {
          final: 0,
          semi: 1,
          quarter: 2,
          eighth: 3,
          sixteenth: 4,
        };
        let rows;
        if (stage === "reset") rows = m.rows.filter((r) => r.id === "RESET");
        else if (
          stage === "grand" ||
          (stage === "final" && !spec.lane && t.format === "double")
        )
          rows = m.rows.filter((r) => r.id === "GF");
        else if (Object.hasOwn(offset, stage))
          rows = bracket.filter((r) => r.round === last - offset[stage]);
        else if (stage === "match") rows = m.rows.filter((r) => !r.lobby);
        else throw Error("Élément introuvable.");
        rows = rows.filter((r) => !r.skip);
        if (spec.teams) {
          if (!Array.isArray(spec.teams) || spec.teams.length !== 2)
            throw Error("Rencontre introuvable.");
          const ids = spec.teams.map((name) =>
            t.teams.flatMap((tm, i) =>
              normalize(tm.name) === normalize(name) ? [i] : [],
            ),
          );
          if (ids.some((x) => x.length !== 1) || ids[0][0] === ids[1][0])
            throw Error("Rencontre introuvable.");
          rows = rows.filter((r) => ids.every(([i]) => r.a === i || r.b === i));
          if (rows.length !== 1) throw Error("Rencontre introuvable.");
        }
        if (!rows.length)
          throw Error(
            spec.teams
              ? "Rencontre introuvable."
              : stage === "eighth"
                ? "Ce tableau ne comporte pas de huitièmes de finale."
                : "Ce tour n’existe pas dans ce tableau.",
          );
        for (const r of rows) t.overrides[r.id] = spec.bo;
        matchId = rows[0].id;
      }
      tab = "Tableau";
    }
    if (command.matches) {
      if (!Array.isArray(command.matches) || command.matches.length > 256)
        throw Error("Consigne non reconnue.");
      for (const m of command.matches) {
        keys(m, ["id", "number", "bo", "score", "lobby"]);
        if (Object.hasOwn(m, "number") === Object.hasOwn(m, "id"))
          throw Error("Rencontre introuvable.");
        const model = engine.evaluate(t);
        const row =
          "number" in m && Number.isInteger(m.number)
            ? model.rows.filter((r) => !r.skip)[m.number - 1]
            : model.resolved.get(m.id);
        if (!row || row.skip) throw Error("Rencontre introuvable.");
        matchId = row.id;
        if ("bo" in m) {
          if (
            t.started ||
            row.lobby ||
            (m.bo !== null && !engine.validBO(m.bo))
          )
            throw Error("BO de match invalide.");
          if (m.bo === null) delete t.overrides[row.id];
          else t.overrides[row.id] = m.bo;
        }
        if ("score" in m || "lobby" in m) {
          if (
            !t.started ||
            !row.available ||
            ("lobby" in m && !row.lobby) ||
            (row.lobby && m.score != null)
          )
            throw Error("Score invalide.");
          if (m.score === null) {
            delete t.scores[row.id];
            delete t.lobbies[row.id];
          } else if ("score" in m) t.scores[row.id] = m.score;
          if ("lobby" in m) t.lobbies[row.id] = m.lobby;
          if (row.done) {
            // A correction must preserve the identity of every opponent that
            // already played downstream, even when both slots remain filled.
            const after = engine.evaluate(t);
            for (const id of Object.keys(t.scores)) {
              if (id === row.id) continue;
              const old = model.resolved.get(id),
                next = after.resolved.get(id);
              if (!next?.available || old.a !== next.a || old.b !== next.b)
                throw Error("Résultat sans adversaires qualifiés.");
            }
          }
        }
      }
      tab = "Tableau";
    }
    delete t.example;
    return { item: engine.check(t), tab, matchId };
  }
  return { apply, context };
})();
if (typeof module !== "undefined") module.exports = TournamentVoice;
