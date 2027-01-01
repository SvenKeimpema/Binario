"""Local GPU/AI worker that connects outbound over WSS to a hosted Binario server."""
import asyncio
import base64
import json
import os
import secrets
import sys
from pathlib import Path
from typing import Any

import websockets

from . import tutor
from .speech import speech

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / ".env.worker"
speech_error: str | None = None


def _load_env_file() -> None:
    if not ENV_FILE.exists():
        return
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def _ws_url(raw: str) -> str:
    url = raw.strip().rstrip("/")
    if url.startswith("https://"):
        url = "wss://" + url[len("https://") :]
    elif url.startswith("http://"):
        url = "ws://" + url[len("http://") :]
    elif not url.startswith(("ws://", "wss://")):
        url = "wss://" + url
    if not url.endswith("/api/worker/ws"):
        url += "/api/worker/ws"
    return url


def _ensure_config() -> tuple[str, str]:
    _load_env_file()
    remote = os.environ.get("ITALIAN_REMOTE_URL", "").strip()
    token = os.environ.get("ITALIAN_WORKER_TOKEN", "").strip()
    if remote and token:
        return _ws_url(remote), token

    print("First-time local worker setup (saved to .env.worker, which is gitignored):\n")
    if not remote:
        remote = input("Hosted Binario URL (e.g. https://binario.yourdomain.com): ").strip()
    if not token:
        suggested = secrets.token_urlsafe(32)
        entered = input(
            f"ITALIAN_WORKER_TOKEN (press Enter to generate one: {suggested}): "
        ).strip()
        token = entered or suggested
        if not entered:
            print(f"\nSet this env var on your hosting platform:\n  ITALIAN_WORKER_TOKEN={token}\n")
    if not remote or not token:
        print("Both URL and token are required.")
        sys.exit(1)
    ENV_FILE.write_text(
        f"ITALIAN_REMOTE_URL={remote}\nITALIAN_WORKER_TOKEN={token}\n",
        encoding="utf-8",
    )
    return _ws_url(remote), token


async def _handle(ws, send_lock: asyncio.Lock, msg: dict[str, Any]) -> None:
    req_id = msg.get("id")
    op = msg.get("op")
    payload = msg.get("payload") or {}
    lang = payload.get("lang", "en")

    async def reply(body: dict[str, Any]) -> None:
        async with send_lock:
            await ws.send(json.dumps(body))

    try:
        if op == "health":
            installed = await tutor.models()
            await reply(
                {
                    "id": req_id,
                    "type": "result",
                    "data": {
                        "speech": bool(speech.whisper and speech.kokoro),
                        "speech_error": speech_error,
                        "device": speech.device,
                        "ollama": installed is not None,
                        "models": installed or [],
                    },
                }
            )
        elif op == "stt":
            audio = base64.b64decode(payload["audio_b64"])
            result = await asyncio.to_thread(speech.transcribe, audio)
            await reply({"id": req_id, "type": "result", "data": result})
        elif op == "tts":
            audio = await asyncio.to_thread(
                speech.speak, payload["text"], payload["voice"], float(payload["speed"])
            )
            await reply(
                {
                    "id": req_id,
                    "type": "result",
                    "data": {"audio_b64": base64.b64encode(audio).decode("ascii")},
                }
            )
        elif op == "chat":
            async for piece in tutor.chat(payload["model"], payload["messages"]):
                await reply({"id": req_id, "type": "chunk", "data": piece})
            await reply({"id": req_id, "type": "done"})
        elif op == "feedback":
            data = await tutor.feedback(
                payload["model"], payload["text"], payload.get("context", ""), lang
            )
            await reply({"id": req_id, "type": "result", "data": data})
        elif op == "lookup":
            data = await tutor.lookup(
                payload["model"], payload["text"], payload.get("context", ""), lang
            )
            await reply({"id": req_id, "type": "result", "data": data})
        elif op == "translate":
            en = await tutor.translate(payload["model"], payload["text"], lang)
            await reply({"id": req_id, "type": "result", "data": {"en": en}})
        elif op == "hint":
            hints = await tutor.reply_hints(
                payload["model"],
                payload["level"],
                payload.get("goal", ""),
                payload.get("history", []),
                lang,
            )
            await reply({"id": req_id, "type": "result", "data": {"hints": hints}})
        elif op == "more_words":
            words = await tutor.more_words(
                payload["model"], payload["unit"], payload["known"], set(payload["taught"]), lang
            )
            await reply({"id": req_id, "type": "result", "data": {"words": words}})
        else:
            await reply({"id": req_id, "type": "error", "detail": f"Unknown op: {op}", "status": 400})
    except tutor.TutorError as error:
        await reply({"id": req_id, "type": "error", "detail": str(error), "status": 503})
    except Exception as error:
        print(f"Worker error on {op}: {error!r}")
        await reply({"id": req_id, "type": "error", "detail": f"Local worker failed on {op}.", "status": 500})


async def run() -> None:
    global speech_error
    url, token = _ensure_config()
    print("Loading local speech models (Whisper + Kokoro)...", flush=True)
    try:
        await asyncio.to_thread(speech.load)
        speech_error = None
        print(f"Speech models ready (Whisper on {speech.device}).", flush=True)
    except Exception as error:
        speech_error = f"Speech models could not be loaded: {error}"
        print(speech_error, flush=True)

    backoff = 2
    while True:
        try:
            print(f"Connecting to {url} ...", flush=True)
            async with websockets.connect(
                url,
                additional_headers={"Authorization": f"Bearer {token}"},
                max_size=32 * 1024 * 1024,
                ping_interval=25,
                ping_timeout=20,
            ) as ws:
                print("Connected! Hosted Binario is now using your local GPU & Ollama.", flush=True)
                backoff = 2
                send_lock = asyncio.Lock()
                async for raw in ws:
                    msg = json.loads(raw)
                    if msg.get("type") == "pong":
                        continue
                    asyncio.create_task(_handle(ws, send_lock, msg))
        except websockets.exceptions.InvalidStatus as error:
            print(f"Connection rejected ({error}). Check ITALIAN_WORKER_TOKEN on both ends.", flush=True)
        except Exception as error:
            print(f"Disconnected ({error}). Reconnecting in {backoff}s...", flush=True)
        await asyncio.sleep(backoff)
        backoff = min(backoff * 2, 30)


def main() -> None:
    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        print("\nLocal worker stopped.")


if __name__ == "__main__":
    main()
