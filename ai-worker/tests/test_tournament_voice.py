import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tournament_voice import interpret, reconcile_edits, simple_composition
from tournament_commands import management_command, utterances


class SpokenEdits(unittest.TestCase):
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
