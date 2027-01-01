"""Local web server for the Italian tutor. Binds to this computer only."""
import asyncio
import base64
import io
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import course, tutor
from .bridge import WorkerError, bridge
from .phone import COOKIE, Phone
from .speech import VOICES, speech
from .store import (
    DEFAULT_SETTINGS,
    SESSION_DAYS,
    DuplicateCardError,
    DuplicateUserError,
    InvalidUsernameError,
    Store,
)

ROOT = Path(__file__).resolve().parent.parent
HOST = os.environ.get("ITALIAN_HOST", "127.0.0.1")
PORT = int(os.environ.get("ITALIAN_PORT") or os.environ.get("PORT") or "80")
ALLOWED_HOSTS = {
    h.strip().lower()
    for h in os.environ.get("ITALIAN_ALLOWED_HOSTS", "").split(",")
    if h.strip()
}
SESSION_COOKIE = "binario_session"
MAX_AUDIO = 20 * 1024 * 1024
store = Store(
    Path(os.environ.get("ITALIAN_DB", ROOT / "data" / "progress.db")),
    pg_url=os.environ.get("PG_1_URL"),
)
phone = Phone(store.path.parent)
speech_error: str | None = None

Level = Literal["a1", "a2", "b1", "b2"]
Lang = Literal["en", "nl"]  # the keys of course.LANGUAGES
Text = Field(min_length=1, max_length=2000)


def _worker_token() -> str:
    return os.environ.get("ITALIAN_WORKER_TOKEN", "").strip()


def _is_secure_request(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    return request.url.scheme == "https" or proto == "https"


def _set_session_cookie(response: Response, request: Request, token: str) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_DAYS * 86400,
        httponly=True,
        samesite="lax",
        secure=_is_secure_request(request),
    )


def _clear_session_cookie(response: Response, request: Request) -> None:
    response.delete_cookie(
        SESSION_COOKIE,
        httponly=True,
        samesite="lax",
        secure=_is_secure_request(request),
    )


def optional_user(request: Request) -> dict | None:
    return store.get_user_by_session(request.cookies.get(SESSION_COOKIE))


def require_user(request: Request) -> dict:
    user = optional_user(request)
    if user is None:
        raise HTTPException(401, "Please sign in.")
    return user


def translate_cards(user_id: int) -> None:
    """Brings saved course words in line with the language the learner chose."""
    lang = store.settings(user_id)["lang"]
    store.set_meanings(course.translated_cards(store.cards(user_id), lang), user_id=user_id)


async def warm_up() -> None:
    """Load the models at startup so the first sentence isn't slow."""
    global speech_error
    if _worker_token():
        print("Remote worker mode active. Waiting for local PC worker on /api/worker/ws.")
        return
    try:
        if os.environ.get("ITALIAN_AUTO_DOWNLOAD_MODELS") == "1":
            from scripts import download_models

            await asyncio.to_thread(download_models.main)
        await asyncio.to_thread(speech.load)
        speech_error = None
    except Exception as error:
        speech_error = f"Speech models could not be loaded: {error}"
        print(speech_error)
    try:
        async for _ in tutor.chat(DEFAULT_SETTINGS["model"], [{"role": "user", "content": "Ciao"}]):
            pass
    except tutor.TutorError as error:
        print(error)


@asynccontextmanager
async def lifespan(_: FastAPI):
    task = None
    if not os.environ.get("ITALIAN_NO_WARMUP"):
        task = asyncio.create_task(warm_up())
    yield
    if task:
        task.cancel()


app = FastAPI(title="Italian", lifespan=lifespan, docs_url=None, redoc_url=None)


