import os
import re
import tempfile
from collections import Counter
from datetime import date, timedelta

os.environ["ITALIAN_DB"] = os.path.join(tempfile.mkdtemp(), "test.db")
os.environ["PG_1_URL"] = ""
os.environ["ITALIAN_NO_WARMUP"] = "1"
os.environ["ITALIAN_OLLAMA_URL"] = "http://127.0.0.1:9"  # nothing listens here

import pytest
from fastapi.testclient import TestClient

from app import course
from app.main import app
from app.store import Store, schedule
from app.tutor import tidy_feedback

client = TestClient(app, base_url="http://localhost")


def _new_client(username: str, password: str = "secret123", display_name: str | None = None) -> TestClient:
    c = TestClient(app, base_url="http://localhost")
    res = c.post(
        "/api/auth/register",
        json={"username": username, "password": password, "display_name": display_name},
    )
    assert res.status_code == 200, res.text
    return c


# Register a default signed-in user for the shared API test client.
_reg = client.post("/api/auth/register", json={"username": "tester", "password": "password123"})
assert _reg.status_code == 200


def test_every_level_has_ten_complete_units():
    assert Counter(u["level"] for u in course.units()) == dict.fromkeys(course.LEVELS, 10)
    for unit in course.units():
        assert len(unit["words"]) >= 12 and len(unit["phrases"]) == 6 and len(unit["drills"]) == 6
        assert unit["grammar"]["lines"] and all(unit["chat"].values())


def test_words_are_not_taught_twice():
    counts = Counter(w["it"] for u in course.units() for w in u["words"])
    assert [w for w, n in counts.items() if n > 1] == []


def test_grammar_markup_is_balanced():
    for unit in course.units():
        for line in unit["grammar"]["lines"]:
            assert len(re.findall(r"\*\*", line)) % 2 == 0, line
            assert line.replace("**", "").count("*") % 2 == 0, line


def test_everything_is_translated_into_dutch():
    for level in course.LEVELS:
        english = course.parse((course.CONTENT / f"{level}.txt").read_text(encoding="utf-8"), level)
        italian = {i["it"] for u in english for i in u["words"] + u["phrases"]}
        italian |= {f"{d['before']}[{d['answer']}]{d['after']}" for u in english for d in u["drills"]}
        assert set(course._translations("nl", level)) == italian
    assert course.units("nl")[0]["words"][1] == {"it": "buongiorno", "en": "goedemorgen, goedendag"}
    assert course.units()[0]["words"][1]["en"] == "good morning, good day"


def test_bad_content_is_reported():
    with pytest.raises(ValueError, match="exactly one"):
        course._drill("Io sono qui = I am here")
    with pytest.raises(ValueError, match="expected"):
        course._pair("no separator")


def test_schedule_grows_on_success_and_resets_on_failure():
    interval, ease, reps = 0, 2.5, 0
    days = []
    for _ in range(5):
        interval, ease, reps = schedule(interval, ease, reps, 2)
        days.append(interval)
    assert days == [1, 4, 10, 25, 62]
    assert schedule(62, 2.5, 5, 0) == (0, 2.3, 0)
    assert schedule(10, 1.3, 3, 1)[0] > 10
    assert schedule(360, 2.5, 9, 3)[0] == 365


def test_progress_keeps_the_best_score(tmp_path):
    store = Store(tmp_path / "p.db")
    store.save_progress("a1-01", "drills", 0.9)
    store.save_progress("a1-01", "drills", 0.4)
    assert store.progress() == {"a1-01": {"drills": 0.9}}


def test_round_progress_persists_and_keeps_best():
    assert client.post("/api/progress/round", json={"unit": "a1-01", "step": "words", "round_key": "set-1", "score": 0.85}).status_code == 200
    assert client.post("/api/progress/round", json={"unit": "a1-01", "step": "words", "round_key": "set-1", "score": 0.5}).status_code == 200
    assert client.post("/api/progress/round", json={"unit": "nope", "step": "words", "round_key": "set-1", "score": 1}).status_code == 404
    state = client.get("/api/state").json()
    assert state["rounds"]["a1-01"]["words"]["set-1"] == 0.85
    assert state["storage"] == "sqlite"


