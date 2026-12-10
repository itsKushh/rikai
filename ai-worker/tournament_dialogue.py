"""Ephemeral conversation state for one tournament dictation session."""

import re
from collections import deque
from math import floor

from tournament_commands import (
    BO,
    CASH,
    MONEY,
    SHARE,
    TOP,
    cash_command,
    numbers,
    utterances,
)
from tournament_navigation import MISSING, catalog_name, navigation_command, words

CHOOSE_TOUR = "Dans quel tournoi souhaitez-vous continuer ?"
CHOOSE_SPLIT = "Quels pourcentages souhaitez-vous attribuer aux places indiquées ?"
CHOOSE_SUBJECT = "Quel réglage souhaitez-vous modifier ?"
NO_TOUR = "Aucun tournoi."
STOP = re.compile(
    r"(?:annule(?: cette demande)?|laisse tomber|oublie(?: ca)?|cancel|never mind|forget it)"
)
CATALOG = {
    "create",
    "duplicate",
    "deleteTournament",
    "renameTournament",
    "export",
    "openTournament",
}
OTHER_SUBJECT = re.compile(
    r"\b(?:bo\s*\d+|matchs?|manches?|minutes?|joueurs?|equipes?|physique|numerique|objet|cadeau|lot|pause|journee|date|inscription|frais|budget technique|fee|cost|break|player|team|game|tickets?)\b"
)
RATIO = re.compile(r"\b\d+(?:\s*/\s*\d+)+\b")
DISTRIBUTION = re.compile(
    r"repart|partag|divis|distrib|split|share|inequit|inegal|degress|egal|equal|seulement|uniquement|only|podium"
)
MODE = re.compile(
    r"[ei]quit|inegal|degress|decroiss|plus que|egal|equal|evenly|weighted|descending|more than"
)
BARE = re.compile(
    r"(?:et |eh bien |en fait |actually |alors |finalement )*(?:(?:mets?|mettre|passe|set|make)(?:[- ](?:le|la|les|it|that))? )?(?:plutot |instead )?(?:a |to )?\d+(?:[.,]\d+)?"
)
CASH_WORDS = re.compile(
    r"\b(?:cash|prize|montant|cagnotte|recompenses?|dotation|gains|primes?)\b"
)


def scope(ctx):
    return None if ctx.get("inHub") else ctx.get("tournamentId") or ctx.get("name")


def cash_focus(ctx, last):
    if last:
        return (
            "cashSplit" in last
            or bool({"currency", "prize"} & set(last.get("settings", {})))
            or (
                last.get("navigate") == "Récompenses"
                and last.get("focus") != "currency"
            )
        )
    return ctx.get("tab") == "Récompenses"


def shares_for(places, ctx):
    """Preserve relative weights from the current, committed pool to two decimals."""
    weights = {
        a["target"]: a["amount"]
        for a in ctx.get("awards", [])
        if a.get("kind") == "Argent"
    }
    values = [weights.get("p" + str(rank)) for rank in places]
    if not values or any(not isinstance(v, (int, float)) or not v > 0 for v in values):
        return None
    raw = [v / sum(values) * 10000 for v in values]
    units = [floor(v) for v in raw]
    for i in sorted(range(len(raw)), key=lambda i: units[i] - raw[i])[
        : 10000 - sum(units)
    ]:
        units[i] += 1
    return [v / 100 for v in units]


