"""Progress, vocabulary cards and settings in one SQLite file."""
import json
import sqlite3
from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path

DEFAULT_SETTINGS = {"model": "gemma4:e4b", "voice": "if_sara", "speed": 0.9, "level": "a1"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS progress (
  unit TEXT, step TEXT, score REAL, updated TEXT, PRIMARY KEY (unit, step));
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY, it TEXT UNIQUE, en TEXT, unit TEXT, source TEXT,
  due TEXT, interval INTEGER DEFAULT 0, ease REAL DEFAULT 2.5,
  reps INTEGER DEFAULT 0, lapses INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS activity (
  day TEXT, kind TEXT, n INTEGER, PRIMARY KEY (day, kind));
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
"""


def schedule(interval: int, ease: float, reps: int, grade: int) -> tuple[int, float, int]:
    """SM-2 spaced repetition. Grade: 0 forgot, 1 hard, 2 good, 3 easy."""
    if grade == 0:
        return 0, max(1.3, ease - 0.2), 0
    ease = max(1.3, ease + {1: -0.15, 2: 0.0, 3: 0.15}[grade])
    if reps == 0:
        days = 3 if grade == 3 else 1
    elif reps == 1:
        days = {1: 2, 2: 4, 3: 7}[grade]
    else:
        factor = {1: 1.2, 2: ease, 3: ease * 1.3}[grade]
        days = max(interval + 1, round(interval * factor))
    return min(days, 365), ease, reps + 1


class Store:
    def __init__(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        with self.db() as db:
            db.executescript(SCHEMA)

    @contextmanager
    def db(self):
        connection = sqlite3.connect(self.path)
        connection.row_factory = sqlite3.Row
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def settings(self) -> dict:
        with self.db() as db:
            saved = {r["key"]: json.loads(r["value"]) for r in db.execute("SELECT * FROM settings")}
        return DEFAULT_SETTINGS | saved

    def save_settings(self, values: dict) -> None:
        with self.db() as db:
            db.executemany(
                "INSERT OR REPLACE INTO settings VALUES (?, ?)",
                [(k, json.dumps(v)) for k, v in values.items()],
            )

    def log(self, kind: str, n: int = 1) -> None:
        with self.db() as db:
            db.execute(
                "INSERT INTO activity VALUES (?, ?, ?) "
                "ON CONFLICT (day, kind) DO UPDATE SET n = n + excluded.n",
                (date.today().isoformat(), kind, n),
            )

    def save_progress(self, unit: str, step: str, score: float) -> None:
        with self.db() as db:
            db.execute(
                "INSERT INTO progress VALUES (?, ?, ?, ?) ON CONFLICT (unit, step) DO UPDATE "
                "SET score = max(score, excluded.score), updated = excluded.updated",
                (unit, step, score, date.today().isoformat()),
            )
        self.log("steps")

    def progress(self) -> dict:
        result: dict = {}
        with self.db() as db:
            for row in db.execute("SELECT unit, step, score FROM progress"):
                result.setdefault(row["unit"], {})[row["step"]] = row["score"]
        return result

    def add_cards(self, words: list[dict], unit: str | None, source: str) -> int:
        with self.db() as db:
            before = db.total_changes
            db.executemany(
                "INSERT OR IGNORE INTO cards (it, en, unit, source, due) VALUES (?, ?, ?, ?, ?)",
                [(w["it"], w["en"], unit, source, date.today().isoformat()) for w in words],
            )
            return db.total_changes - before

    def cards(self) -> list[dict]:
        with self.db() as db:
            return [dict(r) for r in db.execute("SELECT * FROM cards ORDER BY due, id")]

    def delete_card(self, card_id: int) -> None:
        with self.db() as db:
            db.execute("DELETE FROM cards WHERE id = ?", (card_id,))

    def update_card(self, card_id: int, it: str, en: str) -> dict | None:
        with self.db() as db:
            existing = db.execute("SELECT * FROM cards WHERE id = ?", (card_id,)).fetchone()
            if existing is None:
                return None
            db.execute("UPDATE cards SET it = ?, en = ? WHERE id = ?", (it, en, card_id))
            updated = db.execute("SELECT * FROM cards WHERE id = ?", (card_id,)).fetchone()
            return dict(updated)

    def review(self, card_id: int, grade: int) -> dict | None:
        with self.db() as db:
            card = db.execute("SELECT * FROM cards WHERE id = ?", (card_id,)).fetchone()
            if card is None:
                return None
            interval, ease, reps = schedule(card["interval"], card["ease"], card["reps"], grade)
            due = (date.today() + timedelta(days=interval)).isoformat()
            db.execute(
                "UPDATE cards SET interval=?, ease=?, reps=?, due=?, lapses=lapses+? WHERE id=?",
                (interval, ease, reps, due, int(grade == 0), card_id),
            )
        self.log("reviews")
        return {"interval": interval, "due": due}

    def activity(self) -> list[dict]:
        since = (date.today() - timedelta(days=27)).isoformat()
        with self.db() as db:
            rows = db.execute("SELECT * FROM activity WHERE day >= ? ORDER BY day", (since,))
            return [dict(r) for r in rows]
