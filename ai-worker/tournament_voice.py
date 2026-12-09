"""Turn completed microphone utterances into validated edits in the tournament editor."""

import json
import os
import re
import time
from threading import Event
from collections import deque
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from tournament_actions import editor_command, removal_requested
from live import Track, open_whisper
from processing import french_glossary, open_summary_model
from resources import apply_limits
from tournament_commands import (
    TOP,
    fast_command,
    fold,
    grounded_management,
    item_command,
    numbers,
    utterances,
)

INSTRUCTIONS = """You edit a local tournament using spoken instructions. Return one minimal JSON object for this utterance. Do not copy unchanged fields, invent teams or invent values. Ignore casual conversation (return {}). Navigation alone is {"navigate":"Tableau"|"Format"|"Équipes"|"Planning"|"Récompenses"}. A request to remove a scheduled break, day or prize must resolve its existing number and only emit {number,remove:true}; never append, guess a row or delete a tournament instead. Series and match numbers count entire best-of series. For new teams use addTeam:{name,players?:[names]}, removeTeam:1-based team number. Clear a player slot with members and name:"". Apply corrections and negations. Preserve proper names and accents.
create: tournament name, only when asked to create a NEW tournament (use "Nouveau tournoi" if unnamed). To rename an existing tournament, return only renameTournament:{target:exact catalog name or true for the current tournament,name:new name}. To request deletion of an entire tournament, return only deleteTournament:exact catalog name or true for the current tournament. An explicit named target must exist in tournaments. Never substitute the current tournament for an unknown name. Never delete or rename a tournament when the request refers to a team, prize, day or break or is negated. Do not interpret a question about how deletion works as an instruction. “Renomme le tournoi Atlas en Solstice” => {"renameTournament":{"target":"Atlas","name":"Solstice"}}. “Supprime ce tournoi” => {"deleteTournament":true}.
settings: object with name, game (Rocket League, Valorant, Apex Legends, League of Legends, Counter-Strike 2, Overwatch 2, Fortnite, Personnalisé), discipline (custom game name), format (single, double, groups, league, battle), size (players on each team), count (teams), bo (odd), minutes (per game), reset (boolean grand final reset), groups, qualifiers, battleMode (placement or points), heats, killValue, prize (total money), currency (EUR/USD/GBP/CHF/CAD).
Ns / N-stack / NvN refer only to players per team, in any game. Change game only when explicitly named. For before-start series edits use series:[{stage:"semi"|"quarter"|"eighth"|"sixteenth"|"final"|"grand"|"reset"|"match",bo:odd,teams?:[both exact team names],lane?:"upper"|"lower"}]. Do not invent match ids. A requested lower bracket or final reset sets needsDouble:true. Do not silently change a format to resolve conflicts. For an entire cash distribution set cashSplit:[{target:"p1",amount:50},{target:"p2",amount:30},{target:"p3",amount:20}], totaling exactly 100. Only allocate the requested places. Non-cash prizes keep their exact name. Scheduled breaks may carry date:YYYY-MM-DD and at:HH:MM instead of a match number. duplicate:exact tournament name (or true for current), combine with settings.name for new name. export:{name:exact tournament name or true,type:json|csv|pdf}.
teams: array of {number (1-based), name, players:[all names], confirmed:boolean}. To change an individual player use members:[{team:1,number:1,name:"replacement"}] at the root. Never confirm incomplete rosters.
days: [{number,date:"YYYY-MM-DD",from:"HH:MM",to:"HH:MM"}]; breaks: [{number,label,minutes,after:preceding match number (0 for introduction)}]; awards: [{number,kind:"Argent"|"Physique"|"Numérique",target:"p1" for first place, "p2" for second or "t0" for first team etc.,amount:percentage (0..100),label:item name}]. Index number is NOT a match number or podium place. Never include a number when adding a new break. For these lists use the existing 1-based number to edit or {number,remove:true} to delete. Omit number to append. Replace the first default day (number 1) when specifying the start date. Adjust an existing cash allocation for the same target by number.
matches: [{id:exact match id OR number:1-based position in schedule,bo:odd (null to restore default),score:[a,b] (null to clear),lobby:[[place,kills],...]}], only include fields requested; BO before start, scores after start. start:true only when explicitly asked to start play. Today's date and the current state are provided. Use the same language as the user for free text.
Examples: "Crée la Coupe Lune en 2S" => {"create":"Coupe Lune","settings":{"size":2}}. "Passe-le en 3v3 sur Valorant, double élimination avec reset" => {"settings":{"size":3,"game":"Valorant","format":"double","reset":true}}. "Cash prize 500 euros, 70 et 30 pour les deux premiers" => {"settings":{"prize":500,"currency":"EUR"},"awards":[{"kind":"Argent","target":"p1","amount":70},{"kind":"Argent","target":"p2","amount":30}]}.
"""