def cash_edit(text, ctx, last):
    s = numbers(text).strip(" .!?")
    focused = cash_focus(ctx, last)
    explicit = CASH.search(s) or (
        MONEY.search(s) and (TOP.search(s) or CASH_WORDS.search(s))
    )
    if not (focused or explicit) or OTHER_SUBJECT.search(s):
        return None
    if re.search(
        r"\b(?:ne|pas|sans|not|instead of|au lieu|retire|supprime|ajoute|delete|remove)\b",
        s,
    ):
        return None
    money = list(MONEY.finditer(s))
    if re.search(
        r"\b(?:ouvre|montre|affiche|regarde|voir|show|open|exporte|renomme|duplique|cree|remove|delete|pourquoi|combien|costs?|coute)\b",
        s,
    ) and not re.search(r"\b(?:mets?|mettre|fixe|repart\w*|distribu\w*|set)\b", s):
        return None
    if len(money) > 1:
        return None
    bare = BARE.fullmatch(s)
    if bare and focused:
        unit = ctx.get("settings", {}).get("currency", "EUR").lower()
        s += " " + unit
    elif not (
        money
        or TOP.search(s)
        or SHARE.search(s)
        or RATIO.search(s)
        or DISTRIBUTION.search(s)
    ):
        return None
    if re.match(
        r"(?:est.ce que|pourquoi|combien|pourrais.je|what|how much|si |imagine)", s
    ):
        return None
    places = list(dict.fromkeys(int(n) for n in TOP.findall(s)))
    first = re.search(r"\b(\d{1,2}) premiers?\b|\bfirst (\d{1,2})\b", s)
    if first and not places:
        places = list(range(1, int(first[1] or first[2]) + 1))
    if (
        focused
        and not places
        and (SHARE.search(s) or RATIO.search(s) or MODE.search(s))
    ):
        places = [
            int(a["target"][1:])
            for a in ctx.get("awards", [])
            if a.get("kind") == "Argent" and re.fullmatch(r"p\d+", a.get("target", ""))
        ]
        if places:
            s += " " + " ".join(f"top {n}" for n in places)
    if places and not (SHARE.search(s) or RATIO.search(s) or MODE.search(s)):
        weights = shares_for(places, ctx)
        if weights is None:
            return {"ask": CHOOSE_SPLIT}
        s += " " + " ".join(f"{w:g}%" for w in weights)
    # The existing validator checks amounts, ranks, percentages and their total.
    return cash_command("cash prize " + s, ctx)


def numeric_followup(text, last):
    s = numbers(text).strip(" .!?")
    bare = BARE.fullmatch(s)
    if bare:
        field = last.get("focus")
        numeric = {
            "size",
            "count",
            "minutes",
            "bo",
            "groups",
            "qualifiers",
            "heats",
            "killValue",
        }
        settings = last.get("settings", {})
        if field not in numeric and len(settings) == 1:
            field = next(iter(settings))
        if field in numeric:
            value = re.search(r"\d+(?:[.,]\d+)?$", s)[0]
            return {"settings": {field: float(value.replace(",", "."))}}
        return {"ask": CHOOSE_SUBJECT}
    # Reuse the same series or match only for an unqualified BO correction.
    bo = BO.search(s)
    if bo and re.fullmatch(
        r"(?:(?:en fait|finalement|plutot|en|mets|met|les|le|la|passe|plutot|alors|actually|make|them|it|instead)\s+)*"
        + re.escape(bo[0]),
        s.replace("-", " "),
    ):
        for key in ("matches", "series"):
            rows = last.get(key, [])
            if (
                len(rows) == 1
                and not last.get("partial")
                and all(
                    set(row) <= {"id", "number", "stage", "bo", "lane", "teams"}
                    and "bo" in row
                    for row in rows
                )
            ):
                return {key: [{**row, "bo": int(bo[1])} for row in rows]}
    money = MONEY.search(s)
    if (
        money
        and money.end() == len(s)
        and BARE.fullmatch(s[: money.start()] + money[1])
    ):
        return {"ask": CHOOSE_SUBJECT}
    return None


def compact(patch):
    result = {}
    for key, value in patch.items():
        if isinstance(value, list):
            if len(value) > 4 or any(
                isinstance(row, dict) and "teams" in row for row in value
            ):
                result["partial"] = True
            result[key] = [
                {
                    k: v[:100] if isinstance(v, str) else v
                    for k, v in row.items()
                    if k
                    in (
                        "id",
                        "number",
                        "stage",
                        "bo",
                        "lane",
                        "team",
                        "target",
                        "amount",
                        "label",
                        "name",
                    )
                    and isinstance(v, (str, int, float))
                }
                for row in value[:4]
                if isinstance(row, dict)
            ]
        elif isinstance(value, dict):
            result[key] = {
                k: v[:100] if isinstance(v, str) else v
                for k, v in list(value.items())[:8]
                if isinstance(v, (str, int, float, bool))
            }
        else:
            result[key] = value
    return result