@app.middleware("http")
async def local_only(request: Request, call_next):
    hostname = (request.url.hostname or "").lower()
    remote_allowed = "*" in ALLOWED_HOSTS or hostname in ALLOWED_HOSTS
    if not remote_allowed and hostname not in {"127.0.0.1", "localhost", phone.ip}:
        return JSONResponse({"detail": "Unknown host."}, 400)
    # Plain http only listens on this computer. Local https phone access needs the key,
    # unless the app is explicitly hosted via ITALIAN_ALLOWED_HOSTS.
    if not remote_allowed and request.url.scheme == "https" and not phone.allows(request.cookies.get(COOKIE)):
        if request.url.path == "/" and phone.allows(request.query_params.get("key")):
            response = RedirectResponse("/", 303)
            response.set_cookie(
                COOKIE, phone.key, max_age=31536000, secure=True, httponly=True, samesite="lax"
            )
            return response
        return JSONResponse({"detail": "Scan the QR code in Settings on the computer first."}, 401)
    origin = request.headers.get("origin")
    if origin and urlsplit(origin).netloc != request.headers.get("host"):
        return JSONResponse({"detail": "Cross-site requests are blocked."}, 403)
    response = await call_next(request)
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; "
        "style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    )
    response.headers["Cache-Control"] = "no-cache"
    return response


@app.exception_handler(tutor.TutorError)
async def tutor_error(_: Request, error: tutor.TutorError):
    return JSONResponse({"detail": str(error)}, 503)


@app.exception_handler(WorkerError)
async def worker_error(_: Request, error: WorkerError):
    return JSONResponse({"detail": error.detail}, error.status)


@app.websocket("/api/worker/ws")
async def worker_ws(ws: WebSocket):
    token = _worker_token()
    if not bridge.check_token(token, ws.headers.get("authorization")):
        await ws.close(code=4401, reason="Unauthorized")
        return
    try:
        await bridge.attach(ws)
    except WebSocketDisconnect:
        pass


# --- auth ---


class RegisterBody(BaseModel):
    username: str = Field(min_length=2, max_length=32)
    password: str = Field(min_length=6, max_length=128)
    display_name: str | None = Field(None, max_length=40)
    lang: Lang = "en"


class LoginBody(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)


class PasswordChangeBody(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=6, max_length=128)


@app.get("/api/auth/me")
def get_me(user: dict | None = Depends(optional_user)):
    return {
        "user": user,
        "has_users": store.has_users(),
        "has_legacy_data": store.has_legacy_data(),
    }


@app.post("/api/auth/register")
def post_register(body: RegisterBody, request: Request, response: Response):
    try:
        user = store.create_user(body.username, body.password, body.display_name)
    except InvalidUsernameError as error:
        raise HTTPException(422, str(error)) from error
    except DuplicateUserError as error:
        raise HTTPException(409, str(error)) from error
    store.save_settings({"lang": body.lang}, user_id=user["id"])
    translate_cards(user["id"])  # The first account takes over cards from before there were accounts.
    token = store.create_session(user["id"])
    _set_session_cookie(response, request, token)
    return {"user": user}


@app.post("/api/auth/login")
def post_login(body: LoginBody, request: Request, response: Response):
    user = store.authenticate(body.username, body.password)
    if user is None:
        raise HTTPException(401, "Wrong username or password.")
    token = store.create_session(user["id"])
    _set_session_cookie(response, request, token)
    return {"user": user}


@app.post("/api/auth/logout")
def post_logout(request: Request, response: Response):
    store.delete_session(request.cookies.get(SESSION_COOKIE))
    _clear_session_cookie(response, request)
    return {"ok": True}


@app.post("/api/auth/password")
def post_password(body: PasswordChangeBody, request: Request, user: dict = Depends(require_user)):
    if not store.update_password(user["id"], body.current_password, body.new_password):
        raise HTTPException(400, "Current password is incorrect.")
    store.delete_other_sessions(user["id"], keep_token=request.cookies.get(SESSION_COOKIE))
    return {"ok": True}


# --- course and progress ---


class Progress(BaseModel):
    unit: str = Field(max_length=20)
    step: Literal["learn", "words", "drills", "speak", "chat", "exam"]
    score: float = Field(ge=0, le=1)


class RoundProgress(BaseModel):
    unit: str = Field(max_length=20)
    step: Literal["learn", "words", "drills", "speak"]
    round_key: str = Field(min_length=1, max_length=40)
    score: float = Field(ge=0, le=1)


class Word(BaseModel):
    it: str = Field(min_length=1, max_length=200)
    en: str = Field(min_length=1, max_length=200)


class NewCards(BaseModel):
    words: list[Word] = Field(min_length=1, max_length=50)
    unit: str | None = None
    source: Literal["course", "ai", "chat", "own"] = "own"
    learned: bool = False


