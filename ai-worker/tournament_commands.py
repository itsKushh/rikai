"""Resolve frequent French/English commands locally on the confirmed transcript."""

import re
import unicodedata
from datetime import date, timedelta


def fold(text):
    return "".join(
        c
        for c in unicodedata.normalize("NFKD", text.casefold())
        if not unicodedata.combining(c)
    ).replace("’", "'")


NUM = {}
for words in (
    "zero un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize".split(),
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(),
):
    NUM.update({w: i for i, w in enumerate(words)})
for i, (fr, en) in enumerate(
    zip(
        ("vingt", "trente", "quarante", "cinquante", "soixante"),
        ("twenty", "thirty", "forty", "fifty", "sixty"),
    ),
    2,
):
    NUM[fr] = NUM[en] = i * 10
NUM.update(une=1, cent=100, hundred=100, seventy=70, eighty=80, ninety=90)
NUM.update(
    {
        "quatre-vingts": 80,
        "quatre-vingt": 80,
        "soixante-dix": 70,
        "quatre-vingt-dix": 90,
        "one hundred": 100,
    }
)
# Encode compound spoken numbers before their individual words.
for tens, f, e in [
    (20, "vingt", "twenty"),
    (30, "trente", "thirty"),
    (40, "quarante", "forty"),
    (50, "cinquante", "fifty"),
    (60, "soixante", "sixty"),
    (80, "quatre-vingt", "eighty"),
]:
    for digit, (fr, en) in enumerate(
        zip(
            "un deux trois quatre cinq six sept huit neuf".split(),
            "one two three four five six seven eight nine".split(),
        ),
        1,
    ):
        for sep in ("-", " "):
            NUM[f + sep + fr] = NUM[e + sep + en] = tens + digit
        if digit == 1 and tens != 80:
            NUM[f + " et un"] = tens + 1
for d, fr in enumerate(
    ("deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf"), 2
):
    NUM[fr + " cents"] = NUM[fr + " cent"] = d * 100
for d, en in enumerate(
    ("two", "three", "four", "five", "six", "seven", "eight", "nine"), 2
):
    NUM[en + " hundred"] = d * 100
NUM_PATTERN = re.compile(
    r"\b(?:"
    + "|".join(re.escape(w) for w in sorted(NUM, key=len, reverse=True))
    + r")\b"
)


def numbers(text):
    result = NUM_PATTERN.sub(
        lambda m: str(NUM[m[0]]), fold(text).replace("pour cent", "%")
    )

    result = re.sub(
        r"\b(?:(\d+)[ -])?(?:mille|thousand)\b",
        lambda m: str(int(m[1] or 1) * 1000),
        result,
    )
    # Combine spoken components (« mille deux cents », « deux cent cinquante »).
    return re.sub(
        r"\b(\d+000|\d00)(?:[ -](\d00))?[ -](\d{1,2}|\d00)\b",
        lambda m: str(sum(int(n or 0) for n in m.groups())),
        result,
    )


RANKS = {
    "premier": 1,
    "premiere": 1,
    "premiers": 1,
    "premieres": 1,
    "first": 1,
    "1er": 1,
    "1st": 1,
    "deuxieme": 2,
    "deuxiemes": 2,
    "second": 2,
    "secondes": 2,
    "2nd": 2,
    "troisieme": 3,
    "troisiemes": 3,
    "third": 3,
    "3rd": 3,
}
STAGE_WORDS = {
    "sixteenth": r"(?:seiziemes?|16(?:e(?:me)?s?|ᵉˢ?))(?: de finales?)?|round of 32",
    "eighth": r"(?:huitiemes?|8(?:e(?:me)?s?|ᵉˢ?)|1/8(?:e?s?)?)(?: de finales?)?|round of 16|last (?:16|sixteen)",
    "quarter": r"(?:quart(?:e?s?)|1/4)(?: (?:de )?finales?)?|quarter(?:[ -]?finals?|s)?",
    "semi": r"(?:demi(?:es|s)?|1/2)(?:[ -]finales?)?|semis?(?:[ -]finals?)?",
    "reset": r"reset(?: de (?:la )?grande finale)?",
    "grand": r"grande? final[es]*",
    "final": r"final(?:e|es|s)?",
}
STAGES = re.compile(
    r"\b(?:"
    + "|".join("(?P<" + k + ">" + v + ")" for k, v in STAGE_WORDS.items())
    + r")\b"
)
BO = re.compile(r"\b(?:b[ .-]*[o0]|beaux?|best[ -]of)[ .:-]*(\d{1,3})\b")
CASH = re.compile(
    r"\b(?:(?:cash|cache)[ -]?(?:pri[czs]e|prize)|cagnotte|prize pool|cash pool|dotation|prize money|pot commun)\b"
)
MONEY = re.compile(
    r"(\d+(?:[ \u202f\xa0]\d{3})*(?:[.,]\d{1,2})?)\s*(€|euros?\b|eur\b|usd\b|dollars?\b|gbp\b|cad\b|chf\b)"
)
TOP = re.compile(r"\btop\s*(\d{1,2})\b")
SHARE = re.compile(r"(\d+(?:[.,]\d{1,2})?)\s*(?:%|pour cent|percent)")


