import json
import os
import random
import uuid

DATA_PATH = os.path.join(os.path.dirname(__file__), "rumor_pool.json")
# Every match tries to include one rumor from each of these.
FEATURED_CATEGORIES = (
    "rich_kid",
    "drugs",
    "hookups",
    "blackmail",
    "pregnancy",
    "reproductive_coercion",
    "market_scandal",
    "elite_coverup",
    "death",
    "murder",
    "cult_violence",
)
# Left out of the pool when the host turns mature rumors off.
MATURE_CATEGORIES = frozenset({"sexual_assault", "reproductive_coercion", "cult_violence", "death", "murder", "health"})


def load_rumor_templates():
    with open(DATA_PATH) as f:
        return json.load(f)


def assign_rumors(player_ids, count=None, mature=True):
    """Pull a fresh, randomized set of rumors from the pool, assign real
    players as their subjects, and deal each rumor privately to one player
    (its origin) who isn't one of its subjects whenever possible."""
    templates = load_rumor_templates()
    random.shuffle(templates)

    usable = [t for t in templates if t.get("subjects_needed", 1) <= len(player_ids)
              and (mature or t.get("category") not in MATURE_CATEGORIES)]
    if count is None:
        featured = []
        for category in FEATURED_CATEGORIES:
            example = next((t for t in usable if t.get("category") == category), None)
            if example is not None:
                featured.append(example)
        count = max(6, len(player_ids) * 2, len(featured) + 2)
        chosen = (featured + [t for t in usable if t not in featured])[:count]
        random.shuffle(chosen)
    else:
        chosen = usable[:count]

    # Deal origins round-robin so everyone starts holding about the same number.
    dealer = []
    rumors = {}
    for tpl in chosen:
        rid = str(uuid.uuid4())[:8]
        needed = tpl.get("subjects_needed", 1)
        subjects = random.sample(player_ids, needed)
        if not dealer:
            dealer = random.sample(player_ids, len(player_ids))
        origin = next((pid for pid in dealer if pid not in subjects), dealer[0])
        dealer.remove(origin)
        rumors[rid] = {
            "id": rid,
            "text_template": tpl["text"],
            "subject_ids": subjects,
            "truth_status": tpl["truth_status"],  # True / Semi-True / False
            "popularity": 0,
            "origin": origin,
            "holders": [origin],
            "trail": [],
            "category": tpl.get("category", "general"),
            "active": True,
            "debunked_by": None,
        }
    return rumors


def render_rumor_text(rumor, players):
    """Fill {subject}/{subject2} placeholders with real player names."""
    names = [players[pid]["name"] for pid in rumor["subject_ids"] if pid in players]
    subjects = dict(zip(("subject", "subject2"), names))
    return rumor["text_template"].format_map(subjects)


def rumor_tier(popularity):
    if popularity >= 5:
        return "Red"
    if popularity >= 3:
        return "Yellow"
    return "Green"
