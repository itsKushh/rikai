import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tournament_dialogue import (
    CHOOSE_SPLIT,
    CHOOSE_SUBJECT,
    CHOOSE_TOUR,
    TournamentDialogue,
)
from tournament_voice import direct_command, infer_edit, reconcile_edits


class Conversation(unittest.TestCase):
    def setUp(self):
        self.chat = TournamentDialogue()
        self.ctx = {
            "name": "Coupe Atlas",
            "tournamentId": "atlas",
            "tab": "Tableau",
            "settings": {"count": 8, "minutes": 7},
            "tournaments": ["Coupe Atlas", "Coupe Horizon"],
            "awards": [],
        }
        self.commits = []
        self.feedback = []
        self.infer = Mock(side_effect=AssertionError("unexpected inference"))

    def send(self, text, patch, ctx):
        self.commits.append(patch)
        if "openTournament" in patch:
            ctx.update(
                name=patch["openTournament"],
                tournamentId=patch["openTournament"],
                inHub=False,
            )
        if "navigate" in patch:
            ctx["tab"] = patch["navigate"]
        if patch.get("settings"):
            ctx["settings"].update(patch["settings"])
        if patch.get("cashSplit"):
            ctx["awards"] = [a for a in ctx["awards"] if a["kind"] != "Argent"] + [
                {"kind": "Argent", **a} for a in patch["cashSplit"]
            ]
        return ctx

    def say(self, text, *, send=None):
        self.chat.run(
            text,
            lambda: self.ctx,
            direct_command,
            self.infer,
            send or self.send,
            self.feedback.append,
        )

    def test_pool_and_pronouns_without_loading_a_model(self):
        self.ctx["awards"].append(
            {"kind": "Physique", "label": "Manette", "target": "p3"}
        )
        self.say(
            "Va dans les récompenses, mets la cagnotte à mille euros et répartis-la de manière inéquitable entre le top un, le top deux et le top trois."
        )
        self.assertEqual(self.ctx["settings"]["prize"], 1000)
        self.assertEqual([x["amount"] for x in self.ctx["awards"][1:]], [50, 30, 20])
        self.say(
            "En fait, mets plutôt à cent euros et divise entre les deux premiers seulement."
        )
        self.assertEqual(self.ctx["settings"]["prize"], 100)
        self.assertEqual([x["amount"] for x in self.ctx["awards"][1:]], [62.5, 37.5])
        self.say("70/30")
        self.assertEqual([x["amount"] for x in self.ctx["awards"][1:]], [70, 30])
        self.say("Mets plutôt à 400")
        self.assertEqual(self.ctx["settings"]["prize"], 400)
        self.assertEqual(self.ctx["awards"][0]["label"], "Manette")

    def test_missing_shares_wait_atomically_then_accept_only_the_ratio(self):
        self.say("Va sur les récompenses")
        self.say("Mets 100 euros à répartir entre le top 1 et le top 2")
        self.assertEqual(self.feedback[-1], CHOOSE_SPLIT)
        self.assertNotIn("prize", self.ctx["settings"])
        with self.assertRaises(ValueError):
            self.say("80/30")
        self.assertNotIn("prize", self.ctx["settings"])
        self.assertEqual(self.chat.pending["question"], CHOOSE_SPLIT)
        self.say("70/30")
        self.assertEqual(self.ctx["settings"]["prize"], 100)
        self.assertEqual([a["amount"] for a in self.ctx["awards"]], [70, 30])
        with self.assertRaises(ValueError):
            self.say("90/30")
        self.assertEqual([a["amount"] for a in self.ctx["awards"]], [70, 30])

    def test_hub_resumes_section_and_next_clause(self):
        self.ctx.update(inHub=True, tab=None)
        self.say("Ouvre les récompenses puis mets la cagnotte à 500 euros")
        self.assertEqual(self.feedback, [CHOOSE_TOUR])
        self.assertFalse(self.commits)
        self.say("un nom absent")
        self.assertEqual(self.feedback[-1], CHOOSE_TOUR)
        self.say("Horizon")
        self.assertEqual(
            self.commits[0],
            {"openTournament": "Coupe Horizon", "navigate": "Récompenses"},
        )
        self.assertEqual(self.ctx["settings"]["prize"], 500)

    def test_hub_resumes_edit_and_cannot_use_an_ambiguous_title(self):
        self.ctx.update(
            inHub=True, tab=None, tournaments=["Coupe Atlas Nord", "Coupe Atlas Sud"]
        )
        self.say("Mets la cagnotte à 500 euros puis va au planning")
        self.say("Atlas")
        self.assertFalse(self.commits)
        self.say("Atlas Nord")
        self.assertEqual(
            self.commits,
            [
                {"openTournament": "Coupe Atlas Nord"},
                {"settings": {"prize": 500, "currency": "EUR"}},
                {"navigate": "Planning"},
            ],
        )

    def test_manual_change_and_rejected_actions_are_not_context(self):
        self.say("Mets la cagnotte à 500 euros", send=lambda *a: None)
        self.assertFalse(self.chat.turns)
        self.say("Mets plutôt à 100 euros")
        self.assertEqual(self.feedback[-1], CHOOSE_SUBJECT)
        self.say("Annule")
        self.say("Mets la cagnotte à 500 euros")
        self.ctx.update(tournamentId="other", tab="Tableau")
        self.say("Mets plutôt à 100 euros")
        self.assertEqual(self.feedback[-1], CHOOSE_SUBJECT)
        self.assertEqual(len(self.commits), 1)
        self.ctx.update(tab="Planning")
        self.chat.observe(self.ctx, manual=True)
        self.assertIsNone(self.chat.pending)
        self.assertFalse(self.chat.turns)

    def test_semantic_fallback_knows_screen_completed_actions_and_question(self):
        self.infer.side_effect = None
        self.infer.return_value = {"navigate": "Équipes"}
        self.say("Fais voir qui participe")
        payload = self.infer.call_args.args[1]
        self.assertTrue(payload["readOnly"])
        self.assertEqual(payload["tab"], "Tableau")
        self.infer.return_value = {"ask": "Quelle équipe ?"}
        self.say("Il faudrait ajuster leur composition.")
        self.assertEqual(
            self.infer.call_args.args[1]["recentTurns"][-1]["applied"],
            {"navigate": "Équipes"},
        )
        self.infer.return_value = {"teams": [{"number": 1, "name": "Bleus"}]}
        self.say("La première")
        self.assertEqual(
            self.infer.call_args.args[1]["clarification"]["request"],
            "Il faudrait ajuster leur composition",
        )
        self.assertFalse(self.chat.pending)
        for _ in range(10):
            self.say("Mets la cagnotte à 400 euros")
        self.assertEqual(len(self.chat.turns), 4)

    def test_correction_for_a_single_stage_and_duration(self):
        self.say("Mets les demi-finales en BO5")
        self.say("Plutôt en BO7")
        self.assertEqual(self.commits[-1], {"series": [{"stage": "semi", "bo": 7}]})
        self.say("Mets douze minutes par manche")
        self.say("En fait, mets plutôt à quinze")
        self.assertEqual(self.ctx["settings"]["minutes"], 15)
        result = reconcile_edits(
            {"settings": {"minutes": 24}},
            "Donne-leur un quart d’heure pour chacune",
            self.ctx,
        )
        self.assertEqual(result, {})  # already fifteen, correction is idempotent

    def test_same_semantic_operation_uses_the_current_confirmed_field(self):
        self.infer = lambda text, context: infer_edit(None, text, context)
        phrase = "Tout compte fait, on va prendre le double de ce qu’on vient de dire."
        with patch(
            "tournament_voice.decode_object", return_value={"op": "multiply", "by": 2}
        ) as decode:
            self.say("Mets la cagnotte à 350 euros.")
            self.say(phrase)
            self.assertEqual(self.commits[-1], {"settings": {"prize": 700}})
            self.say("Mets sept minutes par manche.")
            self.say(phrase)
            self.assertEqual(self.commits[-1], {"settings": {"minutes": 14}})
            self.assertEqual(decode.call_count, 2)
            for unsafe in (
                {"settings": {"format": "double"}},
                {"op": "divide", "by": 0},
                {"op": "add", "by": False},
            ):
                decode.return_value = unsafe
                with self.assertRaises(ValueError):
                    self.say(phrase)
            decode.return_value = {}
            self.say(phrase)
            self.assertEqual(self.ctx["settings"]["minutes"], 14)

    def test_new_subject_can_leave_previous_quantity(self):
        self.say("Mets sept minutes par manche.")
        model = Mock()
        model.tokenize.return_value = []
        self.infer = lambda text, ctx: infer_edit(model, text, ctx)
        with patch(
            "tournament_voice.decode_object",
            side_effect=[{"other": True}, {"navigate": "Équipes"}],
        ) as decode:
            self.say("Où puis-je retrouver ceux qui participent ?")
            self.assertEqual(self.commits[-1], {"navigate": "Équipes"})
            self.assertEqual(decode.call_count, 2)

    def test_read_only_model_output_cannot_mutate_an_event(self):
        with self.assertRaises(ValueError):
            reconcile_edits(
                {"settings": {"size": 2}}, "fais voir qui participe", {"readOnly": True}
            )
        with self.assertRaises(ValueError):
            reconcile_edits({"ask": "Quelle équipe ?", "start": True}, "", {})
        with self.assertRaises(ValueError):
            reconcile_edits({"ask": "x" * 256}, "", {})
