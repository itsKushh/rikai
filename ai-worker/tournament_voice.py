"""Turn completed microphone utterances into validated edits in the tournament editor."""

import json
import math
import os
import re
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Event

from live import Track, open_recognizer
from onnx_speech import is_onnx
from processing import french_glossary, open_summary_model
from resources import apply_limits
from tournament_actions import editor_command, removal_requested
from tournament_commands import (
    TOP,
    fast_command,
    fold,
    grounded_management,
    item_command,
    numbers,
)
from tournament_dialogue import TournamentDialogue
from tournament_navigation import words as navigation_words

# Send only relevant schema to the local decoder. Prefilling the whole editor
# specification on a CPU can cost more than decoding the actual command.
BASE_PROMPT = """Edit the current tournament. Return one minimal JSON object with only requested changes. Preserve names, accents and language. Never guess a target or a value. Respect negations. For unrelated speech return {}. Arrays use 1-based row numbers, distinct from podium ranks and schedule match numbers. For list edits use number to update, {number,remove:true} to delete, omit number to add. Never append when asked to remove."""
DOMAINS = (
    (
        r"format|elimin|bracket|qualifi|poule|manche|duree|minutes?|discipline|jeu|game|stack|round|battle|regle|[0-9][sv]|reset",
        "settings:{game (use Personnalisé for a custom discipline),discipline,format:single|double|groups|league|battle,size (players/team),count (teams),bo (odd),minutes (per game),reset,groups,qualifiers,battleMode:placement|points,heats,killValue}. Only set game when explicitly specified. A lower bracket or final reset requires needsDouble:true if not already double.",
    ),
    (
        r"match|rencontre|quart|demi|huitieme|final|score|lobby|best.of|bo\s*\d",
        "series:[{stage:sixteenth|eighth|quarter|semi|final|grand|reset|match,bo,teams?:[both exact names],lane?:upper|lower}]. matches:[{id OR number (whole series),bo (null restores default),score:[a,b] or null to clear,lobby:[[place,kills],...] in team order}]. start:true only if explicitly asked.",
    ),
    (
        r"equipe|team|roster|joueur|player|effectif|inscri",
        "settings:{count,size}. teams:[{number,name,players:[all names],confirmed}]. members:[{team,number,name}] for one player, empty name clears slot. addTeam:{name,players?:[]}, removeTeam:team number. Never confirm incomplete rosters.",
    ),
    (
        r"pause|break|introd|intermi|planning|schedul|jour|date|horaire|calendr|day|clock",
        "days:[{number?,date:YYYY-MM-DD,from:HH:MM,to:HH:MM}]. breaks:[{number?,label,minutes,after:preceding match number (0 for intro),date?:YYYY-MM-DD,at?:HH:MM}]. Match named labels against existing rows.",
    ),
    (
        r"cash|argent|prize|recompens|award|dotation|trophee|cadeau|money|physique|numerique|digital|top|podium|euros?|pourcent|%",
        "settings:{prize (money pool),currency:EUR|USD|GBP|CHF|CAD}. cashSplit:[{target:p1,amount:50},...] replaces cash only. Exactly 100% across requested places. awards:[{number?,kind:Argent|Physique|Numérique,target:p1 for first, t0 for first team,amount:percentage,label:exact item name}].",
    ),
    (
        r"cre[ea]|new|nouveau|nouvel|renom|appel|name|nom|suppr|delet|effac|duplicate|dupliqu|export|demarr|start|lanc",
        "create:name only for a new event. For entire tournaments use renameTournament:{target,name} or deleteTournament:target alone. target is true for current, otherwise exact catalog name. Never delete or rename a tournament for a team/prize/day/break request. duplicate:target with optional settings.name. export:{name:target,type:json|pdf|csv}. start:true starts play.",
    ),
    (
        r"onglet|section|tab|navig|ouvre|affiche|go to|switch",
        'navigate:"Tableau"|"Format"|"Équipes"|"Planning"|"Récompenses" or "Tournois" for the tournament list. To open a named event return openTournament:its exact catalog name, optionally with navigate. Navigation never changes data.',
    ),
)