def test_backup_export_restore_and_snapshots(tmp_path):
    s1 = Store(tmp_path / "one.db")
    s1.save_progress("a1-01", "learn", 1.0)
    s1.save_round("a1-01", "words", "set-1", 0.9)
    s1.add_cards([{"it": "il pane", "en": "bread"}], "a1-01", "course")
    snap = s1.snapshot()
    assert snap is not None and snap.exists()

    exported = s1.export_backup()
    assert exported["version"] == 1
    assert len(exported["cards"]) == 1

    # Merge into a second store with its own card keeps both cards and highest scores.
    s2 = Store(tmp_path / "two.db")
    s2.save_progress("a1-01", "learn", 0.5)
    s2.add_cards([{"it": "il vino", "en": "wine"}], "a1-02", "course")
    s2.restore_backup(exported, mode="merge")
    assert s2.progress()["a1-01"]["learn"] == 1.0
    assert s2.rounds()["a1-01"]["words"]["set-1"] == 0.9
    assert {c["it"] for c in s2.cards()} == {"il pane", "il vino"}

    # Replace mode wipes existing rows and restores only the backup.
    s2.restore_backup(exported, mode="replace")
    assert [c["it"] for c in s2.cards()] == ["il pane"]

    # API endpoints validate and restore cleanly.
    res = client.get("/api/backup?download=1")
    assert res.status_code == 200 and "attachment" in res.headers["content-disposition"]
    assert client.post("/api/backup/restore", json={"mode": "merge", "backup": {"version": 99}}).status_code == 422
    ok = client.post("/api/backup/restore", json={"mode": "merge", "backup": exported})
    assert ok.status_code == 200 and ok.json()["restored"]["cards"] == 1
    # Clean up the shared test DB so later tests start with an empty cards table.
    client.post("/api/backup/restore", json={"mode": "replace", "backup": {"version": 1, "progress": [], "rounds": [], "cards": [], "activity": []}})


def test_postgres_dialect_and_pg_url_wiring(tmp_path, monkeypatch):
    import psycopg

    executed: list[str] = []

    class FakeCursor:
        rowcount = 1
        def fetchall(self):
            return []
        def fetchone(self):
            return None

    class FakeConn:
        def __enter__(self):
            return self
        def __exit__(self, *args):
            return False
        def execute(self, sql, params=None):
            executed.append(sql)
            return FakeCursor()
        def close(self):
            pass

    monkeypatch.setattr(psycopg, "connect", lambda url, row_factory=None: FakeConn())
    pg_store = Store(tmp_path / "unused.db", pg_url="postgresql://user:pass@localhost/binario")
    assert pg_store.is_pg is True
    assert pg_store.snapshot() is None
    assert any("SERIAL PRIMARY KEY" in q for q in executed)

    pg_store.save_progress("a1-01", "learn", 1.0)
    pg_store.save_round("a1-01", "words", "set-1", 0.8)
    pg_store.add_cards([{"it": "ciao", "en": "hi"}], "a1-01", "course")
    assert any("GREATEST(" in q and "%s" in q and "?" not in q for q in executed)


def test_early_reviews_do_not_stretch_the_schedule(tmp_path):
    s = Store(tmp_path / "early.db")
    s.add_cards([{"it": "il pane", "en": "bread"}], "a1-01", "course", learned=True)
    s.add_cards([{"it": "il vino", "en": "wine"}], "a1-01", "own")
    today = date.today().isoformat()
    vino, pane = s.cards()
    assert vino["due"] == today and pane["due"] == (date.today() + timedelta(days=1)).isoformat()

    for _ in range(3):
        assert s.review(pane["id"], 3) == {"interval": 0, "due": pane["due"]}
    assert next(c for c in s.cards() if c["it"] == "il pane")["reps"] == 0
    # Forgetting always counts, even ahead of time.
    assert s.review(pane["id"], 0)["due"] == today
    assert s.review(pane["id"], 2)["interval"] == 1


