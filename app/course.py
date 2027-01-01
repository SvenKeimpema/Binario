"""Loads the curriculum from content/*.txt. The files are meant to be edited by hand."""
import re
from functools import lru_cache
from pathlib import Path

CONTENT = Path(__file__).resolve().parent.parent / "content"
LANGUAGES = {"en": "English", "nl": "Dutch"}  # what the Italian is translated into
LEVELS = ("a1", "a2", "b1", "b2")
SECTIONS = ("grammar", "words", "phrases", "drills", "chat")


def _pair(line: str) -> dict:
    it, sep, en = line.partition(" = ")
    if not sep:
        raise ValueError(f"expected 'italian = english': {line!r}")
    return {"it": it.strip(), "en": en.strip()}


def _drill(line: str) -> dict:
    pair = _pair(line)
    blank = re.fullmatch(r"([^\[\]]*)\[([^\[\]]+)\]([^\[\]]*)", pair["it"])
    if not blank:
        raise ValueError(f"a drill needs exactly one [answer]: {line!r}")
    before, answer, after = blank.groups()
    return {"before": before, "answer": answer, "after": after, "en": pair["en"]}


def parse(text: str, level: str) -> list[dict]:
    units = []
    for number, block in enumerate(re.split(r"^## ", text, flags=re.M)[1:], 1):
        head, *lines = block.strip().splitlines()
        title, subtitle = (part.strip() for part in head.split("|"))
        raw = {name: [] for name in SECTIONS}
        current = None
        for line in lines:
            section = re.match(rf"({'|'.join(SECTIONS)}):\s*(.*)", line)
            if section:
                current = section[1]
                if section[2]:
                    raw[current].append(section[2])
            elif line.strip():
                raw[current].append(line.strip())
        name, goal, role = (part.strip() for part in raw["chat"][0].split("|"))
        units.append(
            {
                "id": f"{level}-{number:02}",
                "level": level,
                "title": title,
                "subtitle": subtitle,
                "grammar": {"title": raw["grammar"][0], "lines": raw["grammar"][1:]},
                "words": [_pair(line) for line in raw["words"]],
                "phrases": [_pair(line) for line in raw["phrases"]],
                "drills": [_drill(line) for line in raw["drills"]],
                "chat": {"name": name, "goal": goal, "role": role},
            }
        )
    return units


def _translations(lang: str, level: str) -> dict[str, str]:
    """Italian -> meaning from content/<lang>/*.txt. English is in the course files themselves."""
    path = CONTENT / lang / f"{level}.txt"
    if lang == "en" or not path.exists():
        return {}
    lines = path.read_text(encoding="utf-8").splitlines()
    pairs = [_pair(line) for line in lines if line.strip() and not line.startswith("## ")]
    return {pair["it"]: pair["en"] for pair in pairs}


@lru_cache
def units(lang: str = "en") -> list[dict]:
    """The course. `en` holds the meaning in `lang`; lines without a translation stay English."""
    result = []
    for level in LEVELS:
        meanings = _translations(lang, level)
        for unit in parse((CONTENT / f"{level}.txt").read_text(encoding="utf-8"), level):
            for item in unit["words"] + unit["phrases"]:
                item["en"] = meanings.get(item["it"], item["en"])
            for drill in unit["drills"]:
                line = f"{drill['before']}[{drill['answer']}]{drill['after']}"
                drill["en"] = meanings.get(line, drill["en"])
            result.append(unit)
    return result


@lru_cache
def meanings(lang: str) -> dict[str, str]:
    return {item["it"]: item["en"] for u in units(lang) for item in u["words"] + u["phrases"]}


def translated_cards(cards: list[dict], lang: str) -> dict[int, str]:
    """Card id -> meaning in `lang`, for cards that still have a course meaning in another language.
    Meanings the learner wrote or changed are left alone."""
    changes = {}
    for card in cards:
        known = {meanings(other).get(card["it"]) for other in LANGUAGES}
        new = meanings(lang).get(card["it"])
        if card["en"] in known and card["en"] != new:
            changes[card["id"]] = new
    return changes


def unit(unit_id: str) -> dict | None:
    return next((u for u in units() if u["id"] == unit_id), None)