def instructions(text, context=None):
    context = context or {}
    dialogue = """ Interpret the latest speaker's meaning in context. The screen and current values are authoritative. Recent turns are completed actions: resolve references from them, never repeat old actions. A clarification contains the unresolved request; use the new reply to complete it. If the intended setting, object, or value is unclear, return {"ask":"one short question in the speaker's language"} alone. Never invent a value. Natural requests to see who is involved, when people play, or what they win are read-only navigation to Équipes, Planning, or Récompenses."""
    if context.get("readOnly"):
        return 'Choose the tournament tab the user wants to see. Tableau = matches, Format = rules, Équipes = who participates, Planning = times, Récompenses = winnings, Tournois = event list. Return {"navigate":"exact tab name"} or {"ask":"short question in the user language"} if unclear.'
    recent = context.get("recentTurns", [])
    words = fold(
        " ".join(
            (
                text,
                context.get("tab") or "",
                recent[-1]["said"] if recent else "",
                context.get("clarification", {}).get("request", ""),
            )
        )
    )
    relevant = [schema for pattern, schema in DOMAINS if re.search(pattern, words)]
    return (
        BASE_PROMPT
        + dialogue
        + "\n"
        + "\n".join(
            dict.fromkeys(
                [DOMAINS[-1][1], *(relevant or [schema for _, schema in DOMAINS])]
            )
        )
    )