def test_cards_and_reviews():
    word = {"it": "il gatto", "en": "cat"}
    assert client.post("/api/cards", json={"words": [word]}).json() == {"added": 1}
    assert client.post("/api/cards", json={"words": [word]}).json() == {"added": 0}
    card = client.get("/api/state").json()["cards"][0]
    updated = client.patch(f"/api/cards/{card['id']}", json={"it": "il cane", "en": "dog"})
    assert updated.status_code == 200 and updated.json()["it"] == "il cane"
    assert client.patch("/api/cards/999", json={"it": "x", "en": "y"}).status_code == 404
    assert client.post(f"/api/cards/{card['id']}/review", json={"grade": 2}).json()["interval"] == 1
    assert client.post("/api/cards/999/review", json={"grade": 2}).status_code == 404
    client.delete(f"/api/cards/{card['id']}")
    assert client.get("/api/state").json()["cards"] == []


def test_other_sites_cannot_use_the_server():
    assert client.get("/api/state", headers={"host": "evil.example"}).status_code == 400
    evil = {"origin": "https://evil.example"}
    assert client.post("/api/settings", json={"level": "b2"}, headers=evil).status_code == 403


def test_settings_are_validated():
    assert client.post("/api/settings", json={"voice": "nope"}).status_code == 422
    assert client.post("/api/settings", json={"speed": 0.8}).json()["speed"] == 0.8


def test_choosing_dutch():
    c = TestClient(app, base_url="http://localhost")
    account = {"username": "joost", "password": "secret123"}
    assert c.post("/api/auth/register", json=account | {"lang": "fr"}).status_code == 422
    assert c.post("/api/auth/register", json=account | {"lang": "nl"}).status_code == 200
    assert c.get("/api/state").json()["settings"]["lang"] == "nl"
    assert c.get("/api/course?lang=nl").json()["units"][0]["drills"][0]["en"] == "Ik kom uit Milaan."

    def meanings():
        return {w["it"]: w["en"] for w in c.get("/api/state").json()["cards"]}

    # Switching translates course words, but not what the learner wrote.
    words = [{"it": "il gatto", "en": "kat"}, {"it": "il cane", "en": "hondje"}, {"it": "boh", "en": "geen idee"}]
    c.post("/api/cards", json={"words": words})
    c.post("/api/settings", json={"lang": "en"})
    assert meanings() == {"il gatto": "cat", "il cane": "hondje", "boh": "geen idee"}
    c.post("/api/settings", json={"lang": "nl"})
    assert meanings()["il gatto"] == "kat"

    # An English backup from before this setting existed ends up in Dutch too.
    backup = {"version": 1, "cards": [{"it": "il pane", "en": "bread"}], "settings": {}}
    assert c.post("/api/backup/restore", json={"backup": backup}).status_code == 200
    assert meanings()["il pane"] == "brood"
    backup["settings"] = {"lang": "xx"}
    assert c.post("/api/backup/restore", json={"backup": backup}).status_code == 422


def test_the_ai_answers_in_dutch(monkeypatch):
    import asyncio

    from app import tutor

    seen = []

    async def fake(model, system, prompt, schema, temperature=0.2):
        seen.append(system)
        pair = {"it": "il gatto ", "nl": "kat"}
        return pair | {"words": [pair], "hints": [pair], "corrected": "Vado in Roma", "has_errors": False, "notes": []}

    monkeypatch.setattr(tutor, "_json", fake)
    kat = {"it": "il gatto", "en": "kat"}
    assert asyncio.run(tutor.lookup("m", "gatto", "", "nl")) == kat
    assert asyncio.run(tutor.translate("m", "il gatto", "nl")) == "kat"
    assert asyncio.run(tutor.more_words("m", course.units()[0], [], set(), "nl")) == [kat]
    assert asyncio.run(tutor.reply_hints("m", "a1", "", [], "nl")) == [kat]
    assert "steden" in asyncio.run(tutor.feedback("m", "Vado in Roma", "", "nl"))["notes"][0]["why"]
    assert all("Dutch" in system for system in seen)


