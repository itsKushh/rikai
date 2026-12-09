"""Resolve read-only voice requests against the tournament catalog and editor."""

import re
from difflib import SequenceMatcher

from tournament_commands import fold, numbers

# Match the requested destination separately from how the speaker asks to see it.
# Focus names correspond to sections already present in the editor.
DESTINATIONS = (
    (
        "Tournois",
        None,
        r"hub(?: des tournois)?|(?:liste|accueil|catalogue|menu)(?: des? (?:mes |tous les )?tournois| du module)?|(?:mes |tous les )?tournois|tournament (?:hub|list)|tournaments",
    ),
    (
        "Tableau",
        None,
        r"tableau(?: des matchs| du tournoi)?|bracket|arbre(?: du tournoi| des matchs)?|rencontres|matchs?|table",
    ),
    (
        "Format",
        None,
        r"formats?|(?:config(?:uration)?|reglages?|parametres?|settings?|regles)(?: du tournoi| de ce tournoi)?|rules|tournament settings",
    ),
    (
        "Équipes",
        None,
        r"equipes?(?: inscrites?)?|effectifs?|joueurs?|participants?|inscriptions?|teams?|rosters?|players?",
    ),
    (
        "Planning",
        None,
        r"plan+ings?|plan+ig(?:ne|ue)|planique|calendrier|programmation|programme|horaires?(?: des matchs)?|agenda|schedule|calendar",
    ),
    (
        "Récompenses",
        None,
        r"recompenses?|lots?|prix|gains|prizes?|awards?|rewards?|dotations?|trophees?",
    ),
    ("Planning", "breaks", r"pauses?|breaks?|intermissions?"),
    ("Planning", "days", r"journees?|jours?|dates?|days?"),
    ("Planning", "order", r"ordre (?:de passage|des matchs)|match order|running order"),
    (
        "Récompenses",
        "prize",
        r"ca(?:sh|che) pri[sz]e|ca(?:gn|gni|ny)ot+e|budget|prize pool",
    ),
    (
        "Récompenses",
        "awards",
        r"repartition(?: des (?:gains|prix|recompenses))?|attribution(?: des lots)?|payouts?",
    ),
    (
        "Format",
        "minutes",
        r"(?:temps|duree|minutes?) (?:par |d une |des |de la )(?:manches?|matchs?)|minutes per game",
    ),
    ("Format", "count", r"nombre d equipes|nombre des equipes|team count"),
    ("Format", "size", r"taille (?:des equipes|d equipe)|joueurs par equipe|team size"),
    ("Format", "game", r"jeu|discipline|game"),
    ("Format", "reset", r"reset(?: de (?:la )?grande finale)?|grand final reset"),
    ("Format", "groups", r"nombre (?:de groupes|de poules)|group count"),
    (
        "Format",
        "qualifiers",
        r"qualifies par (?:groupe|poule)|qualifications?|qualifiers",
    ),
    ("Format", "heats", r"nombre de manches|number of heats"),
    ("Format", "killValue", r"points par elimination|points per kill"),
    ("Récompenses", "currency", r"devise|monnaie|currency"),
    ("Format", "bo", r"bo(?: par defaut)?|best of(?: par defaut)?|default best of"),
)

TOPICS = [
    (tab, focus, re.compile(r"\b(?:" + pattern + r")\b"))
    for tab, focus, pattern in DESTINATIONS
    if tab != "Tournois"
]


def topic_destination(text):
    """Recognize the topic inside a conversational request to view a section."""
    topics = [(tab, focus) for tab, focus, pattern in TOPICS if pattern.search(text)]
    tabs = {tab for tab, _ in topics}
    # The word "settings" may qualify a more specific topic, as in "les
    # réglages qui concernent les pauses". A concrete format field still counts.
    if (
        len(tabs) > 1
        and not any(tab == "Format" and focus for tab, focus in topics)
        and not re.search(r"\bformats?\b", text)
    ):
        tabs.discard("Format")
    if len(tabs) > 1:
        raise ValueError("Précisez la rubrique à afficher.")
    if tabs:
        tab = tabs.pop()
        fields = {focus for section, focus in topics if section == tab and focus}
        return {
            "navigate": tab,
            **({"focus": fields.pop()} if len(fields) == 1 else {}),
        }
    return None