def reconcile_edits(patch, text, context):
    """Preserve explicit amounts and resolve references against the actual lists."""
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


def infer_edit(llm, text, context, stop=None):
    # Budget context by tokens, trimming arrays at item boundaries before decoding.
    original = context
    context = dict(context)
    # Rich participant/match context is only needed for a reference to one of them.
    named = any(
        str(name).casefold() in text.casefold()
        for name in context.get("teams", [])
        if name
    )
    reference = re.search(
        r"joueur|player|roster|jugador|игрок|選手|选手|équipe|team|equipo|команд|チーム|队",
        text,
        re.I,
    )
    if not named and not reference:
        context.pop("rosters", None)
    if not named and not re.search(
        r"match|rencontre|final|bracket|série|score|lobby|manche|partido|матч|финал|試合|決勝|比赛|决赛|[UL]\d+-",
        text,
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
    response = llm.create_chat_completion(
        messages=[
            {"role": "system", "content": INSTRUCTIONS},
            {"role": "user", "content": prompt()},
        ],
        temperature=0,
        max_tokens=512,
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
            config["commands"].extend(utterances(text))


def configure_tournament(p, report):
    settings = p["settings"]
    configured = apply_limits(settings)
    logical = (
        len(os.sched_getaffinity(0))
        if hasattr(os, "sched_getaffinity")
        else (os.cpu_count() or 2)
    )
    budget = configured or min(8, logical)
    cpu_audio = settings.get("device", "cpu") == "cpu"
    asr_threads = budget if cpu_audio else 1
    llm_threads = max(1, budget // 3) if cpu_audio else max(1, budget - 1)
    root = Path(p["directory"])
    import onnxruntime

    onnxruntime.disable_telemetry_events()
    engine = open_whisper(settings, asr_threads, report)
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
            "Renomme, supprime, 2s, 3s, 5s, Valorant, BO1, BO3, BO5, BO7, huitièmes, quarts, demi-finales, lower bracket, cash prize, podium, top 1, top 2, top 3, "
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

    def apply_command(sequence, text):
        nonlocal context, model
        # The user can also edit the tournament while the microphone is open.
        snapshot = root.parent / "editor-context.json"
        if snapshot.is_file():
            manual = json.loads(snapshot.read_text(encoding="utf-8"))
            if manual.get("revision", -1) > context.get("revision", -1):
                context = manual
                config["hotwords"] = hotwords()
        for _ in range(2):
            try:
                patch = direct_command(text, context)
                if patch is None:
                    report("Configuration vocale", live={"thinking": text})
                    if model is None:
                        model = loading.submit(load_model)
                    patch = bounded_inference(
                        loading, model, text, context, lambda: seq > sequence
                    )
            except ValueError as error:
                report("Configuration vocale", live={"feedback": str(error)})
                return
            if not patch:
                report(
                    "Configuration vocale", live={"feedback": "Aucune modification."}
                )
                return
            report(
                "Configuration vocale",
                live={
                    "sequence": sequence,
                    "command": patch,
                    "revision": context.get("revision"),
                },
            )
            ack = root.parent / ("applied-" + str(sequence) + ".json")
            held = root.parent / f"pending-{sequence}"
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
            if not context.pop("retry", False):
                return
        report(
            "Configuration vocale",
            live={"feedback": "Le tournoi a changé. Répétez la consigne."},
        )

    # Each utterance is interpreted against the editor's last accepted state.
    # ASR never delays dispatch of an already-decoded command or its acknowledgement.
    seq = 0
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
                seq += 1
                pending.append(
                    pool.submit(apply_command, seq, config["commands"].popleft())
                )
            while pending and pending[0].done():
                pending.popleft().result()
            if finished and not worked and not pending:
                return {}
            if not worked:
                time.sleep(0.025)
            if time.monotonic() - heartbeat >= 10:
                report("Écoute en direct")
                heartbeat = time.monotonic()