def test_missing_ollama_gives_a_clear_message():
    for path, body in {
        "/api/chat": {"unit": "a1-01", "level": "a1", "history": []},
        "/api/hint": {"unit": "a1-01", "level": "a1", "history": []},
        "/api/feedback": {"text": "ciao"},
    }.items():
        response = client.post(path, json=body)
        assert response.status_code == 503 and "Ollama isn't running" in response.json()["detail"]


def test_unknown_unit_and_empty_audio():
    assert client.post("/api/progress", json={"unit": "x", "step": "chat", "score": 1}).status_code == 404
    assert client.post("/api/stt", content=b"").status_code == 422


def test_feedback_rules_and_noise():
    def tidy(text, has_errors=False, notes=()):
        return tidy_feedback({"corrected": text, "has_errors": has_errors, "notes": list(notes)})

    assert tidy("La mia madre è italiana")["corrected"] == "mia madre è italiana"
    assert tidy("Vado in Roma domani")["notes"][0]["right"] == "a Roma"
    for fine in ("La mia famiglia", "I miei fratelli", "Il mio fratello maggiore", "Vado in Italia"):
        assert tidy(fine)["has_errors"] is False
    assert tidy("i miei", True, [{"wrong": "I", "right": "i", "why": ""}])["has_errors"] is False
    assert tidy("Ciao, come stai?", True, [{"wrong": "ciao come stai", "right": "Ciao, come stai?", "why": ""}])["has_errors"] is False


def test_phone_address_needs_the_key():
    from app.main import phone

    phone.ip = "192.168.1.5"
    try:
        remote = TestClient(app, base_url="https://192.168.1.5:8443")
        assert remote.get("/api/state").status_code == 401
        assert remote.get("/?key=wrong").status_code == 401
        assert remote.get(f"/?key={phone.key}").status_code == 200  # redirected, cookie set
        # Phone cookie passes the LAN gate; /api/course is public, /api/state still requires user login.
        assert remote.get("/api/course").status_code == 200
        assert remote.get("/api/state").status_code == 401
        assert remote.post("/api/auth/login", json={"username": "tester", "password": "password123"}).status_code == 200
        assert remote.get("/api/state").status_code == 200
        assert remote.get("/api/phone").json() == {"url": None}
        assert remote.get("/api/phone.svg").status_code == 404
        assert phone.key in client.get("/api/phone").json()["url"]
    finally:
        phone.ip = None


def test_auth_lifecycle_and_password_change():
    anon = TestClient(app, base_url="http://localhost")
    assert anon.get("/api/state").status_code == 401
    assert anon.get("/api/auth/me").json()["user"] is None

    # Invalid username and short password are rejected.
    assert anon.post("/api/auth/register", json={"username": "a", "password": "password123"}).status_code == 422
    assert anon.post("/api/auth/register", json={"username": "bad name!", "password": "password123"}).status_code == 422
    assert anon.post("/api/auth/register", json={"username": "marco", "password": "123"}).status_code == 422

    # Register, then duplicate username (even different case) fails with 409.
    r = anon.post("/api/auth/register", json={"username": "Marco", "password": "password123", "display_name": "Marco R."})
    assert r.status_code == 200
    assert r.json()["user"]["username"] == "marco"
    assert r.json()["user"]["display_name"] == "Marco R."
    assert anon.get("/api/auth/me").json()["user"]["username"] == "marco"

    other = TestClient(app, base_url="http://localhost")
    assert other.post("/api/auth/register", json={"username": "marco", "password": "password456"}).status_code == 409

    # Password change requires current password and invalidates other sessions.
    assert other.post("/api/auth/login", json={"username": "marco", "password": "wrong"}).status_code == 401
    assert other.post("/api/auth/login", json={"username": "marco", "password": "password123"}).status_code == 200
    assert anon.post("/api/auth/password", json={"current_password": "wrong", "new_password": "newpassword1"}).status_code == 400
    assert anon.post("/api/auth/password", json={"current_password": "password123", "new_password": "newpassword1"}).status_code == 200
    assert other.get("/api/state").status_code == 401  # other session revoked
    assert anon.get("/api/state").status_code == 200   # current session kept

    # Logout clears session.
    assert anon.post("/api/auth/logout").status_code == 200
    assert anon.get("/api/state").status_code == 401
    assert anon.post("/api/auth/login", json={"username": "marco", "password": "newpassword1"}).status_code == 200


