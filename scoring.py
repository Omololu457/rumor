"""
All the tunable numbers live here. If a round feels too swingy or too flat,
this is the file to adjust -- nothing else needs to change.
"""

SPREAD_INFLUENCE_GAIN = 2
DEBUNK_INFLUENCE_GAIN = 3
DEBUNK_REPUTATION_GAIN = 3
TIER_REPUTATION_LOSS = {"Yellow": 1, "Red": 2}

# Base chance an investigation "connects," before influence is factored in.
INVESTIGATE_BASE_CHANCE = 0.35
# Each point of Influence adds this much to the investigator's odds (capped).
INVESTIGATE_INFLUENCE_FACTOR = 0.02
INVESTIGATE_MAX_CHANCE = 0.9

# The most points a voter can put on one player in one category.
MAX_VOTE_POINTS = 3
# Every ballot must hand out exactly this many points in each category.
# Because the budget is fixed, votes are zero-sum: you can't "abstain" by
# giving everyone zeros, so every ballot is a real choice.
VOTE_BUDGET = 3

# How votes translate into Reputation at the end of a round.
SNAKE_REPUTATION_PER_POINT = -1
HONESTY_REPUTATION_PER_POINT = 1
# Reputation lost for not casting a ballot before the vote closes.
ABSTAIN_PENALTY = 1

# "Call the source": guess who started a rumor during the vote.
SOURCE_GUESS_REWARD = 2     # Reputation for a correct guess
SOURCE_CAUGHT_PENALTY = 2   # Reputation the rumor's starter loses when caught
SOURCE_WRONG_PENALTY = 1    # Reputation for a wrong guess


def investigate_success_chance(influence: int, bonus: float = 0.0) -> float:
    chance = INVESTIGATE_BASE_CHANCE + influence * INVESTIGATE_INFLUENCE_FACTOR + bonus
    return min(chance, INVESTIGATE_MAX_CHANCE)


def tally_round_votes(ballots: dict, players: dict, snake_immune=frozenset(),
                      snake_multiplier=1, honesty_multiplier=1):
    """ballots: {voter_id: {target_id: {"snake": int, "honesty": int}}}
    Mutates players in place, adding Snake/Honesty/Reputation for the round.
    Players in snake_immune still collect Snake points but lose no Reputation
    for them. Returns the ids of players who didn't vote."""
    snake_totals = {pid: 0 for pid in players}
    honesty_totals = {pid: 0 for pid in players}

    for voter_id, ballot in ballots.items():
        for target_id, points in ballot.items():
            if target_id not in players or target_id == voter_id:
                continue
            snake_totals[target_id] += max(0, min(MAX_VOTE_POINTS, points.get("snake", 0)))
            honesty_totals[target_id] += max(0, min(MAX_VOTE_POINTS, points.get("honesty", 0)))

    abstained = [pid for pid in players if pid not in ballots]
    for pid, player in players.items():
        s = snake_totals.get(pid, 0)
        h = honesty_totals.get(pid, 0)
        player["snake_score"] += s
        player["honesty_score"] += h
        player["reputation"] += h * HONESTY_REPUTATION_PER_POINT * honesty_multiplier
        if pid not in snake_immune:
            player["reputation"] += s * SNAKE_REPUTATION_PER_POINT * snake_multiplier
        if pid in abstained:
            player["reputation"] -= ABSTAIN_PENALTY
    return abstained