class Review(BaseModel):
    grade: int = Field(ge=0, le=3)


class Settings(BaseModel):
    model: str | None = Field(None, max_length=100)
    voice: str | None = None
    speed: float | None = Field(None, ge=0.6, le=1.2)
    level: Level | None = None
    lang: Lang | None = None


class BackupRestore(BaseModel):
    mode: Literal["merge", "replace"] = "merge"
    backup: dict


@app.get("/api/course")
def get_course(lang: Lang = "en"):
    return {"units": course.units(lang), "voices": VOICES}


@app.get("/api/state")
def get_state(user: dict = Depends(require_user)):
    uid = user["id"]
    return {
        "user": user,
        "progress": store.progress(uid),
        "rounds": store.rounds(uid),
        "cards": store.cards(uid),
        "activity": store.activity(uid),
        "settings": store.settings(uid),
        "storage": "postgres" if store.is_pg else "sqlite",
    }


@app.get("/api/health")
async def health(user: dict | None = Depends(optional_user)):
    model = store.settings(user["id"])["model"] if user else DEFAULT_SETTINGS["model"]
    if _worker_token():
        if not bridge.connected:
            return {
                "speech": False,
                "speech_error": "Local worker is offline. Start 'Start Local Worker.bat' on your PC to enable voice & AI.",
                "device": None,
                "ollama": False,
                "models": [],
                "model_ready": False,
                "worker": "offline",
            }
        data = await bridge.call("health", timeout=15)
        installed = data.get("models") or []
        return {
            "speech": bool(data.get("speech")),
            "speech_error": data.get("speech_error"),
            "device": data.get("device"),
            "ollama": bool(data.get("ollama")),
            "models": installed,
            "model_ready": model in installed,
            "worker": "connected",
        }
    installed = await tutor.models()
    return {
        "speech": bool(speech.whisper and speech.kokoro),
        "speech_error": speech_error,
        "device": speech.device,
        "ollama": installed is not None,
        "models": installed or [],
        "model_ready": model in (installed or []),
    }


@app.post("/api/progress")
def post_progress(body: Progress, user: dict = Depends(require_user)):
    exam = body.unit.removeprefix("exam-") in course.LEVELS and body.step == "exam"
    if not exam and course.unit(body.unit) is None:
        raise HTTPException(404, "Unknown unit")
    store.save_progress(body.unit, body.step, body.score, user_id=user["id"])
    return {"ok": True}


@app.post("/api/progress/round")
def post_round_progress(body: RoundProgress, user: dict = Depends(require_user)):
    if course.unit(body.unit) is None:
        raise HTTPException(404, "Unknown unit")
    store.save_round(body.unit, body.step, body.round_key, body.score, user_id=user["id"])
    return {"ok": True}


@app.post("/api/settings")
def post_settings(body: Settings, user: dict = Depends(require_user)):
    values = body.model_dump(exclude_none=True)
    if values.get("voice", "if_sara") not in VOICES:
        raise HTTPException(422, "Unknown voice")
    store.save_settings(values, user_id=user["id"])
    if "lang" in values:
        translate_cards(user["id"])
    return store.settings(user["id"])


@app.post("/api/cards")
def post_cards(body: NewCards, user: dict = Depends(require_user)):
    return {
        "added": store.add_cards(
            [w.model_dump() for w in body.words], body.unit, body.source, user_id=user["id"],
            learned=body.learned,
        )
    }


@app.post("/api/cards/{card_id}/review")
def post_review(card_id: int, body: Review, user: dict = Depends(require_user)):
    result = store.review(card_id, body.grade, user_id=user["id"])
    if result is None:
        raise HTTPException(404, "Unknown card")
    return result


@app.delete("/api/cards/{card_id}")
def delete_card(card_id: int, user: dict = Depends(require_user)):
    store.delete_card(card_id, user_id=user["id"])
    return {"ok": True}


@app.patch("/api/cards/{card_id}")
def patch_card(card_id: int, body: Word, user: dict = Depends(require_user)):
    try:
        updated = store.update_card(card_id, body.it.strip(), body.en.strip(), user_id=user["id"])
    except DuplicateCardError as error:
        raise HTTPException(409, "That Italian word is already in your collection.") from error
    if updated is None:
        raise HTTPException(404, "Unknown card")
    return updated