def test_multi_user_isolation():
    alice = _new_client("alice", "alicepass")
    bob = _new_client("bob", "bobpass")

    # Independent progress, rounds, settings, and same Italian word in both accounts.
    assert alice.post("/api/progress", json={"unit": "a1-01", "step": "learn", "score": 1.0}).status_code == 200
    assert alice.post("/api/progress/round", json={"unit": "a1-01", "step": "words", "round_key": "set-1", "score": 0.9}).status_code == 200
    assert alice.post("/api/settings", json={"voice": "im_nicola", "speed": 1.1}).status_code == 200
    assert alice.post("/api/cards", json={"words": [{"it": "il libro", "en": "book"}]}).json() == {"added": 1}

    assert bob.post("/api/cards", json={"words": [{"it": "il libro", "en": "the book"}]}).json() == {"added": 1}

    alice_state = alice.get("/api/state").json()
    bob_state = bob.get("/api/state").json()
    assert alice_state["progress"] == {"a1-01": {"learn": 1.0}}
    assert bob_state["progress"] == {}
    assert alice_state["settings"]["voice"] == "im_nicola"
    assert bob_state["settings"]["voice"] == "if_sara"
    assert len(alice_state["cards"]) == 1 and len(bob_state["cards"]) == 1

    # Bob cannot update, review, or delete Alice's card.
    alice_card_id = alice_state["cards"][0]["id"]
    assert bob.patch(f"/api/cards/{alice_card_id}", json={"it": "hacked", "en": "nope"}).status_code == 404
    assert bob.post(f"/api/cards/{alice_card_id}/review", json={"grade": 2}).status_code == 404
    bob.delete(f"/api/cards/{alice_card_id}")
    assert len(alice.get("/api/state").json()["cards"]) == 1

    # Bob replacing his backup does not affect Alice.
    assert bob.post(
        "/api/backup/restore",
        json={"mode": "replace", "backup": {"version": 1, "progress": [], "rounds": [], "cards": [], "activity": []}},
    ).status_code == 200
    assert bob.get("/api/state").json()["cards"] == []
    assert len(alice.get("/api/state").json()["cards"]) == 1