def reconcile_edits(patch, text, context):
    """Preserve explicit amounts and resolve references against the actual lists."""
    if patch.get("navigate") == "Equipes":
        patch["navigate"] = "Équipes"
    if (
        not context.get("readOnly")
        and isinstance(patch.get("settings"), dict)
        and "minutes" in patch["settings"]
    ):
        # Small local models sometimes add the old duration to a replacement.
        # Ground a simple, explicit duration in the words the speaker used.
        spoken = numbers(text)
        duration = re.search(
            r"\b(?:(1|3) quarts? d[' ]heure|(?:1 )?demi[- ]heure|(\d+) minutes?)\b",
            spoken,
        )
        if (
            duration
            and not re.search(
                r"\b(?:plus|moins|ajout|retir|de plus|de moins|another|extra|pas|sans)\b",
                spoken,
            )
            and len(re.findall(r"heure|minute", spoken)) == 1
        ):
            patch["settings"]["minutes"] = (
                int(duration[1]) * 15
                if duration[1]
                else int(duration[2])
                if duration[2]
                else 30
            )
    if "ask" in patch:
        question = patch["ask"]
        if (
            set(patch) != {"ask"}
            or not isinstance(question, str)
            or not 1 <= len(question.strip()) <= 220
            or not question.isprintable()
        ):
            raise ValueError("Consigne non reconnue.")
        return {"ask": question.strip()}
    if context.get("readOnly") and not set(patch) <= {"navigate", "focus"}:
        raise ValueError("Précisez la rubrique à afficher.")
    if "openTournament" in patch:
        name = patch["openTournament"]
        if (
            not isinstance(name, str)
            or name not in context.get("tournaments", [])
            or not set(patch) <= {"openTournament", "navigate"}
        ):
            raise ValueError("Indiquez un nom de tournoi unique.")
        if " " + navigation_words(name) + " " not in " " + navigation_words(text) + " ":
            raise ValueError("Indiquez un nom de tournoi unique.")
        return patch
    if removal_requested(text):
        for key in ("breaks", "days", "awards"):
            if key in patch and (
                not isinstance(patch[key], list)
                or not patch[key]
                or not all(
                    isinstance(row, dict)
                    and row.get("remove") is True
                    and type(row.get("number")) is int
                    and 1 <= row["number"] <= len(context.get(key, []))
                    for row in patch[key]
                )
            ):
                raise ValueError("Précisez le nom ou le numéro de l’élément.")
    if re.search(
        r"\b(?:modifi\w*|deplac\w*|renomm\w*|rename|change|move|update|edit)\b",
        fold(text),
    ):
        for key in ("days", "breaks", "awards"):
            for row in patch.get(key, []) if isinstance(patch.get(key), list) else []:
                if not isinstance(row, dict) or not isinstance(row.get("number"), int):
                    raise ValueError("Précisez le nom ou le numéro de l’élément.")
    if "deleteTournament" in patch or "renameTournament" in patch:
        if len(patch) != 1:
            raise ValueError("Consigne non reconnue.")
        return grounded_management(patch, text, context)
    add = re.search(
        r"\b(ajout(?:e|er|ez)|prévoi[rs]|add|append|agrega|añade)\b", text, re.I
    )
    for name in ("days", "breaks", "awards"):
        existing = context.get(name, [])
        edits = patch.get(name, [])
        if not isinstance(edits, list):
            continue
        for edit in edits:
            if not isinstance(edit, dict) or edit.get("remove"):
                continue
            index = edit.get("number")
            if add and isinstance(index, int) and index > len(existing):
                edit.pop("number")
            if (
                name == "awards"
                and edit.get("kind", "Argent") == "Argent"
                and "number" not in edit
            ):
                matches = [
                    i + 1
                    for i, award in enumerate(existing)
                    if award["kind"] == "Argent"
                    and award["target"] == edit.get("target")
                ]
                if len(matches) == 1:
                    edit["number"] = matches[0]
    if re.search(
        r"(?:cash|cache)[ -]?pri[sz]e|cagnotte|prize pool|dotation totale", text, re.I
    ):
        amounts = re.findall(
            r"(?<![\d.,])([0-9]+(?:[ \u00a0\u202f][0-9]{3})*(?:[.,][0-9]{1,2})?)\s*(€|euros?\b|EUR\b|USD\b|GBP\b|CAD\b|CHF\b)",
            text,
            re.I,
        )
        if len(amounts) == 1 and not re.search(
            r"\b(pas|not|sans|instead|au lieu)\b", text, re.I
        ):
            value, unit = amounts[0]
            options = patch.setdefault("settings", {})
            if isinstance(options, dict):
                options.setdefault(
                    "prize", float("".join(value.split()).replace(",", "."))
                )
                options.setdefault(
                    "currency",
                    "EUR"
                    if unit.upper() in ("EUR", "EURO", "EUROS", "€")
                    else unit.upper(),
                )
    options = patch.get("settings")
    scope = fold(text)
    if (
        isinstance(options, dict)
        and options.get("game")
        and fold(str(options["game"])) not in scope
        and re.search(
            r"\b(?:[2-9]|two|five|deux|trois|cinq)[ -]?(?:s|esse|stack)", scope
        )
    ):
        options.pop("game")
    if re.search(
        r"\blower[ -]bracket\b|\brepechage\b|\breset\b", scope
    ) and not re.search(r"\b(pas|sans|no|without|disable|desactive)\b", scope):
        patch["needsDouble"] = True
        if (
            isinstance(options, dict)
            and options.get("format") == "double"
            and not re.search(r"double[ -]elimin", scope)
        ):
            options.pop("format")
    ranks = {int(v) for v in TOP.findall(numbers(text))}
    cash_rows = patch.get("cashSplit") or patch.get("awards") or []
    if len(ranks) > 1 and isinstance(cash_rows, list):
        if any(
            isinstance(a, dict)
            and a.get("kind", "Argent") == "Argent"
            and str(a.get("target", "")).startswith("p")
            and str(a["target"])[1:] not in {str(n) for n in ranks}
            for a in cash_rows
        ):
            raise ValueError("Précisez les places et leur répartition.")
    if (
        isinstance(options, dict)
        and options.get("discipline")
        and "game" not in options
    ):
        options["game"] = "Personnalisé"
    if isinstance(options, dict) and "game" in options and "minutes" in options:
        # Changing a game already selects its preset duration. Never overwrite
        # that preset with a model guess unless the speaker specified a duration.
        if not re.search(
            r"minut|duration|durée|heure|hour|hora|минут|час|分|時間|小时", text, re.I
        ):
            options.pop("minutes")
    if isinstance(patch.get("settings"), dict) and "create" not in patch:
        current = context.get("settings", {})
        patch["settings"] = {
            key: value
            for key, value in patch["settings"].items()
            if value != current.get(key) or key == "reset" and patch.get("needsDouble")
        }
    return {key: value for key, value in patch.items() if value != [] and value != {}}


