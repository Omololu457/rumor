import json
from pathlib import Path

ROSTER_PATH = Path(__file__).with_name("personas.json")
PORTRAIT_DIR = Path(__file__).with_name("static") / "personas"
with ROSTER_PATH.open(encoding="utf-8") as roster_file:
    PERSONAS = {persona["id"]: persona for persona in json.load(roster_file)}

# One passive ability per role. Roles stay private, so nobody else knows
# which rule bends for you.
ROLE_ABILITIES = {
    "Investigator": "Your investigations are 15% more likely to succeed.",
    "Rumor Source": "Spreading a rumor earns you 3 Influence instead of 2.",
    "Saboteur": "When a rumor you pass changes tier, its subjects lose 1 extra Reputation.",
    "Secret Couple": "The first time a rumor would cost you Reputation, you shrug it off.",
    "Opportunist": "Exposing a false rumor earns you 2 extra Reputation.",
    "Social Climber": "Snake points never cost you Reputation.",
}


def portrait_url(persona):
    """The character's own face, if static/personas/<id>.jpg exists."""
    if persona and (PORTRAIT_DIR / f"{persona['id']}.jpg").is_file():
        return f"/static/personas/{persona['id']}.jpg"
    return None


def public_card(persona):
    card = {field: persona[field] for field in (
        "id", "name", "gender", "major", "dorm", "year", "age",
    )}
    card["portrait"] = portrait_url(persona)
    return card


def private_card(persona):
    return {
        **public_card(persona),
        "role": persona["role"],
        "ability": ROLE_ABILITIES.get(persona["role"]),
        "bio": persona["bio"],
        "motive": persona["motive"],
        "relationship": persona.get("relationship"),
    }
