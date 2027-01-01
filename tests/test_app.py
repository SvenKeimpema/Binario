import os
import re
import tempfile
from collections import Counter

os.environ["ITALIAN_DB"] = os.path.join(tempfile.mkdtemp(), "test.db")
os.environ["ITALIAN_NO_WARMUP"] = "1"
os.environ["ITALIAN_OLLAMA_URL"] = "http://127.0.0.1:9"  # nothing listens here

import pytest
from fastapi.testclient import TestClient

from app import course
from app.main import app
from app.store import Store, schedule
from app.tutor import tidy_feedback

client = TestClient(app, base_url="http://localhost")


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


def test_phone_address_needs_the_key():
    from app.main import phone

    phone.ip = "192.168.1.5"
    try:
        remote = TestClient(app, base_url="https://192.168.1.5:8443")
        assert remote.get("/api/state").status_code == 401
        assert remote.get("/?key=wrong").status_code == 401
        assert remote.get(f"/?key={phone.key}").status_code == 200  # redirected, cookie set
        assert remote.get("/api/state").status_code == 200
        assert remote.get("/api/phone").json() == {"url": None}
        assert remote.get("/api/phone.svg").status_code == 404
        assert phone.key in client.get("/api/phone").json()["url"]
    finally:
        phone.ip = None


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