GAMES = {
    name.casefold(): name
    for name in (
        "Rocket League",
        "Valorant",
        "Apex Legends",
        "League of Legends",
        "Counter-Strike 2",
        "Overwatch 2",
        "Fortnite",
    )
}
NUMBERS = {"un": 1, "deux": 2, "trois": 3, "quatre": 4, "cinq": 5, "six": 6}


def simple_composition(text):
    """Recognize only a complete, unambiguous creation or team-size instruction."""
    words = text.strip().rstrip(" .!?")
    creation = re.fullmatch(
        r"(?:crée(?:r|z)?|fais) (?:un |le )?tournoi (?:qui s['’]appelle|nommé|appelé) "
        r"([^,;.!?]+?)(?:,? en (.+))?",
        words,
        re.I,
    )
    patch = {}
    unnamed = re.fullmatch(
        r"(?:crée(?:r|z)?|fais|faire) (?:un |le )tournoi (?:en |de )?(.+)", words, re.I
    )
    if not creation and unnamed:
        patch["create"] = "Nouveau tournoi"
        words = unnamed[1]
    if creation:
        name, words = creation.groups()
        if re.search(
            r"\b(avec|puis|ensuite|et|sans|double élimination|sur le jeu)\b", name, re.I
        ):
            return None
        patch["create"] = name.strip(' «»"')
        if not words:
            return patch
    words = re.sub(
        r"^(?:(?:(?:je veux|je voudrais|mets(?:-le)?|passe(?:-le)?|fais(?:-le)?|we play|set it to) )?(?:en |de la |du |la )?)",
        "",
        words,
        flags=re.I,
    )
    parts = re.split(r" (?:sur (?:le jeu )?|on |in )", words, maxsplit=1, flags=re.I)
    size = numbers(parts[0]).strip()
    game = GAMES.get(parts[1].casefold()) if len(parts) == 2 else None
    if len(parts) == 2 and game is None:
        return None
    stack = re.fullmatch(r"(\d+)[ -]?(?:s|esse|stacks?)", size)
    pair = re.fullmatch(r"(\d+)\s*(?:v(?:s)?\.?|contre|versus)\s*(\d+)", size)
    if stack:
        n = int(stack[1])
    elif pair and pair[1] == pair[2]:
        n = int(pair[1])
    else:
        return None
    if not 1 <= n <= 32:
        return None
    settings = {"size": n}
    if game:
        settings["game"] = game
    return {**patch, "settings": settings}


def direct_command(text, context):
    action = editor_command(text, context)
    if action is not None:
        return action
    composition = simple_composition(text)
    if composition is not None:
        return composition
    # A best-of targeted at one match must never alter the default for every match.
    requested = re.fullmatch(
        r"(?:(?:mets|mettre|passe|joue|jouer) )?(?:(?:uniquement|seulement) )?"
        r"(?:la |le )?(grande finale|finale|reset(?: de (?:la )?grande finale)?|[UL]\d+-\d+|GF)"
        r" (?:en |au )?bo[ -]?(\d{1,3}|un|trois|cinq|sept|neuf|onze|treize)",
        text.strip().rstrip(".!? "),
        re.I,
    )
    if not requested:
        item = item_command(text)
        if item:
            return item
        return fast_command(text, context)
    target, count = requested.groups()
    finals = context.get("finals", [])
    if target.casefold().startswith("reset"):
        target = "RESET"
    elif "finale" in target.casefold():
        target = (
            "GF"
            if "GF" in finals
            else (
                finals[-1]
                if finals
                and context.get("settings", {}).get("format") in ("single", "groups")
                else None
            )
        )
    if not target:
        return fast_command(text, context)
    words = {
        "un": 1,
        "trois": 3,
        "cinq": 5,
        "sept": 7,
        "neuf": 9,
        "onze": 11,
        "treize": 13,
    }
    return {
        "matches": [
            {
                "id": target.upper(),
                "bo": int(count) if count.isdigit() else words[count.lower()],
            }
        ]
    }


