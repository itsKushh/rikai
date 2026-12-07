"""Turn completed microphone utterances into validated edits in the tournament editor."""

from concurrent.futures import ThreadPoolExecutor
from collections import deque
from pathlib import Path
import json
import re
import time

from live import Track, open_whisper
from processing import french_glossary, open_summary_model
from resources import apply_limits

INSTRUCTIONS = """You edit a local tournament using spoken instructions. Return one minimal JSON object for this utterance. Do not copy unchanged fields, invent teams or invent values. Ignore casual conversation (return {}). Apply corrections and negations. Preserve proper names and accents.
create: tournament name, only when asked to create a NEW tournament (use "Nouveau tournoi" if unnamed). For a subsequent rename use settings.name.
settings: object with name, game (Rocket League, Valorant, Apex Legends, League of Legends, Counter-Strike 2, Overwatch 2, Fortnite, Personnalisé), discipline (custom game name), format (single, double, groups, league, battle), size (players on each team), count (teams), bo (odd), minutes (per game), reset (boolean grand final reset), groups, qualifiers, battleMode (placement or points), heats, killValue, prize (total money), currency (EUR/USD/GBP/CHF/CAD).
2s / deux S / two stack / doubles means Rocket League and size 2 unless another game is named. 2v2 or deux contre deux alone means size 2 and does not specify a game. 3v3 means size 3.
teams: array of {number (1-based), name, players:[all names], confirmed:boolean}. To change an individual player use members:[{team:1,number:1,name:"replacement"}] at the root. Never confirm incomplete rosters.
days: [{number,date:"YYYY-MM-DD",from:"HH:MM",to:"HH:MM"}]; breaks: [{number,label,minutes,after:preceding match number (0 for introduction)}]; awards: [{number,kind:"Argent"|"Physique"|"Numérique",target:"p1" for first place, "p2" for second or "t0" for first team etc.,amount:percentage (0..100),label:item name}]. Index number is NOT a match number or podium place. Never include a number when adding a new break. For these lists use the existing 1-based number to edit or {number,remove:true} to delete. Omit number to append. Replace the first default day (number 1) when specifying the start date. Adjust an existing cash allocation for the same target by number.
matches: [{id:exact match id,bo:odd,score:[a,b],lobby:[[place,kills],...]}], only include fields requested; BO before start, scores after start. start:true only when explicitly asked to start play. Today's date and the current state are provided. Use the same language as the user for free text.
Examples: "Crée la Coupe Lune en 2S" => {"create":"Coupe Lune","settings":{"game":"Rocket League","size":2}}. "Passe-le en 3v3 sur Valorant, double élimination avec reset" => {"settings":{"size":3,"game":"Valorant","format":"double","reset":true}}. "Cash prize 500 euros, 70 et 30 pour les deux premiers" => {"settings":{"prize":500,"currency":"EUR"},"awards":[{"kind":"Argent","target":"p1","amount":70},{"kind":"Argent","target":"p2","amount":30}]}.
"""


def reconcile_edits(patch, text, context):
    """Preserve explicit amounts and resolve references against the actual lists."""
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
    if re.search(r"cash[ -]?prize|cagnotte|prize pool|dotation totale", text, re.I):
        amounts = re.findall(
            r"(?<![\d.,])([0-9]+(?:[.,][0-9]{1,2})?)\s*(€|euros?\b|EUR\b|USD\b|GBP\b|CAD\b|CHF\b)",
            text,
            re.I,
        )
        if len(amounts) == 1 and not re.search(
            r"\b(pas|not|sans|instead|au lieu)\b", text, re.I
        ):
            value, unit = amounts[0]
            options = patch.setdefault("settings", {})
            if isinstance(options, dict):
                options.setdefault("prize", float(value.replace(",", ".")))
                options.setdefault(
                    "currency",
                    "EUR"
                    if unit.upper() in ("EUR", "EURO", "EUROS", "€")
                    else unit.upper(),
                )
    if isinstance(patch.get("settings"), dict) and "create" not in patch:
        current = context.get("settings", {})
        patch["settings"] = {
            key: value
            for key, value in patch["settings"].items()
            if value != current.get(key)
        }
    return {key: value for key, value in patch.items() if value != [] and value != {}}