POLITE = re.compile(
    r"^(?:(?:ok(?:ay)?|bon|alors|ensuite|maintenant|please|stp|s il (?:te|vous) plait|"
    r"est ce que|tu (?:peux|pourrais|veux bien)|(?:peux|pourrais) tu|vous (?:pouvez|pourriez)|"
    r"(?:pouvez|pourriez) vous|je (?:voudrais|veux|souhaite)|j aimerais(?: bien)?|"
    r"j ai besoin de|j ai envie de|j aimerais bien que|je souhaiterais|on (?:va|peut|pourrait)|que (?:tu|vous)|can you|could you|i (?:want|would like) to) )+"
)
MOVE = re.compile(
    r"^(?:(?:m |me )?(?:va|vas|aller|allez|allons|passe[rz]?|e[mn]mene[rz]?|amene[rz]?|conduis|"
    r"rends?|reviens|retourn(?:e[rz]?|ons|a)|revenir|retour|bascule[rz]?|accede[rz]?|"
    r"go(?: back)?|take|switch|head|return|back)(?: moi| nous| toi| me)? )"
)
VIEW = re.compile(
    r"^(?:(?:m |me |nous )?(?:voir|regard(?:e[rz]?)?|consulte[rz]?|consult|check(?:e[rz]?)?|"
    r"ouvre[sz]?|ouvrir|affiche[rzs]?|montre[rzs]?|montrer|visualis(?:e[rz]?)?|"
    r"(?:jeter?|jette[rz]?|j ai tant) (?:un (?:petit )?)?(?:coup d oeil|oeil)|"
    r"ou (?:en (?:est|sont)|se trouve(?:nt)?)|savoir ou (?:en (?:est|sont)|se trouve(?:nt)?)|faire un (?:petit )?tour|(?:fais|faites) (?:moi |nous )?voir|(?:donne|donner) (?:moi )?acces|look(?: at)?|see|show|open|view|look up|take a look at)"
    r"(?: moi| nous| me)? )"
)
# Retain a title's articles if they are part of its registered name.
PREPOSITION = re.compile(
    r"^(?:(?:sur|dans|vers|a|au|aux|du cote de|du cote du|du cote des|cote|au niveau (?:de|du|des)|ce qui se passe|ce qu il y a|to|into|at|in) )+"
)
ARTICLE = re.compile(r"^(?:l|le|la|les|mon|ma|mes|ce|cette|cet|the|my) ")
SECTION = re.compile(
    r"^(?:(?:l |la |le |les |the )?(?:section|onglet|tab|page|rubrique|menu|parametres|reglages|settings|liste|partie|espace)(?: des| du| de| d| for| of)? )"
)
CATALOG_PREFIX = re.compile(
    r"^(?:(?:le|la|mon|ce|the|my) )?(?:tournoi|tournament)(?: (?:nomme|appele|intitule|qui s appelle|du nom de|named|called))? "
)
MISSING = "Aucun tournoi ne correspond à ce nom."
AMBIGUOUS = "Indiquez un nom de tournoi unique."


def words(text):
    return " ".join(re.findall(r"[^\W_]+", fold(text).replace("œ", "oe")))


def destination(text):
    # Keep compound names ("ordre de passage", "liste des tournois") intact
    # before stripping optional section prefixes.
    text = re.sub(r" (?:tab|section|page)$", "", text)
    while text:
        for tab, focus, pattern in DESTINATIONS:
            if re.fullmatch(pattern, text):
                return {"navigate": tab, **({"focus": focus} if focus else {})}
        shorter = (
            SECTION.sub("", text) if SECTION.match(text) else ARTICLE.sub("", text)
        )
        if shorter == text:
            return None
        text = shorter
    return None


def catalog_name(query, names, *, exact_only=False):
    if not query:
        return None
    catalog = [(name, words(name)) for name in names]
    # Prefer the full title before dropping spoken articles or matching a
    # shorter, unique sequence of whole words such as "Atlas" for "Coupe Atlas".
    title = CATALOG_PREFIX.sub("", query)
    shorter = ARTICLE.sub("", re.sub(r"^(?:de |du )", "", title))
    for value in dict.fromkeys((query, title, shorter)):
        matches = [name for name, saved in catalog if saved == value]
        if len(matches) > 1:
            raise ValueError(AMBIGUOUS)
        if matches:
            return matches[0]
    if exact_only:
        return None
    value = numbers(shorter)
    if value in ("tournoi", "tournament", "coupe", "open", "cup", "championnat"):
        return None
    needle = " " + value + " "
    matches = [name for name, saved in catalog if needle in " " + numbers(saved) + " "]
    if len(matches) > 1:
        raise ValueError(AMBIGUOUS)
    if matches:
        return matches[0]

    # Compare distinctive words, not the shared "Coupe"/"Open" prefix.
    # Require a long, close and clearly separated match for ASR spelling errors.
    def distinctive(label):
        return re.sub(
            r"^(?:(?:la|le|the|coupe|open|cup|tournoi|tournament|championnat) )+",
            "",
            label,
        )

    wanted = distinctive(value)
    if not 5 <= len(wanted) <= 100:
        return None
    digits = re.findall(r"\d+", wanted)
    near = []
    for name, saved in catalog:
        candidate = distinctive(numbers(saved))
        if re.findall(r"\d+", candidate) == digits:
            near.append((SequenceMatcher(None, wanted, candidate).ratio(), name))
    near.sort(reverse=True)
    if near and near[0][0] >= 0.89:
        if len(near) > 1 and near[0][0] - near[1][0] < 0.09:
            raise ValueError(AMBIGUOUS)
        return near[0][1]
    return None


