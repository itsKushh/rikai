"""Profile-local presentation rules. Time is supplied by the playback clock."""

import secrets
from dataclasses import dataclass, field
from functools import lru_cache

LAYOUTS = [
    "Dynamic Island",
    "Cinématique",
    "Polaroïd",
    "Liquid Glass",
    "Radio FM",
    "HUD Gaming",
    "Notification Spotify",
    "Spotify Glass",
]
MOTIONS = [
    "Intelligente",
    "Morphing",
    "Carousel",
    "Flip 3D",
    "Stack",
    "Liquid",
    "Shutter",
    "Focus",
    "Parallax",
    "Glitch",
    "Curtain",
    "Rewind",
    "Dissolve",
]
EFFECTS = ["Fondu", "Glissement", "Échelle", "Aucune", *MOTIONS]
CARD_STYLES = ["Bandeau", "Intégré", "Informations", "Carte", "Minimaliste", "Verre", "Pilule", "Affiche compacte"]
CONSENT = ("canvasLocal", "canvasLookup", "canvasDetails")
DEFAULTS = dict(
    islandCompact=True,
    islandDelay=6,
    glassDepth=75,
    radioGrain=32,
    positions={},
    motion={},
    advanced=False,
    progress=False,
    background="Automatique",
    progressStyle="Ligne",
    progressRound=True,
    progressThickness=3,
    progressOpacity=100,
    progressTrack=20,
    progressCustom=False,
    progressColor="#ffffff",
    progressTextSize=10,
    qrBlur=6,
    qrDim=25,
    qrGap=8,
    qrSize=100,
    progressEnter="Fondu",
    progressExit="Fondu",
    queueEnter="Glissement",
    queueExit="Glissement",
    historyEnter="Glissement",
    historyExit="Glissement",
    historyStyle="Bandeau",
    timeLabel="Sans durée",
    palette=False,
    ambient=False,
    economy=False,
    adaptive=False,
    compactAt=12,
    miniAt=45,
    endFor=10,
    periodic=False,
    interval=2,
    onResume=False,
    atEnd=False,
    endOnly=False,
    keepMini=False,
    qr=False,
    qrPlace="Pochette",
    qrDelay=5,
    qrFor=10,
    qrEnter="Échelle",
    qrExit="Fondu",
    qrIdle="Fixe",
    queue=False,
    queueStyle="Bandeau",
    queueFor=15,
    history=False,
    historyDelay=10,
    historyFor=4,
    snap=True,
    grid=8,
)
CHOICES = dict(
    background=["Automatique", "Pochette", "Canvas", "Uni"],
    progressStyle=[
        "Ligne",
        "Curseur",
        "Segments",
        "Contour du widget",
        "Contour de la pochette",
        "Verticale",
        "Lueur",
        "Verre dépoli",
    ],
    timeLabel=["Sans durée", "Temps écoulé", "Temps restant", "Les deux"],
    qrPlace=["Pochette", "Informations", "Widget entier", "Gauche", "Droite", "Au-dessus", "En dessous"],
    qrIdle=["Fixe", "Respiration", "Flottement"],
    queueStyle=CARD_STYLES,
    historyStyle=CARD_STYLES,
)
EXTRAS = ("queue", "history", "progress", "qr")
for part in EXTRAS:
    CHOICES[part + "Enter"] = CHOICES[part + "Exit"] = EFFECTS
LIMITS = dict(
    progressThickness=(1, 8),
    progressOpacity=(0, 100),
    progressTrack=(0, 100),
    progressTextSize=(8, 18),
    qrBlur=(0, 24),
    qrDim=(0, 100),
    qrGap=(0, 48),
    qrSize=(50, 100),
    islandDelay=(2, 30),
    glassDepth=(0, 100),
    radioGrain=(0, 100),
    compactAt=(2, 60),
    miniAt=(5, 180),
    endFor=(1, 60),
    interval=(1, 60),
    qrDelay=(0, 300),
    qrFor=(1, 120),
    queueFor=(3, 60),
    historyDelay=(0, 120),
    historyFor=(2, 20),
    grid=(1, 32),
)
BANNERS = ("queue", "history")
REVEAL = "Depuis le widget"
for part in BANNERS:
    CHOICES[part + "Enter"] = CHOICES[part + "Exit"] = [REVEAL, *EFFECTS]
    DEFAULTS[part + "Place"] = "En dessous"
    CHOICES[part + "Place"] = ["En dessous", "Au-dessus", "Gauche", "Droite"]
    DEFAULTS[part + "Custom"] = False
    DEFAULTS[part + "Color"] = "#25252e"
    DEFAULTS[part + "Text"] = "#ffffff"
    for suffix in ("Artwork", "Artist", "Label"):
        DEFAULTS[part + suffix] = True
    for prop, default, low, high in [
        ("Opacity", 100, 0, 100),
        ("Blur", 0, 0, 24),
        ("Radius", 9, 0, 64),
        ("Gap", 5, 0, 48),
        ("Width", 196, 128, 380),
        ("Font", 12, 9, 18),
    ]:
        DEFAULTS[part + prop] = default
        LIMITS[part + prop] = (low, high)

