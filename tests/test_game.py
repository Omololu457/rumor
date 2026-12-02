"""Game engine rules. Run all tests with:  python -m unittest discover -s tests -t ."""
import random
import time
import unittest

import tests  # noqa: F401  (points the database at a temp file)
import db
import game_state as gs
from personas import PERSONAS


class GameTestCase(unittest.TestCase):
    def setUp(self):
        db.wipe_state()
        self.game = gs.Game()

    def join(self, count):
        ids = random.sample(list(PERSONAS), count)
        return [self.game.add_player(None, None, None, persona)[0] for persona in ids]

    def full_ballot(self, voter, players):
        others = [pid for pid in players if pid != voter]
        ballot = {pid: {"snake": 0, "honesty": 0} for pid in others}
        for category in ("snake", "honesty"):
            for _ in range(3):
                ballot[random.choice([p for p in others if ballot[p][category] < 3])][category] += 1
        return ballot


class HostOnlyTests(GameTestCase):
    def test_players_cannot_use_host_commands(self):
        players = self.join(3)
        pid = players[0]
        self.assertFalse(self.game.start_game(pid)[0])
        self.assertFalse(self.game.host_set_mature(pid, False)[0])
        self.assertFalse(self.game.host_set_settings(pid, {"total_rounds": 3})[0])
        self.assertFalse(self.game.host_kick(pid, self.game.state["players"][players[1]]["public_id"])[0])
        self.assertFalse(self.game.reset_lobby(pid)[0])
        self.assertTrue(self.game.start_game(gs.HOST)[0])
        self.assertFalse(self.game.host_end_round_early(pid)[0])
        self.assertFalse(self.game.host_pause(pid, True)[0])
        self.assertFalse(self.game.host_end_game(pid)[0])

    def test_nobody_becomes_host_by_joining_first(self):
        players = self.join(2)
        view = self.game.public_view_for(players[0])
        self.assertNotIn("you_are_host", view)
        self.assertTrue(all("is_host" not in p for p in view["players"]))

    def test_needs_two_players(self):
        self.join(1)
        self.assertFalse(self.game.start_game(gs.HOST)[0])


class SettingsTests(GameTestCase):
    def test_settings_shape_the_match(self):
        players = self.join(2)
        ok, _ = self.game.host_set_settings(gs.HOST, {"total_rounds": 3, "action_seconds": 45, "vote_seconds": 30})
        self.assertTrue(ok)
        self.game.start_game(gs.HOST)
        self.assertEqual(len(self.game.state["event_order"]), 3)
        self.assertLessEqual(self.game.state["phase_end_time"] - time.time(), 46)
        for _ in range(6):
            self.game.force_advance()
        self.assertEqual(self.game.state["phase"], "gameover")
        self.assertTrue(all(pid in self.game.state["players"] for pid in players))

    def test_rejects_odd_values(self):
        self.join(2)
        for bad in ({"total_rounds": 99}, {"action_seconds": "75"}, {"vote_seconds": True}, {"mature_rumors": False}, []):
            self.assertFalse(self.game.host_set_settings(gs.HOST, bad)[0], bad)

    def test_locked_once_started(self):
        self.join(2)
        self.game.start_game(gs.HOST)
        self.assertFalse(self.game.host_set_settings(gs.HOST, {"total_rounds": 3})[0])

    def test_new_lobby_keeps_settings(self):
        self.join(2)
        self.game.host_set_settings(gs.HOST, {"total_rounds": 7})
        self.game.host_set_mature(gs.HOST, False)
        self.game.reset_lobby(gs.HOST)
        self.assertEqual(self.game.state["settings"]["total_rounds"], 7)
        self.assertFalse(self.game.state["settings"]["mature_rumors"])
        self.assertEqual(self.game.state["players"], {})


class PauseTests(GameTestCase):
    def test_pause_freezes_the_clock(self):
        players = self.join(2)
        self.game.start_game(gs.HOST)
        self.assertTrue(self.game.host_pause(gs.HOST, True)[0])
        frozen = self.game.public_view_for(players[0])["time_remaining"]
        self.assertTrue(self.game.public_view_for(players[0])["paused"])
        self.game.state["paused_remaining"] = 0.5  # even when nearly out of time...
        self.game.tick()
        self.assertEqual(self.game.state["phase"], "action")  # ...a paused clock never advances
        self.assertGreater(frozen, 0)
        self.assertTrue(self.game.host_pause(gs.HOST, False)[0])
        self.assertFalse(self.game.screen_view()["paused"])
        self.assertIsNotNone(self.game.state["phase_end_time"])

    def test_advancing_clears_the_pause(self):
        self.join(2)
        self.game.start_game(gs.HOST)
        self.game.host_pause(gs.HOST, True)
        self.assertTrue(self.game.host_end_round_early(gs.HOST)[0])
        self.assertEqual(self.game.state["phase"], "vote")
        self.assertFalse(self.game.screen_view()["paused"])

    def test_nothing_to_pause_in_lobby(self):
        self.join(2)
        self.assertFalse(self.game.host_pause(gs.HOST, True)[0])


