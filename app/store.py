"""Progress, vocabulary cards and settings in PostgreSQL (PG_1_URL) or local SQLite."""
import json
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

DEFAULT_SETTINGS = {"model": "gemma4:e4b", "voice": "if_sara", "speed": 0.9, "level": "a1"}

SQLITE_TABLES = (
    "CREATE TABLE IF NOT EXISTS progress ("
    "unit TEXT, step TEXT, score REAL, updated TEXT, PRIMARY KEY (unit, step))",
    "CREATE TABLE IF NOT EXISTS rounds ("
    "unit TEXT, step TEXT, round_key TEXT, score REAL, updated TEXT, PRIMARY KEY (unit, step, round_key))",
    "CREATE TABLE IF NOT EXISTS cards ("
    "id INTEGER PRIMARY KEY, it TEXT UNIQUE, en TEXT, unit TEXT, source TEXT, "
    "due TEXT, interval INTEGER DEFAULT 0, ease REAL DEFAULT 2.5, "
    "reps INTEGER DEFAULT 0, lapses INTEGER DEFAULT 0)",
    "CREATE TABLE IF NOT EXISTS activity ("
    "day TEXT, kind TEXT, n INTEGER, PRIMARY KEY (day, kind))",
    "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)",
)

PG_TABLES = (
    "CREATE TABLE IF NOT EXISTS progress ("
    "unit TEXT, step TEXT, score DOUBLE PRECISION, updated TEXT, PRIMARY KEY (unit, step))",
    "CREATE TABLE IF NOT EXISTS rounds ("
    "unit TEXT, step TEXT, round_key TEXT, score DOUBLE PRECISION, updated TEXT, PRIMARY KEY (unit, step, round_key))",
    "CREATE TABLE IF NOT EXISTS cards ("
    "id SERIAL PRIMARY KEY, it TEXT UNIQUE, en TEXT, unit TEXT, source TEXT, "
    "due TEXT, interval INTEGER DEFAULT 0, ease DOUBLE PRECISION DEFAULT 2.5, "
    "reps INTEGER DEFAULT 0, lapses INTEGER DEFAULT 0)",
    "CREATE TABLE IF NOT EXISTS activity ("
    "day TEXT, kind TEXT, n INTEGER, PRIMARY KEY (day, kind))",
    "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)",
)


