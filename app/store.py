"""Progress, vocabulary cards, settings and user accounts in PostgreSQL (PG_1_URL) or local SQLite."""
import base64
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

DEFAULT_SETTINGS = {"model": "gemma4:e4b", "voice": "if_sara", "speed": 0.9, "level": "a1", "lang": "en"}

USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,31}$")
SESSION_DAYS = 30
SCRYPT_N = 16384
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_DKLEN = 32

SQLITE_TABLES = (
    "CREATE TABLE IF NOT EXISTS users ("
    "id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, "
    "display_name TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS sessions ("
    "token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, "
    "created_at TEXT NOT NULL, expires_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS progress ("
    "user_id INTEGER NOT NULL, unit TEXT, step TEXT, score REAL, updated TEXT, "
    "PRIMARY KEY (user_id, unit, step))",
    "CREATE TABLE IF NOT EXISTS rounds ("
    "user_id INTEGER NOT NULL, unit TEXT, step TEXT, round_key TEXT, score REAL, updated TEXT, "
    "PRIMARY KEY (user_id, unit, step, round_key))",
    "CREATE TABLE IF NOT EXISTS cards ("
    "id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, it TEXT, en TEXT, unit TEXT, source TEXT, "
    "due TEXT, interval INTEGER DEFAULT 0, ease REAL DEFAULT 2.5, "
    "reps INTEGER DEFAULT 0, lapses INTEGER DEFAULT 0, UNIQUE (user_id, it))",
    "CREATE TABLE IF NOT EXISTS activity ("
    "user_id INTEGER NOT NULL, day TEXT, kind TEXT, n INTEGER, PRIMARY KEY (user_id, day, kind))",
    "CREATE TABLE IF NOT EXISTS settings ("
    "user_id INTEGER NOT NULL, key TEXT, value TEXT, PRIMARY KEY (user_id, key))",
)

PG_TABLES = (
    "CREATE TABLE IF NOT EXISTS users ("
    "id SERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, "
    "display_name TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS sessions ("
    "token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, "
    "created_at TEXT NOT NULL, expires_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS progress ("
    "user_id INTEGER NOT NULL, unit TEXT, step TEXT, score DOUBLE PRECISION, updated TEXT, "
    "PRIMARY KEY (user_id, unit, step))",
    "CREATE TABLE IF NOT EXISTS rounds ("
    "user_id INTEGER NOT NULL, unit TEXT, step TEXT, round_key TEXT, score DOUBLE PRECISION, updated TEXT, "
    "PRIMARY KEY (user_id, unit, step, round_key))",
    "CREATE TABLE IF NOT EXISTS cards ("
    "id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, it TEXT, en TEXT, unit TEXT, source TEXT, "
    "due TEXT, interval INTEGER DEFAULT 0, ease DOUBLE PRECISION DEFAULT 2.5, "
    "reps INTEGER DEFAULT 0, lapses INTEGER DEFAULT 0, UNIQUE (user_id, it))",
    "CREATE TABLE IF NOT EXISTS activity ("
    "user_id INTEGER NOT NULL, day TEXT, kind TEXT, n INTEGER, PRIMARY KEY (user_id, day, kind))",
    "CREATE TABLE IF NOT EXISTS settings ("
    "user_id INTEGER NOT NULL, key TEXT, value TEXT, PRIMARY KEY (user_id, key))",
)


class DuplicateCardError(Exception):
    """Raised when updating a card to an Italian phrase that already exists."""


class DuplicateUserError(Exception):
    """Raised when creating an account with a username that is already taken."""


class InvalidUsernameError(ValueError):
    """Raised when a username does not match the allowed format."""


def normalize_username(raw: str) -> str:
    username = raw.strip().lower()
    if not USERNAME_RE.match(username):
        raise InvalidUsernameError(
            "Username must be 2–32 characters and use letters, numbers, dots, hyphens or underscores."
        )
    return username


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_DKLEN,
    )
    salt_b64 = base64.b64encode(salt).decode("ascii")
    dk_b64 = base64.b64encode(dk).decode("ascii")
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${salt_b64}${dk_b64}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, n_s, r_s, p_s, salt_b64, dk_b64 = stored_hash.split("$")
        if scheme != "scrypt":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(dk_b64)
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=int(n_s),
            r=int(r_s),
            p=int(p_s),
            dklen=len(expected),
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _iso_utc(dt: datetime) -> str:
    return dt.isoformat(timespec="seconds")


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