def cash_command(s, context):
    money = MONEY.search(s)
    shares = list(SHARE.finditer(s))
    if not (
        CASH.search(s)
        or (money and (TOP.search(s) or shares))
        or (
            (TOP.search(s) or "podium" in s or shares)
            and re.search(
                r"repart|partag|split|divis|distrib|percent|%|inegal|equitable|egal|unequal|evenly|degress|decroiss|plus que",
                s,
            )
        )
    ):
        return None
    patch = {}
    if money:
        amount = float("".join(money[1].split()).replace(",", "."))
        unit = money[2].upper()
        patch["settings"] = {
            "prize": amount,
            "currency": "EUR"
            if unit in ("€", "EURO", "EUROS", "EUR")
            else "USD"
            if unit.startswith("DOLLAR")
            else unit,
        }
    tops = list(dict.fromkeys(int(m[1]) for m in TOP.finditer(s)))
    if not tops:
        tops = list(
            dict.fromkeys(
                RANKS[m[0]] for m in re.finditer(r"\b(?:" + "|".join(RANKS) + r")\b", s)
            )
        )
    places = re.search(r"\b(\d+) premiers?\b|\bfirst (\d+)\b", s)
    if "podium" in s:
        if not tops:
            tops = [1, 2, 3]
    elif places and len(tops) <= 1:
        tops = list(range(1, int(places[1] or places[2]) + 1))
    elif (
        len(tops) == 1
        and tops[0] > 1
        and re.search(
            r"repart|partag|split|divis|distrib|unequal|inegal|equitable|equal", s
        )
        and not re.search(r"100\s*%\s*(?:au|pour|for|to)", s)
    ):
        tops = list(range(1, tops[0] + 1))
    unequal = bool(
        re.search(
            r"non[ -]?(?:equitable|egal)|in[ei]quitable|inegal|degress|decroiss|plus que|unequal|descending|weighted|more than",
            s,
        )
    )
    equal = not unequal and bool(re.search(r"equitable|(?:a )?egal|equal|evenly", s))
    share_values = [float(m[1].replace(",", ".")) for m in shares]
    if (
        100 in share_values
        and (len(share_values) > 1 or unequal or equal)
        and re.search(r"(?:total|fasse|somme|adds? up|make).*100\s*%", s)
    ):
        share_values.remove(100)
    if not share_values:
        ratios = re.search(r"(?<![\d/])\d{1,3}(?:\s*/\s*\d{1,3})+(?![/\d])", s)
        if ratios:
            share_values = [int(n) for n in re.findall(r"\d+", ratios[0])]
    if not share_values and not unequal and not equal:
        ordered = re.search(
            r"\b(\d{1,2})\s*(?:/|[-–]|et|and)\s*(\d{1,2})(?:\s*(?:/|[-–]|et|and)\s*(\d{1,2}))?\s*(?:pour|for|aux)",
            s,
        )
        if ordered:
            share_values = [int(n) for n in ordered.groups() if n]
    if not tops and share_values:
        tops = list(range(1, len(share_values) + 1))
    if not tops or not (share_values or equal or unequal):
        if tops or re.search(r"divis|split|repart|partag|distrib", s):
            raise ValueError("Précisez les places et leur répartition.")
        return patch or None
    if max(tops) > context.get("settings", {}).get("count", 64) or min(tops) < 1:
        raise ValueError("Élément introuvable.")
    if not share_values:
        tops.sort()
        n = len(tops)
        weights = (
            ([5, 3, 2] if n == 3 else list(range(n, 0, -1))) if unequal else [1] * n
        )
        denom = sum(weights)
        units = [w * 10000 // denom for w in weights]
        for i in sorted(range(n), key=lambda i: -(weights[i] * 10000 % denom))[
            : 10000 - sum(units)
        ]:
            units[i] += 1
        share_values = [v / 100 for v in units]
    if len(tops) != len(share_values) or any(v <= 0 or v > 100 for v in share_values):
        raise ValueError("Précisez les places et leur répartition.")
    awards = [{"target": "p" + str(i), "amount": v} for i, v in zip(tops, share_values)]
    if len(awards) == 1 and share_values[0] < 100:
        existing = context.get("awards", [])
        row = {**awards[0], "kind": "Argent"}
        for i, a in enumerate(existing, 1):
            if a["kind"] == "Argent" and a["target"] == row["target"]:
                row["number"] = i
                break
        return {**patch, "awards": [row]}
    if sum(round(v * 100) for v in share_values) != 10000:
        raise ValueError("La répartition doit totaliser 100 %.")
    return {**patch, "cashSplit": awards}


def series_command(s, context):
    stages = list(STAGES.finditer(s))
    if stages:
        # Small French acoustic models sometimes spell B and O as two words.
        # Only interpret these spellings in an explicitly named round.
        s = re.sub(
            r"\b(?:1?b|amb[eé]+[es]*|bai?e?)[ ,.:-]+(?:o|au)\s*(?=\d+\b)", "bo", s
        )
        stages = list(STAGES.finditer(s))
    bos = list(BO.finditer(s))
    if stages and not bos and re.search(r"\b(?:bo|best[ -]of)\b", s):
        raise ValueError("Précisez le BO de ce tour.")
    if not bos or (
        not stages and not re.search(r"\b(?:contre|versus|vs|between|entre)\b", s)
    ):
        return None
    teams = [
        n
        for n in context.get("teams", [])
        if re.search(r"(?<!\w)" + re.escape(fold(n)) + r"(?!\w)", s)
    ]
    named = bool(re.search(r"\b(?:contre|versus|vs|between|entre)\b", s))
    if named and len(teams) != 2:
        raise ValueError("Rencontre introuvable.")
    if not stages:
        return {"series": [{"stage": "match", "teams": teams, "bo": int(bos[0][1])}]}
    specs = []
    for i, stage in enumerate(stages):
        # A trailing BO can qualify several adjoining rounds. Repeated BOs bind
        # to their own clauses, in both "semis BO3" and "BO3 for the semis".
        candidates = [m for m in bos if m.start() >= stage.end()]
        if bos[0].start() < stages[0].start():
            picked = next(
                (m for m in reversed(bos) if m.end() <= stage.start()), bos[0]
            )
        else:
            picked = candidates[0] if candidates else bos[-1]
        spec = {"stage": stage.lastgroup, "bo": int(picked[1])}
        clause = s[
            (0 if i == 0 else stages[i - 1].end()) : stages[i + 1].start()
            if i + 1 < len(stages)
            else len(s)
        ]
        if "lower bracket" in clause:
            spec["lane"] = "lower"
        elif "upper bracket" in clause:
            spec["lane"] = "upper"
        if named:
            spec["teams"] = teams
        specs.append(spec)
    return {"series": specs}


WEEKDAYS = (
    "lundi monday",
    "mardi tuesday",
    "mercredi wednesday",
    "jeudi thursday",
    "vendredi friday",
    "samedi saturday",
    "dimanche sunday",
)
MONTHS = (
    "janvier january",
    "fevrier february",
    "mars march",
    "avril april",
    "mai may",
    "juin june",
    "juillet july",
    "aout august",
    "septembre september",
    "octobre october",
    "novembre november",
    "decembre december",
)


def spoken_date(s, ctx):
    today = date.fromisoformat(ctx.get("today") or date.today().isoformat())
    iso = re.search(r"\b\d{4}-\d{2}-\d{2}\b", s)
    if iso:
        return date.fromisoformat(iso[0]).isoformat()
    for i, forms in enumerate(MONTHS, 1):
        m = re.search(
            r"\b(\d{1,2})(?:er|st|nd|rd|th)? (?:of )?(?:"
            + forms.replace(" ", "|")
            + r")(?: (\d{4}))?\b",
            s,
        ) or re.search(
            r"\b(?:"
            + forms.replace(" ", "|")
            + r") (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?\b",
            s,
        )
        if m:
            d = date(int(m[2] or today.year), i, int(m[1]))
            if not m[2] and d < today:
                d = d.replace(year=d.year + 1)
            return d.isoformat()
    if "demain" in s or "tomorrow" in s:
        return (today + timedelta(days=1)).isoformat()
    if "aujourd'hui" in s or "today" in s:
        return today.isoformat()
    for i, forms in enumerate(WEEKDAYS):
        if re.search(r"\b(?:" + forms.replace(" ", "|") + r")\b", s):
            return (today + timedelta(days=(i - today.weekday()) % 7)).isoformat()
    return None


def clocks(s):
    out = []
    for m in re.finditer(
        r"\b(\d{1,2})(?:\s*(?:h(?:eures?)?|:|hours?)\s*(\d{2})?\s*(am|pm)?|\s*(am|pm))\b",
        s,
    ):
        h = int(m[1])
        minute = int(m[2] or 0)
        period = m[3] or m[4]
        if period:
            h = h % 12 + (12 if period == "pm" else 0)
        if h > 23 or minute > 59:
            raise ValueError("Dates ou horaires invalides.")
        out.append(f"{h:02}:{minute:02}")
    return out


def planning_command(s, ctx):
    # A frequent French ASR homophone, unambiguous when qualifying a break.
    s = re.sub(r"\bpose(?= (?:technique|de \d+ min))", "pause", s)
    minutes = re.search(r"\b(\d+)\s*(?:min(?:utes?)?)\b", s)
    if re.search(r"\b(?:pause|break|intermission|intro(?:duction)?)\b", s):
        if not minutes:
            return None
        day = spoken_date(s, ctx)
        times = clocks(s)
        entry = {
            "label": "Pause technique"
            if "techni" in s
            else "Introduction"
            if "intro" in s
            else "Pause",
            "minutes": int(minutes[1]),
        }
        if times:
            days = ctx.get("days", [])
            day = day or (days[0]["date"] if len(days) == 1 else None)
            if not day:
                raise ValueError("Précisez la journée de la pause.")
            entry.update(date=day, at=times[0], after=0)
        else:
            ordinals = {
                "premier": 1,
                "deuxieme": 2,
                "troisieme": 3,
                "first": 1,
                "second": 2,
                "third": 3,
            }
            after = re.search(
                r"(?:apres|after) (?:le |la |the )?(?:match(?: number| numero| n°)? )?(\d+|premier|deuxieme|troisieme|first|second|third)",
                s,
            )
            if day or not after and entry["label"] != "Introduction":
                return None
            entry["after"] = (
                (int(after[1]) if after[1].isdigit() else ordinals[after[1]])
                if after
                else 0
            )
        patch = {"breaks": [entry]}
        if day and times and not any(d["date"] == day for d in ctx.get("days", [])):
            template = next(iter(ctx.get("days", [])), {"from": "09:00", "to": "18:00"})
            start = int(times[0][:2]) * 60 + int(times[0][3:])
            end = start + entry["minutes"]
            if end >= 1440:
                raise ValueError("Dates ou horaires invalides.")
            patch["days"] = [
                {
                    "date": day,
                    "from": min(template["from"], times[0]),
                    "to": max(template["to"], f"{end // 60:02}:{end % 60:02}"),
                }
            ]
        return patch
    if re.search(r"\b(?:journee|day|planning|schedule)\b", s):
        day = spoken_date(s, ctx)
        times = clocks(s)
        if day and len(times) == 2:
            entry = {"date": day, "from": times[0], "to": times[1]}
            for i, old in enumerate(ctx.get("days", []), 1):
                if old["date"] == day:
                    entry["number"] = i
                    break
            return {"days": [entry]}
    if minutes and re.search(r"\b(?:par|per|chaque|each|manche|round|game)\b", s):
        return {"settings": {"minutes": int(minutes[1])}}
    return None


# Resolve whole names, including articles that may belong to the saved title.
_CURRENT = {
    "ce tournoi",
    "le tournoi",
    "le tournoi actuel",
    "ce tournoi-ci",
    "le",
    "this tournament",
    "the tournament",
    "the current tournament",
    "it",
}
_MANAGE = re.compile(
    r"^(?:(?:peux[- ]tu|pourrais[- ]tu|je (?:veux|voudrais)|please|can you|could you)\s+)?"
    r"(renomme[rz]?|rename|sup{1,2}rime[rz]?|efface[rz]?|delete|remove)\b[-\s]*(.+)$",
    re.I,
)
_NEGATED_MANAGEMENT = re.compile(
    r"\b(?:ne\s+(?:pas\s+)?(?:le\s+)?(?:supprim|effac|renomm)|(?:pas|sans)\s+(?:le\s+)?(?:supprim|effac|renomm)|(?:don't|do not|never)\s+(?:delete|remove|rename))"
)


def spoken_name(words):
    # Whisper may insert pauses inside a name, e.g. “Coupe, Atlas”.
    return re.sub(r"[,\s]+", " ", fold(words)).strip(' «»"“”')


def tournament_target(words, names):
    value = spoken_name(words)
    for query in (
        value,
        re.sub(
            r"^(?:(?:le|la|the) )?(?:(?:tournoi|tournament)(?: (?:nomme|appele|named|called))? |(?:le|la|the) )",
            "",
            value,
        ).strip(' «»"“”'),
    ):
        matches = [name for name in names if spoken_name(name) == query]
        if len(matches) > 1:
            raise ValueError("Indiquez un nom de tournoi unique.")
        if matches:
            return matches[0]
    if value in _CURRENT:
        return True
    return None


def management_command(text, context):
    if _NEGATED_MANAGEMENT.search(fold(text)):
        return {}
    match = _MANAGE.match(text.strip().rstrip(" .!?"))
    if not match:
        return None
    verb, words = match.groups()
    names = context.get("tournaments", [])
    renaming = fold(verb).startswith(("renomm", "rename"))
    words = re.sub(r"\b(tournoi|tournament),\s*", r"\1 ", words, flags=re.I)
    if renaming:
        # A title may itself contain “en” or “to”. Find the complete stored source.
        for sep in reversed(
            list(re.finditer(r"\s+(?:en|to|as|sous le nom de)\s+|,\s+", words, re.I))
        ):
            target = tournament_target(words[: sep.start()], names)
            if target is not None:
                return {
                    "renameTournament": {
                        "target": target,
                        "name": words[sep.end() :].strip(' «»"“”'),
                    }
                }
        # Speech recognition can omit the linking “en” between two cup names.
        for boundary in reversed(
            list(re.finditer(r"\s+(?=(?:Coupe|Open|Cup|Championnat)\s+)", words, re.I))
        ):
            target = tournament_target(words[: boundary.start()], names)
            if isinstance(target, str):
                return {
                    "renameTournament": {
                        "target": target,
                        "name": words[boundary.end() :].strip(' «»"“”'),
                    }
                }
    else:
        target = tournament_target(words, names)
        if target is not None:
            return {"deleteTournament": target}
    # Let the model handle requests about a team, award, player, break or other entity.
    if re.search(
        r"\b(?:equipe|team|joueur|player|pause|break|recompense|lot|award|prize|journee|day|match|manche|round|reset|bracket|finale|final|points?|score|cash|podium|top|planning)\b",
        fold(words),
    ):
        return None
    if re.match(r"pas\b", fold(words)):
        return {}
    raise ValueError("Indiquez un nom de tournoi unique.")


def grounded_management(patch, text, context):
    """Catalog membership alone is not evidence that the speaker named that event."""
    rename = patch.get("renameTournament")
    target = (
        rename.get("target")
        if isinstance(rename, dict)
        else patch.get("deleteTournament")
    )
    speech = spoken_name(text).strip(" .!?")
    if _NEGATED_MANAGEMENT.search(speech) or re.match(
        r"(?:comment|how (?:do|can|to)|como)\b", speech
    ):
        return {}
    if target is True:
        # A misheard named target following “le tournoi” must not become “current”.
        explicit = re.search(
            r"\b(?:ce tournoi(?:-ci)?|le tournoi actuel|this tournament|the current tournament|este torneo|el torneo actual|этот турнир)\b|この大会|当前赛事|这个赛事",
            speech,
        )
        if not explicit:
            raise ValueError("Indiquez un nom de tournoi unique.")
    elif isinstance(target, str):
        target = tournament_target(target, context.get("tournaments", []))
        if not isinstance(target, str) or not re.search(
            r"(?<!\w)" + re.escape(spoken_name(target)) + r"(?!\w)", speech
        ):
            raise ValueError("Indiquez un nom de tournoi unique.")
    else:
        raise ValueError("Indiquez un nom de tournoi unique.")
    if rename is None:
        return {"deleteTournament": target}
    if (
        not isinstance(rename, dict)
        or not isinstance(rename.get("name"), str)
        or not rename["name"].strip()
        or fold(rename["name"].strip()) not in speech
    ):
        raise ValueError("Indiquez un nom de tournoi unique.")
    return {"renameTournament": {"target": target, "name": rename["name"].strip()}}


def library_command(text, context):
    s = fold(text).strip().rstrip(".!?")
    m = re.match(
        r"^(?:(?:peux-tu|please|can you) )?(dupliqu(?:e|er)|duplicat(?:e)|copie|copy|export(?:e|er)?)\b\s*(.*)",
        s,
    )
    if not m:
        return None
    # Match the user's stored names without relying on a generated catalog index.
    rest = m[2]
    duplicate = not m[1].startswith("export")
    dest = re.search(
        r"(?:et (?:renomme(?:-le)?|appelle(?:-le)?)|and (?:rename|name)(?: it)?|sous le nom(?: de)?|\bas)\s+(.+)$",
        rest,
    )
    if not duplicate:
        dest = None
    query = rest[: dest.start()] if dest else rest
    matches = [
        n
        for n in context.get("tournaments", [])
        if re.search(r"(?<!\w)" + re.escape(fold(n)) + r"(?!\w)", query)
    ]
    if len(matches) > 1:
        raise ValueError("Indiquez un nom de tournoi unique.")
    if not matches and not re.fullmatch(
        r"(?:(?:le|ce|the|this|current|tournoi|tournament|actuel|en|format|au|as|to|json|pdf|csv|planning|in|it|le|du)\b[\s-]*)*",
        query.strip(),
    ):
        raise ValueError("Indiquez un nom de tournoi unique.")
    target = matches[0] if matches else True
    if duplicate:
        known = fold(target) if isinstance(target, str) else ""
        remainder = query.replace(known, "", 1) if known else query
        if re.search(
            r"\b(?:avec|with|sur|en|format|minutes?|bo|reset|bracket)\b|\d[vVsS]",
            remainder,
        ):
            return None
        patch = {"duplicate": target}
        if dest:
            patch["settings"] = {
                "name": text.strip()
                .rstrip(".!?")[m.start(2) + dest.start(1) :]
                .strip(' «»"')
            }
        return patch
    ext = re.findall(r"\b(json|csv|pdf)\b", rest)
    if len(ext) != 1:
        raise ValueError("Choisissez JSON, CSV ou PDF.")
    return {"export": {"name": target, "type": ext[0]}}


def fast_command(text, context):
    management = management_command(text, context)
    if management is not None:
        return management
    s = numbers(text).strip().rstrip(".!?")
    # Resolve an explicit opt-out before processing positive format requirements.
    s, disable_reset = re.subn(
        r"\b(?:sans|pas de|desactive[rz]?|retire[rz]?|without|disable|turn off|no) "
        r"(?:(?:le|the|a|de|grand final) )*(?:reset)(?: de (?:la )?grande finale)?\b",
        " ",
        s,
    )
    if re.search(
        r"\b(?:ne pas|pas de|don't|do not|instead of|au lieu de|sans|without|supprime|retire|remove|delete)\b",
        s,
    ):
        return None
    library = library_command(text, context)
    if library:
        return library
    if re.search(
        r"\b(?:cree[rz]?|create|creat(?:ing|e)|renomme|rename|dupliqu\w*|duplicate)\b",
        s,
    ):
        return None
    patch = {}
    for handler in (series_command, cash_command, planning_command):
        part = handler(s, context)
        if part:
            if "settings" in part:
                patch.setdefault("settings", {}).update(part.pop("settings"))
            patch.update(part)
    opts = patch.get("settings", {}).copy()
    modes = {
        "single": r"(?:simple|single)[ -]elimin|elimination simple",
        "double": r"double[ -]elimin|elimination double",
        "league": r"round[ -]robin|championnat",
        "groups": r"poules? (?:avec|et) playoffs?|groups? (?:with|and) playoffs?",
        "battle": r"battle royale",
    }
    for mode, pattern in modes.items():
        if re.search(pattern, s):
            opts["format"] = mode
    game_names = (
        "Rocket League",
        "Valorant",
        "Apex Legends",
        "League of Legends",
        "Counter-Strike 2",
        "Overwatch 2",
        "Fortnite",
    )
    names = [g for g in game_names if fold(g) in s]
    game_request = s.strip(" .!?") in [fold(g) for g in names] or re.search(
        r"\b(sur|on|in|game|jeu|mets|set|passe|joue|play|veux|want)\b", s
    )
    if len(names) == 1 and game_request and not patch.get("series"):
        opts["game"] = names[0]
    size = re.search(
        r"(?<!\w)(\d{1,2})[ -]?(?:s|esse|stack[s]?)(?!\w)|(?<!\w)(\d{1,2})\s*(?:v(?:s)?|contre|versus)\s*(\d{1,2})(?!\w)",
        s,
    )
    if size and (size[1] or size[2] == size[3]):
        opts["size"] = int(size[1] or size[2])
    count = re.search(r"\b(\d{1,2}) (?:equipes?|teams?)\b", s)
    if count:
        opts["count"] = int(count[1])
    if not patch.get("series") and re.search(
        r"bo.*(?:par defaut|default)|(?:par defaut|default|tous les matchs|all matches).*bo",
        s,
    ):
        bo = BO.search(s)
        if bo:
            opts["bo"] = int(bo[1])
    for key, pattern in {
        "groups": r"(\d+)\s+(?:poules|groupes|groups)\b",
        "qualifiers": r"(\d+)\s+(?:qualifies?|qualifiers?) (?:par|per) (?:poule|groupe|group)",
        "heats": r"(\d+) (?:manches|heats) (?:de |en )?battle royale",
        "killValue": r"(\d+) points? (?:par|per) (?:elimination|kill)",
    }.items():
        value = re.search(pattern, s)
        if value:
            opts[key] = int(value[1])
    if re.search(r"points cumules|cumulative points", s):
        opts["battleMode"] = "points"
    if re.search(r"placement final|final placement", s):
        opts["battleMode"] = "placement"
    reset = bool(re.search(r"\breset\b", s))
    lower = bool(re.search(r"\blower[ -]bracket\b|\brepechage\b", s))
    if disable_reset:
        if reset:
            return None
        opts["reset"] = False
    elif reset and not patch.get("series"):
        opts["reset"] = True
    if (reset or lower) and not patch.get("series"):
        patch["needsDouble"] = True
    if opts:
        patch["settings"] = opts
    # Actions outside the supported slots must be interpreted as a complete utterance.
    remaining = re.sub(r"\d+ points? (?:par|per) (?:elimination|kill)\b", "", s)
    if re.search(
        r"\b(?:player|joueur|score|lobby|kill|confirme|confirm|demarre|start|trophee|physique|numerique|digital)\w*",
        remaining,
    ):
        return None
    return patch or None


def item_command(text):
    m = re.search(
        r"\b(physique|physical|numérique|numerique|digital|digitale?)\b", text, re.I
    )
    if not m or re.search(
        r"\b(?:pas|sans|not|instead|remove|delete|supprime|retire)\b", fold(text)
    ):
        return None
    kind = "Physique" if fold(m[1]) in ("physique", "physical") else "Numérique"
    s = numbers(text)
    ranks = [int(n) for n in TOP.findall(s)] or [
        v for k, v in RANKS.items() if re.search(r"\b" + k + r"\b", s)
    ]
    if len(set(ranks)) != 1:
        return None
    quoted = re.search(r'[«"]\s*([^»"]+)\s*[»"]', text)
    if quoted:
        label = quoted[1]
    else:
        suffix = text[m.end() :].strip(" :,-")
        suffix = re.sub(
            r"^(?:(?:item|objet|lot|récompense|reward|prize)|(?:appelé[e]?|nommé[e]?|named|called))\s+",
            "",
            suffix,
            flags=re.I,
        )
        label = re.split(
            r"\s+(?:pour|au|aux|for|to)\s+(?:le |la |the )?(?:top|premi|deuxi|troisi|first|second|third)",
            suffix,
            flags=re.I,
        )[0].strip(" .,:;!?")
        if not label or re.match(r"^(?:pour|au|aux|for|to|et|and)\b", label, re.I):
            return None
    return {
        "awards": [
            {
                "kind": kind,
                "target": "p" + str(ranks[0]),
                "amount": 0,
                "label": label.strip(),
            }
        ]
    }


def utterances(text):
    """Split only at new imperatives (or a sentence break), never at a list of ranks or rounds."""
    # Whisper occasionally recites numbers or repeats prompt words into the
    # silence following a real command. Never send that tail to the LLM.
    # Do not queue an isolated politeness filler ahead of the actual request.
    text = re.sub(
        r"^(?:(?:ok(?:ay)?|bon|alors|en fait|eh bien|finalement|actually|ensuite|maintenant|please|merci|s[’']il (?:te|vous) pla[iî]t)\s*,\s*)+",
        "",
        text.strip(),
        flags=re.I,
    )
    text = re.sub(
        r"(\bdans (?:les|le|la) (?:pauses|planning|journees|récompenses|équipes))\s*,\s*",
        r"\1 ",
        text,
        flags=re.I,
    )
    text = re.sub(r"(?:\s*\.\s*){3,}.*$", "", text)
    text = re.sub(r"(?:[,;]\s*|(?<=[.!?])\s+)(?:\d+[, ]+){3,}\d+.*$", "", text)
    if (
        re.match(r"^(?:dupliqu|duplicate|copy)", text.strip(), re.I)
        and re.search(r"(?:renomme|rename|name it)", text, re.I)
        and not re.search(r"[,;]", text)
    ):
        return [text]
    # Split complete, independent rounds even when the speaker omits the verb.
    # "Les quarts et les demis en BO5" remains a single shared instruction.
    chunks = re.split(r"(\s*(?:,|\bet\b|\band\b)\s*)", text, flags=re.I)
    parts = [chunks[0]]
    for delimiter, chunk in zip(chunks[1::2], chunks[2::2]):
        current, previous = numbers(chunk), numbers(parts[-1])
        if (
            STAGES.search(current)
            and BO.search(current)
            and STAGES.search(previous)
            and BO.search(previous)
        ):
            parts.append(chunk)
        else:
            parts[-1] += delimiter + chunk
    if len(parts) > 1:
        return [phrase for part in parts for phrase in utterances(part)]
    return [
        s.strip(" ,.;")
        for s in re.split(
            r"[;]|(?<=[.!?])\s+(?=[A-ZÀ-Ü])|\s*(?:,\s*|\s+(?:(?:et\s+)?(?:puis|ensuite)|et|and then|then|and)\s+)(?=(?:ensuite\s+)?(?:ajout|mets\b|met\b|passe\b|fais\b|configur|répart|partag|dupliqu|export|set\b|add\b|split\b|change\b|create\b|renomme|rename|supprim|effac|retire|enlève|déplace|modifie|ouvre|va\b|affiche|montre|(?:re)?tourne|regarde|check|emmène|show\b|go\b|open\b|delete\b|remove\b|prévoi))",
            text,
            flags=re.I,
        )
        # Small recognizers sometimes repeat a bare prompt noun after a sentence.
        if re.search(r"[^\W\d_]", s)
        and fold(s).strip(" ,.;!?") not in {"coupe", "open", "tournoi", "tournament"}
    ]