@app.get("/api/backup")
def get_backup(download: bool = False, user: dict = Depends(require_user)):
    data = store.export_backup(user["id"])
    headers = {}
    if download:
        day = data["exported_at"][:10]
        headers["Content-Disposition"] = (
            f'attachment; filename="binario-backup-{user["username"]}-{day}.json"'
        )
    return JSONResponse(data, headers=headers)


@app.post("/api/backup/restore")
def post_backup_restore(body: BackupRestore, user: dict = Depends(require_user)):
    data = body.backup
    if data.get("version") != 1 or not isinstance(data.get("cards", []), list) or not isinstance(data.get("progress", []), list):
        raise HTTPException(422, "That file is not a valid Binario backup.")
    settings = data.get("settings")
    if isinstance(settings, dict) and settings.get("lang", "en") not in course.LANGUAGES:
        raise HTTPException(422, "Backup file has an unknown language.")
    try:
        restored = store.restore_backup(data, mode=body.mode, user_id=user["id"])
    except (KeyError, TypeError, ValueError) as error:
        raise HTTPException(422, f"Backup file has invalid entries: {error}") from error
    translate_cards(user["id"])
    return {"ok": True, "restored": restored}


@app.get("/api/phone")
def get_phone(request: Request):
    # Only the computer itself may see the key.
    return {"url": phone.url if request.url.scheme == "http" else None}


@app.get("/api/phone.svg")
def get_phone_qr(request: Request):
    if request.url.scheme != "http" or not phone.url:
        raise HTTPException(404, "Phone access is off.")
    import segno

    out = io.BytesIO()
    segno.make(phone.url).save(out, kind="svg", scale=5, light="white")
    return Response(out.getvalue(), media_type="image/svg+xml")


# --- speech ---


@app.post("/api/stt")
async def stt(request: Request, user: dict = Depends(require_user)):
    audio = bytearray()
    async for chunk in request.stream():
        audio += chunk
        if len(audio) > MAX_AUDIO:
            raise HTTPException(413, "That recording is too long.")
    if not audio:
        raise HTTPException(422, "The recording is empty.")
    if _worker_token():
        result = await bridge.call("stt", {"audio_b64": base64.b64encode(bytes(audio)).decode("ascii")})
    else:
        try:
            result = await asyncio.to_thread(speech.transcribe, bytes(audio))
        except Exception as error:
            print(f"Transcription failed: {error!r}")
            raise HTTPException(500, "The recording could not be read. Try again.") from error
    if result["text"]:
        store.log("spoken", user_id=user["id"])
    return result


class Speak(BaseModel):
    text: str = Field(min_length=1, max_length=600)
    slow: bool = False


@app.post("/api/tts")
async def tts(body: Speak, user: dict = Depends(require_user)):
    settings = store.settings(user["id"])
    speed = max(settings["speed"] * (0.75 if body.slow else 1), 0.5)
    if _worker_token():
        data = await bridge.call("tts", {"text": body.text, "voice": settings["voice"], "speed": speed})
        audio = base64.b64decode(data["audio_b64"])
    else:
        try:
            audio = await asyncio.to_thread(speech.speak, body.text, settings["voice"], speed)
        except Exception as error:
            print(f"Speech synthesis failed: {error!r}")
            raise HTTPException(500, "The voice could not read that.") from error
    return Response(audio, media_type="audio/wav")


# --- AI ---


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Text


class Chat(BaseModel):
    unit: str | None = None
    level: Level
    topic: str = Field("", max_length=300)
    history: list[Message] = Field(max_length=400)


class Said(BaseModel):
    text: str = Text
    context: str = Field("", max_length=2000)


class UnitRef(BaseModel):
    unit: str


def _ai_settings(user: dict) -> tuple[str, str]:
    settings = store.settings(user["id"])
    return settings["model"], settings["lang"]