def _public_user(row) -> dict:
    return {
        "id": row["id"],
        "username": row["username"],
        "display_name": row["display_name"],
        "created_at": row["created_at"],
    }


class Store:
    def __init__(self, path: Path, pg_url: str | None = None) -> None:
        self.pg_url = (pg_url or "").strip() or None
        self.is_pg = self.pg_url is not None
        self.path = path
        self._last_snapshot_day: str | None = None
        if not self.is_pg:
            path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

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

    def _table_columns(self, db, table: str) -> set[str]:
        if self.is_pg:
            rows = db.execute(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema = 'public' AND table_name = %s",
                (table,),
            ).fetchall()
            return {r["column_name"] for r in rows}
        rows = db.execute(f"PRAGMA table_info({table})").fetchall()
        return {r["name"] for r in rows}

    def _init_schema(self) -> None:
        ddls = PG_TABLES if self.is_pg else SQLITE_TABLES
        needs_migration = False
        with self.db() as db:
            progress_cols = self._table_columns(db, "progress")
            if progress_cols and "user_id" not in progress_cols:
                needs_migration = True

        if needs_migration:
            self.snapshot(tag="pre-multiuser")
            with self.db() as db:
                for table in ("progress", "rounds", "cards", "activity", "settings"):
                    cols = self._table_columns(db, table)
                    if cols and "user_id" not in cols:
                        db.execute(f"ALTER TABLE {table} RENAME TO _legacy_{table}")

                for ddl in ddls:
                    db.execute(ddl)

                if self._table_columns(db, "_legacy_progress"):
                    db.execute(
                        "INSERT INTO progress (user_id, unit, step, score, updated) "
                        "SELECT 0, unit, step, score, updated FROM _legacy_progress"
                    )
                    db.execute("DROP TABLE _legacy_progress")
                if self._table_columns(db, "_legacy_rounds"):
                    db.execute(
                        "INSERT INTO rounds (user_id, unit, step, round_key, score, updated) "
                        "SELECT 0, unit, step, round_key, score, updated FROM _legacy_rounds"
                    )
                    db.execute("DROP TABLE _legacy_rounds")
                if self._table_columns(db, "_legacy_cards"):
                    db.execute(
                        "INSERT INTO cards (id, user_id, it, en, unit, source, due, interval, ease, reps, lapses) "
                        "SELECT id, 0, it, en, unit, source, due, interval, ease, reps, lapses FROM _legacy_cards"
                    )
                    db.execute("DROP TABLE _legacy_cards")
                    if self.is_pg:
                        db.execute(
                            "SELECT setval(pg_get_serial_sequence('cards', 'id'), "
                            "COALESCE((SELECT MAX(id) FROM cards), 1), true)"
                        )
                if self._table_columns(db, "_legacy_activity"):
                    db.execute(
                        "INSERT INTO activity (user_id, day, kind, n) "
                        "SELECT 0, day, kind, n FROM _legacy_activity"
                    )
                    db.execute("DROP TABLE _legacy_activity")
                if self._table_columns(db, "_legacy_settings"):
                    db.execute(
                        "INSERT INTO settings (user_id, key, value) "
                        "SELECT 0, key, value FROM _legacy_settings"
                    )
                    db.execute("DROP TABLE _legacy_settings")
        else:
            with self.db() as db:
                for ddl in ddls:
                    db.execute(ddl)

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

    # --- Users & Sessions ---

    def has_users(self) -> bool:
        with self.db() as db:
            row = db.execute(self._sql("SELECT 1 AS ok FROM users LIMIT 1")).fetchone()
            return row is not None

    def has_legacy_data(self) -> bool:
        """True if unclaimed single-user rows (user_id = 0) exist waiting for the first user."""
        with self.db() as db:
            for table in ("progress", "rounds", "cards", "activity", "settings"):
                row = db.execute(
                    self._sql(f"SELECT 1 AS ok FROM {table} WHERE user_id = 0 LIMIT 1")
                ).fetchone()
                if row is not None:
                    return True
        return False

    def create_user(self, username: str, password: str, display_name: str | None = None) -> dict:
        clean_username = normalize_username(username)
        clean_display = (display_name or "").strip() or username.strip()
        pw_hash = hash_password(password)
        created_at = _iso_utc(_utc_now())
        try:
            with self.db() as db:
                if self.is_pg:
                    row = db.execute(
                        "INSERT INTO users (username, display_name, password_hash, created_at) "
                        "VALUES (%s, %s, %s, %s) RETURNING id, username, display_name, created_at",
                        (clean_username, clean_display, pw_hash, created_at),
                    ).fetchone()
                else:
                    cur = db.execute(
                        "INSERT INTO users (username, display_name, password_hash, created_at) "
                        "VALUES (?, ?, ?, ?)",
                        (clean_username, clean_display, pw_hash, created_at),
                    )
                    row = db.execute(
                        "SELECT id, username, display_name, created_at FROM users WHERE id = ?",
                        (cur.lastrowid,),
                    ).fetchone()
                user = _public_user(row)
                # Claim any legacy single-user rows for the first account created.
                for table in ("progress", "rounds", "cards", "activity", "settings"):
                    db.execute(
                        self._sql(f"UPDATE {table} SET user_id = ? WHERE user_id = 0"),
                        (user["id"],),
                    )
                return user
        except sqlite3.IntegrityError as error:
            raise DuplicateUserError("That username is already taken.") from error
        except Exception as error:
            if error.__class__.__name__ == "UniqueViolation":
                raise DuplicateUserError("That username is already taken.") from error
            raise

    def authenticate(self, username: str, password: str) -> dict | None:
        clean = username.strip().lower()
        if not clean:
            return None
        with self.db() as db:
            row = db.execute(
                self._sql(
                    "SELECT id, username, display_name, password_hash, created_at "
                    "FROM users WHERE username = ?"
                ),
                (clean,),
            ).fetchone()
        if row is None or not verify_password(password, row["password_hash"]):
            return None
        return _public_user(row)

    def get_user(self, user_id: int) -> dict | None:
        with self.db() as db:
            row = db.execute(
                self._sql("SELECT id, username, display_name, created_at FROM users WHERE id = ?"),
                (user_id,),
            ).fetchone()
        return _public_user(row) if row else None

    def update_password(self, user_id: int, current_password: str, new_password: str) -> bool:
        with self.db() as db:
            row = db.execute(
                self._sql("SELECT password_hash FROM users WHERE id = ?"),
                (user_id,),
            ).fetchone()
            if row is None or not verify_password(current_password, row["password_hash"]):
                return False
            db.execute(
                self._sql("UPDATE users SET password_hash = ? WHERE id = ?"),
                (hash_password(new_password), user_id),
            )
            return True

    def create_session(self, user_id: int, days: int = SESSION_DAYS) -> str:
        token = secrets.token_urlsafe(32)
        now = _utc_now()
        expires = now + timedelta(days=days)
        with self.db() as db:
            db.execute(
                self._sql("DELETE FROM sessions WHERE expires_at <= ?"),
                (_iso_utc(now),),
            )
            db.execute(
                self._sql(
                    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) "
                    "VALUES (?, ?, ?, ?)"
                ),
                (hash_token(token), user_id, _iso_utc(now), _iso_utc(expires)),
            )
        return token

    def get_user_by_session(self, token: str | None) -> dict | None:
        if not token:
            return None
        hashed = hash_token(token)
        now_iso = _iso_utc(_utc_now())
        with self.db() as db:
            row = db.execute(
                self._sql(
                    "SELECT u.id, u.username, u.display_name, u.created_at, s.expires_at "
                    "FROM sessions s JOIN users u ON u.id = s.user_id "
                    "WHERE s.token_hash = ?"
                ),
                (hashed,),
            ).fetchone()
            if row is None:
                return None
            if row["expires_at"] <= now_iso:
                db.execute(self._sql("DELETE FROM sessions WHERE token_hash = ?"), (hashed,))
                return None
            return _public_user(row)

    def delete_session(self, token: str | None) -> None:
        if not token:
            return
        with self.db() as db:
            db.execute(self._sql("DELETE FROM sessions WHERE token_hash = ?"), (hash_token(token),))

    def delete_other_sessions(self, user_id: int, keep_token: str | None = None) -> None:
        with self.db() as db:
            if keep_token:
                db.execute(
                    self._sql("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?"),
                    (user_id, hash_token(keep_token)),
                )
            else:
                db.execute(self._sql("DELETE FROM sessions WHERE user_id = ?"), (user_id,))

    # --- Learner Data (per-user) ---

    def settings(self, user_id: int = 1) -> dict:
        with self.db() as db:
            rows = db.execute(
                self._sql("SELECT key, value FROM settings WHERE user_id = ?"),
                (user_id,),
            ).fetchall()
            saved = {r["key"]: json.loads(r["value"]) for r in rows}
        return DEFAULT_SETTINGS | saved

    def save_settings(self, values: dict, user_id: int = 1) -> None:
        sql = self._sql(
            "INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) "
            "ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value"
        )
        with self.db() as db:
            for k, v in values.items():
                db.execute(sql, (user_id, k, json.dumps(v)))

    def log(self, kind: str, n: int = 1, user_id: int = 1) -> None:
        sql = self._sql(
            "INSERT INTO activity (user_id, day, kind, n) VALUES (?, ?, ?, ?) "
            "ON CONFLICT (user_id, day, kind) DO UPDATE SET n = activity.n + excluded.n"
        )
        with self.db() as db:
            db.execute(sql, (user_id, date.today().isoformat(), kind, n))

    def save_progress(self, unit: str, step: str, score: float, user_id: int = 1) -> None:
        self._maybe_snapshot()
        sql = self._sql(
            "INSERT INTO progress (user_id, unit, step, score, updated) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT (user_id, unit, step) DO UPDATE "
            "SET score = MAX2(progress.score, excluded.score), updated = excluded.updated"
        )
        with self.db() as db:
            db.execute(sql, (user_id, unit, step, score, date.today().isoformat()))
        self.log("steps", user_id=user_id)

    def progress(self, user_id: int = 1) -> dict:
        result: dict = {}
        with self.db() as db:
            for row in db.execute(
                self._sql("SELECT unit, step, score FROM progress WHERE user_id = ?"),
                (user_id,),
            ).fetchall():
                result.setdefault(row["unit"], {})[row["step"]] = row["score"]
        return result

    def save_round(self, unit: str, step: str, round_key: str, score: float, user_id: int = 1) -> None:
        self._maybe_snapshot()
        sql = self._sql(
            "INSERT INTO rounds (user_id, unit, step, round_key, score, updated) VALUES (?, ?, ?, ?, ?, ?) "
            "ON CONFLICT (user_id, unit, step, round_key) DO UPDATE "
            "SET score = MAX2(rounds.score, excluded.score), updated = excluded.updated"
        )
        with self.db() as db:
            db.execute(sql, (user_id, unit, step, round_key, score, date.today().isoformat()))
        self.log("rounds", user_id=user_id)

    def rounds(self, user_id: int = 1) -> dict:
        result: dict = {}
        with self.db() as db:
            for row in db.execute(
                self._sql("SELECT unit, step, round_key, score FROM rounds WHERE user_id = ?"),
                (user_id,),
            ).fetchall():
                result.setdefault(row["unit"], {}).setdefault(row["step"], {})[row["round_key"]] = row["score"]
        return result

    def add_cards(
        self, words: list[dict], unit: str | None, source: str, user_id: int = 1, learned: bool = False
    ) -> int:
        """`learned` words were just practised in a lesson, so their first review waits a day."""
        self._maybe_snapshot()
        sql = self._sql(
            "INSERT INTO cards (user_id, it, en, unit, source, due) VALUES (?, ?, ?, ?, ?, ?) "
            "ON CONFLICT (user_id, it) DO NOTHING"
        )
        due = (date.today() + timedelta(days=int(learned))).isoformat()
        added = 0
        with self.db() as db:
            for w in words:
                cur = db.execute(sql, (user_id, w["it"], w["en"], unit, source, due))
                if cur.rowcount and cur.rowcount > 0:
                    added += cur.rowcount
        return added

    def cards(self, user_id: int = 1) -> list[dict]:
        with self.db() as db:
            return [
                dict(r)
                for r in db.execute(
                    self._sql(
                        "SELECT id, it, en, unit, source, due, interval, ease, reps, lapses "
                        "FROM cards WHERE user_id = ? ORDER BY due, id"
                    ),
                    (user_id,),
                ).fetchall()
            ]

    def delete_card(self, card_id: int, user_id: int = 1) -> None:
        with self.db() as db:
            db.execute(
                self._sql("DELETE FROM cards WHERE id = ? AND user_id = ?"),
                (card_id, user_id),
            )

    def update_card(self, card_id: int, it: str, en: str, user_id: int = 1) -> dict | None:
        try:
            with self.db() as db:
                existing = db.execute(
                    self._sql("SELECT id FROM cards WHERE id = ? AND user_id = ?"),
                    (card_id, user_id),
                ).fetchone()
                if existing is None:
                    return None
                db.execute(
                    self._sql("UPDATE cards SET it = ?, en = ? WHERE id = ? AND user_id = ?"),
                    (it, en, card_id, user_id),
                )
                updated = db.execute(
                    self._sql(
                        "SELECT id, it, en, unit, source, due, interval, ease, reps, lapses "
                        "FROM cards WHERE id = ? AND user_id = ?"
                    ),
                    (card_id, user_id),
                ).fetchone()
                return dict(updated)
        except sqlite3.IntegrityError as error:
            raise DuplicateCardError("Duplicate card") from error
        except Exception as error:
            if error.__class__.__name__ == "UniqueViolation":
                raise DuplicateCardError("Duplicate card") from error
            raise

    def set_meanings(self, meanings: dict[int, str], user_id: int = 1) -> None:
        sql = self._sql("UPDATE cards SET en = ? WHERE id = ? AND user_id = ?")
        with self.db() as db:
            for card_id, en in meanings.items():
                db.execute(sql, (en, card_id, user_id))

    def review(self, card_id: int, grade: int, user_id: int = 1) -> dict | None:
        self._maybe_snapshot()
        with self.db() as db:
            card = db.execute(
                self._sql("SELECT * FROM cards WHERE id = ? AND user_id = ?"),
                (card_id, user_id),
            ).fetchone()
            if card is None:
                return None
            if grade and card["due"] > date.today().isoformat():
                # Recalling a word ahead of time says little about memory, so the plan stays as it is.
                interval, ease, reps, due = card["interval"], card["ease"], card["reps"], card["due"]
            else:
                interval, ease, reps = schedule(card["interval"], card["ease"], card["reps"], grade)
                due = (date.today() + timedelta(days=interval)).isoformat()
            db.execute(
                self._sql(
                    "UPDATE cards SET interval=?, ease=?, reps=?, due=?, lapses=lapses+? "
                    "WHERE id=? AND user_id=?"
                ),
                (interval, ease, reps, due, int(grade == 0), card_id, user_id),
            )
        self.log("reviews", user_id=user_id)
        return {"interval": interval, "due": due}

    def activity(self, user_id: int = 1) -> list[dict]:
        since = (date.today() - timedelta(days=27)).isoformat()
        with self.db() as db:
            rows = db.execute(
                self._sql("SELECT day, kind, n FROM activity WHERE user_id = ? AND day >= ? ORDER BY day"),
                (user_id, since),
            ).fetchall()
            return [dict(r) for r in rows]

    def export_backup(self, user_id: int = 1) -> dict:
        """Export one learner's data as a portable JSON-serializable snapshot."""
        with self.db() as db:
            progress = [
                dict(r)
                for r in db.execute(
                    self._sql("SELECT unit, step, score, updated FROM progress WHERE user_id = ?"),
                    (user_id,),
                ).fetchall()
            ]
            rounds = [
                dict(r)
                for r in db.execute(
                    self._sql("SELECT unit, step, round_key, score, updated FROM rounds WHERE user_id = ?"),
                    (user_id,),
                ).fetchall()
            ]
            cards = [
                dict(r)
                for r in db.execute(
                    self._sql(
                        "SELECT it, en, unit, source, due, interval, ease, reps, lapses "
                        "FROM cards WHERE user_id = ? ORDER BY id"
                    ),
                    (user_id,),
                ).fetchall()
            ]
            activity = [
                dict(r)
                for r in db.execute(
                    self._sql("SELECT day, kind, n FROM activity WHERE user_id = ? ORDER BY day"),
                    (user_id,),
                ).fetchall()
            ]
        return {
            "app": "binario",
            "version": 1,
            "exported_at": _iso_utc(_utc_now()),
            "progress": progress,
            "rounds": rounds,
            "cards": cards,
            "activity": activity,
            "settings": self.settings(user_id),
        }

    def restore_backup(self, data: dict, mode: str = "merge", user_id: int = 1) -> dict:
        """Restore a backup snapshot for one learner, either merging with or replacing their progress."""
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
            "INSERT INTO progress (user_id, unit, step, score, updated) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT (user_id, unit, step) DO UPDATE SET "
            "score = MAX2(progress.score, excluded.score), updated = MAX2(progress.updated, excluded.updated)"
        )
        round_sql = self._sql(
            "INSERT INTO rounds (user_id, unit, step, round_key, score, updated) VALUES (?, ?, ?, ?, ?, ?) "
            "ON CONFLICT (user_id, unit, step, round_key) DO UPDATE SET "
            "score = MAX2(rounds.score, excluded.score), updated = MAX2(rounds.updated, excluded.updated)"
        )
        card_sql = self._sql(
            "INSERT INTO cards (user_id, it, en, unit, source, due, interval, ease, reps, lapses) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT (user_id, it) DO UPDATE SET "
            "en = excluded.en, "
            "unit = COALESCE(cards.unit, excluded.unit), "
            "interval = MAX2(cards.interval, excluded.interval), "
            "ease = CASE WHEN excluded.reps > cards.reps THEN excluded.ease ELSE cards.ease END, "
            "reps = MAX2(cards.reps, excluded.reps), "
            "lapses = MAX2(cards.lapses, excluded.lapses), "
            "due = CASE WHEN excluded.interval >= cards.interval THEN excluded.due ELSE cards.due END"
        )
        activity_sql = self._sql(
            "INSERT INTO activity (user_id, day, kind, n) VALUES (?, ?, ?, ?) "
            "ON CONFLICT (user_id, day, kind) DO UPDATE SET n = MAX2(activity.n, excluded.n)"
        )
        setting_sql = self._sql(
            "INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) "
            "ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value"
        )

        with self.db() as db:
            if mode == "replace":
                db.execute(self._sql("DELETE FROM progress WHERE user_id = ?"), (user_id,))
                db.execute(self._sql("DELETE FROM rounds WHERE user_id = ?"), (user_id,))
                db.execute(self._sql("DELETE FROM cards WHERE user_id = ?"), (user_id,))
                db.execute(self._sql("DELETE FROM activity WHERE user_id = ?"), (user_id,))

            for p in progress_rows:
                db.execute(
                    progress_sql,
                    (user_id, p["unit"], p["step"], float(p["score"]), p.get("updated") or today_iso),
                )

            for r in round_rows:
                db.execute(
                    round_sql,
                    (user_id, r["unit"], r["step"], r["round_key"], float(r["score"]), r.get("updated") or today_iso),
                )

            for c in card_rows:
                db.execute(
                    card_sql,
                    (
                        user_id,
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
                db.execute(activity_sql, (user_id, a["day"], a["kind"], int(a["n"])))

            if isinstance(settings_map, dict):
                for k, v in settings_map.items():
                    if k in DEFAULT_SETTINGS:
                        db.execute(setting_sql, (user_id, k, json.dumps(v)))

        return {
            "progress": len(progress_rows),
            "rounds": len(round_rows),
            "cards": len(card_rows),
            "activity": len(activity_rows),
        }
