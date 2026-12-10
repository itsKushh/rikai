const TourUI = (() => {
  const T = Tournament,
    key = "rikai.tournaments.v1",
    choicesMap = new Map();
  const tabs = [
    ["Tableau", "trophy"],
    ["Format", "sliders-3-vertical"],
    ["Équipes", "users"],
    ["Planning", "calendar-days"],
    ["Récompenses", "gift"],
  ];
  const sample = T.fresh("Coupe Horizon", true);
  sample.example = true;
  let book = { active: sample.id, items: [sample] },
    storageError = false;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const saved = JSON.parse(raw);
      if (
        !Array.isArray(saved.items) ||
        !saved.items.every((t) => T.check(t) && typeof t.id === "string") ||
        (saved.items.length
          ? !saved.items.some((t) => t.id === saved.active)
          : saved.active !== null)
      )
        throw Error();
      book = saved;
    }
  } catch {
    storageError = true;
  }
  state.tourTab = "Tableau";
  let library = true,
    lane = "",
    draft = null,
    origin = null,
    calMonth = "",
    teamFilter = "",
    matchPage = 0;
  const tour = () => book.items.find((t) => t.id === book.active);
  const two = (n) => String(n).padStart(2, "0");
  const hm = (n) => two(Math.floor(n / 60)) + ":" + two(n % 60);
  const duration = (n) =>
    n >= 60
      ? Math.floor(n / 60) + " h" + (n % 60 ? " " + two(n % 60) : "")
      : n + " min";
  const dateLabel = (s, long = false) =>
    new Intl.DateTimeFormat(window.rikaiLocale || "fr", {
      weekday: long ? "long" : undefined,
      day: "numeric",
      month: long ? "long" : "short",
      year: long ? "numeric" : undefined,
    }).format(new Date(s + "T12:00:00"));
  const btn = (name, id, g = "", style = "btn", disabled = false) =>
    action(tt(name), "tn:" + id, g, style, disabled ? "disabled" : "");
  const ic = (name, id, g, style = "quiet square") =>
    tool(tt(name), "tn:" + id, g, style);
  const txt = (label, k, v, attr = "") =>
    '<label class="field"><span>' +
    esc(tt(label)) +
    '</span><input data-tv="' +
    k +
    '" value="' +
    esc(v) +
    '" ' +
    attr +
    "></label>";
  const num = (label, k, v, min, max, disabled = false, step = 1) =>
    txt(
      label,
      k,
      v,
      'type="number" step="' +
        step +
        '" min="' +
        min +
        '" max="' +
        max +
        '" required ' +
        (disabled ? "disabled" : ""),
    );
  const tick = (label, k, on, disabled = false) =>
    '<label class="check"><input type="checkbox" data-tt="' +
    k +
    '" ' +
    (on ? "checked " : "") +
    (disabled ? "disabled" : "") +
    ">" +
    esc(tt(label)) +
    "</label>";
  const row = (l, r) =>
    '<div class="tn-row"><span>' +
    esc(tt(l)) +
    "</span><strong>" +
    r +
    "</strong></div>";
  const section = (title, body, end = "") =>
    '<section class="tn-section"><div class="line"><h2>' +
    esc(tt(title)) +
    "</h2>" +
    end +
    "</div>" +
    body +
    "</section>";
  const options = (a) => a.map((v) => [String(v), String(v)]);
  function localStage(label) {
    const group = String(label).match(/^Poule ([A-Z]+)$/);
    return group ? tt("Poule") + " " + group[1] : tt(label);
  }
  function select(label, k, items, value, apply, disabled = false) {
    k = "tn_" + k;
    choicesMap.set(k, {
      items: items.map(([v, label]) => ({
        v: String(v),
        label:
          k === "tn_active" || (k === "tn_target" && String(v).startsWith("t"))
            ? label
            : localStage(label),
      })),
      value: String(value),
      apply,
    });
    return field(tt(label), k, disabled);
  }
  function selectValue(k, v) {
    const c = choicesMap.get(k);
    if (!c) return;
    c.apply(v);
    document
      .querySelector('[data-choice="' + k + '"]')
      ?.focus({ preventScroll: true });
  }
  let revision = 0;
  function persist(next) {
    localStorage.setItem(key, JSON.stringify(next));
    storageError = false;
  }
  function save(publishContext = true) {
    revision++;
    if (publishContext && VoiceDock.session !== null)
      VoiceDock.send("context", { context: voiceContext() });
    try {
      persist(book);
    } catch {
      storageError = true;
      notify("Sauvegarde locale indisponible. Exportez votre tournoi en JSON.");
    }
  }
  function refresh() {
    if (state.page === "tournoi") {
      render();
      requestAnimationFrame(draw);
    }
  }
  const commit = (publishContext = true) => {
    save(publishContext);
    refresh();
  };
  function tabChanged() {
    revision++;
    if (VoiceDock.session !== null)
      VoiceDock.send("context", { context: voiceContext() });
  }
  function showLibrary() {
    if (!library) {
      library = true;
      revision++;
      if (VoiceDock.session !== null)
        VoiceDock.send("context", { context: voiceContext() });
    }
    window.ipc?.postMessage("tournament-path:");
    refresh();
  }
  function showEditor() {
    library = false;
    window.ipc?.postMessage("tournament-path:" + tour().name);
  }
  function switchTour(id, tab = "Tableau", fromVoice = false) {
    book.active = id;
    showEditor();
    lane = "";
    teamFilter = "";
    matchPage = 0;
    state.tourTab = tab;
    commit(!fromVoice);
  }
  function go(tab) {
    state.tourTab = tab;
    matchPage = 0;
    refresh();
  }
  const currentState = (t, m) =>
    m.finished ? "Terminé" : t.started ? "En cours" : "Préparation";
  function readyCount(t) {
    return t.teams.filter((v, i) => T.ready(t, i)).length;
  }
  function blocker(t) {
    if (!t.name.trim()) return "Nommez le tournoi.";
    if (readyCount(t) !== t.count)
      return "Confirmez les équipes et leurs joueurs.";
    return T.prizeError(t);
  }
  function firstMatch(t, m) {
    return m.rows.find((r) => !r.done && !r.skip && r.available);
  }
  function teamName(t, i) {
    return t.teams[i]?.name || tt("Équipe") + " " + (i + 1);
  }
  function refName(ref) {
    if (ref.g !== undefined)
      return ref.p + 1 + " · " + tt("Poule") + " " + T.groupLabel(ref.g);
    return tt(ref.win ? "Vainqueur" : "Perdant") + " " + ref.m;
  }
  function names(t, r) {
    if (r.lobby)
      return [tt("{0} équipes", t.count), tt("Manche") + " " + r.round];
    return [r.a, r.b].map((id, i) =>
      id === null ? refName(r.refs[i]) : teamName(t, id),
    );
  }
  function money(t, n) {
    return n.toLocaleString(window.rikaiLocale || "fr", {
      style: "currency",
      currency: t.currency,
      maximumFractionDigits: 2,
    });
  }
  function windowTime(plan) {
    const b = plan.blocks.at(-1);
    return b?.date
      ? dateLabel(b.date) + " · " + hm(b.end)
      : tt("Hors créneaux");
  }
  const discipline = (t) =>
    t.game === "Personnalisé"
      ? t.discipline?.trim() || tt("Discipline libre")
      : t.game;
  function header(t, m) {
    const controls =
      '<div class="actions tn-actions">' +
      select(
        "Tournoi",
        "active",
        book.items.map((t) => [t.id, t.name]),
        t.id,
        switchTour,
      ) +
      ic("Actions du tournoi", "more", "dots-vertical", "btn square tn-more") +
      ic("Dupliquer le tournoi", "duplicate", "duplicate", "btn square") +
      ic("Importer un tournoi JSON", "import", "import", "btn square") +
      ic("Exporter le tournoi", "exports", "download", "btn square") +
      ic("Supprimer le tournoi", "delete", "trash", "btn square") +
      ic(
        "Configuration vocale",
        "voice",
        "microphone-2",
        "btn square tn-voice",
      ) +
      btn("Nouveau tournoi", "new", "plus", "btn primary") +
      "</div>";
    const sub = [
      t.example ? tt("Exemple") : null,
      discipline(t),
      t.size + "v" + t.size,
      tt(T.formats[t.format]),
    ]
      .filter(Boolean)
      .join(" · ");
    return head(t.name, sub, controls) + strip("tourTab", tabs);
  }
  function libraryPage() {
    const actions =
      '<div class="actions tn-actions">' +
      ic("Importer un tournoi JSON", "import", "import", "btn square") +
      ic("Configuration vocale", "voice", "microphone-2", "btn square") +
      btn("Nouveau tournoi", "new", "plus", "btn primary") +
      "</div>";
    const rows = [...book.items].reverse().map((t) => {
      const status = !t.started
        ? "Préparation"
        : currentState(t, T.evaluate(t));
      const tone = {
        Préparation: "draft",
        "En cours": "live",
        Terminé: "done",
      }[status];
      return (
        '<button class="tn-listrow" data-act="tn:open:' +
        esc(t.id) +
        '">' +
        '<span class="rowglyph">' +
        icon("trophy") +
        '</span><span class="flex tn-item-name"><strong>' +
        esc(t.name) +
        "</strong><small>" +
        esc(
          [t.example ? tt("Exemple") : "", discipline(t), t.size + "v" + t.size]
            .filter(Boolean)
            .join(" · "),
        ) +
        '</small></span><span class="tn-badge ' +
        tone +
        '">' +
        esc(tt(status)) +
        "</span>" +
        icon("chevron-right") +
        "</button>"
      );
    });
    return wrap(
      head(tt("Tournois"), "", actions) +
        '<div class="panel tn-catalog">' +
        (rows.length
          ? rows.join("")
          : '<p class="muted tn-section">' +
            esc(tt("Aucun tournoi.")) +
            "</p>") +
        "</div>",
      "tn-page",
    );
  }
  function page() {
    if (library) return libraryPage();
    const t = tour(),
      m = T.evaluate(t);
    return wrap(
      header(t, m) +
        '<div class="tn-work" id="tourTab-panel" role="tabpanel" aria-labelledby="tourTab-' +
        tabs.findIndex((x) => x[0] === state.tourTab) +
        '">' +
        pane(t, m) +
        "</div>",
      "tn-page",
    );
  }
  function pane(t = tour(), m = T.evaluate(t)) {
    const parts = {
      Tableau: board,
      Format: format,
      Équipes: teams,
      Planning: planning,
      Récompenses: prizes,
    };
    return (
      '<div class="tn-surface">' +
      parts[state.tourTab](t, m) +
      "</div>" +
      summary(t, m)
    );
  }
  function summary(t, m) {
    const ok = readyCount(t),
      max = T.schedule(t, m),
      min = T.schedule(t, m, false),
      next = firstMatch(t, m);
    const status = currentState(t, m),
      done = m.rows.filter((r) => r.done).length,
      total = m.rows.filter((r) => !r.skip).length;
    return (
      '<aside class="panel tn-aside">' +
      section(
        "Tournoi",
        '<div class="tn-status"><i class="' +
          (t.started ? "on" : "") +
          '"></i>' +
          tt(status) +
          "</div>" +
          (m.finished
            ? '<div class="tn-winner">' +
              icon("trophy") +
              "<strong>" +
              esc(teamName(t, m.ranks[0].i)) +
              "</strong></div>"
            : t.started
              ? row("Matchs terminés", done + " / " + total)
              : row("Équipes confirmées", ok + " / " + t.count)) +
          '<progress aria-label="' +
          tt(t.started ? "Matchs terminés" : "Équipes confirmées") +
          '" max="' +
          (t.started ? total : t.count) +
          '" value="' +
          (t.started ? done : ok) +
          '"></progress>' +
          (!t.started
            ? (blocker(t)
                ? btn(
                    ok < t.count
                      ? "Compléter les équipes"
                      : "Vérifier les récompenses",
                    ok < t.count ? "teams" : "prizes",
                    "",
                    "btn",
                  )
                : "") +
              btn(
                "Démarrer le tournoi",
                "start",
                "media-play",
                "btn primary",
                !!blocker(t),
              )
            : next
              ? btn(
                  "Saisir un résultat",
                  "match:" + next.id,
                  "pencil",
                  "btn primary",
                )
              : btn("Classement", "ranking", "trophy")),
      ) +
      section(
        "Durée estimée",
        '<strong class="tn-estimate">' +
          duration(min.total) +
          (min.total === max.total ? "" : " – " + duration(max.total)) +
          "</strong><small>" +
          tt("Pauses incluses · un terrain à la fois") +
          "</small>" +
          row(
            "Début prévu",
            esc(dateLabel(t.days[0].date)) +
              " · " +
              hm(T.clockValue(t.days[0].from)),
          ) +
          row("Fin au plus tard", esc(windowTime(max))) +
          (max.overflow
            ? "<small>" +
              tt("{0} créneau(x) à placer", max.overflow) +
              "</small>"
            : ""),
      ) +
      (storageError
        ? "<small>" +
          tt(
            "Sauvegarde locale indisponible. Exportez votre tournoi en JSON.",
          ) +
          "</small>"
        : "") +
      "</aside>"
    );
  }
  function board(t, m) {
    const lanes = [...m.lanes.keys()];
    if (!lanes.includes(lane)) lane = lanes[0];
    const dropdown =
      lanes.length > 1
        ? select("Parcours", "lane", options(lanes), lane, (v) => {
            lane = v;
            matchPage = 0;
            refresh();
          })
        : "";
    const tools =
      '<div class="actions">' +
      dropdown +
      ic("Classement", "ranking", "trophy", "btn square") +
      "</div>";
    const rows = m.lanes.get(lane) || [];
    if (
      lane === "Championnat" ||
      lane.startsWith("Poule ") ||
      lane === "Battle Royale"
    ) {
      const rounds = [...new Set(rows.map((r) => r.round))];
      matchPage = Math.max(0, Math.min(matchPage, rounds.length - 1));
      const subset = rows.filter((r) => r.round === rounds[matchPage]);
      return (
        '<div class="panel tn-board"><div class="tn-panel-head"><h2>' +
        esc(localStage(lane)) +
        "</h2>" +
        tools +
        "</div>" +
        (t.format === "battle"
          ? '<p class="tn-caption">' +
            (t.battleMode === "placement"
              ? tt("Classement au placement final.")
              : tt(
                  "Points de placement + éliminations sur {0} manches.",
                  t.heats,
                )) +
            "</p>"
          : "") +
        '<div class="tn-pager">' +
        ic("Tour précédent", "prev", "chevron-left") +
        "<strong>" +
        tt(t.format === "battle" ? "Manche" : "Journée") +
        " " +
        (matchPage + 1) +
        " / " +
        rounds.length +
        "</strong>" +
        ic("Tour suivant", "next", "chevron-right") +
        '</div><div class="tn-match-list">' +
        subset.map((r) => card(t, r)).join("") +
        "</div></div>"
      );
    }
    const rounds = [...new Set(rows.map((r) => r.round))],
      maxRound = rounds.at(-1);
    const cols = rounds
      .map((n, k) => {
        const list = rows.filter((r) => r.round === n);
        let label = tt("Tour") + " " + n;
        if (["Upper bracket", "Tableau final", "Playoffs"].includes(lane)) {
          label =
            {
              0: "Finale",
              1: "Demi-finales",
              2: "Quarts de finale",
              3: "Huitièmes",
            }[maxRound - n] || label;
        } else if (lane === "Grande finale")
          label = k === 0 ? "Grande finale" : "Reset éventuel";
        return (
          '<div class="tn-round"><h3>' +
          tt(label) +
          '</h3><div class="tn-cards">' +
          list.map((r) => card(t, r)).join("") +
          "</div></div>"
        );
      })
      .join("");
    return (
      '<div class="panel tn-board"><div class="tn-panel-head"><h2>' +
      tt("Tableau des matchs") +
      "</h2>" +
      tools +
      "</div>" +
      '<div class="tn-bracket-scroll" tabindex="0" aria-label="' +
      tt("Tableau des matchs, défilement horizontal") +
      '"><div class="tn-bracket" style="--rounds:' +
      rounds.length +
      '">' +
      '<svg class="tn-wires" aria-hidden="true"></svg>' +
      cols +
      "</div></div>" +
      '<div class="tn-legend"><span><i class="tn-dot ok"></i>' +
      tt("Confirmée") +
      '</span><span><i class="tn-dot"></i>' +
      tt("À confirmer") +
      "</span><span>" +
      icon("arrow") +
      "Qualification</span></div></div>"
    );
  }
  function card(t, r) {
    const parts = names(t, r),
      status = r.skip
        ? "Non requis"
        : r.done
          ? "Terminé"
          : r.conditional
            ? "Si nécessaire"
            : r.lobby
              ? "Lobby unique"
              : "BO" + r.bo;
    const ids = r.lobby ? [null, null] : [r.a, r.b];
    const teams = parts
      .map(
        (n, i) =>
          '<span class="tn-duel-row">' +
          (r.lobby
            ? icon(i ? "stopwatch" : "users")
            : '<i class="tn-dot ' +
              (ids[i] != null && T.ready(t, ids[i]) ? "ok" : "") +
              '" aria-label="' +
              tt(
                ids[i] == null
                  ? "À déterminer"
                  : T.ready(t, ids[i])
                    ? "Équipe confirmée"
                    : "Équipe à confirmer",
              ) +
              '"></i>') +
          '<span class="' +
          (r.done && ids[i] != null && r.winner === ids[i]
            ? "tn-victor"
            : ids[i] == null && !r.lobby
              ? "muted"
              : "") +
          '">' +
          (ids[i] == null && !r.lobby && r.refs[i].m
            ? '<span class="tn-ref-full">' +
              esc(n) +
              '</span><span class="tn-ref-short">' +
              esc((r.refs[i].win ? "V. " : "P. ") + r.refs[i].m) +
              "</span>"
            : esc(n)) +
          "</span><b>" +
          (r.lobby ? "" : t.started && r.available ? r.score[i] : "–") +
          "</b></span>",
      )
      .join("");
    return (
      '<button class="tn-match" data-act="tn:match:' +
      r.id +
      '" data-mid="' +
      r.id +
      '" aria-label="' +
      esc(r.id + " · " + parts.join(" / ") + " · " + tt(status)) +
      '">' +
      '<span class="tn-match-meta"><span>' +
      r.id +
      "</span><span>" +
      tt(status) +
      "</span></span>" +
      teams +
      "</button>"
    );
  }
  function draw() {
    const grid = $(".tn-bracket");
    if (!grid) return;
    const svg = $(".tn-wires", grid),
      gr = grid.getBoundingClientRect(),
      m = T.evaluate(tour());
    const boxes = new Map(
      [...grid.querySelectorAll("[data-mid]")].map((e) => [
        e.dataset.mid,
        e.getBoundingClientRect(),
      ]),
    );
    const lines = [];
    for (const [id, b] of boxes) {
      const match = m.resolved.get(id);
      for (const [i, ref] of match.refs.entries()) {
        const a = boxes.get(ref.m);
        if (!a || (match.conditional && i === 1)) continue;
        const x1 = a.right - gr.left,
          x2 = b.left - gr.left,
          y1 = a.top + a.height / 2 - gr.top,
          y2 = b.top + b.height / 2 - gr.top;
        lines.push(
          "M" + x1 + " " + y1 + " H" + (x1 + x2) / 2 + " V" + y2 + " H" + x2,
        );
      }
    }
    svg.setAttribute("width", gr.width);
    svg.setAttribute("height", gr.height);
    svg.innerHTML =
      '<path d="' + lines.join(" ") + '" fill="none" stroke="currentColor"/>';
  }
  function format(t) {
    const lock = !!t.started;
    const structural = (k, v) => {
      t[k] = v;
      T.resize(t, tt("Équipe"));
      t.overrides = {};
      matchPage = 0;
      commit();
    };
    const numbers = (a, b) =>
      Array.from({ length: b - a + 1 }, (_, i) => a + i);
    const fmt = select(
      "Format",
      "format",
      Object.entries(T.formats),
      t.format,
      (v) => structural("format", v),
      lock,
    );
    const game = select(
      "Discipline",
      "game",
      Object.keys(T.games).map((v) => [
        v,
        v === "Personnalisé" ? "Discipline personnalisée" : v,
      ]),
      t.game,
      (v) => {
        t.game = v;
        t.minutes = T.games[v];
        commit();
      },
      lock,
    );
    const sz = select(
      "Composition",
      "size",
      numbers(1, 32).map((n) => [n, n + "v" + n]),
      t.size,
      (v) => structural("size", +v),
      lock,
    );
    const count = num("Nombre d’équipes", "count", t.count, 2, 64, lock);
    const bo = boField(
      "BO par défaut",
      "bo",
      t.bo,
      (v) => {
        t.bo = v;
        commit();
      },
      lock,
    );
    let extra = "";
    if (t.format === "double")
      extra = tick("Reset de grande finale", "reset", t.reset, lock);
    if (t.format === "groups")
      extra =
        '<div class="twocol">' +
        select(
          "Poules",
          "groups",
          options(numbers(1, Math.floor(t.count / 2))),
          t.groups,
          (v) => structural("groups", +v),
          lock,
        ) +
        select(
          "Qualifiés par poule",
          "qualifiers",
          options(
            numbers(t.groups === 1 ? 2 : 1, Math.floor(t.count / t.groups)),
          ),
          t.qualifiers,
          (v) => structural("qualifiers", +v),
          lock,
        ) +
        "</div>";
    if (t.format === "battle")
      extra =
        select(
          "Classement",
          "battleMode",
          [
            ["placement", "Placement final"],
            ["points", "Points cumulés"],
          ],
          t.battleMode,
          (v) => structural("battleMode", v),
          lock,
        ) +
        (t.battleMode === "points"
          ? '<div class="twocol">' +
            num("Nombre de manches", "heats", t.heats, 1, 50, lock) +
            num(
              "Points par élimination",
              "killValue",
              t.killValue,
              0,
              100,
              lock,
            ) +
            "</div><small>" +
            tt(
              "Placement : {0} points au premier, puis un point de moins par place.",
              t.count,
            ) +
            "</small>"
          : "");
    return (
      '<div class="panel tn-form">' +
      section(
        "Configuration",
        txt("Nom du tournoi", "name", t.name, 'maxlength="100" required') +
          '<div class="twocol">' +
          game +
          fmt +
          "</div>" +
          (t.game === "Personnalisé"
            ? txt(
                "Nom de la discipline",
                "discipline",
                t.discipline || "",
                'maxlength="80" placeholder="' +
                  esc(tt("Tennis, échecs, quiz…")) +
                  '" ' +
                  (lock ? "disabled" : ""),
              )
            : ""),
      ) +
      section(
        "Participants",
        '<div class="twocol">' +
          count +
          sz +
          "</div>" +
          row("Joueurs prévus", String(t.count * t.size)),
      ) +
      section(
        "Matchs",
        '<div class="twocol">' +
          (t.format !== "battle" ? bo : "") +
          num("Minutes par manche", "minutes", t.minutes, 1, 600, lock) +
          "</div>" +
          extra +
          (t.format !== "battle"
            ? "<small>" +
              tt("Le BO de chaque rencontre se règle dans le tableau.") +
              "</small>"
            : ""),
      ) +
      "</div>"
    );
  }
  function boField(label, k, value, apply, disabled = false) {
    const values = [
      ...new Set([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, value]),
    ].sort((a, b) => a - b);
    return select(
      label,
      k,
      [...values.map((n) => [n, "BO" + n]), ["custom", "Personnalisé…"]],
      value,
      (v) => {
        if (v === "custom") {
          if (draft?.kind === "match") {
            draft.custom = true;
            dialogBody();
          } else open("bo", { bo: value });
        } else apply(+v);
      },
      disabled,
    );
  }
  function teams(t) {
    const rows = t.teams
      .map((tm, i) => ({ tm, i }))
      .filter(({ tm }) =>
        [tm.name, ...tm.players].some((s) =>
          s.toLocaleLowerCase().includes(teamFilter.toLocaleLowerCase()),
        ),
      );
    return (
      '<section class="panel tn-list"><div class="tn-panel-head"><h2>' +
      tt("Inscriptions") +
      '</h2><div class="searchfield">' +
      icon("magnifier") +
      '<input type="search" data-team-search placeholder="' +
      esc(tt("Rechercher une équipe")) +
      '" aria-label="' +
      esc(tt("Rechercher une équipe")) +
      '" value="' +
      esc(teamFilter) +
      '"></div></div>' +
      '<div id="tn-roster">' +
      teamRows(t, rows) +
      "</div></section>"
    );
  }
  function teamRows(t, rows) {
    return (
      rows
        .map(
          ({ tm, i }) =>
            '<button class="tn-listrow" data-act="tn:team:' +
            i +
            '"><span class="tn-seed">' +
            two(i + 1) +
            '</span><span class="flex"><strong>' +
            esc(teamName(t, i)) +
            "</strong><small>" +
            esc(
              tm.players.filter(Boolean).join(" · ") ||
                tt("Aucun joueur inscrit"),
            ) +
            '</small></span><span class="tn-state"><i class="tn-dot ' +
            (T.ready(t, i) ? "ok" : "") +
            '"></i>' +
            (T.ready(t, i)
              ? tt("Confirmée")
              : tt(
                  "{0} / {1} joueurs",
                  tm.players.filter((p) => p.trim()).length,
                  t.size,
                )) +
            "</span>" +
            icon("chevron-right") +
            "</button>",
        )
        .join("") ||
      '<p class="tn-caption">' + tt("Aucune équipe trouvée.") + "</p>"
    );
  }
  function planning(t, m) {
    const max = T.schedule(t, m),
      min = T.schedule(t, m, false);
    return (
      '<div class="panel tn-form">' +
      section(
        "Journées",
        t.days
          .map(
            (d, i) =>
              '<button class="tn-listrow" data-act="tn:day:' +
              i +
              '"><span class="rowglyph">' +
              icon("calendar-days") +
              '</span><strong class="flex">' +
              esc(dateLabel(d.date, true)) +
              "</strong><small>" +
              d.from +
              " – " +
              d.to +
              "</small>" +
              icon("pencil") +
              "</button>",
          )
          .join(""),
        ic("Ajouter une journée", "day:new", "plus", "btn square"),
      ) +
      section(
        "Pauses",
        t.breaks
          .map(
            (b, i) =>
              '<button class="tn-listrow" data-act="tn:break:' +
              i +
              '"><strong class="flex">' +
              esc(b.label) +
              "</strong><small>" +
              (b.at
                ? dateLabel(b.date) + " · " + b.at
                : !b.after
                  ? tt("À l’ouverture")
                  : tt("Après le match {0}", b.after)) +
              " · " +
              duration(b.minutes) +
              "</small>" +
              icon("pencil") +
              "</button>",
          )
          .join("") || "<small>" + tt("Aucune pause prévue.") + "</small>",
        ic("Ajouter une pause", "break:new", "plus", "btn square"),
      ) +
      section(
        "Ordre de passage",
        '<p class="muted tn-plan-note">' +
          tt("Un match correspond à une série entière.") +
          " " +
          tt("Hypothèse haute") +
          " · " +
          duration(max.total) +
          " " +
          tt("au total") +
          (min.total !== max.total
            ? " · " + tt("minimum") + " " + duration(min.total)
            : "") +
          "</p>" +
          '<div class="tn-agenda">' +
          scheduleRows(t, m, max) +
          "</div>",
        ic("Exporter le planning", "exports", "download", "btn square"),
      ) +
      "</div>"
    );
  }
  function eventName(t, m, b) {
    if (!b.match) return b.label;
    const r = m.resolved.get(b.match);
    return r.lobby ? tt("Manche") + " " + r.round : names(t, r).join(" / ");
  }
  function scheduleRows(t, m, plan) {
    let last = false;
    return plan.blocks
      .map((b) => {
        let h = "";
        if (last !== b.date) {
          last = b.date;
          h =
            "<h3>" +
            esc(
              b.date
                ? dateLabel(b.date, true)
                : tt("À placer · ajoutez du temps ou une journée"),
            ) +
            "</h3>";
        }
        return (
          h +
          '<div class="tn-agenda-row"><time>' +
          (b.date ? hm(b.start) : "—") +
          '</time><span class="flex"><strong>' +
          esc(eventName(t, m, b)) +
          "</strong><small>" +
          esc(
            b.match
              ? tt("Match nº {0}", b.number) +
                  " · " +
                  b.match +
                  (m.resolved.get(b.match).lobby
                    ? ""
                    : " · BO" + m.resolved.get(b.match).bo) +
                  (b.conditional ? " · " + tt("Si nécessaire") : "")
              : "Pause",
          ) +
          "</small></span><small>" +
          duration(b.minutes) +
          "</small></div>"
        );
      })
      .join("");
  }
  function awardName(t, a) {
    return a.target[0] === "p"
      ? "Top " + a.target.slice(1)
      : teamName(t, +a.target.slice(1));
  }
  function awardWinner(t, m, a) {
    if (a.target[0] !== "p" || !m.finished) return "";
    return m.ranks
      .filter((r) => r.rank === +a.target.slice(1))
      .map((r) => teamName(t, r.i))
      .join(" / ");
  }
  function prizes(t, m) {
    const lock = !!t.started;
    return (
      '<div class="panel tn-form">' +
      section(
        "Cash prize",
        '<div class="twocol">' +
          num("Montant total", "prize", t.prize, 0, 1e9, lock, 0.01) +
          select(
            "Devise",
            "currency",
            options(["EUR", "USD", "GBP", "CHF", "CAD"]),
            t.currency,
            (v) => {
              t.currency = v;
              commit();
            },
            lock,
          ) +
          "</div>",
      ) +
      section(
        "Attribution",
        t.awards
          .map(
            (a, i) =>
              '<button class="tn-listrow" data-act="tn:award:' +
              i +
              '">' +
              icon(a.kind === "Argent" ? "trophy" : "gift") +
              '<span class="flex"><strong>' +
              esc(awardName(t, a)) +
              "</strong><small>" +
              esc(awardWinner(t, m, a) || tt(a.kind)) +
              "</small></span><strong>" +
              esc(
                a.kind === "Argent"
                  ? money(t, (t.prize * a.amount) / 100)
                  : a.label,
              ) +
              "</strong>" +
              (a.kind === "Argent" ? "<small>" + a.amount + " %</small>" : "") +
              "</button>",
          )
          .join("") +
          (t.awards.length
            ? ""
            : "<small>" + tt("Aucune récompense attribuée.") + "</small>") +
          (T.prizeError(t)
            ? '<p class="tn-validation">' +
              esc(tournamentIssue(T.prizeError(t))) +
              "</p>"
            : ""),
        lock
          ? ""
          : ic("Ajouter une récompense", "award:new", "plus", "btn square"),
      ) +
      "</div>"
    );
  }
  const dialog = $("#tour-dialog");
  let formId = 0;
  let closing = false;
  function presentForm() {
    if (window.rikaiNativeForms && draft)
      window.ipc.postMessage(
        "tournament-form:" +
          JSON.stringify({
            id: formId,
            ...describeTournamentForm(dialog, choicesMap),
          }),
      );
  }
  function finishDialog() {
    closeChoices(false);
    if (draft?.voice && draft.voice.session === VoiceDock.session)
      acknowledge(
        draft.voice.session,
        draft.voice.sequence,
        tt("Suppression annulée."),
        false,
        false,
      );
    draft = null;
    delete dialog.dataset.formId;
    closing = false;
    dialog.classList.remove("leaving");
    if (origin?.isConnected) origin.focus({ preventScroll: true });
    else $(".tn-page [aria-selected=true]")?.focus({ preventScroll: true });
  }
  function closeDialog() {
    if (!draft || closing) return;
    if (window.rikaiNativeForms) {
      window.ipc.postMessage("tournament-form-closed:" + formId);
      finishDialog();
      return;
    }
    closing = true;
    dialog.classList.add("leaving");
    Promise.all(
      dialog.getAnimations().map((anim) => anim.finished.catch(() => {})),
    ).then(() => {
      if (dialog.open && closing) dialog.close();
    });
  }
  function nativeFormAction(id, op, key, value, fields) {
    if (!draft || id !== formId) return;
    for (const el of dialog.querySelectorAll("input[data-tv]:not(:disabled)")) {
      if (!Object.hasOwn(fields, el.dataset.tv)) continue;
      el.value = fields[el.dataset.tv];
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (op === "close") closeDialog();
    else if (op === "submit") {
      const form = dialog.querySelector("form");
      const invalid = form.querySelector("input:invalid");
      if (invalid) {
        $("#tn-error").textContent =
          invalid.closest("label").querySelector("span").textContent +
          " · " +
          invalid.validationMessage;
        presentForm();
      } else form.requestSubmit();
    } else if (op === "choice") {
      if (choicesMap.get(key)?.items.some((i) => i.v === value))
        selectValue(key, value);
    } else if (op === "toggle") {
      const el = [...dialog.querySelectorAll("[data-tt]")].find(
        (el) => el.dataset.tt === key,
      );
      if (el && !el.disabled) {
        el.checked = !el.checked;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        presentForm();
      }
    } else if (op === "action") {
      [...dialog.querySelectorAll("[data-act]")]
        .find((b) => b.dataset.act === key)
        ?.click();
    }
  }
  function open(kind, data = {}) {
    if (closing || draft) return;
    formId++;
    dialog.dataset.formId = String(formId);
    closeChoices(false);
    origin = document.activeElement;
    draft = { kind, ...data };
    if (kind === "day") calMonth = draft.date.slice(0, 7);
    dialogBody();
    if (window.rikaiNativeForms) return;
    dialog.showModal();
    const first = dialog.querySelector(
      kind === "delete"
        ? '.modalfoot [data-act="tn:close"]'
        : ".modalbody input:not(:disabled), .modalbody .choice:not(:disabled), .tn-selected-day, .modalfoot button:last-child",
    );
    first?.focus({ preventScroll: true });
  }
  function calendar() {
    const first = new Date(calMonth + "-01T12:00:00"),
      month = new Intl.DateTimeFormat(window.rikaiLocale || "fr", {
        month: "long",
        year: "numeric",
      }).format(first);
    const blanks = (first.getDay() + 6) % 7,
      days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    let cells = "<span></span>".repeat(blanks);
    for (let i = 1; i <= days; i++) {
      const iso = calMonth + "-" + two(i),
        selected = iso === draft.date;
      cells +=
        '<button type="button" class="quiet tn-date ' +
        (selected ? "tn-selected-day" : "") +
        '" data-act="tn:date:' +
        iso +
        '" aria-label="' +
        esc(dateLabel(iso, true)) +
        '" aria-pressed="' +
        selected +
        '">' +
        i +
        "</button>";
    }
    return (
      '<div class="tn-calendar"><div class="line">' +
      ic("Mois précédent", "calprev", "chevron-left") +
      "<strong>" +
      esc(month) +
      "</strong>" +
      ic("Mois suivant", "calnext", "chevron-right") +
      '</div><div class="tn-dates">' +
      Array.from({ length: 7 }, (_, i) =>
        new Intl.DateTimeFormat(window.rikaiLocale || "fr", {
          weekday: "narrow",
        }).format(new Date(2024, 0, 1 + i)),
      )
        .map((x) => '<small aria-hidden="true">' + x + "</small>")
        .join("") +
      cells +
      "</div></div>"
    );
  }
  function ranking(t, m) {
    const show = (r, i) =>
      '<div class="tn-ranking"><span class="tn-seed">' +
      (r.rank || i + 1) +
      '</span><strong class="flex">' +
      esc(teamName(t, r.i)) +
      "</strong><small>" +
      (t.format === "battle"
        ? tt("{0} pts", r.points) +
          (t.battleMode === "points" ? " · " + tt("{0} élim.", r.kills) : "")
        : r.w === undefined
          ? ""
          : tt("{0} V · {1} D", r.w, r.l)) +
      "</small></div>";
    if (!m.rows.some((r) => r.done))
      return (
        '<p class="muted">' +
        tt("Le premier résultat ouvrira le classement.") +
        "</p>"
      );
    if (t.format === "groups" && !m.finished)
      return m.groups
        .map(
          (g, i) =>
            "<h3>Poule " +
            T.groupLabel(i) +
            "</h3>" +
            m
              .standing(
                g.map((x) => x.t),
                m.lanes.get("Poule " + T.groupLabel(i)),
              )
              .map(show)
              .join(""),
        )
        .join("");
    const list = m.ranks.length
      ? m.ranks
      : m.standing(
          t.teams.map((_, i) => i),
          m.rows,
        );
    return (
      list.map(show).join("") +
      (t.format === "battle" && t.battleMode === "points"
        ? "<small>" +
          tt(
            "Égalités départagées par éliminations, meilleur placement, dernier placement puis ordre d’inscription.",
          ) +
          "</small>"
        : t.format === "league" || (t.format === "groups" && !m.finished)
          ? "<small>" +
            tt(
              "Départage par victoires, différence de manches, manches gagnées puis ordre d’inscription.",
            ) +
            "</small>"
          : "")
    );
  }
  function dialogBody() {
    const t = tour(),
      d = draft,
      m = t && T.evaluate(t),
      idx = d.idx,
      lock = !!t?.started;
    let title = "",
      body = "",
      submit = "Enregistrer",
      remove = false;
    const narrow = (k, v) => {
      d[k] = v;
      dialogBody();
    };
    if (d.kind === "new") {
      title = "Nouveau tournoi";
      body = txt(
        "Nom du tournoi",
        "name",
        d.name,
        'maxlength="100" required placeholder="' +
          esc(tt("Nom du tournoi")) +
          '"',
      );
      submit = "Créer le tournoi";
    } else if (d.kind === "delete") {
      title = "Supprimer le tournoi";
      body =
        '<p class="muted">' +
        esc(tt("Supprimer définitivement « {0} » et ses résultats ?", d.name)) +
        "</p>";
      submit = "Supprimer";
    } else if (d.kind === "team") {
      title = tt("Équipe") + " " + (idx + 1);
      body =
        txt(
          "Nom de l’équipe",
          "name",
          d.name,
          'maxlength="80" required ' + (lock ? "disabled" : ""),
        ) +
        '<div class="tn-player-grid">' +
        d.players
          .map((p, j) =>
            txt(
              tt("Joueur") + " " + (j + 1),
              "player" + j,
              p,
              'maxlength="80" ' + (lock ? "disabled" : ""),
            ),
          )
          .join("") +
        "</div>" +
        tick("Équipe confirmée", "confirmed", d.confirmed, lock);
      if (lock) submit = "";
    } else if (d.kind === "bo") {
      title = "Série personnalisée";
      body = num(
        "Nombre impair de manches maximum",
        "bo",
        d.bo,
        1,
        999,
        false,
        2,
      );
    } else if (d.kind === "match") {
      const r = m.resolved.get(d.id);
      title = r.lobby ? tt("Manche") + " " + r.round : tt("Match") + " " + r.id;
      if (r.lobby) {
        body =
          '<p class="muted">' +
          tt(
            t.battleMode === "points"
              ? "Classement et éliminations"
              : "Classement au placement",
          ) +
          " · " +
          tt("{0} équipes", t.count) +
          "</p>";
        if (lock && (r.available || r.done)) {
          body +=
            '<div class="tn-lobby"><div class="tn-lobby-row"><small>' +
            tt("Équipe") +
            "</small><small>" +
            tt("Place") +
            "</small>" +
            (t.battleMode === "points"
              ? "<small>" + tt("Élim.") + "</small>"
              : "") +
            "</div>" +
            t.teams
              .map(
                (v, i) =>
                  '<div class="tn-lobby-row"><strong>' +
                  esc(v.name) +
                  "</strong>" +
                  num(
                    tt("Place de {0}", v.name),
                    "place" + i,
                    d.lobby[i][0],
                    1,
                    t.count,
                    r.done,
                  ) +
                  (t.battleMode === "points"
                    ? num(
                        tt("Éliminations de {0}", v.name),
                        "kills" + i,
                        d.lobby[i][1],
                        0,
                        999,
                        r.done,
                      )
                    : "") +
                  "</div>",
              )
              .join("") +
            "</div>";
          if (r.done) submit = "";
        } else {
          body +=
            "<small>" +
            tt(
              !lock
                ? "Démarrez le tournoi pour saisir les placements."
                : "Terminez la manche précédente.",
            ) +
            "</small>";
          submit = "";
        }
      } else {
        const pair = names(t, r);
        body =
          '<div class="tn-pair">' +
          esc(pair[0]) +
          "<span> / </span>" +
          esc(pair[1]) +
          "</div>";
        if (!lock) {
          body += d.custom
            ? num(
                "Nombre impair de manches maximum",
                "bo",
                d.bo,
                1,
                999,
                false,
                2,
              )
            : boField("Format de cette rencontre", "matchbo", d.bo, (v) => {
                d.bo = v;
                dialogBody();
              });
          if (r.conditional)
            body +=
              "<small>" +
              tt(
                "Cette finale se joue si le vainqueur du repêchage remporte la première grande finale.",
              ) +
              "</small>";
        } else if (r.available) {
          body +=
            "<small>BO" +
            r.bo +
            " · " +
            tt("{0} manches à gagner", r.need) +
            '</small><div class="twocol">' +
            pair
              .map((v, i) => num(v, "score" + i, d.score[i], 0, r.need, r.done))
              .join("") +
            "</div>";
          if (r.done) {
            submit = "";
            body +=
              "<small>" +
              esc(tt("Victoire de {0}.", teamName(t, r.winner))) +
              "</small>";
          }
        } else {
          body +=
            "<small>" +
            tt(
              r.skip
                ? "Reset écarté après la victoire de l’équipe du tableau supérieur."
                : "En attente des résultats précédents.",
            ) +
            "</small>";
          submit = "";
        }
      }
    } else if (d.kind === "start") {
      title = "Démarrer le tournoi";
      body =
        "<strong>" +
        esc(t.name) +
        '</strong><p class="muted">' +
        tt(
          "{0} équipes confirmées. La saisie des scores sera ouverte. Le format, les inscriptions et les récompenses seront verrouillés.",
          t.count,
        ) +
        "</p>";
      submit = "Démarrer";
    } else if (d.kind === "ranking") {
      title = m.finished ? "Classement final" : "Classement provisoire";
      body = ranking(t, m);
      submit = "";
    } else if (d.kind === "day") {
      title = idx === null ? "Ajouter une journée" : "Modifier la journée";
      body =
        calendar() +
        '<div class="twocol">' +
        txt("Ouverture", "from", d.from, 'type="time" required') +
        txt("Fin", "to", d.to, 'type="time" required') +
        "</div>";
      remove = idx !== null && t.days.length > 1;
    } else if (d.kind === "break") {
      title = idx === null ? "Ajouter une pause" : "Modifier la pause";
      body =
        txt(
          "Intitulé",
          "label",
          d.label,
          'required maxlength="80" list="tn-breaks"',
        ) +
        '<datalist id="tn-breaks"><option>' +
        tt("Introduction") +
        "</option><option>" +
        tt("Pause") +
        "</option><option>" +
        tt("Pause technique") +
        "</option><option>" +
        tt("Remise des prix") +
        '</option></datalist><div class="twocol">' +
        num("Durée en minutes", "minutes", d.minutes, 1, 600) +
        (d.at
          ? txt("Heure", "at", d.at, 'type="time" required')
          : num("Après le match nº", "after", d.after, 0, m.rows.length)) +
        "</div>" +
        select(
          "Placer la pause",
          "breakday",
          [
            ["", "Après le match nº"],
            ...t.days.map((day) => [day.date, dateLabel(day.date, true)]),
          ],
          d.date || "",
          (v) => {
            d.date = v;
            d.at = v ? d.at || t.days.find((day) => day.date === v).from : "";
            dialogBody();
          },
        ) +
        "<div>" +
        "</div><small>" +
        tt("Indiquez 0 pour placer la pause à l’ouverture.") +
        "</small>";
      remove = idx !== null;
    } else if (d.kind === "award") {
      title = idx === null ? "Ajouter une récompense" : "Récompense";
      const targets = [
        ...t.teams.map((_, i) => ["p" + (i + 1), "Top " + (i + 1)]),
        ...t.teams.map((tm, i) => ["t" + i, tm.name]),
      ];
      body =
        select(
          "Type",
          "awardkind",
          options(["Argent", "Physique", "Numérique"]),
          d.reward,
          (v) => narrow("reward", v),
          lock,
        ) +
        select(
          "Attribution",
          "target",
          targets,
          d.target,
          (v) => narrow("target", v),
          lock,
        ) +
        (d.reward === "Argent"
          ? num(
              "Part du cash prize (%)",
              "amount",
              d.amount,
              0.01,
              100,
              lock,
              0.01,
            )
          : txt(
              "Nom du lot",
              "label",
              d.label,
              'required maxlength="100" ' + (lock ? "disabled" : ""),
            ));
      remove = idx !== null && !lock;
      if (lock) submit = "";
    }
    dialog.innerHTML =
      '<form class="projectform" id="tn-form"><div class="sheethead"><h2 id="tn-dialog-title">' +
      esc(tt(title)) +
      "</h2>" +
      ic("Fermer", "close", "xmark") +
      '</div><div class="modalbody stack">' +
      body +
      '<p class="error" id="tn-error" role="alert"></p></div><div class="modalfoot">' +
      (remove
        ? ic("Supprimer", "remove", "trash", "quiet square tn-remove")
        : "") +
      btn(submit ? "Annuler" : "Fermer", "close") +
      (submit
        ? '<button type="submit" class="btn primary">' +
          esc(tt(submit)) +
          "</button>"
        : "") +
      "</div></form>";
    presentForm();
  }
  const fail = (msg) => {
    $("#tn-error").textContent = tournamentIssue(msg);
    presentForm();
    return false;
  };
  function submit(e) {
    e.preventDefault();
    if (!draft || closing) return;
    if (draft.kind === "delete") {
      deleteTournament(draft);
      return;
    }
    const t = tour(),
      d = draft,
      m = t && T.evaluate(t);
    const put = (list, value) =>
      d.idx === null ? list.push(value) : list.splice(d.idx, 1, value);
    if (d.kind === "new") {
      if (!d.name.trim()) return fail("Indiquez un nom.");
      const name = d.name.trim();
      closeDialog();
      createTournament(name);
      return;
    } else if (d.kind === "team") {
      const tm = {
        name: d.name.trim(),
        players: d.players.map((p) => p.trim()),
        confirmed: d.confirmed,
      };
      const next = {
        ...t,
        teams: t.teams.map((team, i) => (i === d.idx ? tm : team)),
      };
      if (!tm.name) return fail("Indiquez un nom.");
      if (tm.confirmed && T.issues(next, d.idx))
        return fail(tournamentIssue(T.issues(next, d.idx)) + ".");
      t.teams[d.idx] = tm;
    } else if (d.kind === "bo" || (d.kind === "match" && !t.started)) {
      if (!T.validBO(+d.bo))
        return fail("Indiquez un nombre impair entre 1 et 999.");
      if (d.kind === "bo") t.bo = +d.bo;
      else t.overrides[d.id] = +d.bo;
    } else if (d.kind === "match") {
      const r = m.resolved.get(d.id);
      if (!t.started || !r.available || r.done) return;
      if (r.lobby) {
        if (new Set(d.lobby.map((v) => +v[0])).size !== t.count)
          return fail("Attribuez une place différente à chaque équipe.");
        t.lobbies[d.id] = d.lobby.map(([p, k]) => [+p, +k]);
      } else {
        if (d.score.every((v) => +v === r.need))
          return fail("Les deux équipes ne peuvent pas remporter la série.");
        t.scores[d.id] = d.score.map(Number);
      }
    } else if (d.kind === "start") {
      if (blocker(t)) return fail(blocker(t));
      t.started = new Date().toISOString();
      state.tourTab = "Tableau";
    } else if (d.kind === "day") {
      if (d.to <= d.from) return fail("La fin doit suivre l’ouverture.");
      if (t.days.some((v, i) => i !== d.idx && v.date === d.date))
        return fail("Cette date est déjà prévue.");
      const days = [...t.days];
      put(days, { date: d.date, from: d.from, to: d.to });
      days.sort((a, b) => a.date.localeCompare(b.date));
      const breaks = t.breaks.map((b) =>
        b.at && b.date === t.days[d.idx]?.date ? { ...b, date: d.date } : b,
      );
      try {
        T.check({ ...t, days, breaks });
      } catch (e) {
        return fail(e.message);
      }
      t.days = days;
      t.breaks = breaks;
    } else if (d.kind === "break") {
      if (!d.label.trim()) return fail("Nommez la pause.");
      const pause = {
        label: d.label.trim(),
        minutes: +d.minutes,
        after: +d.after || 0,
        ...(d.at ? { at: d.at, date: d.date } : {}),
      };
      const breaks = [...t.breaks];
      put(breaks, pause);
      try {
        T.check({ ...t, breaks });
      } catch (e) {
        return fail(e.message);
      }
      t.breaks = breaks;
    } else if (d.kind === "award") {
      if (d.reward !== "Argent" && !d.label.trim())
        return fail("Nommez le lot.");
      put(t.awards, {
        kind: d.reward,
        label: d.label.trim(),
        target: d.target,
        amount: d.reward === "Argent" ? +d.amount : 0,
      });
    }
    closeDialog();
    commit();
  }
  dialog.addEventListener("submit", submit);
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $(".popover", dialog)) {
      e.stopPropagation();
      e.preventDefault();
      closeChoices();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches(".tn-page input[data-tv]")) {
      e.preventDefault();
      e.target.blur();
    }
  });
  dialog.addEventListener("close", finishDialog);
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeDialog();
  });
  dialog.addEventListener("click", (e) => {
    if (e.target !== dialog) return;
    const b = dialog.getBoundingClientRect();
    if (
      e.clientX < b.left ||
      e.clientX > b.right ||
      e.clientY < b.top ||
      e.clientY > b.bottom
    )
      closeDialog();
  });
  dialog.addEventListener("input", (e) => {
    if (!draft) return;
    const el = e.target,
      k = el.dataset.tv,
      ck = el.dataset.tt;
    if (ck) {
      draft[ck] = el.checked;
      return;
    }
    if (!k) return;
    const value = el.value;
    if (k.startsWith("player")) draft.players[+k.slice(6)] = value;
    else if (k.startsWith("score")) draft.score[+k.slice(5)] = value;
    else if (k.startsWith("place")) draft.lobby[+k.slice(5)][0] = value;
    else if (k.startsWith("kills")) draft.lobby[+k.slice(5)][1] = value;
    else draft[k] = value;
  });
  document.addEventListener("input", (e) => {
    if (!e.target.hasAttribute("data-team-search")) return;
    teamFilter = e.target.value;
    const t = tour(),
      matches = t.teams
        .map((tm, i) => ({ tm, i }))
        .filter(({ tm }) =>
          [tm.name, ...tm.players].some((s) =>
            s.toLocaleLowerCase().includes(teamFilter.toLocaleLowerCase()),
          ),
        );
    $("#tn-roster").innerHTML = teamRows(t, matches);
  });
  document.addEventListener("change", (e) => {
    const el = e.target;
    if (!el.closest(".tn-page")) return;
    const t = tour(),
      k = el.dataset.tv,
      ck = el.dataset.tt;
    if (k) {
      if (!el.checkValidity() || (!el.value.trim() && k !== "discipline")) {
        el.reportValidity();
        el.value = t[k];
        return;
      }
      t[k] = el.type === "number" ? el.valueAsNumber : el.value.trim();
      if (k === "count") {
        T.resize(t, tt("Équipe"));
        t.overrides = {};
      }
    } else if (ck) {
      t[ck] = el.checked;
      if (ck === "reset" && !t.reset) delete t.overrides.RESET;
    } else return;
    save();
    if (k === "name") $(".tn-page h1").textContent = t.name;
    if (k === "discipline")
      $(".tn-page .pagehead p").textContent = [
        t.example ? tt("Exemple") : null,
        discipline(t),
        t.size + "v" + t.size,
        tt(T.formats[t.format]),
      ]
        .filter(Boolean)
        .join(" · ");
    if (k === "name") {
      showEditor();
      const ac = $('[data-choice="tn_active"]');
      ac.firstElementChild.textContent = t.name;
      ac.setAttribute("aria-label", tt("Tournoi") + " · " + t.name);
      choicesMap.get("tn_active").items.find((v) => v.v === t.id).label =
        t.name;
    }
    if (k === "count" || k === "prize" || k === "heats" || ck) refresh();
    else {
      const panel = $(".tn-aside");
      if (panel) panel.outerHTML = summary(t, T.evaluate(t));
    }
  });
  async function planningPdf(t, m, plan) {
    const { PDFDocument, StandardFonts, rgb } = await loadPdf();
    const pdf = await PDFDocument.create(),
      normal = await pdf.embedFont(StandardFonts.Helvetica),
      bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    pdf.setTitle("Planning · " + t.name);
    pdf.setCreator("Rikai");
    const ink = rgb(0.1, 0.1, 0.12),
      muted = rgb(0.35, 0.35, 0.39),
      line = rgb(0.84, 0.84, 0.86);
    const canvas = document.createElement("canvas"),
      ctx = canvas.getContext("2d");
    let page,
      y,
      last = false;
    const text = async (str, x, yy, size = 10, strong = false, color = ink) => {
      str = String(str).replace(/[\r\n\t]/g, " ");
      const font = strong ? bold : normal;
      try {
        font.encodeText(str);
        page.drawText(str, { x, y: yy, font, size, color });
        return;
      } catch {}
      const scale = 3;
      ctx.font = (strong ? "bold " : "") + size * scale + "px sans-serif";
      canvas.width = Math.ceil(ctx.measureText(str).width) + 6;
      canvas.height = size * scale * 1.6;
      ctx.font = (strong ? "bold " : "") + size * scale + "px sans-serif";
      ctx.fillStyle = "#242428";
      ctx.fillText(str, 0, size * scale);
      const img = await pdf.embedPng(canvas.toDataURL());
      page.drawImage(img, {
        x,
        y: yy + size - canvas.height / scale,
        width: canvas.width / scale,
        height: canvas.height / scale,
      });
    };
    const wrapText = (str, width, size) => {
      ctx.font = size + "px sans-serif";
      let out = [],
        s = "";
      for (const ch of str) {
        if (s && ctx.measureText(s + ch).width > width) {
          out.push(s.trimEnd());
          s = "";
        }
        s += ch;
      }
      if (s) out.push(s);
      return out;
    };
    async function addPage() {
      page = pdf.addPage([595, 842]);
      y = 788;
      for (const part of wrapText(t.name, 480, 19)) {
        await text(part, 40, y, 19, true);
        y -= 23;
      }
      await text(
        tt("Planning") +
          " · " +
          tt(T.formats[t.format]) +
          " · " +
          tt("{0} équipes", t.count) +
          " · " +
          tt("Hypothèse haute"),
        40,
        y,
        10,
        false,
        muted,
      );
      y -= 30;
      await text(tt("Horaire"), 40, y, 9, true);
      await text(tt("Rencontre / pause"), 146, y, 9, true);
      await text(tt("Durée"), 510, y, 9, true);
      y -= 14;
      page.drawLine({
        start: { x: 40, y },
        end: { x: 555, y },
        color: line,
        thickness: 0.8,
      });
      y -= 18;
      await text("Rikai", 40, 24, 9, false, muted);
      await text(
        tt("Page") + " " + pdf.getPageCount(),
        505,
        24,
        9,
        false,
        muted,
      );
    }
    await addPage();
    for (const block of plan.blocks) {
      const r = block.match ? m.resolved.get(block.match) : null;
      const lines = wrapText(
          (block.match ? tt("Match nº {0}", block.number) + " · " : "") +
            eventName(t, m, block),
          320,
          10,
        ),
        detail = r
          ? localStage(r.lane) +
            " · " +
            r.id +
            (r.lobby ? "" : " · BO" + r.bo) +
            (r.conditional ? " · " + tt("Si nécessaire") : "")
          : tt("Pause");
      if (y - (lines.length * 14 + 42) < 52) {
        await addPage();
        last = false;
      }
      if (last !== block.date) {
        last = block.date;
        await text(
          block.date ? dateLabel(block.date, true) : tt("Hors créneaux"),
          40,
          y,
          11,
          true,
        );
        y -= 21;
      }
      await text(
        block.date ? hm(block.start) + " – " + hm(block.end) : tt("À placer"),
        40,
        y,
        9,
      );
      await text(duration(block.minutes), 510, y, 9);
      for (const part of lines) {
        await text(part, 146, y);
        y -= 14;
      }
      await text(detail, 146, y, 8, false, muted);
      y -= 16;
    }
    return new Blob([await pdf.save()], { type: "application/pdf" });
  }
  function exportMenu(button) {
    popover(
      button,
      "menu",
      [
        ["json", "Tournoi complet", "JSON"],
        ["csv", "Planning", "CSV"],
        ["pdf", "Planning", "PDF"],
      ]
        .map(
          ([v, label, ext]) =>
            '<button role="menuitem" data-act="tn:download:' +
            v +
            '">' +
            tt(label) +
            "<small>" +
            ext +
            "</small></button>",
        )
        .join(""),
    );
  }
  async function download(type, t = tour()) {
    const m = T.evaluate(t),
      plan = T.schedule(t, m);
    const stem =
      t.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").trim() || "Tournoi";
    let blob;
    if (type === "json")
      blob = new Blob(
        [
          JSON.stringify(
            { schema: "rikai.tournament", version: 1, tournament: t },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      );
    else if (type === "csv") {
      const cells = [
        [
          "Date",
          "Début",
          "Fin",
          "Minutes",
          "Phase",
          "Match",
          "BO",
          "Équipe A",
          "Équipe B",
          "Événement",
          "Conditionnel",
        ].map((v) => tt(v)),
      ];
      for (const b of plan.blocks) {
        const r = m.resolved.get(b.match),
          pair = r && !r.lobby ? names(t, r) : ["", ""];
        cells.push([
          b.date || "",
          b.date ? hm(b.start) : "",
          b.date ? hm(b.end) : "",
          b.minutes,
          localStage(r?.lane || "Pause"),
          b.match || "",
          r && !r.lobby ? r.bo : "",
          ...pair,
          (b.match ? tt("Match nº {0}", b.number) + " · " : "") +
            eventName(t, m, b),
          b.conditional ? tt("Oui") : "",
        ]);
      }
      const csv = (v) => {
        let s = String(v);
        if (/^\s*[=+@-]|^[\t\r\n]/.test(s)) s = "'" + s;
        return '"' + s.replace(/"/g, '""') + '"';
      };
      blob = new Blob(
        ["\uFEFF", cells.map((r) => r.map(csv).join(";")).join("\r\n")],
        { type: "text/csv;charset=utf-8" },
      );
    } else if (type === "pdf") blob = await planningPdf(t, m, plan);
    saveBlob(
      blob,
      stem + (type === "json" ? "" : " - " + tt("Planning")) + "." + type,
    );
  }
  const file = $("#tn-file");
  file.addEventListener("change", async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    try {
      if (f.size > 4 * 1024 * 1024) throw Error("Le fichier dépasse 4 Mo.");
      const json = JSON.parse(await f.text());
      if (json.schema !== "rikai.tournament" || json.version !== 1)
        throw Error("Format de tournoi non reconnu.");
      const item = T.check(json.tournament);
      item.id = T.uid();
      delete item.example;
      book.items.push(item);
      switchTour(item.id);
      notify("Tournoi importé.");
    } catch (error) {
      notify(tt("Import impossible") + " · " + tt(error.message));
    }
  });
  document.addEventListener("click", (e) => {
    const button = e.target.closest('button[data-act^="tn:"]');
    if (!button || button.disabled) return;
    const [, op, arg] = button.dataset.act.split(":"),
      t = tour(),
      idx = arg === "new" ? null : Number(arg);
    if (op === "open") {
      switchTour(arg);
      return;
    }
    if (op === "close") {
      closeDialog();
      return;
    }
    if (op === "voice") {
      if (VoiceDock.session !== null) {
        $("#voice-dock [data-dock=stop]").focus({ preventScroll: true });
        return;
      }
      window.ipc?.postMessage(
        "tournament-voice:" + JSON.stringify(voiceContext()),
      );
      return;
    }
    if (op === "new" && window.ipc) {
      VoiceDock.lockNew();
      window.ipc.postMessage("tournament-new");
      return;
    }
    if (op === "new") {
      open("new", { name: "" });
      return;
    }
    if (op === "more") {
      popover(
        button,
        "menu",
        [
          ["duplicate", "Dupliquer le tournoi"],
          ["import", "Importer un tournoi JSON"],
          ["filemenu", "Exporter…"],
          ["delete", "Supprimer le tournoi"],
        ]
          .map(
            ([a, label]) =>
              '<button role="menuitem" data-act="tn:' +
              a +
              '">' +
              tt(label) +
              "</button>",
          )
          .join(""),
      );
      return;
    }
    if (op === "delete" && t) {
      open("delete", { id: t.id, name: t.name });
      return;
    }
    if (op === "filemenu") {
      const trigger = $(".tn-more");
      closeChoices(false);
      exportMenu(trigger);
      return;
    }
    if (op === "duplicate") {
      closeChoices(false);
      const item = duplicateTournament(t);
      book.items.push(item);
      switchTour(item.id);
      notify("Configuration dupliquée.");
      return;
    }
    if (op === "import") {
      closeChoices(false);
      file.click();
      return;
    }
    if (op === "exports") {
      exportMenu(button);
      return;
    }
    if (op === "download") {
      closeChoices();
      download(arg).catch(() =>
        notify("Export interrompu. Veuillez réessayer."),
      );
      return;
    }
    if (op === "teams" || op === "prizes") {
      go(op === "teams" ? "Équipes" : "Récompenses");
      tabChanged();
      return;
    }
    if (op === "prev" || op === "next") {
      matchPage += op === "next" ? 1 : -1;
      refresh();
      return;
    }
    if (op === "ranking" || op === "start") {
      open(op);
      return;
    }
    if (op === "team") {
      const tm = t.teams[idx];
      open("team", { idx, ...tm, players: [...tm.players] });
      return;
    }
    if (op === "match") {
      const r = T.evaluate(t).resolved.get(arg);
      open("match", {
        id: arg,
        bo: r.bo,
        score: r.score ? [...r.score] : [],
        lobby: r.lobby
          ? t.lobbies[arg]?.map((v) => [...v]) || t.teams.map(() => ["", 0])
          : null,
      });
      return;
    }
    if (op === "day") {
      if (idx === null && t.days.length >= 60) {
        notify("Maximum de 60 journées.");
        return;
      }
      const last = t.days.at(-1),
        d = new Date(last.date + "T12:00:00");
      d.setDate(d.getDate() + 1);
      open("day", {
        idx,
        ...(idx === null
          ? { date: T.localDate(d), from: last.from, to: last.to }
          : t.days[idx]),
      });
      return;
    }
    if (op === "break") {
      if (idx === null && t.breaks.length >= 100) {
        notify("Maximum de 100 pauses.");
        return;
      }
      open("break", {
        idx,
        ...(idx === null
          ? { label: tt("Pause"), minutes: 10, after: 1 }
          : t.breaks[idx]),
      });
      return;
    }
    if (op === "award") {
      if (idx === null && t.awards.length >= 256) {
        notify("Maximum de 256 récompenses.");
        return;
      }
      const a = t.awards[idx] || {
        kind: "Argent",
        target: "p1",
        amount: 100,
        label: "",
      };
      open("award", {
        idx,
        reward: a.kind,
        target: a.target,
        amount: a.amount,
        label: a.label,
      });
      return;
    }
    if (op === "remove" && draft) {
      const list = { day: t.days, break: t.breaks, award: t.awards }[
        draft.kind
      ];
      if (list && draft.idx !== null) {
        if (
          draft.kind === "day" &&
          t.breaks.some((b) => b.date === list[draft.idx].date)
        )
          return fail(
            "Déplacez les pauses de cette journée avant de la supprimer.",
          );
        list.splice(draft.idx, 1);
        closeDialog();
        commit();
      }
      return;
    }
    if (op === "date") {
      draft.date = arg;
      dialogBody();
      $(".tn-selected-day", dialog)?.focus();
      return;
    }
    if (op === "calprev" || op === "calnext") {
      const d = new Date(calMonth + "-01T12:00:00");
      d.setMonth(d.getMonth() + (op === "calnext" ? 1 : -1));
      calMonth = T.localDate(d).slice(0, 7);
      dialogBody();
      $('[data-act="tn:' + op + '"]', dialog).focus();
      return;
    }
  });
  let observer;
  function createTournament(name) {
    if (typeof name !== "string" || !name.trim() || name.trim().length > 100)
      return;
    const item = T.fresh(name.trim(), false, tt("Équipe"));
    book.items.push(item);
    switchTour(item.id, "Format");
  }

  function deleteTournament(d) {
    const target = book.items.find((item) => item.id === d.id);
    if (
      !target ||
      target.name !== d.name ||
      (d.voice && d.voice.session !== VoiceDock.session)
    ) {
      closeDialog();
      return;
    }
    const items = book.items.filter((item) => item.id !== target.id);
    const deletingActive = target.id === book.active;
    const next = {
      items,
      active: deletingActive ? (items.at(-1)?.id ?? null) : book.active,
    };
    try {
      persist(next);
    } catch {
      return fail("La suppression n’a pas pu être enregistrée.");
    }
    book = next;
    revision++;
    const feedback = tt("Tournoi supprimé · {0}", target.name);
    if (d.voice) {
      acknowledge(d.voice.session, d.voice.sequence, feedback);
      d.voice = null;
    }
    if (deletingActive && VoiceDock.session !== null) VoiceDock.cancel();
    closeDialog();
    if (deletingActive) showLibrary();
    else refresh();
    notify(feedback);
    if (library)
      $(".tn-catalog button, .tn-actions [data-act='tn:new']")?.focus({
        preventScroll: true,
      });
  }

  function duplicateTournament(t) {
    const item = JSON.parse(JSON.stringify(t));
    item.id = T.uid();
    item.name = t.name.slice(0, 92) + " (" + tt("copie") + ")";
    delete item.example;
    item.scores = {};
    item.lobbies = {};
    item.started = null;
    return item;
  }
  function voiceContext() {
    return {
      ...(!library && tour()
        ? TournamentVoice.context(tour(), T)
        : { name: null, today: T.localDate(new Date()) }),
      revision,
      inHub: library,
      tournamentId: library ? null : tour()?.id,
      tab: library ? null : state.tourTab,
      tournaments: book.items.map((t) => t.name),
    };
  }

  let pendingChange = null;
  function decideVoice(session, sequence, approved) {
    const pending = pendingChange;
    if (
      !pending ||
      pending.session !== session ||
      pending.sequence !== sequence
    )
      return;
    pendingChange = null;
    if (approved)
      applyVoice(session, sequence, pending.command, pending.revision, true);
    else acknowledge(session, sequence, tt("Format conservé."), false, false);
  }
  function acknowledge(
    session,
    sequence,
    feedback,
    retry = false,
    applied = true,
  ) {
    window.ipc?.postMessage(
      "tournament-applied:" +
        JSON.stringify({
          session,
          sequence,
          feedback,
          retry,
          context: { ...voiceContext(), applied },
        }),
    );
  }
  function namedTournament(name) {
    if ((name === true || name === "") && tour()) return tour();
    if (typeof name !== "string") throw Error("Élément introuvable.");
    const norm = (s) => s.normalize("NFKC").trim().toLocaleLowerCase();
    const matches = book.items.filter((t) => norm(t.name) === norm(name));
    if (matches.length !== 1) throw Error("Indiquez un nom de tournoi unique.");
    return matches[0];
  }
  function revealEdit(tab, matchId, edit, item, previous) {
    let target;
    if (matchId)
      target = $('[data-act="tn:match:' + CSS.escape(matchId) + '"]');
    for (const [key, action] of [
      ["days", "day"],
      ["breaks", "break"],
      ["awards", "award"],
    ]) {
      if (!edit[key] && !(key === "awards" && edit.cashSplit)) continue;
      const before = new Set(previous[key].map((row) => JSON.stringify(row)));
      const changed = item[key].findIndex(
        (row) => !before.has(JSON.stringify(row)),
      );
      const removed = edit[key]?.find((row) => row.remove)?.number;
      const index =
        removed && changed < 0
          ? Math.min(removed, item[key].length) - 1
          : changed;
      target = $(
        '[data-act="tn:' + action + ":" + (index < 0 ? "new" : index) + '"]',
      );
    }
    if (tab === "Équipes") {
      const index =
        edit.members?.at(-1)?.team ??
        edit.teams?.at(-1)?.number ??
        (edit.addTeam
          ? item.count
          : Math.min(edit.removeTeam || 1, item.count));
      target = $('[data-act="tn:team:' + (index - 1) + '"]');
    }
    if (!target && edit.settings) {
      for (const key of Object.keys(edit.settings).reverse()) {
        const k = CSS.escape(key);
        target = $(
          '[data-tv="' +
            k +
            '"], [data-tt="' +
            k +
            '"], [data-choice="tn_' +
            k +
            '"]',
        );
        if (target) {
          target = target.closest("label,.field") || target;
          break;
        }
      }
    }
    target ||= $(".tn-work");
    if (target) {
      target.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
      target.classList.add("tn-voice-changed");
    }
  }

  async function applyVoice(
    session,
    sequence,
    command,
    expectedRevision = null,
    approved = false,
  ) {
    if (VoiceDock.session !== session) return;
    if (
      VoiceDock.defer(sequence, () =>
        applyVoice(session, sequence, command, expectedRevision, approved),
      )
    )
      return;
    if (expectedRevision != null && expectedRevision !== revision) {
      // Reinterpret against the manually saved state. Approval belongs only to the
      // proposal the user saw, so an outdated confirmation requires a new command.
      acknowledge(
        session,
        sequence,
        approved ? tt("Le tournoi a changé. Répétez la consigne.") : "",
        !approved,
        false,
      );
      return;
    }
    let feedback;
    try {
      const current = tour();
      if ("deleteTournament" in command || "renameTournament" in command) {
        if (Object.keys(command).length !== 1)
          throw Error("Consigne non reconnue.");
        const renaming = "renameTournament" in command;
        const reference = renaming
          ? command.renameTournament?.target
          : command.deleteTournament;
        if (
          reference !== true &&
          (typeof reference !== "string" || !reference.trim())
        )
          throw Error("Indiquez un nom de tournoi unique.");
        if (reference === true && library && book.items.length !== 1)
          throw Error("Indiquez un nom de tournoi unique.");
        const target = namedTournament(reference);
        if (renaming) {
          const name = command.renameTournament.name;
          if (
            typeof name !== "string" ||
            !name.trim() ||
            name.trim().length > 100
          )
            throw Error("Indiquez un nom de 1 à 100 caractères.");
          const renamed = { ...target, name: name.trim() };
          const next = {
            ...book,
            items: book.items.map((item) => (item === target ? renamed : item)),
          };
          try {
            persist(next);
          } catch {
            throw Error(
              "Sauvegarde locale indisponible. Exportez votre tournoi en JSON.",
            );
          }
          book = next;
          revision++;
          if (target === current && !library) {
            showEditor();
            go("Format");
            revealEdit("Format", null, { settings: { name } }, renamed, target);
          } else refresh();
          acknowledge(
            session,
            sequence,
            tt("Tournoi renommé · {0}", renamed.name),
          );
        } else {
          VoiceDock.send("hold", { sequence });
          open("delete", {
            id: target.id,
            name: target.name,
            voice: { session, sequence },
          });
        }
        return;
      }
      if ("navigate" in command || "openTournament" in command) {
        const tab = command.navigate ?? "Tableau";
        if (
          !Object.keys(command).every((key) =>
            ["navigate", "openTournament", "focus"].includes(key),
          )
        )
          throw Error("Consigne non reconnue.");
        if (tab === "Tournois" && Object.keys(command).length === 1) {
          showLibrary();
          acknowledge(session, sequence, tt("Tournois"));
          return;
        }
        if (!tabs.some(([name]) => name === tab))
          throw Error("Consigne non reconnue.");
        const focusSelectors = {
          Planning: {
            breaks: '[data-act="tn:break:new"]',
            days: '[data-act="tn:day:new"]',
            order: ".tn-plan-note",
          },
          Récompenses: {
            prize: '[data-tv="prize"]',
            awards: '[data-act="tn:award:new"]',
            currency: '[data-choice="tn_currency"]',
          },
          Format: {
            minutes: '[data-tv="minutes"]',
            count: '[data-tv="count"]',
            size: '[data-choice="tn_size"]',
            game: '[data-choice="tn_game"]',
            bo: '[data-choice="tn_bo"]',
            reset: '[data-tt="reset"]',
            groups: '[data-choice="tn_groups"]',
            qualifiers: '[data-choice="tn_qualifiers"]',
            heats: '[data-tv="heats"]',
            killValue: '[data-tv="killValue"]',
          },
        };
        let selector;
        if ("focus" in command) {
          if (!Object.hasOwn(focusSelectors[tab] || {}, command.focus))
            throw Error("Consigne non reconnue.");
          selector = focusSelectors[tab][command.focus];
        }
        if ("openTournament" in command) {
          if (
            typeof command.openTournament !== "string" ||
            !command.openTournament.trim()
          )
            throw Error("Indiquez un nom de tournoi unique.");
          switchTour(namedTournament(command.openTournament).id, tab, true);
        } else {
          if (!current) throw Error("Aucun tournoi.");
          if (library && book.items.length > 1)
            throw Error("Indiquez un nom de tournoi unique.");
          if (library) showEditor();
          go(tab);
        }
        const field = selector && $(selector);
        const point =
          field?.closest(".field, .tn-section") || $(".strip-scroll");
        if (field) point.classList.add("tn-voice-changed");
        point?.scrollIntoView({
          block: "nearest",
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "instant"
            : "smooth",
        });
        acknowledge(
          session,
          sequence,
          [
            command.openTournament,
            tt(tab),
            selector && !field
              ? tt("Ce réglage est indisponible pour ce format.")
              : "",
          ]
            .filter(Boolean)
            .join(" · "),
        );
        return;
      }
      if (!current && !command.create) throw Error("Aucun tournoi.");
      const { duplicate, export: output, needsDouble, ...edit } = command;
      if (output) {
        if (
          !["csv", "pdf", "json"].includes(output.type) ||
          Object.keys(edit).length ||
          duplicate
        )
          throw Error("Consigne non reconnue.");
        const chosen = namedTournament(output.name ?? true);
        await download(output.type, chosen);
        acknowledge(
          session,
          sequence,
          chosen.name +
            " · " +
            tt("Exporter le tournoi") +
            " · " +
            output.type.toUpperCase(),
        );
        return;
      }
      const base = duplicate
        ? duplicateTournament(namedTournament(duplicate))
        : (current ?? sample);
      if (duplicate && edit.create) throw Error("Consigne non reconnue.");
      const prior = edit.create ? "single" : base.format;
      const incompatible = needsDouble || edit.settings?.reset === true;
      if (incompatible && (edit.settings?.format ?? prior) !== "double") {
        if (!approved) {
          if (base.started && !edit.create)
            throw Error("Le tournoi a déjà commencé.");
          pendingChange = { session, sequence, command, revision };
          VoiceDock.confirm(
            sequence,
            tt(
              "Le lower bracket et le reset de grande finale nécessitent une double élimination. Passer à ce format ?",
            ),
          );
          return;
        }
        edit.settings = { reset: false, ...edit.settings, format: "double" };
      }
      if (needsDouble && !Object.keys(edit).length)
        edit.settings = { format: "double" };
      const { item, tab, matchId } =
        duplicate && !Object.keys(edit).length
          ? { item: base, tab: "Tableau" }
          : TournamentVoice.apply(base, edit, T, tt("Équipe"));
      if (item.id !== current?.id) {
        book.items.push(item);
        book.active = item.id;
        lane = "";
        teamFilter = "";
        showEditor();
        state.tourTab = tab;
        matchPage = 0;
      } else {
        book.items[book.items.indexOf(current)] = item;
        if (!library && item.name !== current.name) showEditor();
      }
      if (library) showEditor();
      state.tourTab = tab;
      if (tab === "Équipes") teamFilter = "";
      if (matchId) {
        const row = T.evaluate(item).resolved.get(matchId);
        lane = row.lane;
        matchPage = row.round - 1;
      }
      commit(false);
      revealEdit(tab, matchId, edit, item, base);
      const details = [];
      const settings = edit.settings || {};
      if ("game" in settings || "discipline" in settings)
        details.push(discipline(item));
      if ("format" in settings) details.push(tt(T.formats[item.format]));
      if ("size" in settings) details.push(item.size + "v" + item.size);
      if ("bo" in settings)
        details.push(tt("BO par défaut") + " · BO" + item.bo);
      if ("reset" in settings)
        details.push(
          tt("Reset de grande finale") + " · " + tt(item.reset ? "Oui" : "Non"),
        );
      for (const [k, label] of Object.entries({
        minutes: "Minutes par manche",
        count: "Nombre d’équipes",
        groups: "Poules",
        qualifiers: "Qualifiés par poule",
        heats: "Nombre de manches",
        killValue: "Points par élimination",
      })) {
        if (k in settings) details.push(tt(label) + " · " + item[k]);
      }
      if ("battleMode" in settings)
        details.push(
          tt(
            item.battleMode === "points" ? "Points cumulés" : "Placement final",
          ),
        );
      if ("prize" in settings || "currency" in settings || edit.cashSplit)
        details.push(money(item, item.prize));
      if (edit.start) details.push(tt("En cours"));

      // Report the affected rows, including removals and edits near the top of a long schedule.
      function changedRows(key, describe) {
        const before = new Set(base[key].map((row) => JSON.stringify(row)));
        const after = new Set(item[key].map((row) => JSON.stringify(row)));
        const changes = item[key].filter(
          (row) => !before.has(JSON.stringify(row)),
        );
        if (changes.length) details.push(...changes.slice(0, 5).map(describe));
        else
          details.push(
            ...base[key]
              .filter((row) => !after.has(JSON.stringify(row)))
              .slice(0, 5)
              .map((row) => "− " + describe(row)),
          );
      }
      if (edit.cashSplit || edit.awards)
        changedRows(
          "awards",
          (a) =>
            (a.target.startsWith("p")
              ? "Top " + a.target.slice(1)
              : item.teams[+a.target.slice(1)]?.name || tt("Équipe")) +
            " · " +
            (a.kind === "Argent" ? a.amount + " %" : a.label),
        );
      if (edit.days)
        changedRows(
          "days",
          (d) => dateLabel(d.date) + " " + d.from + "–" + d.to,
        );
      if (edit.breaks)
        changedRows("breaks", (b) =>
          [
            b.label,
            b.date && dateLabel(b.date),
            b.at || (b.after && tt("Après le match {0}", b.after)),
            duration(b.minutes),
          ]
            .filter(Boolean)
            .join(" · "),
        );
      if (edit.series || edit.matches) {
        for (const spec of edit.series || []) {
          const label = {
            eighth: "Huitièmes",
            quarter: "Quarts de finale",
            semi: "Demi-finales",
            final: "Finale",
            grand: "Grande finale",
            reset: "Reset éventuel",
          }[spec.stage];
          if (label) details.push(tt(label) + " · BO" + spec.bo);
        }
        if (!details.length)
          for (const id of Object.keys(item.overrides)
            .filter((id) => item.overrides[id] !== base.overrides[id])
            .slice(0, 5))
            details.push(id + " · BO" + item.overrides[id]);
        for (const match of edit.matches || []) {
          const ref = match.id ?? tt("Match nº {0}", match.number);
          if ("score" in match)
            details.push(
              ref + " · " + (match.score?.join("–") || tt("Score") + " —"),
            );
          if (match.bo === null) details.push(ref + " · BO" + item.bo);
          if (match.lobby)
            details.push(
              (match.id ?? tt("Match nº {0}", match.number)) +
                " · " +
                tt("Classement"),
            );
        }
      }
      if (edit.addTeam) details.push(edit.addTeam.name);
      if (edit.removeTeam)
        details.push("− " + base.teams[edit.removeTeam - 1].name);
      for (const tm of edit.teams || [])
        details.push(item.teams[tm.number - 1].name);
      for (const member of edit.members || [])
        details.push(item.teams[member.team - 1].name + " · " + member.name);
      feedback = [item.name, ...details].join(" · ");
    } catch (error) {
      acknowledge(
        session,
        sequence,
        tournamentIssue(error.message),
        false,
        false,
      );
      return;
    }
    acknowledge(session, sequence, feedback);
  }

  function translateDialog() {
    if (draft && !closing) dialogBody();
  }
  function after() {
    VoiceDock.controls();
    observer?.disconnect();
    const board = $(".tn-bracket");
    if (board) {
      observer = new ResizeObserver(draw);
      observer.observe(board);
      requestAnimationFrame(draw);
    }
  }
  return {
    page,
    tabChanged,
    showLibrary,
    nativeFormAction,
    pane,
    after,
    translateDialog,
    createTournament,
    applyVoice,
    decideVoice,
    choices: (k) => choicesMap.get(k).items,
    value: (k) => choicesMap.get(k).value,
    selectValue,
  };
})();
