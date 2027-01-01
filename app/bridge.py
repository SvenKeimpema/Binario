"""Authenticated outbound WebSocket bridge between hosted Binario and a local GPU worker."""
import asyncio
import hmac
import json
import uuid
from collections.abc import AsyncIterator
from typing import Any

from fastapi import WebSocket


class WorkerError(Exception):
    def __init__(self, detail: str, status: int = 503) -> None:
        super().__init__(detail)
        self.detail = detail
        self.status = status


class WorkerBridge:
    def __init__(self) -> None:
        self._ws: WebSocket | None = None
        self._send_lock = asyncio.Lock()
        self._pending: dict[str, asyncio.Future[Any]] = {}
        self._streams: dict[str, asyncio.Queue[dict[str, Any]]] = {}

    @property
    def connected(self) -> bool:
        return self._ws is not None

    def check_token(self, expected: str, auth_header: str | None) -> bool:
        if not expected or not auth_header:
            return False
        prefix = "Bearer "
        if not auth_header.startswith(prefix):
            return False
        return hmac.compare_digest(auth_header[len(prefix) :], expected)

    async def attach(self, ws: WebSocket) -> None:
        """Accepts a worker WebSocket and processes messages until it disconnects."""
        await ws.accept()
        previous = self._ws
        self._ws = ws
        if previous is not None and previous is not ws:
            try:
                await previous.close(code=4000, reason="Replaced by new worker connection")
            except Exception:
                pass
        try:
            while True:
                raw = await ws.receive_text()
                msg = json.loads(raw)
                req_id = msg.get("id")
                kind = msg.get("type")
                if kind == "pong":
                    continue
                if kind == "ping":
                    await self._send({"type": "pong"})
                    continue
                if not req_id:
                    continue
                if req_id in self._streams:
                    await self._streams[req_id].put(msg)
                elif req_id in self._pending:
                    fut = self._pending.pop(req_id)
                    if not fut.done():
                        if kind == "error":
                            fut.set_exception(
                                WorkerError(msg.get("detail", "Worker error"), int(msg.get("status", 503)))
                            )
                        else:
                            fut.set_result(msg.get("data"))
        finally:
            if self._ws is ws:
                self._ws = None
                self._fail_all("Local worker disconnected.")

    def _fail_all(self, detail: str) -> None:
        for req_id in list(self._pending):
            fut = self._pending.pop(req_id)
            if not fut.done():
                fut.set_exception(WorkerError(detail, 503))
        for req_id in list(self._streams):
            q = self._streams.get(req_id)
            if q is not None:
                q.put_nowait({"type": "error", "detail": detail, "status": 503})

    async def _send(self, payload: dict[str, Any]) -> None:
        ws = self._ws
        if ws is None:
            raise WorkerError(
                "Your local AI worker isn't connected. Start 'Start Local Worker.bat' on your PC.",
                503,
            )
        async with self._send_lock:
            await ws.send_text(json.dumps(payload))

    async def call(self, op: str, payload: dict[str, Any] | None = None, timeout: float = 180.0) -> Any:
        req_id = uuid.uuid4().hex
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[Any] = loop.create_future()
        self._pending[req_id] = fut
        try:
            await self._send({"id": req_id, "op": op, "payload": payload or {}})
            return await asyncio.wait_for(fut, timeout=timeout)
        except TimeoutError as error:
            raise WorkerError("Local worker timed out.", 504) from error
        finally:
            self._pending.pop(req_id, None)

    async def stream(self, op: str, payload: dict[str, Any] | None = None, timeout: float = 180.0) -> AsyncIterator[str]:
        req_id = uuid.uuid4().hex
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._streams[req_id] = queue
        try:
            await self._send({"id": req_id, "op": op, "payload": payload or {}})
            while True:
                msg = await asyncio.wait_for(queue.get(), timeout=timeout)
                kind = msg.get("type")
                if kind == "chunk":
                    yield msg.get("data", "")
                elif kind == "done":
                    break
                elif kind == "error":
                    raise WorkerError(msg.get("detail", "Worker error"), int(msg.get("status", 503)))
        except TimeoutError as error:
            raise WorkerError("Local worker timed out.", 504) from error
        finally:
            self._streams.pop(req_id, None)


bridge = WorkerBridge()
