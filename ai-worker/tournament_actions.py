"""Resolve navigation and edits against the editor's last acknowledged tournament."""

import re
from tournament_commands import BO, planning_command, clocks, fold, numbers, spoken_date

TABS = {
    "Tableau": r"tableau|bracket|table",
    "Format": r"format|configuration",
    "Équipes": r"equipes?|teams?|effectifs?|rosters?",
    "Planning": r"planning|planigne|calendrier|schedule",
    "Récompenses": r"recompenses?|lots?|prizes?|awards?|rewards?",
}
LISTS = {
    "breaks": r"pauses?|poses?|breaks?|intermissions?|introductions?|intros?",
    "days": r"journees?|jours?|days?",
    "awards": r"recompenses?|lots?|awards?|prizes?|rewards?",
}
REMOVE = r"(?:retir(?:ent|e[rz]?)|supprim(?:e[rz]?)|effac(?:e[rz]?)|enlev(?:e[rz]?)|delete|remove|clear)"
UPDATE = r"(?:modifi(?:e[rz]?)|chang(?:e[rz]?)|renomm(?:e[rz]?)|deplac(?:e[rz]?)|decal(?:e[rz]?)|mets?|passe|fixe|move|rename|set|update|edit)"
MISSING = "Précisez le nom ou le numéro de l’élément."
NUMBER = r"(?:n(?:[°º]|o\b)|numero|number|#)?\s*(\d+)\b"


def normalized(text):
    return " ".join(re.findall(r"[^\W_]+", fold(text)))


def mentioned(label, text):
    return bool(label and f" {normalized(label)} " in f" {normalized(text)} ")


def tab_command(s):
    match = re.fullmatch(
        r"(?:va(?:s)?|aller|rends[- ]toi|passe|ouvre|affiche|montre(?:[- ]moi)?|go|open|show|switch)"
        r"\s+(?:(?:sur|dans|a|to|the|le|la|les|aux|du|de|des|section|onglet|tab|page)\s+|l['’])*"
        r"(" + "|".join(TABS.values()) + r")",
        s,
    )
    if match:
        return {
            "navigate": next(
                key for key, pattern in TABS.items() if re.fullmatch(pattern, match[1])
            )
        }
    return None


def removal_requested(text):
    return re.search(r"\b" + REMOVE + r"\b", fold(text)) is not None


def row_reference(key, phrase, context):
    rows = context.get(key, [])
    s = numbers(phrase)
    indexed = re.search(r"\b(?:" + LISTS[key] + r")\s+" + NUMBER, s)
    if indexed:
        n = int(indexed[1])
        if 1 <= n <= len(rows):
            return n
        raise ValueError(MISSING)
    # Category words in "retire la pause Inconnue" do not identify a row
    # called "Pause". A bare category identifies a row only when it is unique.
    target = re.split(r"\b(?:" + REMOVE + "|" + UPDATE + r")\b", s, maxsplit=1)[
        -1
    ].strip()
    plain = re.fullmatch(
        r"(?:(?:the|le|la|cette|ce|this) |l')?(?:" + LISTS[key] + r")", target
    )
    if plain and len(rows) == 1:
        return 1
    labels = [r.get("label", "") for r in rows]
    if key == "days":
        date = spoken_date(s, context)
        matches = [i for i, row in enumerate(rows, 1) if row["date"] == date]
    else:
        matches = []
        for i, label in enumerate(labels, 1):
            if not mentioned(label, phrase):
                continue
            if re.fullmatch(LISTS[key], normalized(label)) and not plain:
                quoted = re.search(r'[«"]' + re.escape(label) + r'[»"]', phrase, re.I)
                # "la pause Introduction" names the row; "la pause Inconnue"
                # uses "pause" as the category rather than an item name.
                named = re.search(
                    r"(?:pause|break|lot|reward|prize)\s+"
                    + re.escape(normalized(label))
                    + r"\b",
                    normalized(target),
                )
                if not (quoted or named or normalized(target) == normalized(label)):
                    continue
            matches.append(i)
        # “Pause technique” should win over a separate pause called “Pause”.
        if matches:
            matches = [
                i
                for i in matches
                if not any(
                    i != j
                    and normalized(labels[i - 1]) != normalized(labels[j - 1])
                    and mentioned(labels[i - 1], labels[j - 1])
                    for j in matches
                )
            ]
        elif key == "awards":
            place = re.search(r"\btop\s*(\d+)\b", s)
            matches = [
                i
                for i, row in enumerate(rows, 1)
                if place and row["target"] == "p" + place[1]
            ]
    if len(matches) != 1:
        raise ValueError(MISSING)
    return matches[0]