class DuplicateCardError(Exception):
    """Raised when updating a card to an Italian phrase that already exists."""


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
    def __init__(self, path: Path, pg_url: str | None = None) -> None:
        self.pg_url = (pg_url or "").strip() or None
        self.is_pg = self.pg_url is not None
        self.path = path
        self._last_snapshot_day: str | None = None
        if not self.is_pg:
            path.parent.mkdir(parents=True, exist_ok=True)
        with self.db() as db:
            for ddl in PG_TABLES if self.is_pg else SQLITE_TABLES:
                db.execute(ddl)

    def _sql(self, query: str) -> str:
        if self.is_pg:
            return query.replace("MAX2(", "GREATEST(").replace("?", "%s")
        return query.replace("MAX2(", "max(")

    @contextmanager
    def db(self):
        if self.is_pg:
            import psycopg
            from psycopg.rows import dict_row

            connection = psycopg.connect(self.pg_url, row_factory=dict_row)
            try:
                with connection:
                    yield connection
            finally:
                connection.close()
        else:
            connection = sqlite3.connect(self.path)
            connection.row_factory = sqlite3.Row
            try:
                with connection:
                    yield connection
            finally:
                connection.close()

    def _maybe_snapshot(self) -> None:
        if self.is_pg:
            return
        today_iso = date.today().isoformat()
        if self._last_snapshot_day == today_iso:
            return
        self._last_snapshot_day = today_iso
        try:
            self.snapshot()
        except OSError:
            pass

    def snapshot(self, keep: int = 7, tag: str | None = None) -> Path | None:
        """Create an atomic SQLite backup in data/backups/ and prune old daily files."""
        if self.is_pg:
            return None
        backup_dir = self.path.parent / "backups"
        backup_dir.mkdir(parents=True, exist_ok=True)
        stamp = date.today().isoformat()
        suffix = f"-{tag}" if tag else ""
        target = backup_dir / f"{self.path.stem}-{stamp}{suffix}.db"
        if tag or not target.exists():
            src = sqlite3.connect(self.path)
            dst = sqlite3.connect(target)
            try:
                src.backup(dst)
            finally:
                dst.close()
                src.close()
        if not tag:
            dailies = sorted(backup_dir.glob(f"{self.path.stem}-????-??-??.db"))
            for old in dailies[:-keep]:
                old.unlink(missing_ok=True)
        return target

    def settings(self) -> dict:
        with self.db() as db:
            rows = db.execute(self._sql("SELECT key, value FROM settings")).fetchall()
            saved = {r["key"]: json.loads(r["value"]) for r in rows}
        return DEFAULT_SETTINGS | saved

    def save_settings(self, values: dict) -> None:
        sql = self._sql(
            "INSERT INTO settings (key, value) VALUES (?, ?) "
            "ON CONFLICT (key) DO UPDATE SET value = excluded.value"
        )
        with self.db() as db:
            for k, v in values.items():
                db.execute(sql, (k, json.dumps(v)))

    def log(self, kind: str, n: int = 1) -> None:
        sql = self._sql(
            "INSERT INTO activity (day, kind, n) VALUES (?, ?, ?) "
            "ON CONFLICT (day, kind) DO UPDATE SET n = activity.n + excluded.n"
        )
        with self.db() as db:
            db.execute(sql, (date.today().isoformat(), kind, n))

    def save_progress(self, unit: str, step: str, score: float) -> None:
        self._maybe_snapshot()
        sql = self._sql(
            "INSERT INTO progress (unit, step, score, updated) VALUES (?, ?, ?, ?) "
            "ON CONFLICT (unit, step) DO UPDATE "
            "SET score = MAX2(progress.score, excluded.score), updated = excluded.updated"
        )
        with self.db() as db:
            db.execute(sql, (unit, step, score, date.today().isoformat()))
        self.log("steps")

    def progress(self) -> dict:
        result: dict = {}
        with self.db() as db:
            for row in db.execute(self._sql("SELECT unit, step, score FROM progress")).fetchall():
                result.setdefault(row["unit"], {})[row["step"]] = row["score"]
        return result

    def save_round(self, unit: str, step: str, round_key: str, score: float) -> None:
        self._maybe_snapshot()
        sql = self._sql(
            "INSERT INTO rounds (unit, step, round_key, score, updated) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT (unit, step, round_key) DO UPDATE "
            "SET score = MAX2(rounds.score, excluded.score), updated = excluded.updated"
        )
        with self.db() as db:
            db.execute(sql, (unit, step, round_key, score, date.today().isoformat()))
        self.log("rounds")

    def rounds(self) -> dict:
        result: dict = {}
        with self.db() as db:
            for row in db.execute(self._sql("SELECT unit, step, round_key, score FROM rounds")).fetchall():
                result.setdefault(row["unit"], {}).setdefault(row["step"], {})[row["round_key"]] = row["score"]
        return result

    def add_cards(self, words: list[dict], unit: str | None, source: str) -> int:
        self._maybe_snapshot()
        sql = self._sql(
            "INSERT INTO cards (it, en, unit, source, due) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT (it) DO NOTHING"
        )
        today_iso = date.today().isoformat()
        added = 0
        with self.db() as db:
            for w in words:
                cur = db.execute(sql, (w["it"], w["en"], unit, source, today_iso))
                if cur.rowcount and cur.rowcount > 0:
                    added += cur.rowcount
        return added

    def cards(self) -> list[dict]:
        with self.db() as db:
            return [dict(r) for r in db.execute(self._sql("SELECT * FROM cards ORDER BY due, id")).fetchall()]

    def delete_card(self, card_id: int) -> None:
        with self.db() as db:
            db.execute(self._sql("DELETE FROM cards WHERE id = ?"), (card_id,))

    def update_card(self, card_id: int, it: str, en: str) -> dict | None:
        try:
            with self.db() as db:
                existing = db.execute(self._sql("SELECT * FROM cards WHERE id = ?"), (card_id,)).fetchone()
                if existing is None:
                    return None
                db.execute(self._sql("UPDATE cards SET it = ?, en = ? WHERE id = ?"), (it, en, card_id))
                updated = db.execute(self._sql("SELECT * FROM cards WHERE id = ?"), (card_id,)).fetchone()
                return dict(updated)
        except sqlite3.IntegrityError as error:
            raise DuplicateCardError("Duplicate card") from error
        except Exception as error:
            if error.__class__.__name__ == "UniqueViolation":
                raise DuplicateCardError("Duplicate card") from error
            raise

    def review(self, card_id: int, grade: int) -> dict | None:
        self._maybe_snapshot()
        with self.db() as db:
            card = db.execute(self._sql("SELECT * FROM cards WHERE id = ?"), (card_id,)).fetchone()
            if card is None:
                return None
            interval, ease, reps = schedule(card["interval"], card["ease"], card["reps"], grade)
            due = (date.today() + timedelta(days=interval)).isoformat()
            db.execute(
                self._sql(
                    "UPDATE cards SET interval=?, ease=?, reps=?, due=?, lapses=lapses+? WHERE id=?"
                ),
                (interval, ease, reps, due, int(grade == 0), card_id),
            )
        self.log("reviews")
        return {"interval": interval, "due": due}

    def activity(self) -> list[dict]:
        since = (date.today() - timedelta(days=27)).isoformat()
        with self.db() as db:
            rows = db.execute(
                self._sql("SELECT day, kind, n FROM activity WHERE day >= ? ORDER BY day"), (since,)
            ).fetchall()
            return [dict(r) for r in rows]

    def export_backup(self) -> dict:
        """Export all learner data as a portable JSON-serializable snapshot."""
        with self.db() as db:
            progress = [dict(r) for r in db.execute(self._sql("SELECT unit, step, score, updated FROM progress")).fetchall()]
            rounds = [dict(r) for r in db.execute(self._sql("SELECT unit, step, round_key, score, updated FROM rounds")).fetchall()]
            cards = [
                dict(r)
                for r in db.execute(
                    self._sql(
                        "SELECT it, en, unit, source, due, interval, ease, reps, lapses FROM cards ORDER BY id"
                    )
                ).fetchall()
            ]
            activity = [dict(r) for r in db.execute(self._sql("SELECT day, kind, n FROM activity ORDER BY day")).fetchall()]
        return {
            "app": "binario",
            "version": 1,
            "exported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "progress": progress,
            "rounds": rounds,
            "cards": cards,
            "activity": activity,
            "settings": self.settings(),
        }

    def restore_backup(self, data: dict, mode: str = "merge") -> dict:
        """Restore a backup snapshot, either merging with or replacing current progress."""
        if mode not in {"merge", "replace"}:
            raise ValueError("mode must be 'merge' or 'replace'")
        today_iso = date.today().isoformat()
        self.snapshot(tag="pre-restore")

        progress_rows = data.get("progress") or []
        round_rows = data.get("rounds") or []
        card_rows = data.get("cards") or []
        activity_rows = data.get("activity") or []
        settings_map = data.get("settings") or {}

        progress_sql = self._sql(
            "INSERT INTO progress (unit, step, score, updated) VALUES (?, ?, ?, ?) "
            "ON CONFLICT (unit, step) DO UPDATE SET "
            "score = MAX2(progress.score, excluded.score), updated = MAX2(progress.updated, excluded.updated)"
        )
        round_sql = self._sql(
            "INSERT INTO rounds (unit, step, round_key, score, updated) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT (unit, step, round_key) DO UPDATE SET "
            "score = MAX2(rounds.score, excluded.score), updated = MAX2(rounds.updated, excluded.updated)"
        )
        card_sql = self._sql(
            "INSERT INTO cards (it, en, unit, source, due, interval, ease, reps, lapses) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT (it) DO UPDATE SET "
            "en = excluded.en, "
            "unit = COALESCE(cards.unit, excluded.unit), "
            "interval = MAX2(cards.interval, excluded.interval), "
            "ease = CASE WHEN excluded.reps > cards.reps THEN excluded.ease ELSE cards.ease END, "
            "reps = MAX2(cards.reps, excluded.reps), "
            "lapses = MAX2(cards.lapses, excluded.lapses), "
            "due = CASE WHEN excluded.interval >= cards.interval THEN excluded.due ELSE cards.due END"
        )
        activity_sql = self._sql(
            "INSERT INTO activity (day, kind, n) VALUES (?, ?, ?) "
            "ON CONFLICT (day, kind) DO UPDATE SET n = MAX2(activity.n, excluded.n)"
        )
        setting_sql = self._sql(
            "INSERT INTO settings (key, value) VALUES (?, ?) "
            "ON CONFLICT (key) DO UPDATE SET value = excluded.value"
        )

        with self.db() as db:
            if mode == "replace":
                db.execute("DELETE FROM progress")
                db.execute("DELETE FROM rounds")
                db.execute("DELETE FROM cards")
                db.execute("DELETE FROM activity")

            for p in progress_rows:
                db.execute(progress_sql, (p["unit"], p["step"], float(p["score"]), p.get("updated") or today_iso))

            for r in round_rows:
                db.execute(
                    round_sql,
                    (r["unit"], r["step"], r["round_key"], float(r["score"]), r.get("updated") or today_iso),
                )

            for c in card_rows:
                db.execute(
                    card_sql,
                    (
                        c["it"],
                        c["en"],
                        c.get("unit"),
                        c.get("source") or "course",
                        c.get("due") or today_iso,
                        int(c.get("interval") or 0),
                        float(c.get("ease") or 2.5),
                        int(c.get("reps") or 0),
                        int(c.get("lapses") or 0),
                    ),
                )

            for a in activity_rows:
                db.execute(activity_sql, (a["day"], a["kind"], int(a["n"])))

            if isinstance(settings_map, dict):
                for k, v in settings_map.items():
                    if k in DEFAULT_SETTINGS:
                        db.execute(setting_sql, (k, json.dumps(v)))

        return {
            "progress": len(progress_rows),
            "rounds": len(round_rows),
            "cards": len(card_rows),
            "activity": len(activity_rows),
        }
