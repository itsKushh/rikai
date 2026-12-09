import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tournament_voice import interpret, reconcile_edits, simple_composition
from tournament_commands import management_command, utterances


class SpokenEdits(unittest.TestCase):
    def test_familiar_navigation_without_model(self):
        for phrase, target in [
            ("Va voir dans les équipes", "Équipes"),
            ("Regarde un peu où on en est avec les équipes inscrites", "Équipes"),
            ("Montre-moi comment on a organisé le planning", "Planning"),
            ("On peut consulter les inscriptions ?", "Équipes"),
            ("Est-ce que tu peux m’ouvrir les paramètres du tournoi ?", "Format"),
            ("J’aimerais bien voir les règles", "Format"),
            ("Go check the teams tab", "Équipes"),
            ("Va sur le planning", "Planning"),
            ("Va check le planning", "Planning"),
            ("Va checker le planning", "Planning"),
            ("Vachik et le planning", "Planning"),
            ("Vachez le planing", "Planning"),
            ("Vachèque le planigne", "Planning"),
            ("Va tchèque le planning", "Planning"),
            ("Montre-moi la rubrique des récompenses", "Récompenses"),
            ("Jette un petit coup d’œil au tableau", "Tableau"),
            ("Montre-moi le bracket", "Tableau"),
            ("Va faire un tour du côté des équipes", "Équipes"),
            ("Retourne au hub des tournois", "Tournois"),
            ("Reviens à la liste des tournois", "Tournois"),
        ]:
            with self.subTest(phrase=phrase):
                self.assertEqual(interpret(None, phrase, {}), {"navigate": target})
        for phrase, tab, focus in [
            ("Affiche les pauses", "Planning", "breaks"),
            ("Emmène-moi à la cagnotte", "Récompenses", "prize"),
            ("Enmène-moi à la canyote.", "Récompenses", "prize"),
            ("Ouvre la taille des équipes", "Format", "size"),
            ("Va voir les minutes par manche", "Format", "minutes"),
        ]:
            self.assertEqual(
                interpret(None, phrase, {}), {"navigate": tab, "focus": focus}
            )
        for phrase in [
            "Ne va pas sur le planning",
            "N’ouvre pas la Coupe Atlas",
            "Don't open the roster",
        ]:
            self.assertEqual(interpret(None, phrase, {}), {})
        self.assertEqual(
            interpret(None, "Passe au format double élimination", {}),
            {"settings": {"format": "double"}},
        )
        self.assertEqual(
            utterances("Bon, va voir les équipes puis montre-moi le planning"),
            ["va voir les équipes", "montre-moi le planning"],
        )

        with self.assertRaisesRegex(ValueError, "rubrique"):
            interpret(None, "montre-moi le planning ou le tableau", {})

    def test_navigation_to_catalog_titles(self):
        context = {
            "inHub": True,
            "tournaments": [
                "Coupe Été",
                "Coupe Été Junior",
                "Open du Nord",
                "Coupe Horizon",
                "Format",
                "Coupe 2026",
            ],
        }
        for phrase, name in [
            ("Ouvre la Coupe Été", "Coupe Été"),
            ("Va dans le tournoi Open du Nord", "Open du Nord"),
            ("Montre-moi Horizon", "Coupe Horizon"),
            ("Va voir la Coupe Orizon", "Coupe Horizon"),
            ("Ouvre le tournoi Format", "Format"),
        ]:
            self.assertEqual(interpret(None, phrase, context), {"openTournament": name})
        for phrase in [
            "Montre-moi le planning de la Coupe Été",
            "Ouvre le tournoi Coupe Été sur l’onglet planning",
        ]:
            self.assertEqual(
                interpret(None, phrase, context),
                {"openTournament": "Coupe Été", "navigate": "Planning"},
            )
        for missing in ["Ouvre le tournoi Inconnu", "Ouvre Coupe 2025"]:
            with self.assertRaisesRegex(ValueError, "correspond"):
                interpret(None, missing, context)
        with self.assertRaisesRegex(ValueError, "unique"):
            interpret(None, "Ouvre Été", context)
        with self.assertRaisesRegex(ValueError, "unique"):
            interpret(
                None, "Ouvre Coupe Été", {"tournaments": ["Coupe Été", "Coupe Été"]}
            )
        with self.assertRaisesRegex(ValueError, "unique"):
            reconcile_edits(
                {"openTournament": "Coupe Été"}, "Emmène-moi ailleurs", context
            )

    def test_follow_rounds_navigation_and_full_series_number(self):
        context = {
            "matchCount": 150,
            "settings": {"format": "single"},
            "finals": ["U4-1"],
        }
        for phrase, stage, bo in [
            ("Mets tous les matchs de quart de finale en BO5", "quarter", 5),
            ("Tous les huitièmes en BO un", "eighth", 1),
            ("Mais tous les quartes finales ont baie au 5.", "quarter", 5),
            ("mais la finale 1b, O7", "final", 7),
            ("Mais les demi-finales ambées, O3.", "semi", 3),
            ("Tous les 8èmes en B.O.1", "eighth", 1),
            ("set the round of sixteen to best-of-one", "eighth", 1),
            ("Pour la finale, mets-la en BO7", "final", 7),
            ("Les demis en B O trois", "semi", 3),
        ]:
            with self.subTest(phrase=phrase):
                self.assertEqual(
                    interpret(None, phrase, context),
                    {"series": [{"stage": stage, "bo": bo}]},
                )
        self.assertEqual(
            len(
                utterances(
                    "quarts en BO5, huitièmes en BO1, finale en BO7 et demis en BO3"
                )
            ),
            4,
        )
        self.assertEqual(len(utterances("les quarts et les demis en BO5")), 1)
        for label, tab in [
            ("va sur format", "Format"),
            ("va sur la section format", "Format"),
            ("va sur le tab format", "Format"),
            ("va dans les équipes", "Équipes"),
            ("ouvre le planning", "Planning"),
            ("go to the bracket", "Tableau"),
            ("affiche les récompenses", "Récompenses"),
        ]:
            self.assertEqual(interpret(None, label, context), {"navigate": tab})
        self.assertEqual(
            interpret(None, "Le match 120 en BO7", context),
            {"matches": [{"number": 120, "bo": 7}]},
        )
        self.assertEqual(
            interpret(None, "Score du match 12, 4 à 2", context),
            {"matches": [{"number": 12, "score": [4, 2]}]},
        )

    def test_named_mutations_are_grounded(self):
        context = {
            "teams": ["Atlas", "Nova"],
            "settings": {"size": 2},
            "rosters": [{"team": 1, "players": ["Alice", ""]}],
            "breaks": [{"label": "Introduction"}, {"label": "Introduction du tournoi"}],
            "days": [{"date": "2027-01-21"}],
            "awards": [{"target": "p1", "label": "Trophée"}],
        }
        for phrase, result in [
            (
                "Dans les pauses, retire Introduction du tournoi",
                {"breaks": [{"number": 2, "remove": True}]},
            ),
            ("Ne retire pas Introduction du tournoi", {}),
            (
                "Renomme la pause Introduction du tournoi en Accueil",
                {"breaks": [{"number": 2, "label": "Accueil"}]},
            ),
            (
                "Déplace la pause 2 après le match 3",
                {"breaks": [{"number": 2, "after": 3, "date": "", "at": ""}]},
            ),
            (
                "Ajoute une pause nommée Entracte de dix minutes après le match 3",
                {"breaks": [{"label": "Entracte", "minutes": 10, "after": 3}]},
            ),
            (
                "Décale la journée 1 au 2027-01-22",
                {"days": [{"number": 1, "date": "2027-01-22"}]},
            ),
            ("Retire le lot Trophée", {"awards": [{"number": 1, "remove": True}]}),
            (
                "Déplace le lot Trophée au top 2",
                {"awards": [{"number": 1, "target": "p2"}]},
            ),
            (
                "Retire le joueur Alice de l'équipe Atlas",
                {"members": [{"team": 1, "number": 1, "name": ""}]},
            ),
            (
                "Ajoute le joueur Éric dans Atlas",
                {"members": [{"team": 1, "number": 2, "name": "Éric"}]},
            ),
            ("Retire l'équipe Nova", {"removeTeam": 2}),
            ("Ajoute une équipe nommée Solstice", {"addTeam": {"name": "Solstice"}}),
        ]:
            with self.subTest(phrase=phrase):
                self.assertEqual(interpret(None, phrase, context), result)
        with self.assertRaisesRegex(ValueError, "Précisez"):
            interpret(None, "retire la pause absente", context)
        context["breaks"] *= 2
        with self.assertRaisesRegex(ValueError, "Précisez"):
            interpret(None, "retire Introduction du tournoi", context)
        with self.assertRaisesRegex(ValueError, "Précisez"):
            reconcile_edits(
                {"breaks": [{"label": "Introduction", "minutes": 3}]},
                "Retire la pause Introduction",
                context,
            )

    def test_result_and_override_corrections(self):
        context = {"matchCount": 3, "settings": {"format": "battle", "count": 2}}
        self.assertEqual(
            interpret(
                None,
                "match 2, équipe 1 place 2 avec 3 kills, équipe 2 place 1 avec 8 éliminations",
                context,
            ),
            {"matches": [{"number": 2, "lobby": [[2, 3], [1, 8]]}]},
        )
        self.assertEqual(
            interpret(None, "efface le score du match 2", context),
            {"matches": [{"number": 2, "score": None}]},
        )
        self.assertEqual(
            interpret(None, "remets le match 1 en BO par défaut", context),
            {"matches": [{"number": 1, "bo": None}]},
        )
        with self.assertRaisesRegex(ValueError, "Précisez"):
            interpret(None, "retire la pause absente", {"breaks": [{"label": "Pause"}]})

    def test_group_settings_and_lobby_rules(self):
        for phrase, settings in [
            ("4 poules et 2 qualifiés par poule", {"groups": 4, "qualifiers": 2}),
            ("set 3 points per kill", {"killValue": 3}),
            ("6 manches en battle royale", {"format": "battle", "heats": 6}),
        ]:
            self.assertEqual(interpret(None, phrase, {}), {"settings": settings})
        with self.assertRaisesRegex(ValueError, "Précisez"):
            reconcile_edits(
                {"breaks": [{"label": "Nouvelle", "minutes": 3}]},
                "Déplace la pause technique",
                {"breaks": [{"label": "Pause technique"}]},
            )

    def test_slow_decoder_does_not_apply_behind_the_next_command(self):
        from concurrent.futures import Future, ThreadPoolExecutor
        from threading import Event
        from unittest.mock import patch
        from tournament_voice import bounded_inference

        model = Future()
        model.set_result(None)
        canceled = Event()

        def slow(model, text, ctx, stop):
            if stop.wait(2):
                canceled.set()
            return {"settings": {"bo": 11}}

        with (
            ThreadPoolExecutor(max_workers=1) as pool,
            patch("tournament_voice.cancellable_edit", slow),
        ):
            with self.assertRaisesRegex(ValueError, "Reformulez"):
                bounded_inference(
                    pool, model, "complexe", {}, lambda: True, queued_budget=0.2
                )
            self.assertTrue(canceled.wait(1))
            self.assertEqual(
                interpret(None, "demis en BO3", {}),
                {"series": [{"stage": "semi", "bo": 3}]},
            )

    def test_tournament_deletion_and_rename(self):
        context = {
            "name": "Atlas",
            "tournaments": ["Atlas", "Coupe Été", "Coupe Été en duo"],
        }
        for text, expected in (
            ("Supprime la Coupe Été.", {"deleteTournament": "Coupe Été"}),
            ("Supprime le tournoi, Coupe, Été.", {"deleteTournament": "Coupe Été"}),
            ("Delete this tournament", {"deleteTournament": True}),
            (
                "Renomme le tournoi Coupe Été en duo en Coupe d’hiver.",
                {
                    "renameTournament": {
                        "target": "Coupe Été en duo",
                        "name": "Coupe d’hiver",
                    }
                },
            ),
            (
                "Rename it to Coupe Montréal",
                {"renameTournament": {"target": True, "name": "Coupe Montréal"}},
            ),
            ("Ne supprime pas le tournoi Atlas", {}),
            ("Don't rename the tournament", {}),
        ):
            with self.subTest(text=text):
                self.assertEqual(interpret(None, text, context), expected)
        for wrong in [True, "Atlas"]:
            with self.assertRaisesRegex(ValueError, "unique"):
                reconcile_edits(
                    {"deleteTournament": wrong}, "Suprime le tournoi Coupat-là", context
                )
        self.assertEqual(
            reconcile_edits(
                {"deleteTournament": "Atlas"}, "Comment supprimer Atlas ?", context
            ),
            {},
        )
        self.assertEqual(
            interpret(None, "Renomme le tournoi Coupe Été Coupe Atlas", context),
            {"renameTournament": {"target": "Coupe Été", "name": "Coupe Atlas"}},
        )
        for command in [
            "Supprime le tournoi inconnu.",
            "Renomme la Coupe Alpha en Bravo.",
        ]:
            with self.assertRaisesRegex(ValueError, "unique"):
                interpret(None, command, context)
        with self.assertRaisesRegex(ValueError, "unique"):
            interpret(None, "Delete Atlas", {"tournaments": ["Atlas", "Atlas"]})
        self.assertIsNone(
            management_command("Supprime la pause du tournoi Atlas", context)
        )
        self.assertEqual(
            utterances("renomme Atlas en Été puis supprime le tournoi Hiver"),
            ["renomme Atlas en Été", "supprime le tournoi Hiver"],
        )

    def test_stack_alias_and_explicit_team_size(self):
        for command in ["2S", "Deux S.", "Passe-le en two stack"]:
            self.assertEqual(
                interpret(None, command, {}),
                {"settings": {"size": 2}},
            )
        self.assertEqual(
            simple_composition("Mets-le en 2v2"), {"settings": {"size": 2}}
        )
        for words in [
            "Pas en 2S",
            "Du 2S sur un jeu inconnu",
            "Renomme-le 2S",
            "3v3 sur Valorant en double élimination",
        ]:
            self.assertIsNone(simple_composition(words))

    def test_create_and_compose_only_when_the_whole_phrase_is_understood(self):
        self.assertEqual(
            simple_composition(
                "Créer un tournoi qui s’appelle Coupe Lune en deux contre deux sur Valorant."
            ),
            {"create": "Coupe Lune", "settings": {"size": 2, "game": "Valorant"}},
        )
        self.assertIsNone(
            simple_composition("Crée un tournoi nommé Coupe Lune avec une pause")
        )
        self.assertEqual(
            simple_composition("Passe en trois contre trois sur Valorant"),
            {"settings": {"size": 3, "game": "Valorant"}},
        )

    def test_new_stack_and_final_only(self):
        self.assertEqual(
            interpret(None, "Fais un tournoi 2S.", {}),
            {
                "create": "Nouveau tournoi",
                "settings": {"size": 2},
            },
        )
        self.assertEqual(
            interpret(
                None,
                "Mets uniquement la grande finale en BO sept.",
                {"finals": ["GF", "RESET"]},
            ),
            {"matches": [{"id": "GF", "bo": 7}]},
        )

    def test_explicit_cash_pool_and_existing_award(self):
        context = {"awards": [{"kind": "Argent", "target": "p1", "amount": 55}]}
        result = reconcile_edits(
            {"awards": [{"kind": "Argent", "target": "p1", "amount": 70}]},
            "Mets 500 euros de cash-prise",
            context,
        )
        self.assertEqual(result["settings"], {"prize": 500, "currency": "EUR"})
        self.assertEqual(result["awards"][0]["number"], 1)
        self.assertEqual(reconcile_edits({}, "Pas 500 euros de cash prize", {}), {})

    def test_grouped_cash_amount(self):
        self.assertEqual(
            reconcile_edits({}, "Une cagnotte de 12 500 euros", {})["settings"][
                "prize"
            ],
            12500,
        )

    def test_match_number_is_not_a_break_index(self):
        pause = {"label": "Pause technique", "minutes": 10, "after": 3, "number": 3}
        patch = reconcile_edits(
            {"breaks": [pause]}, "Ajoute une pause après le match 3", {"breaks": []}
        )
        self.assertNotIn("number", patch["breaks"][0])
        self.assertEqual(patch["breaks"][0]["after"], 3)

    def test_empty_lists_are_not_a_successful_edit(self):
        self.assertEqual(
            reconcile_edits(
                {"awards": [], "settings": {"bo": 3}},
                "bonjour",
                {"settings": {"bo": 3}},
            ),
            {},
        )

    def test_game_change_preserves_the_preset_duration(self):
        patch = {"settings": {"game": "Valorant", "minutes": 15}}
        self.assertEqual(
            reconcile_edits(patch, "Passe sur Valorant", {}),
            {"settings": {"game": "Valorant"}},
        )

    def test_podium_replaces_all_cash(self):
        for words in [
            "Mets un cash price de 100 euros et divise-le sur le top 1, top 2, top 3 de manière non équitable et au final que ça fasse 100%.",
            "Set a 100 euro cash prize, split it unequally between the top 3.",
        ]:
            patch = interpret(None, words, {"settings": {"count": 8}})
            self.assertEqual(patch["settings"]["prize"], 100)
            self.assertEqual(
                [(a["target"], a["amount"]) for a in patch["cashSplit"]],
                [("p1", 50), ("p2", 30), ("p3", 20)],
            )

    def test_prize_and_duration_in_one_clause(self):
        patch = interpret(
            None, "100 euros de cash prize et sept minutes par manche", {}
        )
        self.assertEqual(
            patch["settings"], {"prize": 100, "currency": "EUR", "minutes": 7}
        )

    def test_rounds_stack_and_duration(self):
        self.assertEqual(
            utterances("Demi-finales en BO5. Coupe."), ["Demi-finales en BO5"]
        )
        self.assertEqual(
            interpret(None, "De la 5S sur Valorant", {}),
            {"settings": {"size": 5, "game": "Valorant"}},
        )
        self.assertEqual(interpret(None, "five stack", {}), {"settings": {"size": 5}})
        self.assertEqual(
            interpret(None, "Mets les demi-finales et la finale en BO5", {})["series"],
            [{"stage": "semi", "bo": 5}, {"stage": "final", "bo": 5}],
        )
        self.assertEqual(
            interpret(None, "quarters BO3, semis BO5 and final BO7", {})["series"][-1],
            {"stage": "final", "bo": 7},
        )
        self.assertEqual(
            interpret(None, "Set each round to ten minutes", {}),
            {"settings": {"minutes": 10}},
        )

    def test_spoken_technical_break_homophone(self):
        command = interpret(
            None, "Ajoute une pose technique de 10 minutes après le 3e match", {}
        )
        self.assertEqual(
            command["breaks"], [{"label": "Pause technique", "minutes": 10, "after": 3}]
        )

    def test_named_item_schedule_and_library(self):
        ctx = {
            "today": "2026-12-07",
            "tournaments": ["Coupe Atlas"],
            "teams": ["Atlas", "Orbite"],
        }
        self.assertEqual(
            interpret(
                None, "Attribue un lot numérique nommé Pass Or pour le top 1", ctx
            )["awards"][0]["label"],
            "Pass Or",
        )
        self.assertEqual(
            interpret(
                None,
                "Ajoute une pause technique vendredi à 15h30 pendant dix minutes",
                ctx,
            )["breaks"][0]["at"],
            "15:30",
        )
        self.assertEqual(
            interpret(None, "Add a day on Friday from 9am to 5pm", ctx)["days"][0],
            {"date": "2026-12-11", "from": "09:00", "to": "17:00"},
        )
        self.assertEqual(
            interpret(None, "Duplique Coupe Atlas et renomme-le Coupe Hiver", ctx),
            {"duplicate": "Coupe Atlas", "settings": {"name": "Coupe Hiver"}},
        )
        self.assertEqual(
            interpret(None, "Export Coupe Atlas in CSV", ctx),
            {"export": {"name": "Coupe Atlas", "type": "csv"}},
        )
        self.assertEqual(
            interpret(None, "Quarts de finale entre Atlas et Orbite en BO3", ctx)[
                "series"
            ][0]["teams"],
            ["Atlas", "Orbite"],
        )

    def test_format_proposal_and_unbalanced_split(self):
        self.assertEqual(
            interpret(
                None,
                "Mets le reset de grande finale avec un lower bracket",
                {"settings": {"format": "single"}},
            ),
            {"needsDouble": True, "settings": {"reset": True}},
        )
        for words in (
            "Élimination simple sans reset de grande finale",
            "Single elimination without a grand final reset",
        ):
            self.assertEqual(
                interpret(None, words, {}),
                {"settings": {"format": "single", "reset": False}},
            )
        with self.assertRaises(ValueError):
            interpret(None, "Cash prize 100 euros top 1 80%, top 2 50%", {})