def interpret(llm, text, context):
    direct = direct_command(text, context)
    if direct is not None:
        return direct
    return infer_edit(llm, text, context)


def decode_object(llm, system, prompt, stop, max_tokens):
    response = llm.create_chat_completion(
        messages=[
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ],
        temperature=0,
        max_tokens=max_tokens,
        stream=stop is not None,
        response_format={"type": "json_object"},
    )
    if stop is None:
        choice = response["choices"][0]
        content, finish = choice["message"]["content"], choice["finish_reason"]
    else:
        pieces, finish = [], None
        with closing(response) as stream:
            for chunk in stream:
                if stop.is_set():
                    raise ValueError("Analyse trop longue. Reformulez cette consigne.")
                choice = chunk["choices"][0]
                pieces.append(choice["delta"].get("content") or "")
                finish = choice["finish_reason"]
        content = "".join(pieces)
    if finish != "stop":
        raise ValueError("Consigne trop longue. Dictez-la en deux phrases.")
    patch = json.loads(content)
    if not isinstance(patch, dict):
        raise ValueError("Consigne non reconnue.")
    return patch


QUANTITY_PROMPT = """Decide whether the speaker is revising the one quantity described below. Use the meaning of the whole sentence in its language. A reference to the previous amount or duration refers to that quantity. For a numerical change return {"op":"set|add|subtract|multiply|divide","by":number}, choosing one operation. 'by' is the operand, in the given unit, not the computed result. If the speaker refers to a different subject, asks a question about information, or requests additional edits, return {"other":true}. If a quantity change is intended but unclear, return {"ask":"short question in the speaker's language"}. Return {} for negated requests and unrelated conversation."""


def quantity_reference(text, context):
    turns = context.get("recentTurns")
    if (
        not turns
        or context.get("readOnly")
        or context.get("clarification")
        or context.get("inHub")
    ):
        return None
    spoken = fold(text)
    if any(re.search(pattern, spoken) for pattern, _ in DOMAINS):
        return None  # An explicitly named topic uses the full editor schema.
    action = turns[-1]["applied"]
    if set(action) != {"settings"}:
        return None
    keys = set(action["settings"]) - {"currency"}
    if len(keys) != 1:
        return None
    field = keys.pop()
    settings = context.get("settings", {})
    value = settings.get(field)
    if type(value) not in (int, float) or not math.isfinite(value):
        return None
    return {
        "field": field,
        "value": value,
        "unit": settings.get("currency", "EUR") if field == "prize" else field,
        "previous": turns[-1]["said"],
        "tab": context.get("tab"),
    }


def apply_quantity(reply, ref):
    if not reply or reply == {"other": True} or "ask" in reply:
        return reply
    operand = reply.get("by")
    if (
        set(reply) != {"op", "by"}
        or type(operand) not in (int, float)
        or not -(2**53) <= operand <= 2**53
    ):
        raise ValueError("Précisez la modification souhaitée.")
    value = ref["value"]
    match reply["op"]:
        case "set":
            value = operand
        case "add":
            value += operand
        case "subtract":
            value -= operand
        case "multiply":
            value *= operand
        case "divide" if operand != 0:
            value /= operand
        case _:
            raise ValueError("Précisez la modification souhaitée.")
    if not math.isfinite(value):
        raise ValueError("Précisez la modification souhaitée.")
    return {"settings": {ref["field"]: value}}


