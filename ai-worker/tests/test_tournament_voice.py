import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tournament_voice import interpret, reconcile_edits, simple_composition


class SpokenEdits(unittest.TestCase):
    def test_stack_alias_and_explicit_team_size(self):
        for command in ["2S", "Deux S.", "Passe-le en two stack"]:
            self.assertEqual(
                interpret(None, command, {}),
                {"settings": {"size": 2, "game": "Rocket League"}},
            )
        self.assertEqual(
            simple_composition("Mets-le en 2v2"), {"settings": {"size": 2}}
        )
        for words in [
            "Pas en 2S",
            "Du 2S sur Valorant",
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
                "settings": {"size": 2, "game": "Rocket League"},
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