class TournamentDialogue:
    def __init__(self):
        self.turns = deque(maxlen=4)
        self.screen = None
        self.pending = None
        self.rest = []

    def forget(self):
        self.turns.clear()
        self.pending = None
        self.rest = []

    def observe(self, ctx, *, manual=False):
        screen = (scope(ctx), ctx.get("tab"))
        if self.screen and (self.screen[0] != screen[0] or manual):
            self.forget()
        self.screen = screen

    def context(self, ctx):
        return {**ctx, "recentTurns": list(self.turns)}

    def remember(self, text, patch, ctx):
        self.observe(ctx)
        self.turns.append({"said": text[:240], "applied": compact(patch)})

    def run(self, transcript, current, direct, infer, send, feedback):
        """Resolve each clause against the editor acknowledgement for its predecessor."""
        ctx = current()
        self.observe(ctx)
        if STOP.fullmatch(words(transcript)):
            self.pending = None
            self.rest = []
            feedback("Demande annulée.")
            return
        clauses = deque(utterances(transcript))
        if not clauses and (
            self.pending
            or BARE.fullmatch(numbers(transcript).strip(" .!?"))
            or RATIO.fullmatch(transcript.strip(" .!?"))
        ):
            clauses.append(transcript.strip())
        while clauses:
            text = clauses.popleft()
            ctx = current()
            self.observe(ctx)
            rich = self.context(ctx)
            last = self.turns[-1]["applied"] if self.turns else {}
            patch = None
            pending = self.pending
            previous_rest = list(self.rest)
            if pending:
                if pending["kind"] == "tour":
                    try:
                        name = catalog_name(words(text), ctx.get("tournaments", []))
                        if not name:
                            request = navigation_command(text, ctx) or {}
                            name = request.get("openTournament")
                    except ValueError:
                        name = None
                    if not name:
                        feedback(CHOOSE_TOUR)
                        return
                    patch = {"openTournament": name}
                    if pending.get("navigation"):
                        patch.update(pending["navigation"])
                    else:
                        previous_rest.insert(0, pending["request"])
                elif pending["question"] == CHOOSE_SPLIT and (
                    SHARE.search(numbers(text)) or RATIO.search(numbers(text))
                ):
                    text = pending["request"] + ", " + text
                else:
                    rich["clarification"] = {
                        "request": pending["request"],
                        "question": pending["question"],
                    }
                    if pending.get("readOnly"):
                        rich["readOnly"] = True
                    patch = infer(text, rich)
                # Resume the earlier utterance before any further clauses in the reply.
                clauses.extendleft(reversed(previous_rest))
            # Comparative or alternative amounts require interpreting the full
            # sentence. The absolute-amount shortcut would drop its qualifier.
            if patch is None and (cash_focus(ctx, last) or CASH.search(numbers(text))):
                spoken = numbers(text)
                if MONEY.search(spoken) and (
                    len(MONEY.findall(spoken)) > 1
                    or re.search(
                        r"\b(?:de plus|de moins|au lieu|en plus|en moins|more|less|instead of|ajoute|retire|augmente|baisse)\b",
                        spoken,
                    )
                ):
                    patch = infer(text, rich)
            if patch is None:
                try:
                    patch = cash_edit(text, ctx, last)
                    if patch is None:
                        patch = numeric_followup(text, last)
                    if patch is None:
                        patch = direct(text, ctx)
                except ValueError as exc:
                    if str(exc) not in ("Destination vocale introuvable.", MISSING):
                        raise
                    if re.search(
                        r"\b(?:tournoi|coupe|open|cup|tournament)\s+\w+", words(text)
                    ):
                        raise
                    rich["readOnly"] = True
                if patch is None:
                    patch = infer(text, rich)
            if not patch:
                if pending:
                    feedback(pending.get("question", CHOOSE_TOUR))
                    return
                feedback("Aucune modification.")
                continue
            if "ask" in patch:
                self.pending = {
                    "kind": "detail",
                    "request": (rich.get("clarification", {}).get("request") or text)[
                        :360
                    ],
                    "question": patch["ask"],
                    "readOnly": rich.get("readOnly", False),
                }
                self.rest = list(clauses)
                feedback(patch["ask"])
                return
            if (
                ctx.get("inHub")
                and not patch.keys() & CATALOG
                and patch.get("navigate") != "Tournois"
            ):
                if not ctx.get("tournaments"):
                    feedback(NO_TOUR)
                    return
                self.pending = {
                    "kind": "tour",
                    "request": text,
                    "navigation": patch if "navigate" in patch else None,
                }
                self.rest = list(clauses)
                feedback(CHOOSE_TOUR)
                return
            updated = send(text, patch, ctx)
            if updated is None:
                return
            self.pending = None
            self.rest = []
            self.remember(text, patch, updated)