def test_legacy_single_user_db_migrates_to_first_user(tmp_path):
    import sqlite3

    db_path = tmp_path / "legacy.db"
    conn = sqlite3.connect(db_path)
    with conn:
        conn.execute("CREATE TABLE progress (unit TEXT, step TEXT, score REAL, updated TEXT, PRIMARY KEY (unit, step))")
        conn.execute("CREATE TABLE rounds (unit TEXT, step TEXT, round_key TEXT, score REAL, updated TEXT, PRIMARY KEY (unit, step, round_key))")
        conn.execute(
            "CREATE TABLE cards (id INTEGER PRIMARY KEY, it TEXT UNIQUE, en TEXT, unit TEXT, source TEXT, "
            "due TEXT, interval INTEGER DEFAULT 0, ease REAL DEFAULT 2.5, reps INTEGER DEFAULT 0, lapses INTEGER DEFAULT 0)"
        )
        conn.execute("CREATE TABLE activity (day TEXT, kind TEXT, n INTEGER, PRIMARY KEY (day, kind))")
        conn.execute("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)")
        conn.execute("INSERT INTO progress VALUES ('a1-01', 'learn', 1.0, '2026-01-01')")
        conn.execute("INSERT INTO rounds VALUES ('a1-01', 'words', 'set-1', 0.8, '2026-01-01')")
        conn.execute("INSERT INTO cards (it, en, unit, source, due) VALUES ('ciao', 'hello', 'a1-01', 'course', '2026-01-01')")
        conn.execute("INSERT INTO activity VALUES ('2026-01-01', 'steps', 3)")
        conn.execute("INSERT INTO settings VALUES ('voice', '\"im_nicola\"')")
    conn.close()

    migrated = Store(db_path)
    assert migrated.has_users() is False
    assert migrated.has_legacy_data() is True

    first = migrated.create_user("sven", "svenpass")
    assert migrated.has_users() is True
    assert migrated.has_legacy_data() is False
    assert migrated.progress(first["id"]) == {"a1-01": {"learn": 1.0}}
    assert migrated.rounds(first["id"]) == {"a1-01": {"words": {"set-1": 0.8}}}
    assert [c["it"] for c in migrated.cards(first["id"])] == ["ciao"]
    assert migrated.settings(first["id"])["voice"] == "im_nicola"

    second = migrated.create_user("giulia", "giuliapass")
    assert migrated.progress(second["id"]) == {}
    assert migrated.cards(second["id"]) == []
    assert migrated.settings(second["id"])["voice"] == "if_sara"


def test_worker_bridge_auth_and_forwarding(monkeypatch):
    import asyncio
    import json

    from app.bridge import WorkerBridge

    monkeypatch.setenv("ITALIAN_WORKER_TOKEN", "super-secret-token")

    # Offline worker reports clear status and 503 on AI endpoints.
    health_offline = client.get("/api/health").json()
    assert health_offline["worker"] == "offline"
    assert client.post("/api/translate", json={"text": "ciao"}).status_code == 503

    # Wrong token is rejected on the WebSocket endpoint.
    with pytest.raises(Exception):
        with client.websocket_connect("/api/worker/ws", headers={"Authorization": "Bearer wrong"}):
            pass

    # Valid token is accepted on the WebSocket endpoint.
    with client.websocket_connect(
        "/api/worker/ws", headers={"Authorization": "Bearer super-secret-token"}
    ):
        pass

    # Verify RPC call and streaming through WorkerBridge directly.
    async def exercise_bridge():
        b = WorkerBridge()
        assert b.check_token("tok", "Bearer tok")
        assert not b.check_token("tok", "Bearer nope")
        assert not b.check_token("", "Bearer ")

        inbox: asyncio.Queue[str] = asyncio.Queue()

        class FakeWS:
            async def accept(self):
                pass

            async def send_text(self, text: str):
                req = json.loads(text)
                if req["op"] == "translate":
                    await inbox.put(json.dumps({"id": req["id"], "type": "result", "data": {"en": "good morning"}}))
                elif req["op"] == "chat":
                    await inbox.put(json.dumps({"id": req["id"], "type": "chunk", "data": "Ciao "}))
                    await inbox.put(json.dumps({"id": req["id"], "type": "chunk", "data": "amico!"}))
                    await inbox.put(json.dumps({"id": req["id"], "type": "done"}))

            async def receive_text(self):
                return await inbox.get()

            async def close(self, code=1000, reason=""):
                pass

        attach_task = asyncio.create_task(b.attach(FakeWS()))
        await asyncio.sleep(0)
        assert b.connected
        assert await b.call("translate", {"text": "buongiorno"}) == {"en": "good morning"}
        chunks = [c async for c in b.stream("chat", {"model": "m", "messages": []})]
        assert "".join(chunks) == "Ciao amico!"
        attach_task.cancel()

    asyncio.run(exercise_bridge())