def list_command(text, s, context):
    removal = removal_requested(text)
    verb = re.search(r"\b(?:" + REMOVE + "|" + UPDATE + r")\b", s)
    if not verb:
        return None
    # Prefer the object after the verb (“dans le planning, retire la pause”).
    clause = s[verb.end() :]
    key = next(
        (
            k
            for part in (clause, s[: verb.start()])
            for k, pattern in LISTS.items()
            if re.search(r"\b(?:" + pattern + r")\b", part)
        ),
        None,
    )
    if not key and removal:
        # A quoted or spoken label can be sufficient without the word "pause".
        candidates = [
            k
            for k in ("breaks", "awards")
            if any(
                mentioned(row.get("label", ""), clause) for row in context.get(k, [])
            )
        ]
        if len(candidates) > 1:
            raise ValueError(MISSING)
        key = next(iter(candidates), None)
    if not key:
        return None
    if (
        key == "awards"
        and re.search(r"cash[ -]?pri[sz]e|prize pool", s)
        and "top" not in s
    ):
        return None
    if (
        not removal
        and key == "awards"
        and not re.search(r"renomm|modifi|change|update|rename|deplace", s)
    ):
        return None
    if removal and re.search(
        r"\b(?:toutes? les|tous les|all(?: the)?)\s+(?:" + LISTS[key] + r")\b", s
    ):
        if key == "days":
            raise ValueError("Conservez au moins une journée.")
        return {
            key: [
                {"number": i, "remove": True}
                for i in range(1, len(context.get(key, [])) + 1)
            ]
        }
    name_change = re.search(
        r"\b(?:renomme[rz]?|rename)\b.+?\s+(?:en|to|as)\s+(.+)$", text, re.I
    )
    reference = text[: name_change.start(1)] if name_change else text
    # “Mets une pause de 10 minutes” is an addition. A modification must name an existing row.
    if (
        not removal
        and re.search(r"\b(?:1|une?|a|an)\s+(?:" + LISTS[key] + r")\b", clause)
        and not name_change
    ):
        return None
    index = row_reference(key, reference, context)
    edit = {"number": index}
    if removal:
        edit["remove"] = True
    elif name_change and key != "days":
        edit["label"] = name_change[1].strip(' "«».')
    else:
        times = clocks(s)
        day = spoken_date(s, context)
        if key == "days":
            if len(times) == 2:
                edit.update({"from": times[0], "to": times[1]})
            if day and re.search(r"\b(?:journee|day)\s+" + NUMBER, s):
                edit["date"] = day
        elif key == "breaks":
            minutes = re.search(r"\b(\d+)\s*min(?:utes?)?\b", s)
            after = re.search(
                r"(?:apres|after)\s+(?:(?:le|the)\s+)?(?:match|rencontre)\s*" + NUMBER,
                s,
            )
            if minutes:
                edit["minutes"] = int(minutes[1])
            if after:
                edit.update(after=int(after[1]), date="", at="")
            elif times:
                dates = context.get("days", [])
                day = (
                    day
                    or context["breaks"][index - 1].get("date")
                    or (dates[0]["date"] if len(dates) == 1 else None)
                )
                if not day:
                    raise ValueError("Précisez la journée de la pause.")
                edit.update(date=day, at=times[0], after=0)
        elif key == "awards":
            share = re.search(r"(\d+(?:[.,]\d+)?)\s*%", s)
            recipient = re.search(r"(?:au|pour le|to|to the) top\s*(\d+)\b", s)
            if recipient:
                edit["target"] = "p" + recipient[1]
            if share:
                edit["amount"] = float(share[1].replace(",", "."))
        if len(edit) == 1:
            raise ValueError("Précisez la modification souhaitée.")
    return {key: [edit]}


def roster_command(text, s, context):
    teams = context.get("teams", [])
    add = re.fullmatch(
        r"(?:ajoute[rz]?|add) (?:une? |the |a )?(?:équipe|equipe|team) (?:nommée |appelée |named |called )?(.+)",
        text.strip().rstrip(".!?"),
        re.I,
    )
    if add and not re.search(r"\b(?:avec|with|joueurs?|players?)\b", fold(add[1])):
        return {"addTeam": {"name": add[1].strip(' "«»')}}
    ref = re.search(r"\b(?:equipe|team)\s*" + NUMBER, s)
    indices = (
        [int(ref[1])]
        if ref
        else [i for i, name in enumerate(teams, 1) if mentioned(name, text)]
    )
    if len(indices) != 1:
        return None
    team = indices[0]
    player = re.search(r"\b(?:joueur|player)\s*" + NUMBER, s)
    rosters = context.get("rosters", [])
    roster = next((r for r in rosters if r["team"] == team), {})
    add_player = re.search(
        r"(?:ajoute[rz]?|add) (?:le |la |the )?(?:joueur|player) (.+?) (?:à|dans|to|in) ",
        text,
        re.I,
    )
    if add_player:
        slots = roster.get("players", []) or [""] * context.get("settings", {}).get(
            "size", 0
        )
        if "" not in slots:
            raise ValueError("Aucune place libre dans cette équipe.")
        return {
            "members": [
                {
                    "team": team,
                    "number": slots.index("") + 1,
                    "name": add_player[1].strip(' "«»'),
                }
            ]
        }
    if player or re.search(r"\b(?:joueur|player)\b", s):
        names = roster.get("players", [])
        slots = (
            [int(player[1])]
            if player
            else [i for i, name in enumerate(names, 1) if mentioned(name, text)]
        )
        if len(slots) == 1 and removal_requested(text):
            return {"members": [{"team": team, "number": slots[0], "name": ""}]}
        new = re.search(r"\s(?:par|en|to|with|s['’]appelle|nommé)\s+(.+)$", text, re.I)
        if len(slots) == 1 and new:
            return {
                "members": [
                    {"team": team, "number": slots[0], "name": new[1].strip(' "«».')}
                ]
            }
        return None
    if re.search(r"\b(?:retire la confirmation|deconfirme|unconfirm|invalide)\b", s):
        return {"teams": [{"number": team, "confirmed": False}]}
    if re.search(r"\b(?:confirme|valide|confirm)\b", s):
        return {"teams": [{"number": team, "confirmed": True}]}
    if re.search(r"\b" + REMOVE + r"\s+(?:(?:the|la) |l['’])?(?:equipe|team)\b", s):
        return {"removeTeam": team}
    name = re.fullmatch(
        r"(?:renomme[rz]?|rename)\s+.+?\s+(?:en|to)\s+(.+)",
        text.strip().rstrip(".!?"),
        re.I,
    )
    if name and re.search(r"\b(?:equipe|team)\b", s):
        return {"teams": [{"number": team, "name": name[1].strip(' "«»')}]}
    return None