for prefix in ("art", "film"):
    for prop, default, low, high in [
        ("Zoom", 100, 100, 300),
        ("X", 50, 0, 100),
        ("Y", 50, 0, 100),
        ("Brightness", 100, 0, 200),
        ("Contrast", 100, 0, 200),
        ("Saturation", 100, 0, 250),
        ("Blur", 0, 0, 24),
        ("Opacity", 100, 0, 100),
    ]:
        DEFAULTS[prefix + prop] = default
        LIMITS[prefix + prop] = low, high

PRESETS = {
    "Éclipse": dict(layout="Dynamic Island", change="Morphing", progress=True, adaptive=True),
    "Panorama": dict(
        layout="Cinématique",
        background="Canvas",
        change="Parallax",
        duration=750,
        palette=True,
        progress=True,
        timeLabel="Temps restant",
    ),
    "Hologramme": dict(
        layout="Décalé", covers={"Décalé": "CD illustré"}, change="Carousel", palette=True, ambient=True
    ),
    "Souvenir": dict(layout="Polaroïd", change="Stack", tone="Clair", duration=620),
    "Cristal": dict(layout="Liquid Glass", change="Liquid", palette=True, ambient=True),
    "Fréquence": dict(layout="Radio FM", change="Rewind", progress=True, progressStyle="Curseur"),
    "Arcade": dict(layout="HUD Gaming", change="Glitch", progress=True, progressStyle="Segments"),
    "Flash": dict(layout="Notification Spotify", change="Focus", onlyChange=True, showFor=8),
    "Aurore": dict(layout="Spotify Glass", change="Intelligente", palette=True, ambient=True),
}
PARTS = ("cover", "title", "artist", "panel", "meter", "progress", "qr")
EASINGS = ("Fluide", "Linéaire", "Accélération", "Décélération", "Bézier")
DIRECTIONS = ("Auto", "Gauche", "Droite", "Haut", "Bas")
MOTION_BOUNDS = dict(
    duration=(50, 3000),
    delay=(0, 2000),
    bounce=(0, 100),
    distance=(0, 200),
    blur=(0, 24),
    intensity=(0, 200),
    x1=(0, 100),
    x2=(0, 100),
    y1=(-100, 200),
    y2=(-100, 200),
    mx=(5, 95),
    my=(-100, 200),
    tx=(0, 50),
    ty=(-150, 150),
)


def valid_map(value, bounds, choices):
    return isinstance(value, dict) and all(
        (k in bounds and type(v) is int and bounds[k][0] <= v <= bounds[k][1])
        or (k in choices and v in choices[k])
        for k, v in value.items()
    )


def valid_positions(data, layouts):
    placement = dict(x=(-600, 600), y=(-400, 400), scale=(25, 200))
    widget = dict(placement, anchorX=(0, 100), anchorY=(0, 100))
    return all(
        layout in layouts
        and isinstance(parts, dict)
        and all(
            valid_map(values, widget, {}) if part == "widget"
            else part in PARTS and valid_map(values, placement, {})
            for part, values in parts.items()
        )
        for layout, parts in data.items()
    )


# Keys without a style suffix are the original 0.17 controls. New edits are
# scoped to a single preset so changing style cannot inherit an unrelated curve.
def valid_motion(data):
    for key, settings in data.items():
        target, separator, style = key.partition("@")
        phase, _, part = target.partition(".")
        if phase not in ("enter", "exit", "change"):
            return False
        if part not in PARTS[:4] and not (part in EXTRAS and phase != "change"):
            return False
        reveal = part in BANNERS and style == REVEAL
        if separator and not reveal and style not in [*EFFECTS, "Relève verticale", "Dépliage", "Retour en pochette"]:
            return False
        if not valid_map(settings, MOTION_BOUNDS, dict(direction=DIRECTIONS, easing=EASINGS)):
            return False
    return True


