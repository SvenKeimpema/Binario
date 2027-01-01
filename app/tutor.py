"""The AI conversation partner, running on a local Ollama model."""
import json
import os
import re
from collections.abc import AsyncIterator

import httpx

from .course import LANGUAGES

OLLAMA = os.environ.get("ITALIAN_OLLAMA_URL", "http://127.0.0.1:11434")

LEVEL_RULES = {
    "a1": "Livello A1: usa solo il presente e parole molto comuni. Massimo 2 frasi, ognuna sotto le 8 parole.",
    "a2": "Livello A2: usa presente, passato prossimo, imperfetto e futuro, con parole comuni. Massimo 2 frasi brevi.",
    "b1": "Livello B1: usa un italiano quotidiano, con condizionale e congiuntivo presente quando serve. Massimo 3 frasi.",
    "b2": "Livello B2: parla in modo naturale e ricco, con tutti i tempi e qualche espressione idiomatica. Massimo 4 frasi.",
}

FEEDBACK_SCHEMA = {
    "type": "object",
    "properties": {
        "corrected": {"type": "string"},
        "has_errors": {"type": "boolean"},
        "notes": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "wrong": {"type": "string"},
                    "right": {"type": "string"},
                    "why": {"type": "string"},
                },
                "required": ["wrong", "right", "why"],
            },
        },
    },
    "required": ["corrected", "has_errors", "notes"],
}


def _object(**properties: dict) -> dict:
    return {"type": "object", "properties": properties, "required": list(properties)}


def _pair_schema(lang: str) -> dict:
    """The model gets the real language code as the key, so it isn't tempted to write English."""
    return _object(**{"it": {"type": "string"}, lang: {"type": "string"}})


def _pair(item: dict, lang: str) -> dict:
    """Everywhere else in the app the meaning is called `en`, whatever its language."""
    return {"it": item["it"].strip(), "en": item[lang].strip()}


class TutorError(Exception):
    """Something the learner can act on, such as Ollama not running."""


def _body(model: str, messages: list[dict], temperature: float, limit: int) -> dict:
    return {
        "model": model,
        "messages": messages,
        "think": False,
        "keep_alive": "30m",
        # The same context size everywhere, because a change makes Ollama reload the model.
        "options": {"temperature": temperature, "num_ctx": 8192, "num_predict": limit},
    }


def _explain(status: int, detail: str, model: str) -> TutorError:
    if status == 404:
        return TutorError(f"The model {model} is not installed. Run: ollama pull {model}")
    return TutorError(f"Ollama returned an error: {detail[:200]}")


OFFLINE = "Ollama isn't running. Start the Ollama app, then try again."


async def models() -> list[str] | None:
    try:
        async with httpx.AsyncClient(timeout=3) as client:
            data = (await client.get(f"{OLLAMA}/api/tags")).json()
        return sorted(m["name"] for m in data["models"])
    except (httpx.HTTPError, ValueError, KeyError):
        return None


async def _json(model: str, system: str, prompt: str, schema: dict, temperature=0.2) -> dict:
    messages = [{"role": "system", "content": system}, {"role": "user", "content": prompt}]
    body = _body(model, messages, temperature, 900) | {"stream": False, "format": schema}
    try:
        async with httpx.AsyncClient(timeout=180) as client:
            response = await client.post(f"{OLLAMA}/api/chat", json=body)
    except httpx.HTTPError as error:
        raise TutorError(OFFLINE) from error
    if response.status_code != 200:
        raise _explain(response.status_code, response.text, model)
    try:
        return json.loads(response.json()["message"]["content"])
    except ValueError as error:
        raise TutorError("The AI gave an incomplete answer. Try again.") from error


def chat_messages(role: str, level: str, history: list[dict]) -> list[dict]:
    system = (
        f"{role}\n\nThis is a spoken role-play for someone learning Italian. Stay in character. "
        "Always answer in Italian, even when the learner uses English. If the learner asks how to "
        "say something or did not understand, help them in simpler Italian and continue.\n"
        f"{LEVEL_RULES[level]}\n"
        "Fai al massimo una domanda alla volta. Non correggere gli errori: lo fa un'altra persona. "
        "Il messaggio dell'utente è trascritto dalla voce e può contenere errori di ascolto. "
        "Scrivi solo le parole da pronunciare: niente emoji, elenchi, markdown o azioni tra parentesi."
    )
    opening = {"role": "user", "content": "(Inizia tu la conversazione con un saluto e una domanda.)"}
    return [{"role": "system", "content": system}, opening, *history[-24:]]


async def chat(model: str, messages: list[dict]) -> AsyncIterator[str]:
    body = _body(model, messages, 0.7, 300) | {"stream": True}
    try:
        async with (
            httpx.AsyncClient(timeout=180) as client,
            client.stream("POST", f"{OLLAMA}/api/chat", json=body) as response,
        ):
            if response.status_code != 200:
                raise _explain(response.status_code, (await response.aread()).decode(), model)
            async for line in response.aiter_lines():
                if line and (text := json.loads(line).get("message", {}).get("content")):
                    yield text
    except httpx.HTTPError as error:
        raise TutorError(OFFLINE) from error


