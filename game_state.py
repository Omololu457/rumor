import random
import time
import uuid
from math import ceil

import db
import scoring
from objectives import assign_objectives, check_objective, render_objective_text
from personas import PERSONAS, portrait_url, private_card, public_card
from rumors import assign_rumors, render_rumor_text, rumor_tier
import events as campus

DEFAULT_ACTION_SECONDS = 75
DEFAULT_VOTE_SECONDS = 45
DEFAULT_TOTAL_ROUNDS = 5

# What the host may choose in the lobby.
ROUND_CHOICES = (3, 4, 5, 6, 7, 8)
ACTION_SECOND_CHOICES = (45, 60, 75, 90, 120)
VOTE_SECOND_CHOICES = (30, 45, 60, 90)

# The big screen on the computer running the server is the host. It sends
# host commands under this id; no player can ever have it (theirs are uuids).
HOST = "host-screen"


def new_state():
    return {
        "phase": "lobby",  # lobby | action | vote | gameover
        "round_number": 0,
        "phase_end_time": None,
        "settings": {
            "action_seconds": DEFAULT_ACTION_SECONDS,
            "vote_seconds": DEFAULT_VOTE_SECONDS,
            "total_rounds": DEFAULT_TOTAL_ROUNDS,
            "mature_rumors": True,
        },
        "players": {},   # pid -> player dict
        "rumors": {},    # rid -> rumor dict
        "ballots": {},   # this round's in-progress ballots: voter_id -> {target_id: {snake, honesty}}
        "host_id": None,
        "final_results": None,
        "rumor_feed": [],
        "rumor_reveal": None,
        "event_order": [],      # one campus event key per round
        "round_event": None,
        "accused": [],          # players who called a source this round
        "awards": None,
        "paused_remaining": None,  # seconds left on the clock while the host has paused
    }


def _upgrade_state(state):
    """Fill in fields that saves from older versions of the game lack."""
    defaults = new_state()
    for key, value in defaults.items():
        state.setdefault(key, value)
    for key, value in defaults["settings"].items():
        state["settings"].setdefault(key, value)
    for player in state["players"].values():
        player.setdefault("public_id", uuid.uuid4().hex)
        persona = PERSONAS.get(player.get("persona_id"))
        player.setdefault("role", persona["role"] if persona else None)
        player.setdefault("shield_used", False)
        player.setdefault("intel", {})
    for rumor in state["rumors"].values():
        rumor.setdefault("origin", None)
        rumor.setdefault("holders", [share["to"] for share in rumor.get("trail", [])])
        rumor.setdefault("debunked_by", None)
    return state