@app.post("/api/chat")
async def post_chat(body: Chat, user: dict = Depends(require_user)):
    unit = course.unit(body.unit) if body.unit else None
    if unit:
        role = unit["chat"]["role"]
    else:
        about = f" The learner wants to talk about: {body.topic}." if body.topic else ""
        role = f"You are Giulia, a friendly and curious Italian from Bologna, chatting freely.{about}"
    messages = tutor.chat_messages(role, body.level, [m.model_dump() for m in body.history])
    model = store.settings(user["id"])["model"]
    stream = (
        bridge.stream("chat", {"model": model, "messages": messages})
        if _worker_token()
        else tutor.chat(model, messages)
    )
    # Take the first piece now, so a missing model is a proper error and not a broken stream.
    first = await anext(stream, "")

    async def pieces():
        yield first
        async for piece in stream:
            yield piece

    return StreamingResponse(pieces(), media_type="text/plain; charset=utf-8")


@app.post("/api/feedback")
async def post_feedback(body: Said, user: dict = Depends(require_user)):
    model, lang = _ai_settings(user)
    if _worker_token():
        return await bridge.call(
            "feedback", {"model": model, "text": body.text, "context": body.context, "lang": lang}
        )
    return await tutor.feedback(model, body.text, body.context, lang)


@app.post("/api/lookup")
async def post_lookup(body: Said, user: dict = Depends(require_user)):
    model, lang = _ai_settings(user)
    if _worker_token():
        return await bridge.call(
            "lookup", {"model": model, "text": body.text, "context": body.context, "lang": lang}
        )
    return await tutor.lookup(model, body.text, body.context, lang)


@app.post("/api/translate")
async def post_translate(body: Said, user: dict = Depends(require_user)):
    model, lang = _ai_settings(user)
    if _worker_token():
        return await bridge.call("translate", {"model": model, "text": body.text, "lang": lang})
    return {"en": await tutor.translate(model, body.text, lang)}


@app.post("/api/hint")
async def post_hint(body: Chat, user: dict = Depends(require_user)):
    unit = course.unit(body.unit) if body.unit else None
    goal = unit["chat"]["goal"] if unit else (body.topic or "Chat freely in Italian")
    model, lang = _ai_settings(user)
    history = [m.model_dump() for m in body.history]
    if _worker_token():
        return await bridge.call(
            "hint",
            {"model": model, "level": body.level, "goal": goal, "history": history, "lang": lang},
        )
    hints = await tutor.reply_hints(model, body.level, goal, history, lang)
    return {"hints": hints}


@app.post("/api/more-words")
async def post_more_words(body: UnitRef, user: dict = Depends(require_user)):
    unit = course.unit(body.unit)
    if unit is None:
        raise HTTPException(404, "Unknown unit")
    known = [w["it"] for w in unit["words"]]
    known += [c["it"] for c in store.cards(user["id"]) if c["unit"] == body.unit]
    taught = {w["it"].lower() for u in course.units() for w in u["words"]}
    model, lang = _ai_settings(user)
    if _worker_token():
        return await bridge.call(
            "more_words",
            {"model": model, "unit": unit, "known": known, "taught": sorted(taught), "lang": lang},
        )
    return {"words": await tutor.more_words(model, unit, known, taught, lang)}


app.mount("/", StaticFiles(directory=ROOT / "static", html=True), name="static")


def main() -> None:
    import subprocess
    import sys
    import threading
    import webbrowser

    import uvicorn

    url = "http://localhost" if PORT == 80 else f"http://localhost:{PORT}"
    print(f"Binario is running at {url}. Close this window to stop it.")
    if "--open" in sys.argv:
        threading.Timer(1.5, webbrowser.open, [url]).start()

    def server(**options):
        return uvicorn.Server(
            uvicorn.Config(
                app,
                log_level="warning",
                proxy_headers=bool(ALLOWED_HOSTS),
                ws_max_size=32 * 1024 * 1024,
                **options,
            )
        )

    async def serve():
        servers = [server(host=HOST, port=PORT).serve()]
        if "--phone" in sys.argv:
            try:
                cert, private = phone.open()
                print("Phone access is on. Scan the QR code in Settings.")
                extra = server(ssl_certfile=cert, ssl_keyfile=private, lifespan="off")
                servers.append(extra.serve(sockets=[phone.sock]))
            except (OSError, RuntimeError, subprocess.SubprocessError) as error:
                print(f"Phone access could not start: {error}")
        await asyncio.gather(*servers)

    asyncio.run(serve())


if __name__ == "__main__":
    main()