def infer_edit(llm, text, context, stop=None):
    # Budget context by tokens, trimming arrays at item boundaries before decoding.
    reference = quantity_reference(text, context)
    if reference:
        request = json.dumps(reference, ensure_ascii=False) + "\nInstruction: " + text
        reply = apply_quantity(
            decode_object(llm, QUANTITY_PROMPT, request, stop, 90), reference
        )
        if reply != {"other": True}:
            return reconcile_edits(reply, text, context)
    original = context
    context = dict(context)
    if context.get("readOnly"):
        context = {
            key: context[key]
            for key in (
                "tab",
                "name",
                "inHub",
                "readOnly",
                "recentTurns",
                "clarification",
            )
            if key in context
        }
    # Rich participant/match context is only needed for a reference to one of them.
    reference_text = " ".join(
        (
            text,
            context.get("tab") or "",
            context.get("clarification", {}).get("request", ""),
            *(turn["said"] for turn in context.get("recentTurns", [])[-1:]),
        )
    )
    named = any(
        str(name).casefold() in reference_text.casefold()
        for name in context.get("teams", [])
        if name
    )
    reference = re.search(
        r"joueur|player|roster|jugador|игрок|選手|选手|équipe|team|equipo|команд|チーム|队",
        reference_text,
        re.I,
    )
    if not named and not reference:
        context.pop("rosters", None)
    if not named and not re.search(
        r"match|rencontre|final|bracket|série|score|lobby|manche|partido|матч|финал|試合|決勝|比赛|决赛|[UL]\d+-",
        reference_text,
        re.I,
    ):
        context.pop("matches", None)
        context.pop("finals", None)

    def prompt():
        return (
            json.dumps(context, ensure_ascii=False, separators=(",", ":"))
            + "\nInstruction: "
            + text
        )

    while len(llm.tokenize(prompt().encode(), add_bos=False)) > 5400:
        lists = [v for v in context.values() if isinstance(v, list) and v]
        if not lists:
            raise ValueError("Contexte du tournoi trop long.")
        biggest = max(lists, key=lambda a: len(json.dumps(a)))
        for key, value in context.items():
            if value is biggest:
                context[key] = value[: len(value) // 2]
                break
    patch = decode_object(
        llm,
        instructions(text, context),
        prompt(),
        stop,
        80 if context.get("readOnly") else 512,
    )
    return reconcile_edits(patch, text, original)


def cancellable_edit(engine, text, context, stop):
    # Also interrupt CPU prompt evaluation, before the first streamed token.
    import llama_cpp as llama

    callback = llama.ggml_abort_callback(lambda _: stop.is_set())
    llama.llama_set_abort_callback(engine.ctx, callback, None)
    try:
        return infer_edit(engine, text, context, stop)
    finally:
        llama.llama_set_abort_callback(engine.ctx, llama.ggml_abort_callback(), None)
        if stop.is_set():
            engine.reset()


def bounded_inference(
    executor, model, text, context, newer, *, budget=30.0, queued_budget=4.0
):
    # The interpreter owns all editor commits. A late decoder result can never
    # be applied after a more recent utterance, even during native model prefill.
    stop = Event()

    def decode():
        engine = model.result()
        if stop.is_set():
            return None
        return cancellable_edit(engine, text, context, stop)

    future = executor.submit(decode)
    started = time.monotonic()
    try:
        while True:
            remaining = (
                started + (queued_budget if newer() else budget) - time.monotonic()
            )
            if remaining <= 0:
                raise ValueError("Analyse trop longue. Reformulez cette consigne.")
            try:
                return future.result(timeout=min(remaining, 0.1))
            except TimeoutError:
                if future.done():
                    return future.result()
    finally:
        stop.set()
        future.cancel()


class CommandTrack(Track):
    def preview_translation(self, payload, source, quality, config, report):
        report("Écoute en direct", live={"text": payload["text"]})

    def confirm(self, payload, groups, source, speech_end, config, report):
        text = payload["text"]
        if text:
            report("Écoute en direct", live={"text": text})
            config["commands"].append(text)


def configure_tournament(p, report):
    settings = p["settings"]
    configured = apply_limits(settings)
    logical = (
        len(os.sched_getaffinity(0))
        if hasattr(os, "sched_getaffinity")
        else (os.cpu_count() or 2)
    )
    budget = configured or min(8, logical)
    cpu_audio = is_onnx(settings.get("whisper")) or settings.get("device", "cpu") == "cpu"
    asr_threads = budget if cpu_audio else 1
    llm_threads = max(1, budget - 1)
    root = Path(p["directory"])
    import onnxruntime

    onnxruntime.disable_telemetry_events()
    engine = open_recognizer(settings, asr_threads, report)
    track = CommandTrack(0, root)
    context = p["context"]

    def hotwords():
        # Seed proper names only. Repeating generated “Team 1 … Team 8” labels
        # biases Whisper toward reciting those labels during pauses.
        teams = [
            name
            for name in context.get("teams", [])[:12]
            if not re.fullmatch(
                r"(?:equipe|team|equipo|команда|チーム|队伍)\s*\d+", fold(name)
            )
        ]
        terms = [
            context.get("name"),
            *context.get("tournaments", [])[:10],
            *teams,
            settings.get("vocabulary"),
        ]
        names = ", ".join(dict.fromkeys(t for t in terms if t))[:350]
        return (
            "Renomme, supprime, 2s, 3s, 5s, Valorant, BO1, BO3, BO5, BO7, huitièmes, quarts, demi-finales, lower bracket, cash prize, podium, top 1, top 2, top 3, équipes, planning, format, récompenses, tableau, "
            + names
        )

    config = dict(
        source=settings.get("language") or None,
        voices=None,
        glossary=french_glossary(settings),
        commands=deque(),
        utterance_seconds=14,
        complete_phrases_only=cpu_audio,
        dictation=True,
        hotwords=hotwords(),
        duty=settings.get("gpu_duty", 100) if not cpu_audio else 100,
    )

    def load_model():
        llm = open_summary_model(
            settings, n_threads=llm_threads, n_threads_batch=llm_threads
        )
        return llm

    dialogue = TournamentDialogue()
    command_id = 0

    def current():
        nonlocal context
        snapshot = root.parent / "editor-context.json"
        if snapshot.is_file():
            manual = json.loads(snapshot.read_text(encoding="utf-8"))
            if manual.get("revision", -1) > context.get("revision", -1):
                context = manual
                dialogue.observe(context, manual=True)
                config["hotwords"] = hotwords()
        return context

    def feedback(message):
        report("Configuration vocale", live={"feedback": message})

    def send(text, patch, before):
        nonlocal context, command_id
        command_id += 1
        report(
            "Configuration vocale",
            live={
                "sequence": command_id,
                "command": patch,
                "revision": before.get("revision"),
            },
        )
        ack = root.parent / f"applied-{command_id}.json"
        held = root.parent / f"pending-{command_id}"
        deadline = time.monotonic() + 20
        while not ack.is_file():
            if held.is_file():
                deadline = time.monotonic() + 20
            elif time.monotonic() >= deadline:
                raise RuntimeError("Le tableau n’a pas confirmé la modification.")
            time.sleep(0.025)
        context = json.loads(ack.read_text(encoding="utf-8"))
        config["hotwords"] = hotwords()
        ack.unlink()
        held.unlink(missing_ok=True)
        if context.pop("retry", False):
            dialogue.observe(context, manual=True)
            raise ValueError("Le tournoi a changé. Répétez la consigne.")
        return context if context.pop("applied", False) else None

    def apply_command(transcript):
        def infer(text, rich):
            nonlocal model
            report("Configuration vocale", live={"thinking": text})
            if model is None:
                model = loading.submit(load_model)
            # The next phrase may depend on this answer. Give an in-flight
            # semantic turn its full budget even if the speaker keeps talking.
            return bounded_inference(loading, model, text, rich, lambda: False)

        try:
            dialogue.run(transcript, current, direct_command, infer, send, feedback)
        except ValueError as error:
            feedback(str(error))

    # Each utterance is interpreted against the editor's last accepted state.
    # ASR never delays dispatch of an already-decoded command or its acknowledgement.
    pending = deque()
    heartbeat = time.monotonic()
    with (
        ThreadPoolExecutor(max_workers=1) as loading,
        ThreadPoolExecutor(max_workers=1) as pool,
    ):
        model = None
        report("Écoute en direct", live={"ready": True})
        while True:
            finished = (root / "finalise").exists()
            worked = track.step(engine, config, finished, report)
            while config["commands"]:
                pending.append(pool.submit(apply_command, config["commands"].popleft()))
            while pending and pending[0].done():
                pending.popleft().result()
            if finished and not worked and not pending:
                return {}
            if not worked:
                time.sleep(0.025)
            if time.monotonic() - heartbeat >= 10:
                report("Écoute en direct")
                heartbeat = time.monotonic()