def editor_command(text, context):
    s = numbers(text).strip(" .!?")
    nav = tab_command(s)
    if nav:
        return nav
    if removal_requested(text) and re.match(r"(?:comment|pourquoi|how|why)\b", s):
        return {}
    if removal_requested(text) and re.search(
        r"\b(?:pas|sans|not|never|don't|without)\b", s
    ):
        return {}
    if re.search(r"\b(?:pas|sans|not|never|don't)\b", s):
        return None
    # Keep catalog-level verbs and compound creation requests on their own path.
    if re.match(r"(?:cree|create|duplique|duplicate|export)", s):
        return None
    if re.search(
        r"\b(?:"
        + REMOVE
        + r"|renomme[rz]?|rename)\s+(?:(?:this|the|ce|le) )?(?:tournoi|tournament)\b",
        s,
    ):
        return None
    if re.search(
        r"\b(?:ajoute[rz]?|add|mets?)\s+(?:1|a|the|la)\s+(?:pause|break)\b", s
    ):
        planned = planning_command(s, context)
        if planned and "breaks" in planned:
            label = re.search(
                r"(?:nommée?|appelée?|named|called)\s+(.+?)(?:\s+(?:de|pendant|pour|for|après|after|à|at)\s+|$)",
                text.rstrip(" .!?"),
                re.I,
            )
            quoted = re.search(r'[«"]([^»"]+)[»"]', text)
            if label or quoted:
                planned["breaks"][0]["label"] = (quoted or label)[1].strip()
            return planned
    change = list_command(text, s, context) or roster_command(text, s, context)
    if change:
        return change
    match = re.search(r"\b(?:match|rencontre|series)\s*" + NUMBER, s)
    if match and not re.search(r"\b(?:apres|after|avant|before|pause|break)\b", s):
        if context.get("settings", {}).get("format") == "battle" and re.search(
            r"\b(?:place|rang|position|placement)\b", s
        ):
            placements = {}
            for entry in re.finditer(
                r"\b(?:equipe|team)\s*(\d+)\s*[, :]*\s*(?:place|rang|position|placement)\s*(\d+)(?:\s*(?:,|avec|with|et|and)?\s*(\d+)\s*(?:kills?|eliminations?))?",
                s,
            ):
                team, place, kills = entry.groups()
                if int(team) in placements:
                    raise ValueError("Classement de manche invalide.")
                placements[int(team)] = [int(place), int(kills or 0)]
            count = context["settings"]["count"]
            if set(placements) != set(range(1, count + 1)):
                raise ValueError("Classement de manche invalide.")
            return {
                "matches": [
                    {
                        "number": int(match[1]),
                        "lobby": [placements[n] for n in range(1, count + 1)],
                    }
                ]
            }
        bo = BO.search(s)
        score = re.search(r"\b(\d+)\s*(?:a|to|[-:])\s*(\d+)\b", s)
        clear_score = removal_requested(text) and re.search(
            r"\b(?:score|resultat|result)\b", s
        )
        clear_bo = re.search(r"\bbo\b", s) and (
            removal_requested(text) or re.search(r"par defaut|default", s)
        )
        if bo or score or clear_bo or clear_score:
            if (
                not 1
                <= int(match[1])
                <= context.get("matchCount", len(context.get("matches", [])))
            ):
                raise ValueError("Rencontre introuvable.")
            edit = {"number": int(match[1])}
            if bo:
                edit["bo"] = int(bo[1])
            if score:
                edit["score"] = [int(score[1]), int(score[2])]
            if clear_score:
                edit["score"] = None
            if clear_bo:
                edit["bo"] = None
            return {"matches": [edit]}
    if re.fullmatch(
        r"(?:demarre[rz]?|lance[rz]?|start) (?:ce |le |the |this )?(?:tournoi|tournament)",
        s,
    ):
        return {"start": True}
    return None