# Classic mistakes that the small local model tends to miss: (pattern, replacement, explanation).
RULES = [
    (
        r"\b(?:il|la) ((?:mi|tu|su)[oa]|(?:nostr|vostr)[oa]) "
        r"(madre|padre|fratello|sorella|figlio|figlia|marito|moglie|nonno|nonna|zio|zia|cugino|cugina)"
        r"\b(?! (?:maggiore|minore|più|preferit[oa]))",
        r"\1 \2",
        {
            "en": "Leave out the article before a possessive with one close relative.",
            "nl": "Laat het lidwoord weg voor een bezittelijk voornaamwoord bij één naast familielid.",
        },
    ),
    (
        r"\bin (Roma|Milano|Napoli|Torino|Firenze|Venezia|Bologna|Palermo|Genova|Verona|Siena|Pisa|Bari)\b",
        r"a \1",
        {
            "en": "Use 'a' with cities and 'in' with countries.",
            "nl": "Gebruik 'a' bij steden en 'in' bij landen.",
        },
    ),
]


def tidy_feedback(result: dict, lang: str = "en") -> dict:
    """Drops notes that change nothing or only capital letters/punctuation, and applies RULES."""

    def plain(text: str) -> str:
        return re.sub(r"\s+", " ", re.sub(r"[.,!?;:«»\"()—–\-…]+", " ", text)).strip().casefold()

    notes = [n for n in result["notes"] if plain(n["wrong"]) != plain(n["right"])]
    if not result["has_errors"]:
        notes = []
    corrected = result["corrected"]
    for pattern, replacement, why in RULES:
        for match in re.finditer(pattern, corrected, re.I):
            notes.append({"wrong": match[0], "right": match.expand(replacement), "why": why[lang]})
        corrected = re.sub(pattern, replacement, corrected, flags=re.I)
    return {"corrected": corrected, "has_errors": bool(notes), "notes": notes}


async def feedback(model: str, text: str, question: str, lang: str = "en") -> dict:
    result = await _json(
        model,
        "You are a careful Italian teacher checking one spoken sentence from a learner. Find real "
        "errors in grammar, agreement, articles, prepositions, verb forms and word choice. The "
        "sentence is a speech transcript, so ignore punctuation, capital letters and filler words. "
        "Leave correct sentences exactly as they are, and never suggest changes of style. Short "
        f"answers and fragments are fine. If the learner used {LANGUAGES[lang]} words, give the Italian. "
        "Check these typical mistakes in particular: essere or avere as auxiliary, participle "
        "agreement, subjunctive after opinions, and 'se' followed by a conditional. "
        f"Explain each error in one short {LANGUAGES[lang]} sentence.",
        f"The learner was answering: {question or '(nothing)'}\nThe learner said: {text}\n\n"
        f"Write every 'why' in {LANGUAGES[lang]}, not in Italian.",
        FEEDBACK_SCHEMA,
    )
    return tidy_feedback(result, lang)


async def lookup(model: str, word: str, sentence: str, lang: str = "en") -> dict:
    result = await _json(
        model,
        f"You are an Italian-{LANGUAGES[lang]} dictionary. Give the dictionary form of the word as used in the "
        "sentence: infinitive for verbs, singular with definite article for nouns, masculine "
        f"singular for adjectives. '{lang}' is a short {LANGUAGES[lang]} translation of one to four words.",
        f"Word: {word}\nSentence: {sentence}",
        _pair_schema(lang),
    )
    return _pair(result, lang)


async def translate(model: str, text: str, lang: str = "en") -> str:
    system = f"Translate the Italian into natural {LANGUAGES[lang]}."
    return (await _json(model, system, text, _object(**{lang: {"type": "string"}})))[lang]


async def more_words(
    model: str, unit: dict, known: list[str], taught: set[str], lang: str = "en"
) -> list[dict]:
    """`known` is shown to the model, `taught` (every word in the course) is only filtered out."""
    result = await _json(
        model,
        f"You write vocabulary lists for Italian learners at CEFR level {unit['level'].upper()}. "
        "Give 20 useful, common Italian words that suit the topic and level. Nouns in the singular "
        f"with their definite article, verbs in the infinitive. '{lang}' is a short {LANGUAGES[lang]} translation. "
        "Do not repeat any word from the known list.",
        f"Topic: {unit['subtitle']}\nKnown: {', '.join(known)}",
        _object(words={"type": "array", "items": _pair_schema(lang)}),
        temperature=0.6,
    )
    seen = {w.lower() for w in known} | taught
    fresh = []
    for word in result["words"]:
        pair = _pair(word, lang)
        it = pair["it"]
        if it and pair["en"] and len(it) < 60 and it.lower() not in seen:
            seen.add(it.lower())
            fresh.append(pair)
    return fresh[:10]


async def reply_hints(
    model: str, level: str, goal: str, history: list[dict], lang: str = "en"
) -> list[dict]:
    """Suggests 3 short, level-appropriate Italian replies the learner could say next."""
    recent = "\n".join(
        f"{'Partner' if m['role'] == 'assistant' else 'Learner'}: {m['content']}"
        for m in history[-6:]
    )
    prompt = (
        f"Goal: {goal or 'Natural conversation'}\n"
        f"Recent conversation:\n{recent or '(Conversation just started)'}"
    )
    result = await _json(
        model,
        f"You are helping an Italian learner at CEFR level {level.upper()} reply in a spoken "
        "conversation. Give 3 distinct, natural, short Italian sentences the learner could say "
        "next to answer the partner's last message. Keep them strictly at or slightly below "
        f"level {level.upper()}. For each, provide 'it' (Italian sentence) and '{lang}' (short {LANGUAGES[lang]} "
        "translation).",
        prompt,
        _object(hints={"type": "array", "items": _pair_schema(lang)}),
        temperature=0.6,
    )
    hints = [_pair(item, lang) for item in result["hints"]]
    return [hint for hint in hints if hint["it"] and hint["en"]][:3]