class Game:
    def __init__(self):
        loaded = db.load_state()
        if loaded and loaded.get("phase") in ("action", "vote"):
            # A match was interrupted mid-round: bring it back.
            self.state = _upgrade_state(loaded)
        else:
            # Lobbies and finished games are not worth keeping across restarts;
            # otherwise test players linger in the next session's lobby.
            self.state = new_state()
            if loaded:
                self._keep_settings(loaded.get("settings") or {})
        self._save()

    def _keep_settings(self, old):
        """Carry the host's choices over to a fresh lobby."""
        for key in self.state["settings"]:
            if key in old:
                self.state["settings"][key] = old[key]

    def _is_host(self, pid):
        return pid == HOST

    def _role(self, pid):
        return self.state["players"][pid].get("role")

    def _save(self):
        db.save_state(self.state)

    # ---------- Lobby ----------

    def roster(self):
        taken = {player.get("persona_id") for player in self.state["players"].values()}
        return [
            {**public_card(persona), "taken": persona["id"] in taken}
            for persona in PERSONAS.values()
        ]

    def character_join_error(self, persona_id):
        if self.state["phase"] != "lobby":
            return "This match is in progress. You can join when the host opens a new lobby."
        if persona_id not in PERSONAS:
            return "Choose a character to join."
        if any(player.get("persona_id") == persona_id for player in self.state["players"].values()):
            return "That character has been claimed. Choose another."
        return None

    def add_player(self, name, descriptor, photo_filename, persona_id=None):
        if self.state["phase"] != "lobby":
            return None, "This match is in progress. You can join when the host opens a new lobby."
        if persona_id is not None:
            error = self.character_join_error(persona_id)
            if error:
                return None, error
            persona = PERSONAS[persona_id]
            role = persona["role"]
            name = persona["name"]
            descriptor = f'{persona["major"]} · Dorm {persona["dorm"]}'
        else:
            role = None
        name = (name or "").strip()[:30] or "Anonymous"
        pid = uuid.uuid4().hex
        self.state["players"][pid] = {
            "id": pid,
            "public_id": uuid.uuid4().hex,
            "name": name,
            "descriptor": (descriptor or "").strip()[:60],
            "persona_id": persona_id,
            "role": role,
            "shield_used": False,
            "intel": {},
            "photo": photo_filename,
            "reputation": 0,
            "starting_reputation": 0,
            "influence": 0,
            "snake_score": 0,
            "honesty_score": 0,
            "debunks": 0,
            "objective": None,
            "acted_this_round": False,
        }
        self._save()
        return pid, None

    def start_game(self, pid):
        if not self._is_host(pid):
            return False, "Only the host computer can start the game."
        if len(self.state["players"]) < 2:
            return False, "Need at least 2 players to start."
        if self.state["phase"] != "lobby":
            return False, "Game already started."

        player_ids = list(self.state["players"].keys())
        self.state["rumors"] = assign_rumors(player_ids, mature=self.state["settings"]["mature_rumors"])
        self.state["rumor_feed"] = []
        objectives = assign_objectives(player_ids)
        for pid_, obj in objectives.items():
            self.state["players"][pid_]["objective"] = obj
            self.state["players"][pid_]["starting_reputation"] = self.state["players"][pid_]["reputation"]

        self.state["event_order"] = campus.deal_events(self.state["settings"]["total_rounds"])
        self.state["round_number"] = 1
        self._begin_action_phase()
        return True, None

    def photos_in_use(self):
        return {p["photo"] for p in self.state["players"].values() if p.get("photo")}

    def reset_lobby(self, pid):
        if not self._is_host(pid):
            return False, "Only the host computer can reset the lobby."
        settings = self.state["settings"]
        self.state = new_state()
        self._keep_settings(settings)
        self._save()
        return True, None

    def host_set_settings(self, pid, settings):
        """Rounds and timer lengths, chosen in the lobby."""
        if not self._is_host(pid):
            return False, "Only the host computer can change the settings."
        if self.state["phase"] != "lobby":
            return False, "Settings are locked once the game starts."
        if not isinstance(settings, dict):
            return False, "Invalid settings."
        allowed = {"total_rounds": ROUND_CHOICES, "action_seconds": ACTION_SECOND_CHOICES,
                   "vote_seconds": VOTE_SECOND_CHOICES}
        for key, value in settings.items():
            if key not in allowed or type(value) is not int or value not in allowed[key]:
                return False, "Invalid settings."
        self.state["settings"].update(settings)
        self._save()
        return True, None

    def host_kick(self, pid, public_id):
        """Remove someone from the lobby. Returns (ok, error, photo filename)."""
        if not self._is_host(pid):
            return False, "Only the host computer can remove players.", None
        if self.state["phase"] != "lobby":
            return False, "Players can only be removed in the lobby.", None
        target = next((key for key, p in self.state["players"].items() if p["public_id"] == public_id), None)
        if not target:
            return False, "That player has already left.", None
        photos = self.drop_lobby_players([target])
        return True, None, photos[0] if photos else None

    def host_rematch(self, pid):
        """Same players, same characters, fresh scores and rumors."""
        if not self._is_host(pid):
            return False, "Only the host computer can start a rematch."
        if self.state["phase"] != "gameover":
            return False, "A rematch can start once the game is over."
        keep = {"id", "public_id", "name", "descriptor", "persona_id", "role", "photo"}
        for player in self.state["players"].values():
            for key in [key for key in player if key not in keep]:
                del player[key]
            player.update({"shield_used": False, "intel": {}, "reputation": 0, "starting_reputation": 0,
                           "influence": 0, "snake_score": 0, "honesty_score": 0, "debunks": 0,
                           "objective": None, "acted_this_round": False})
        fresh = new_state()
        for key in ("phase", "round_number", "phase_end_time", "rumors", "ballots", "final_results",
                    "rumor_feed", "rumor_reveal", "event_order", "round_event", "accused", "awards",
                    "paused_remaining"):
            self.state[key] = fresh[key]
        self._save()
        return True, None

    def host_pause(self, pid, paused):
        if not self._is_host(pid):
            return False, "Only the host computer can pause the game."
        if self.state["phase"] not in ("action", "vote"):
            return False, "Nothing to pause right now."
        if not isinstance(paused, bool):
            return False, "Invalid command."
        if paused and self.state["paused_remaining"] is None:
            self.state["paused_remaining"] = max(1.0, self.state["phase_end_time"] - time.time())
            self.state["phase_end_time"] = None
        elif not paused and self.state["paused_remaining"] is not None:
            self.state["phase_end_time"] = time.time() + self.state["paused_remaining"]
            self.state["paused_remaining"] = None
        self._save()
        return True, None

    def drop_lobby_players(self, pids):
        """Remove players who left the lobby. Returns their photo filenames."""
        if self.state["phase"] != "lobby":
            return []
        photos = []
        for pid in pids:
            player = self.state["players"].pop(pid, None)
            if player and player.get("photo"):
                photos.append(player["photo"])
        if pids:
            self._save()
        return photos

    def host_set_mature(self, pid, enabled):
        if not self._is_host(pid):
            return False, "Only the host computer can change the rumor pool."
        if self.state["phase"] != "lobby":
            return False, "The rumor pool is locked once the game starts."
        if not isinstance(enabled, bool):
            return False, "Invalid setting."
        self.state["settings"]["mature_rumors"] = enabled
        self._save()
        return True, None

    # ---------- Phase transitions ----------

    def _begin_action_phase(self):
        self.state["phase"] = "action"
        self.state["ballots"] = {}
        self.state["paused_remaining"] = None
        for p in self.state["players"].values():
            # How much each player's Reputation moved over the round just played.
            p["last_change"] = p["reputation"] - p.get("round_start_rep", p["reputation"])
            p["round_start_rep"] = p["reputation"]
            p["acted_this_round"] = False
            p["action_note"] = p.pop("pending_note", None)
        order = self.state.get("event_order") or []
        index = self.state["round_number"] - 1
        self.state["round_event"] = order[index] if 0 <= index < len(order) else None
        seconds = self.state["settings"]["action_seconds"]
        if self._event("nepa"):
            seconds = max(20, seconds - campus.NEPA_SECONDS_LOST)
        self.state["phase_end_time"] = time.time() + seconds
        self.state["action_seconds_this_round"] = seconds
        if self._event("aunty_network"):
            self._aunty_spread()
        self._save()

    def _event(self, key):
        return self.state.get("round_event") == key

    def _aunty_spread(self):
        """The aunty network passes one rumor to someone who hasn't heard it."""
        players = self.state["players"]
        options = [(rumor, pid) for rumor in self.state["rumors"].values() if rumor["active"]
                   for pid in players if pid not in rumor["holders"] and pid not in rumor["subject_ids"]]
        if not options:
            return
        rumor, pid = random.choice(options)
        self._pass_rumor(rumor, None, pid)
        players[pid]["action_note"] = ((players[pid].get("action_note") or "") +
                                       " The aunties' WhatsApp group just told you a rumor. Check your board.").strip()

    def _pass_rumor(self, rumor, from_pid, to_pid):
        """Move a rumor to a new holder and apply any tier change."""
        previous_tier = rumor_tier(rumor["popularity"])
        rumor["trail"].append({"from": from_pid, "to": to_pid, "round": self.state["round_number"]})
        rumor["holders"].append(to_pid)
        rumor["popularity"] += 1
        tier = rumor_tier(rumor["popularity"])
        if tier != previous_tier:
            loss = scoring.TIER_REPUTATION_LOSS[tier]
            if from_pid and self._role(from_pid) == "Saboteur":
                loss += 1
            if self._event("blog_leak"):
                loss += 1
            for subject in rumor["subject_ids"]:
                self._lose_reputation(subject, loss)
            self._add_rumor_event(rumor, tier)

    def _begin_vote_phase(self):
        self.state["phase"] = "vote"
        self.state["accused"] = []
        self.state["paused_remaining"] = None
        seconds = self.state["settings"]["vote_seconds"]
        self.state["phase_end_time"] = time.time() + seconds
        self._save()

    def _resolve_round(self):
        players = self.state["players"]
        self._vote_spotlight()
        immune = frozenset(pid for pid in players if self._role(pid) == "Social Climber")
        abstained = scoring.tally_round_votes(
            self.state["ballots"], players, immune,
            snake_multiplier=2 if self._event("snake_season") else 1,
            honesty_multiplier=2 if self._event("fellowship") else 1)
        for pid in abstained:
            players[pid]["pending_note"] = (
                f"You didn't vote last round and lost {scoring.ABSTAIN_PENALTY} Reputation.")
        self.state["ballots"] = {}

    def _vote_spotlight(self):
        """Announce who the table just named the snake and the saint."""
        players = self.state["players"]
        for category, kind, label in (("snake", "Snake", "Snake of the round"),
                                      ("honesty", "Saint", "Saint of the round")):
            totals = {}
            for voter, ballot in self.state["ballots"].items():
                for target, points in ballot.items():
                    if target in players and target != voter:
                        totals[target] = totals.get(target, 0) + points.get(category, 0)
            best = max(totals.values(), default=0)
            if best <= 0:
                continue
            top = [pid for pid, total in totals.items() if total == best]
            names = " and ".join(players[pid]["name"] for pid in top)
            word = "Snake" if category == "snake" else "Honesty"
            self._add_feed_event(kind, top, f"{label}: {names}, with {best} {word} point{'s' if best != 1 else ''}.")

    def _add_feed_event(self, kind, about_pids, text):
        feed = self.state.setdefault("rumor_feed", [])
        self.state["feed_seq"] = self.state.get("feed_seq", 0) + 1
        feed.append({
            "seq": self.state["feed_seq"],
            "kind": kind,
            "about_ids": [self.state["players"][pid]["public_id"] for pid in about_pids if pid in self.state["players"]],
            "text": text,
        })
        del feed[:-8]

    def tick(self):
        """Called roughly once a second by the background loop. Advances
        the phase automatically when its timer runs out."""
        if self.state["phase"] not in ("action", "vote"):
            return
        if self.state["phase_end_time"] is None:
            return
        if time.time() >= self.state["phase_end_time"]:
            self.force_advance()

    def force_advance(self):
        """Moves straight to the next phase, regardless of the timer.
        Used both by the timer running out and by the host's
        'end round early' control."""
        if self.state["phase"] == "action":
            self._begin_vote_phase()
        elif self.state["phase"] == "vote":
            self._resolve_round()
            if self.state["round_number"] >= self.state["settings"]["total_rounds"]:
                self._finish_game()
                return
            self.state["round_number"] += 1
            self._begin_action_phase()

    def host_end_round_early(self, pid):
        if not self._is_host(pid):
            return False, "Only the host computer can do that."
        if self.state["phase"] not in ("action", "vote"):
            return False, "No round in progress."
        if self.state["paused_remaining"] is not None:
            self.state["phase_end_time"] = time.time()
            self.state["paused_remaining"] = None
        self.force_advance()
        return True, None

    def host_end_game(self, pid):
        if not self._is_host(pid):
            return False, "Only the host computer can end the game."
        if self.state["phase"] not in ("action", "vote"):
            return False, "No game in progress."
        self.state["paused_remaining"] = None

        # If a vote is currently in-flight, count it before finishing up.
        if self.state["phase"] == "vote":
            self._resolve_round()
        self._finish_game()
        return True, None

    def _finish_game(self):
        players = self.state["players"]
        self.state["paused_remaining"] = None
        for p in players.values():
            p["last_change"] = p["reputation"] - p.get("round_start_rep", p["reputation"])
            p["round_start_rep"] = p["reputation"]
        completed_objectives = {
            pid_
            for pid_, player in players.items()
            if player.get("objective") and check_objective(pid_, player["objective"], players)
        }
        results = []
        for pid_, p in players.items():
            obj = p.get("objective")
            completed = pid_ in completed_objectives
            if completed:
                p["reputation"] += 4  # quiet bonus for a completed objective
            results.append({
                "player_id": pid_,
                "name": p["name"],
                "reputation": p["reputation"],
                "snake_score": p["snake_score"],
                "honesty_score": p["honesty_score"],
                "objective_text": render_objective_text(obj, players) if obj else None,
                "objective_completed": completed,
            })

        results.sort(key=lambda r: r["reputation"], reverse=True)
        self.state["final_results"] = results
        self.state["rumor_reveal"] = self._rumor_reveal()
        self.state["awards"] = self._awards()
        self.state["phase"] = "gameover"
        self.state["phase_end_time"] = None
        self._save()

    def _rumor_reveal(self):
        """Who started each rumor, who passed it along, and whether it was true."""
        players = self.state["players"]

        def name(pid):
            if pid is None:
                return "The aunty network"
            return players[pid]["name"] if pid in players else "Someone"

        reveal = []
        for rumor in self.state["rumors"].values():
            if not rumor["trail"] and rumor["active"]:
                continue  # never left its origin's hands
            reveal.append({
                "text": render_rumor_text(rumor, players),
                "truth_status": rumor["truth_status"],
                "tier": rumor_tier(rumor["popularity"]),
                "origin": name(rumor["origin"]) if rumor.get("origin") else None,
                "trail": [{"from": name(s["from"]), "to": name(s["to"]), "round": s["round"]}
                          for s in rumor["trail"]],
                "debunked_by": name(rumor["debunked_by"]) if rumor.get("debunked_by") else None,
                "sourced_by": name(rumor["sourced_by"]) if rumor.get("sourced_by") else None,
            })
        reveal.sort(key=lambda r: len(r["trail"]), reverse=True)
        return reveal

    # ---------- Actions ----------

    def _add_rumor_event(self, rumor, kind, text=None):
        self._add_feed_event(kind, rumor["subject_ids"], text or render_rumor_text(rumor, self.state["players"]))

    def submit_action(self, pid, action, rumor_id, target_id=None):
        if self.state["phase"] != "action":
            return False, "Not in the action phase."
        player = self.state["players"].get(pid)
        if not player:
            return False, "Unknown player."
        if player["acted_this_round"]:
            return False, "You've already acted this round."
        rumor = self.state["rumors"].get(rumor_id) if isinstance(rumor_id, str) else None
        if not rumor or not rumor["active"] or not self._can_see(pid, rumor):
            return False, "That rumor isn't in play."

        if action == "spread":
            if pid not in rumor["holders"]:
                return False, "You can only pass on rumors you've heard."
            target = self.state["players"].get(target_id) if isinstance(target_id, str) else None
            if not target or target_id == pid:
                return False, "Choose another player to receive this rumor."
            if target_id in rumor["holders"]:
                return False, "That player has already heard this rumor."

            self._pass_rumor(rumor, pid, target_id)
            gain = scoring.SPREAD_INFLUENCE_GAIN + (1 if self._role(pid) == "Rumor Source" else 0)
            if self._event("owambe"):
                gain += campus.OWAMBE_BONUS
            player["influence"] += gain
            player["action_note"] = f"You passed the rumor to {target['name']} and gained {gain} Influence."
        elif action == "investigate":
            if player["intel"].get(rumor["id"]):
                return False, "You already know the truth about this rumor."
            chance = self._investigation_chance(pid)
            succeeded = random.random() < chance
            if succeeded and rumor["truth_status"] == "False":
                rumor["active"] = False
                rumor["debunked_by"] = pid
                gain = scoring.DEBUNK_REPUTATION_GAIN + (2 if self._role(pid) == "Opportunist" else 0)
                player["influence"] += scoring.DEBUNK_INFLUENCE_GAIN
                player["reputation"] += gain
                player["debunks"] += 1
                player["action_note"] = f"You exposed a false rumor and gained {gain} Reputation."
                self._add_rumor_event(rumor, "Debunked")
            elif succeeded:
                player["intel"][rumor["id"]] = rumor["truth_status"]
                verdict = "true" if rumor["truth_status"] == "True" else "partly true"
                player["action_note"] = f"Your sources check out: this rumor is {verdict}. Only you know that."
            else:
                player["action_note"] = "Your investigation found no conclusive evidence."
        else:
            return False, "Unknown action."

        player["acted_this_round"] = True
        self._save()
        return True, None

    def _can_see(self, pid, rumor):
        """A rumor is private to the people who've heard it until it turns
        Yellow; after that the whole table knows it and can investigate."""
        return pid in rumor["holders"] or rumor_tier(rumor["popularity"]) != "Green"

    def _investigation_chance(self, pid):
        bonus = 0.15 if self._role(pid) == "Investigator" else 0.0
        if self._event("exam_week"):
            bonus += campus.EXAM_WEEK_BONUS
        return scoring.investigate_success_chance(self.state["players"][pid]["influence"], bonus)

    def _lose_reputation(self, pid, amount):
        player = self.state["players"][pid]
        if self._role(pid) == "Secret Couple" and not player.get("shield_used"):
            player["shield_used"] = True
            return
        player["reputation"] -= amount

    def submit_vote(self, pid, ballot):
        """ballot: {target_id: {"snake": int, "honesty": int}}"""
        if self.state["phase"] != "vote":
            return False, "Not in the vote phase."
        if pid not in self.state["players"]:
            return False, "Unknown player."
        if pid in self.state["ballots"]:
            return False, "You've already submitted a ballot this round."
        if not isinstance(ballot, dict):
            return False, "Invalid ballot."
        clean = {}
        for target_id, points in ballot.items():
            if target_id == pid or target_id not in self.state["players"]:
                return False, "Choose other players on your ballot."
            if not isinstance(points, dict):
                return False, "Invalid ballot."
            scores = {category: points.get(category, 0) for category in ("snake", "honesty")}
            if any(type(value) is not int or not 0 <= value <= scoring.MAX_VOTE_POINTS
                   for value in scores.values()):
                return False, f"Ballot scores must be whole numbers from 0 to {scoring.MAX_VOTE_POINTS}."
            clean[target_id] = scores
        for category in ("snake", "honesty"):
            if sum(scores[category] for scores in clean.values()) != scoring.VOTE_BUDGET:
                return False, f"Hand out exactly {scoring.VOTE_BUDGET} Snake and {scoring.VOTE_BUDGET} Honesty points."
        self.state["ballots"][pid] = clean
        if len(self.state["ballots"]) == len(self.state["players"]):
            self.force_advance()
        else:
            self._save()
        return True, None

    def call_source(self, pid, rumor_id, suspect_public_id):
        """During the vote, guess who started a rumor. Once per round."""
        if self.state["phase"] != "vote":
            return False, "You can call a source during the vote."
        player = self.state["players"].get(pid)
        if not player:
            return False, "Unknown player."
        if pid in self.state["accused"]:
            return False, "You've already called a source this round."
        rumor = self.state["rumors"].get(rumor_id) if isinstance(rumor_id, str) else None
        if not rumor or not self._can_see(pid, rumor) or not self._accusable(pid, rumor):
            return False, "You can't call the source on that rumor."
        suspect = next((p_id for p_id, p in self.state["players"].items()
                        if p["public_id"] == suspect_public_id), None)
        if not suspect or suspect == pid:
            return False, "Choose another player as your suspect."

        self.state["accused"].append(pid)
        if suspect == rumor["origin"]:
            rumor["sourced_by"] = pid
            player["reputation"] += scoring.SOURCE_GUESS_REWARD
            player["sources_caught"] = player.get("sources_caught", 0) + 1
            caught = self.state["players"][suspect]
            caught["reputation"] -= scoring.SOURCE_CAUGHT_PENALTY
            player["action_note"] = (f"Correct. {caught['name']} started it. You gained "
                                     f"{scoring.SOURCE_GUESS_REWARD} Reputation and they lost {scoring.SOURCE_CAUGHT_PENALTY}.")
            self._add_rumor_event(rumor, "Sourced", f"{player['name']} caught {caught['name']} starting this one: "
                                  f"\u201c{render_rumor_text(rumor, self.state['players'])}\u201d")
            self.state["rumor_feed"][-1]["about_ids"] = [caught["public_id"]]
        else:
            player["reputation"] -= scoring.SOURCE_WRONG_PENALTY
            player["action_note"] = f"Wrong call. That wasn't who started it. You lost {scoring.SOURCE_WRONG_PENALTY} Reputation."
        self._save()
        return True, None

    def _accusable(self, pid, rumor):
        return (rumor.get("origin") not in (None, pid) and not rumor.get("sourced_by")
                and (rumor["trail"] or rumor_tier(rumor["popularity"]) != "Green"))

    def _awards(self):
        players = self.state["players"]
        rumors = list(self.state["rumors"].values())
        spreads = {pid: 0 for pid in players}
        talked = {pid: 0 for pid in players}
        for rumor in rumors:
            for step in rumor["trail"]:
                if step["from"] in spreads:
                    spreads[step["from"]] += 1
            if rumor_tier(rumor["popularity"]) != "Green":
                for subject in rumor["subject_ids"]:
                    if subject in talked:
                        talked[subject] += 1
        detective = {pid: p.get("debunks", 0) + p.get("sources_caught", 0) for pid, p in players.items()}
        biggest = max(rumors, key=lambda r: len(r["trail"]), default=None)

        won = {pid: 0 for pid in players}

        def best(scores, title, blurb, emoji):
            value = max(scores.values(), default=0)
            if value <= 0:
                return None
            tied = [pid for pid, score in scores.items() if score == value]
            fewest = min(won[pid] for pid in tied)  # share the trophies around on ties
            pid = random.choice([pid for pid in tied if won[pid] == fewest])
            won[pid] += 1
            return {"title": title, "emoji": emoji, "name": players[pid]["name"],
                    "blurb": blurb.format(n=value, s="" if value == 1 else "s")}

        awards = [
            best(spreads, "Gist Lord", "Passed on {n} rumor{s}. Nothing stays secret with them.", "📣"),
            best({p: v["snake_score"] for p, v in players.items()}, "Snake of the Year", "Collected {n} Snake point{s}. The table has spoken.", "🐍"),
            best({p: v["honesty_score"] for p, v in players.items()}, "Saint of the Hostel", "Earned {n} Honesty point{s}. Suspiciously clean.", "😇"),
            best(talked, "Most Talked About", "Starred in {n} public rumor{s}. Main character energy.", "👀"),
            best(detective, "Campus Detective", "Exposed or sourced {n} rumor{s}.", "🔎"),
        ]
        if biggest and len(biggest["trail"]) >= 2 and biggest.get("origin") in players:
            awards.append({"title": "Patient Zero", "emoji": "🦠", "name": players[biggest["origin"]]["name"],
                           "blurb": f"Started the rumor that travelled furthest: {len(biggest['trail'])} passes."})
        return [award for award in awards if award]

    # ---------- Views ----------

    def _player_view(self, pid_, viewer_pid=None):
        p = self.state["players"][pid_]
        return {
            "id": p["public_id"],
            "name": p["name"],
            "descriptor": p["descriptor"],
            "photo": f'/static/uploads/{p["photo"]}' if p.get("photo") else portrait_url(PERSONAS.get(p.get("persona_id"))),
            "reputation": p["reputation"],
            "influence": p["influence"],
            "snake_score": p["snake_score"],
            "honesty_score": p["honesty_score"],
            "last_change": p.get("last_change", 0),
            "is_you": pid_ == viewer_pid,
        }

    def _final_results_view(self):
        players = self.state["players"]
        if self.state["final_results"] is None:
            return None
        return [{**result, "player_id": players[result["player_id"]]["public_id"]}
                for result in self.state["final_results"]]

    def _time_remaining(self):
        if self.state.get("paused_remaining") is not None:
            return max(0, ceil(self.state["paused_remaining"]))
        if not self.state["phase_end_time"]:
            return None
        return max(0, ceil(self.state["phase_end_time"] - time.time()))

    def _phase_duration(self):
        if self.state["phase"] == "action":
            return self.state.get("action_seconds_this_round") or self.state["settings"]["action_seconds"]
        return self.state["settings"].get(f'{self.state["phase"]}_seconds')

    def screen_view(self):
        """What the shared TV screen sees: only what the whole table already
        knows. No private rumors, objectives, roles or intel."""
        players = self.state["players"]
        phase = self.state["phase"]
        locked = {pid for pid, p in players.items() if p.get("acted_this_round")} if phase == "action" \
            else set(self.state["ballots"]) if phase == "vote" else set()
        public = [
            {
                "id": rid,
                "text": render_rumor_text(r, players),
                "tier": rumor_tier(r["popularity"]),
                "popularity": r["popularity"],
                "category": r["category"],
            }
            for rid, r in self.state["rumors"].items()
            if r["active"] and rumor_tier(r["popularity"]) != "Green"
        ]
        public.sort(key=lambda r: -r["popularity"])
        whispers = sum(1 for r in self.state["rumors"].values()
                       if r["active"] and rumor_tier(r["popularity"]) == "Green")
        return {
            "screen": True,
            "phase": phase,
            "round_number": self.state["round_number"],
            "total_rounds": self.state["settings"]["total_rounds"],
            "mature_rumors": self.state["settings"]["mature_rumors"],
            "settings": {key: self.state["settings"][key] for key in ("total_rounds", "action_seconds", "vote_seconds")},
            "setting_choices": {"total_rounds": ROUND_CHOICES, "action_seconds": ACTION_SECOND_CHOICES,
                                "vote_seconds": VOTE_SECOND_CHOICES},
            "paused": self.state.get("paused_remaining") is not None,
            "time_remaining": self._time_remaining(),
            "phase_duration": self._phase_duration(),
            "round_event": campus.describe(self.state.get("round_event")) if phase in ("action", "vote") else None,
            "players": [{**self._player_view(pid), "locked_in": pid in locked} for pid in players],
            "public_rumors": public,
            "whispers": whispers,
            "ballots_cast": len(self.state["ballots"]),
            "rumor_feed": self.state.get("rumor_feed", []),
            "final_results": self._final_results_view(),
            "awards": self.state.get("awards") if phase == "gameover" else None,
            "rumor_reveal": self.state.get("rumor_reveal") if phase == "gameover" else None,
        }

    def public_view_for(self, viewer_pid):
        """A personalized snapshot: everyone's public stats, but only the
        viewer's own secret objective and action-locked status."""
        players = self.state["players"]
        rumors = self.state["rumors"]

        player_views = [self._player_view(pid_, viewer_pid) for pid_ in players]

        rumor_views = []
        me = players.get(viewer_pid)
        for rid, r in rumors.items():
            if not r["active"] or not me or not self._can_see(viewer_pid, r):
                continue
            holding = viewer_pid in r["holders"]
            rumor_views.append({
                "id": rid,
                "text": render_rumor_text(r, players),
                "tier": rumor_tier(r["popularity"]),
                "popularity": r["popularity"],
                "category": r["category"],
                "held_by_you": holding,
                "you_started_it": r.get("origin") == viewer_pid,
                "about_you": viewer_pid in r["subject_ids"],
                "your_intel": me["intel"].get(rid),
                "accusable": self._accusable(viewer_pid, r),
                "spread_targets": [
                    p["public_id"] for pid, p in players.items()
                    if pid != viewer_pid and pid not in r["holders"]
                ] if holding else [],
            })
        rumor_views.sort(key=lambda r: (not r["held_by_you"], r["tier"] == "Green"))

        my_persona = PERSONAS.get(me.get("persona_id")) if me else None
        my_objective = None
        if me and me.get("objective"):
            my_objective = render_objective_text(me["objective"], players)

        time_remaining = self._time_remaining()

        return {
            "phase": self.state["phase"],
            "round_number": self.state["round_number"],
            "total_rounds": self.state["settings"]["total_rounds"],
            "mature_rumors": self.state["settings"]["mature_rumors"],
            "paused": self.state.get("paused_remaining") is not None,
            "time_remaining": time_remaining,
            "phase_duration": self._phase_duration(),
            "round_event": campus.describe(self.state.get("round_event")) if self.state["phase"] in ("action", "vote") else None,
            "i_have_accused": viewer_pid in self.state.get("accused", []),
            "awards": self.state.get("awards"),
            "players": player_views,
            "rumors": rumor_views,
            "my_objective": my_objective,
            "my_character": private_card(my_persona) if my_persona else None,
            "my_action_note": me.get("action_note") if me else None,
            "investigation_chance": round(100 * self._investigation_chance(viewer_pid)) if me else None,
            "i_have_acted": me["acted_this_round"] if me else False,
            "i_have_voted": viewer_pid in self.state["ballots"],
            "ballots_cast": len(self.state["ballots"]),
            "vote_point_limit": scoring.MAX_VOTE_POINTS,
            "vote_budget": scoring.VOTE_BUDGET,
            "rumor_reveal": self.state.get("rumor_reveal"),
            "rumor_feed": self.state.get("rumor_feed", []),
            "final_results": self._final_results_view(),
        }


game = Game()
