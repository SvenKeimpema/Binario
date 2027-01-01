"""End-to-end check against the running app: real voice, real Whisper, real AI."""
import json
import sys
import time
import urllib.request

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8420"
sys.stdout.reconfigure(encoding="utf-8")


def post(path: str, body, raw=False) -> bytes:
    data = body if raw else json.dumps(body).encode()
    kind = "application/octet-stream" if raw else "application/json"
    request = urllib.request.Request(BASE + path, data, {"Content-Type": kind})
    return urllib.request.urlopen(request, timeout=180).read()


def timed(label, fn):
    start = time.time()
    result = fn()
    print(f"[{time.time() - start:4.1f}s] {label}: {result}")
    return result


said = "Ciao Giulia, ieri ho andato al mare con mia sorella."
audio = post("/api/tts", {"text": said})
heard = timed("heard", lambda: json.loads(post("/api/stt", audio, raw=True))["text"])
for unit, level in (("a1-02", "a1"), ("a2-02", "a2"), ("b2-03", "b2")):
    history = []
    timed(f"{unit} opens", lambda: history.append({"role": "assistant", "content": post("/api/chat", {"unit": unit, "level": level, "history": []}).decode()}) or history[-1]["content"])
    history.append({"role": "user", "content": heard})
    timed(f"{unit} replies", lambda: post("/api/chat", {"unit": unit, "level": level, "history": history}).decode())
for text in (heard, "Mi piace molto la pizza", "Sì, grazie", "Vorrei un caffè, per favore", "La mia madre è italiana", "Penso che lui è stanco"):
    timed("feedback", lambda: json.loads(post("/api/feedback", {"text": text})))
timed("lookup", lambda: json.loads(post("/api/lookup", {"text": "andati", "context": "Siamo andati al mare."})))
timed("translate", lambda: json.loads(post("/api/translate", {"text": "Che cosa hai fatto di bello?"})))
timed("more words", lambda: json.loads(post("/api/more-words", {"unit": "a1-06"})))