@lru_cache(maxsize=32)
def track_qr(track_id):
    import segno

    url = "https://open.spotify.com/track/" + track_id if track_id else "https://open.spotify.com/"
    return segno.make_qr(url, error="m").png_data_uri(scale=5, border=4)


@dataclass
class Profile:
    name: str
    settings: dict
    key: str = field(default_factory=lambda: secrets.token_urlsafe(30))
    id: str = field(default_factory=lambda: secrets.token_hex(8))
    visible: bool = True
    mode: str = "full"
    event: str = ""
    sequence: int = 0
    last_preset: str = ""
    canvas_switch: dict = field(default_factory=dict)
    source_until: float = 0
    manual: bool | None = None
    recalled: float = -1e9
    qr: bool = False
    next_up: bool = False
    history_index: int = -1

    def wants_canvas(self):
        c = self.settings
        return self.visible and (c["background"] == "Canvas" or c["covers"].get(c["layout"]) == "Canvas")

    def plan(self, now, play, elapsed, total, paused, resumed, event, *, queue_ready, history_count, can_share):
        c = self.settings
        deadlines = []
        running = play == "playing"

        def before(boundary):
            if elapsed >= boundary:
                return False
            if running:
                deadlines.append(now + boundary - elapsed)
            return True

        def recent(start, duration):
            if now >= start + duration:
                return False
            deadlines.append(start + duration)
            return True

        ending = bool(total and not before(total - c["endFor"])) if c["adaptive"] or c["atEnd"] else False
        mode, visible = "full", True
        self.qr = self.next_up = False
        self.history_index = -1
        if play in ("idle", "unknown"):
            visible = play == "idle" and c["idleMode"] == "Afficher la carte"
        else:
            resumed_now = (c["onResume"] or c["adaptive"]) and recent(resumed, c["showFor"])
            recalled = recent(self.recalled, c["showFor"])
            if c["periodic"] or c["onlyChange"] or (c["atEnd"] and c["endOnly"]):
                visible = (c["atEnd"] and ending) or recalled or resumed_now
                if c["onlyChange"] and not (c["atEnd"] and c["endOnly"]):
                    visible |= before(c["showFor"])
                if c["periodic"] and not (c["atEnd"] and c["endOnly"]):
                    period = c["interval"] * 60
                    base = int(elapsed // period) * period
                    visible |= before(base + c["showFor"])
                    before(base + period)
            if c["adaptive"] and not (ending or resumed_now or recalled or before(c["compactAt"])):
                mode = "compact" if before(max(c["compactAt"] + 1, c["miniAt"])) else "mini"
            if play == "paused":
                if c["adaptive"]:
                    mode = "paused"
                if c["hidePause"] and not recent(paused, c["pauseDelay"]):
                    visible = False
            if not visible and c["keepMini"]:
                visible, mode = True, "mini"
            if self.manual is True or recalled:
                visible, mode = True, "full"
            # Schedule confirmed items even while the base widget is between
            # appearances. The final announcement owns the last seconds.
            if running and self.manual is not False and (not total or elapsed < total):
                self.next_up = bool(c["queue"] and queue_ready and total and not before(total - c["queueFor"]))
                share = c["qr"] and can_share
                # A QR alone still follows the profile's normal visibility.
                can_show_qr = visible and (mode != "mini" or (c["adaptive"] and not c["keepMini"]))
                self.qr = (not self.next_up and share and can_show_qr and not before(c["qrDelay"])
                           and before(c["qrDelay"] + c["qrFor"]))
                if c["history"] and history_count and not self.next_up:
                    start = c["historyDelay"]
                    if share and c["qrDelay"] < start + history_count * c["historyFor"]:
                        start = max(start, c["qrDelay"] + c["qrFor"])
                    if not before(start):
                        index = int((elapsed - start) // c["historyFor"])
                        if index < history_count:
                            self.history_index = index
                            before(start + (index + 1) * c["historyFor"])
                if self.next_up or self.history_index >= 0 or self.qr:
                    visible, mode = True, "full"
                    if total:
                        before(total)
        if self.manual is False:
            visible = False
        if visible != self.visible:
            event = "in" if visible else "out"
        self.visible, self.mode = visible, mode
        if event:
            self.event = event
            self.sequence += 1
        return deadlines