def navigation_command(text, context):
    s = words(text)
    s = re.sub(r" (?:pour moi|si possible|pour voir|rapidement|vite fait)$", "", s)
    s = re.sub(r" (?:s il (?:te|vous) plait|please|stp|merci beaucoup|merci)$", "", s)
    request = POLITE.sub("", s)
    # Restrict acoustic repairs to the navigation verb, never a tournament name.
    request = re.sub(
        r"^va\s*(?:t?ch|sh)(?:[ei](?:ck?|k|que?)|ez)(?:\s*(?:et|er|e))? ",
        "va checker ",
        request,
    )
    negative = re.match(
        r"^(?:(?:(?:surtout )?(?:ne |n |do not |don t |never ))?(?:m |me )?(?:va|vas|ouvre|affiche|montre|check|go|open|show) (?:surtout )?pas |(?:ne pas |do not |don t |never )(?:aller|ouvrir|go|open|show) )",
        request,
    )
    if negative:
        return {}
    move = MOVE.match(request)
    tail = request[move.end() :] if move else request
    tail = re.sub(r"^(?:(?:juste|un peu|rapidement|vite fait|directement) )+", "", tail)
    view = VIEW.match(tail)
    if view:
        tail = tail[view.end() :]
    if not move and not view:
        # A polite elliptical request such as "le planning, s’il te plaît".
        return destination(request) if request != words(text) else None
    if (
        move
        and not view
        and re.match(
            r"(?:mettre|mets|ajout|supprim|renomm|retir|deplac|modifi|chang|configur|dupliqu|export|set |add |delete |remove )",
            tail,
        )
    ):
        return None
    tail = re.sub(r"^(?:(?:juste|un peu|rapidement|vite fait|directement) )+", "", tail)
    target = PREPOSITION.sub("", tail)
    names = context.get("tournaments", [])
    if not CATALOG_PREFIX.match(target):
        tab = destination(target)
        if tab:
            return tab
        exact = catalog_name(target, names, exact_only=True)
        if exact:
            return {"openTournament": exact}
        # "le planning de la Coupe Atlas" opens both in one acknowledged step.
        for split in re.finditer(r" (?:du |de |d |of |for |from )", target):
            tab = destination(target[: split.start()])
            if not tab or tab["navigate"] == "Tournois":
                continue
            reference = target[split.end() :]
            if reference in ("tournoi", "ce tournoi", "mon tournoi", "the tournament"):
                return tab
            name = catalog_name(reference, names)
            if name:
                return {**tab, "openTournament": name}
            raise ValueError(MISSING)
    # Also accept "ouvre le tournoi Atlas sur l’onglet planning".
    for split in re.finditer(r" (?:sur|dans|in|on) ", target):
        tab = destination(target[split.end() :])
        if tab and tab["navigate"] != "Tournois":
            name = catalog_name(target[: split.start()], names)
            if name:
                return {**tab, "openTournament": name}
    name = catalog_name(target, names)
    if name:
        return {"openTournament": name}
    # "Passe en double élimination" is an edit. Let the usual editor
    # interpret it. Explicit requests to open a missing event end immediately.
    if (
        move
        and not view
        and re.search(
            r"\b(?:en|a|to) (?:bo\s*\d+|\d+|(?:elimination |format )?(?:double|simple|single))\b|\b(?:eliminations?|modifie[rz]?|change[rz]?|ajoute[rz]?)\b",
            target,
        )
    ):
        return None
    if (
        move
        and not view
        and re.search(r"\b(?:en|a|to)\b", target)
        and re.match(r"^(?:passe|switch)", request)
    ):
        return None
    # Resolve short, exact and catalog-qualified destinations first. Then a
    # single topic can still identify a more conversational request.
    if (view or move) and not re.search(
        r"\b(?:tournoi|tournament|coupe|open|cup)\s+\w+", target
    ):
        topic = topic_destination(target)
        if topic:
            return topic
    if CATALOG_PREFIX.match(target) or view or (move and PREPOSITION.match(tail)):
        raise ValueError(
            MISSING
            if CATALOG_PREFIX.match(target) or context.get("inHub")
            else "Destination vocale introuvable."
        )
    return None