def simple_composition(text):
    # Only match a complete request. Qualifiers, negations and compound commands
    # must go through the language model with the rest of the sentence.
    words = text.strip().lower().rstrip(" .!?")
    match = re.fullmatch(
        r"(?:(?:mets(?:-le)?|passe(?:-le)?|fais(?:-le)?) en )?"
        r"(?:(?:2|two|deux)[ -]?(?:s|esse|stack)|(?:2|deux)\s*(?:v(?:s)?\.?|contre)\s*(?:2|deux))",
        words,
    )
    if not match:
        return None
    settings = {"size": 2}
    if re.search(r"(?:s|esse|stack)$", words):
        settings["game"] = "Rocket League"
    return {"settings": settings}


def interpret(llm, text, context):
    # Budget context by tokens, trimming arrays at item boundaries before decoding.
    direct = simple_composition(text)
    if direct is not None:
        return direct
    context = dict(context)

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
        max_tokens=1024,
        response_format={"type": "json_object"},
    )
    choice = response["choices"][0]
    if choice["finish_reason"] != "stop":
        raise ValueError("Consigne trop longue. Dictez-la en deux phrases.")
    patch = json.loads(choice["message"]["content"])
    if not isinstance(patch, dict):
        raise ValueError("Consigne non reconnue.")
    return reconcile_edits(patch, text, context)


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
    threads = apply_limits(settings)
    root = Path(p["directory"])
    import onnxruntime

    onnxruntime.disable_telemetry_events()
    engine = open_whisper(settings, threads, report)
    report("Préparation du moteur de synthèse", phase="load")
    options = {"n_threads": threads} if threads else {}
    llm = open_summary_model(settings, **options)
    track = CommandTrack(0, root)
    config = dict(
        source=settings.get("language") or None,
        voices=None,
        glossary=french_glossary(settings),
        commands=deque(),
        hotwords="Coupe, Open, Rocket League, 2v2, 2s, Valorant, BO3, BO5, upper bracket, lower bracket",
        duty=settings.get("gpu_duty", 100) if settings.get("device") == "cuda" else 100,
    )
    context = p["context"]
    # Prime the invariant instruction prefix once; the next utterance reuses its KV cache.
    llm.create_chat_completion(
        messages=[
            {"role": "system", "content": INSTRUCTIONS},
            {"role": "user", "content": "{}"},
        ],
        temperature=0,
        max_tokens=1,
        response_format={"type": "json_object"},
    )
    report("Écoute en direct", live={"ready": True})
    seq, pending, wait_ack = 0, None, None
    heartbeat = time.monotonic()
    with ThreadPoolExecutor(max_workers=1) as pool:
        while True:
            finished = (root / "finalise").exists()
            worked = track.step(engine, config, finished, report)
            if pending and pending.done():
                try:
                    patch = pending.result()
                except (ValueError, RuntimeError) as error:
                    report("Configuration vocale", live={"feedback": str(error)})
                else:
                    if patch:
                        report(
                            "Configuration vocale",
                            live={"sequence": seq, "command": patch},
                        )
                        wait_ack = time.monotonic()
                    else:
                        report(
                            "Configuration vocale",
                            live={"feedback": "Consigne non reconnue."},
                        )
                pending = None
            if wait_ack is not None:
                ack = root.parent / ("applied-" + str(seq) + ".json")
                if ack.is_file():
                    context = json.loads(ack.read_text(encoding="utf-8"))
                    ack.unlink()
                    wait_ack = None
                elif time.monotonic() - wait_ack > 20:
                    raise RuntimeError("Le tableau n’a pas confirmé la modification.")
            if pending is None and wait_ack is None:
                if config["commands"]:
                    seq += 1
                    pending = pool.submit(
                        interpret, llm, config["commands"].popleft(), context
                    )
                elif finished and not worked:
                    return {}
            if not worked:
                time.sleep(0.025)
            if time.monotonic() - heartbeat >= 10:
                report("Écoute en direct")
                heartbeat = time.monotonic()