class LobbyTests(GameTestCase):
    def test_kick(self):
        players = self.join(3)
        public_id = self.game.state["players"][players[1]]["public_id"]
        ok, _, _ = self.game.host_kick(gs.HOST, public_id)
        self.assertTrue(ok)
        self.assertNotIn(players[1], self.game.state["players"])
        self.assertFalse(self.game.host_kick(gs.HOST, public_id)[0])

    def test_rematch_keeps_the_table(self):
        players = self.join(3)
        names = {pid: self.game.state["players"][pid]["name"] for pid in players}
        self.game.start_game(gs.HOST)
        self.assertFalse(self.game.host_rematch(gs.HOST)[0])  # only after the game
        self.game.host_end_game(gs.HOST)
        self.assertTrue(self.game.host_rematch(gs.HOST)[0])
        state = self.game.state
        self.assertEqual(state["phase"], "lobby")
        self.assertEqual({pid: p["name"] for pid, p in state["players"].items()}, names)
        for player in state["players"].values():
            self.assertEqual((player["reputation"], player["influence"], player["snake_score"]), (0, 0, 0))
            self.assertIsNone(player["objective"])
        self.assertEqual(state["rumors"], {})
        self.assertTrue(self.game.start_game(gs.HOST)[0])


class RoundTests(GameTestCase):
    def test_vote_spotlight_and_round_change(self):
        players = self.join(3)
        self.game.start_game(gs.HOST)
        self.game.force_advance()  # to the vote
        target = players[2]
        for voter in players:
            others = [p for p in players if p != voter]
            ballot = {p: {"snake": 0, "honesty": 0} for p in others}
            snake_target = target if target != voter else others[0]
            ballot[snake_target]["snake"] = 3
            ballot[others[-1] if others[-1] != snake_target else others[0]]["honesty"] = 3
            self.assertTrue(self.game.submit_vote(voter, ballot)[0])
        self.assertEqual(self.game.state["round_number"], 2)
        kinds = [event["kind"] for event in self.game.state["rumor_feed"]]
        self.assertIn("Snake", kinds)
        self.assertIn("Saint", kinds)
        snake_event = next(e for e in self.game.state["rumor_feed"] if e["kind"] == "Snake")
        self.assertIn(self.game.state["players"][target]["name"], snake_event["text"])
        view = self.game.screen_view()
        change = {p["name"]: p["last_change"] for p in view["players"]}
        self.assertLess(change[self.game.state["players"][target]["name"]], 0)

    def test_random_games_never_crash(self):
        for _ in range(60):
            db.wipe_state()
            self.game = gs.Game()
            players = self.join(random.randint(2, 10))
            self.game.host_set_settings(gs.HOST, {"total_rounds": random.choice(gs.ROUND_CHOICES)})
            self.assertTrue(self.game.start_game(gs.HOST)[0])
            while self.game.state["phase"] != "gameover":
                for pid in players:
                    view = self.game.public_view_for(pid)
                    self.game.screen_view()
                    if self.game.state["phase"] == "action" and view["rumors"]:
                        rumor = random.choice(view["rumors"])
                        if rumor["spread_targets"] and random.random() < .6:
                            ids = {p["public_id"]: key for key, p in self.game.state["players"].items()}
                            self.game.submit_action(pid, "spread", rumor["id"], ids[random.choice(rumor["spread_targets"])])
                        else:
                            self.game.submit_action(pid, "investigate", rumor["id"])
                    elif self.game.state["phase"] == "vote" and random.random() < .9:
                        accusable = [r for r in view["rumors"] if r["accusable"]]
                        if accusable and random.random() < .4:
                            suspect = random.choice([p["id"] for p in view["players"] if not p["is_you"]])
                            self.game.call_source(pid, random.choice(accusable)["id"], suspect)
                        self.game.submit_vote(pid, self.full_ballot(pid, players))
                if random.random() < .2 and self.game.state["phase"] in ("action", "vote"):
                    self.game.host_pause(gs.HOST, True)
                    self.game.host_pause(gs.HOST, False)
                if self.game.state["phase"] in ("action", "vote"):
                    self.game.force_advance()
            results = self.game.screen_view()["final_results"]
            self.assertEqual(len(results), len(players))
            self.assertTrue(self.game.host_rematch(gs.HOST)[0])


if __name__ == "__main__":
    unittest.main()
