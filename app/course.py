"""Loads the curriculum from content/*.txt. The files are meant to be edited by hand."""
import re
from functools import lru_cache
from pathlib import Path

CONTENT = Path(__file__).resolve().parent.parent / "content"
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


@lru_cache
def units() -> list[dict]:
    return [
        unit
        for level in LEVELS
        for unit in parse((CONTENT / f"{level}.txt").read_text(encoding="utf-8"), level)
    ]


def unit(unit_id: str) -> dict | None:
    return next((u for u in units() if u["id"] == unit_id), None)
