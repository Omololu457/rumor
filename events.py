"""
Campus events: one random twist per round, announced to the whole table.
Each key is checked in game_state.py where the twist applies.
"""
import random

CAMPUS_EVENTS = {
    "owambe": {
        "name": "Owambe weekend",
        "text": "Everyone's at the party and everyone's talking. Spreading a rumor earns 2 extra Influence.",
    },
    "exam_week": {
        "name": "Exam week",
        "text": "Everyone's in the library with nothing to do but snoop. Investigations are 20% more likely to work.",
    },
    "blog_leak": {
        "name": "The blogs got it",
        "text": "A campus gossip page is watching. Any rumor that changes tier this round costs its subjects 1 extra Reputation.",
    },
    "fellowship": {
        "name": "Fellowship week",
        "text": "Everyone's feeling holy. Honesty points are worth double in this round's vote.",
    },
    "snake_season": {
        "name": "Snake season",
        "text": "Trust no one. Snake points cost double in this round's vote.",
    },
    "nepa": {
        "name": "NEPA took light",
        "text": "Power's out and phones are dying. This action phase is 25 seconds shorter.",
    },
    "aunty_network": {
        "name": "The aunty network",
        "text": "The mummies' WhatsApp group is active. One rumor has already been passed to someone new.",
    },
}

NEPA_SECONDS_LOST = 25
OWAMBE_BONUS = 2
EXAM_WEEK_BONUS = 0.2


def deal_events(rounds):
    """A different event for each round, in random order."""
    keys = list(CAMPUS_EVENTS)
    random.shuffle(keys)
    return [keys[i % len(keys)] for i in range(rounds)]


def describe(key):
    event = CAMPUS_EVENTS.get(key)
    return {"key": key, **event} if event else None
