import asyncio
import json
import secrets
import sqlite3
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass

from starlette.websockets import WebSocketState
from uuid import uuid4

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse

from database.db import initialize, transaction

@dataclass
class Subscriber:
    member_id: str
    queue: asyncio.Queue
    writer: asyncio.Task

connections: dict[str, dict[WebSocket, Subscriber]] = {}
write_lock = asyncio.Lock()

class ApiError(Exception):
    def __init__(self, status, code, message):
        self.status = status
        self.error = {"code": code, "message": message}

def invalid(message):
    return ApiError(422, "INVALID_INPUT", message)

def string(value, field, limit):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= limit:
        raise invalid(f"{field} must contain 1 to {limit} characters")
    return value.strip()

def object_value(value):
    if not isinstance(value, dict):
        raise invalid("Expected a JSON object")
    return value

async def body(request):
    try:
        return object_value(await request.json())
    except ValueError as exc:
        raise invalid("Invalid JSON") from exc

def success(data, status=200):
    return JSONResponse({"ok": True, "data": data}, status_code=status)

@asynccontextmanager
async def lifespan(app):
    initialize()
    yield

app = FastAPI(lifespan=lifespan)

@app.exception_handler(ApiError)
async def api_error(request, exc):
    return JSONResponse({"ok": False, "error": exc.error}, status_code=exc.status)

@app.exception_handler(sqlite3.Error)
async def database_error(request, exc):
    return await api_error(request, ApiError(500, "INTERNAL_ERROR", "Database operation failed"))

@app.get("/health")
def health():
    return {"ok": True}

def room_info(row):
    return {"room_id": row["id"], "room_code": row["code"], "title": row["title"]}

def member_info(row):
    return {"member_id": row["id"], "display_name": row["name"],
            "online": any(sub.member_id == row["id"] for sub in connections.get(row["room"], {}).values())}

def register(db, room, name):
    member_id, token = uuid4().hex, secrets.token_urlsafe(32)
    db.execute("INSERT INTO members VALUES (?,?,?,?)", (member_id, room["id"], name, token))
    member = db.execute("SELECT * FROM members WHERE id=?", (member_id,)).fetchone()
    return {"room": room_info(room), "member": member_info(member), "member_token": token}

@app.post("/api/rooms")
async def create_room(request: Request):
    data = await body(request)
    title = string(data.get("title"), "title", 80)
    name = string(data.get("display_name"), "display_name", 24)
    room_id, code = uuid4().hex, secrets.token_hex(6).upper()
    with transaction() as db:
        db.execute("INSERT INTO rooms (id,code,title) VALUES (?,?,?)", (room_id, code, title))
        room = db.execute("SELECT * FROM rooms WHERE id=?", (room_id,)).fetchone()
        result = register(db, room, name)
    return success(result, 201)

@app.post("/api/rooms/join")
async def join_room(request: Request):
    data = await body(request)
    code = string(data.get("room_code"), "room_code", 32).upper()
    name = string(data.get("display_name"), "display_name", 24)
    with transaction() as db:
        room = db.execute("SELECT * FROM rooms WHERE code=?", (code,)).fetchone()
        if not room:
            raise ApiError(404, "ROOM_NOT_FOUND", "Room not found")
        result = register(db, room, name)
    return success(result)

def authenticate(db, room, token):
    if not isinstance(token, str) or not token:
        raise ApiError(401, "UNAUTHORIZED", "Member token required")
    member = db.execute("SELECT * FROM members WHERE token=?", (token,)).fetchone()
    if not member:
        raise ApiError(401, "UNAUTHORIZED", "Invalid member token")
    if member["room"] != room:
        raise ApiError(403, "FORBIDDEN", "Member belongs to another room")
    return member["id"]

def bearer(request):
    scheme, _, value = request.headers.get("authorization", "").partition(" ")
    return value if scheme.lower() == "bearer" else None

def snapshot(db, room_id, member):
    room = db.execute("SELECT * FROM rooms WHERE id=?", (room_id,)).fetchone()
    members = db.execute("SELECT * FROM members WHERE room=? ORDER BY rowid", (room_id,))
    cards = []
    for card in db.execute("SELECT * FROM cards WHERE room=? ORDER BY rowid", (room_id,)):
        key = card["id"]
        comments = [dict(row) for row in db.execute(
            "SELECT id AS comment_id,author AS author_id,text FROM comments WHERE card=? ORDER BY rowid", (key,))]
        voters = {r["member"] for r in db.execute("SELECT member FROM votes WHERE card=?", (key,))}
        cards.append({"card_id": key, "author_id": card["author"], "text": card["text"],
                      "comments": comments, "vote_count": len(voters), "my_vote": int(member in voters)})
    return {"room": room_info(room), "members": [member_info(row) for row in members],
            "cards": cards, "room_version": room["version"]}

@app.get("/api/rooms/{room_id}/snapshot")
@app.get("/api/rooms/{room_id}/cards")
@app.get("/api/rooms/{room_id}/members")
async def read_room(room_id: str, request: Request):
    with transaction() as db:
        db.execute("BEGIN")
        data = snapshot(db, room_id, authenticate(db, room_id, bearer(request)))
    route = request.url.path.rsplit("/", 1)[-1]
    fields = {"cards": ("cards", "room_version"), "members": ("members",)}
    return success({key: data[key] for key in fields[route]} if route in fields else data)

def apply_operation(db, room, member, kind, payload):
    if kind == "CARD_CREATE":
        card = uuid4().hex
        text = string(payload.get("text"), "text", 500)
        db.execute("INSERT INTO cards VALUES (?,?,?,?)", (card, room, member, text))
        return {"card_id": card, "author_id": member, "text": text}
    if kind not in {"CARD_UPDATE", "CARD_DELETE", "COMMENT_CREATE", "VOTE"}:
        raise invalid("Unknown operation type")
    card = string(payload.get("card_id"), "card_id", 64)
    row = db.execute("SELECT * FROM cards WHERE id=? AND room=?", (card, room)).fetchone()
    if not row:
        raise ApiError(404, "CARD_NOT_FOUND", "Card not found")
    if kind in {"CARD_UPDATE", "CARD_DELETE"} and row["author"] != member:
        raise ApiError(403, "FORBIDDEN", "Only the card author can modify it")
    event = {"card_id": card}
    if kind == "CARD_UPDATE":
        text = string(payload.get("text"), "text", 500)
        if text == row["text"]:
            return None
        db.execute("UPDATE cards SET text=? WHERE id=?", (text, card))
        event["text"] = text
    elif kind == "CARD_DELETE":
        db.execute("DELETE FROM cards WHERE id=?", (card,))
    elif kind == "COMMENT_CREATE":
        comment, text = uuid4().hex, string(payload.get("text"), "text", 500)
        db.execute("INSERT INTO comments VALUES (?,?,?,?)", (comment, card, member, text))
        event.update(comment_id=comment, author_id=member, text=text)
    else:
        value = payload.get("value")
        if type(value) is not int or value not in (0, 1):
            raise invalid("value must be 0 or 1")
        sql = ("INSERT OR IGNORE INTO votes VALUES (?,?)" if value else
               "DELETE FROM votes WHERE card=? AND member=?")
        if not db.execute(sql, (card, member)).rowcount:
            return None
        count = db.execute("SELECT COUNT(*) FROM votes WHERE card=?", (card,)).fetchone()[0]
        event.update(member_id=member, value=value, vote_count=count)
    return event

def submit(room, member, operation_id, kind, payload):
    canonical = json.dumps([kind, payload], sort_keys=True, ensure_ascii=False)
    with transaction() as db:
        db.execute("BEGIN IMMEDIATE")
        key = (room, member, operation_id)
        old = db.execute("SELECT * FROM operations WHERE room=? AND member=? AND id=?", key).fetchone()
        event = None
        if old:
            if old["request"] != canonical:
                raise ApiError(409, "OPERATION_CONFLICT", "Operation ID already used for different content")
            version = old["version"]
        else:
            event = apply_operation(db, room, member, kind, payload)
            if event is not None:
                db.execute("UPDATE rooms SET version=version+1 WHERE id=?", (room,))
            version = db.execute("SELECT version FROM rooms WHERE id=?", (room,)).fetchone()[0]
            db.execute("INSERT INTO operations VALUES (?,?,?,?,?)", (*key, canonical, version))
    ack = {"type": "ACK", "operation_id": operation_id, "status": "ok",
           "room_version": version, "duplicate": old is not None}
    if event is not None:
        event = {"type": "ROOM_EVENT", "operation_id": operation_id,
                 "room_version": version, "payload": {"event_type": kind, **event}}
    return ack, event

async def receive_frame(socket):
    message = await socket.receive()
    if message["type"] == "websocket.disconnect":
        raise WebSocketDisconnect(message.get("code", 1000))
    raw = message.get("text")
    if raw is None or len(raw.encode("utf-8")) > 16_384:
        raise invalid("Expected a JSON text frame of at most 16 KiB")
    return object_value(json.loads(raw))

async def write_frames(socket, queue):
    close_code = 1013
    try:
        while True:
            frame = await queue.get()
            await asyncio.wait_for(socket.send_json(frame), timeout=2)
    except (RuntimeError, OSError, WebSocketDisconnect, TimeoutError):
        pass
    except asyncio.CancelledError:
        if socket.client_state == WebSocketState.DISCONNECTED:
            close_code = 1000
        raise
    finally:
        if socket.application_state == WebSocketState.CONNECTED:
            with suppress(RuntimeError, OSError, WebSocketDisconnect, TimeoutError):
                await asyncio.wait_for(socket.close(code=close_code), timeout=2)

def enqueue(subscriber, frame):
    if subscriber.writer.done() or subscriber.writer.cancelling():
        return
    try:
        subscriber.queue.put_nowait(frame)
    except asyncio.QueueFull:
        subscriber.writer.cancel()

def broadcast(room, frame):
    for subscriber in connections.get(room, {}).values():
        enqueue(subscriber, frame)

@app.post("/api/rooms/{room_id}/comments")
@app.post("/api/rooms/{room_id}/votes")
async def http_operation(room_id: str, request: Request):
    data = await body(request)
    with transaction() as db:
        member = authenticate(db, room_id, bearer(request))
    kind = "VOTE" if request.url.path.endswith("/votes") else "COMMENT_CREATE"
    operation_id = string(data.get("operation_id"), "operation_id", 128)
    field = "value" if kind == "VOTE" else "text"
    payload = {"card_id": data.get("card_id"), field: data.get(field)}
    async with write_lock:
        ack, event = submit(room_id, member, operation_id, kind, payload)
        if event is not None:
            broadcast(room_id, event)
    return success(ack)

@app.websocket("/ws/rooms/{room_id}")
async def websocket_room(socket: WebSocket, room_id: str):
    await socket.accept()
    subscriber = None
    try:
        auth = await asyncio.wait_for(receive_frame(socket), timeout=10)
        if auth.get("type") != "AUTH":
            raise ApiError(401, "UNAUTHORIZED", "First frame must be AUTH")
        async with write_lock:
            with transaction() as db:
                member = authenticate(db, room_id, object_value(auth.get("payload")).get("member_token"))
                version = db.execute("SELECT version FROM rooms WHERE id=?", (room_id,)).fetchone()[0]
                profile = db.execute("SELECT name FROM members WHERE id=?", (member,)).fetchone()
            room = connections.setdefault(room_id, {})
            already_online = any(sub.member_id == member for sub in room.values())
            queue = asyncio.Queue(maxsize=64)
            subscriber = Subscriber(member, queue, asyncio.create_task(write_frames(socket, queue)))
            room[socket] = subscriber
            enqueue(subscriber, {"type": "READY", "payload": {"member_id": member, "room_version": version}})
            if not already_online:
                broadcast(room_id, {"type": "MEMBER_STATUS", "payload": {
                    "member_id": member, "display_name": profile["name"], "online": True}})
        while True:
            operation_id = None
            try:
                frame = await receive_frame(socket)
                kind = frame.get("type")
                if kind == "PING":
                    enqueue(subscriber, {"type": "PONG", "payload": object_value(frame.get("payload"))})
                    continue
                if kind == "SYNC_REQUEST":
                    async with write_lock:
                        with transaction() as db:
                            db.execute("BEGIN")
                            data = snapshot(db, room_id, member)
                        enqueue(subscriber, {"type": "SNAPSHOT", "payload": data})
                    continue
                operation_id = string(frame.get("operation_id"), "operation_id", 128)
                if frame.get("room_id", room_id) != room_id or not isinstance(kind, str):
                    raise invalid("Invalid room or operation type")
                async with write_lock:
                    ack, event = submit(room_id, member, operation_id, kind, object_value(frame.get("payload")))
                    enqueue(subscriber, ack)
                    if event is not None:
                        broadcast(room_id, event)
            except (ApiError, ValueError, sqlite3.Error) as exc:
                if isinstance(exc, ApiError):
                    error = exc.error
                elif isinstance(exc, sqlite3.Error):
                    error = {"code": "INTERNAL_ERROR", "message": "Database operation failed"}
                else:
                    error = invalid("Invalid JSON").error
                enqueue(subscriber, {"type": "ACK" if operation_id else "ERROR", "operation_id": operation_id,
                                     "status": "retryable" if isinstance(exc, sqlite3.Error) else "rejected", "error": error})
    except (ApiError, ValueError, TimeoutError) as exc:
        error = exc.error if isinstance(exc, ApiError) else {"code": "INVALID_AUTH", "message": "Invalid or missing AUTH"}
        with suppress(RuntimeError, OSError, WebSocketDisconnect, TimeoutError):
            await asyncio.wait_for(socket.send_json({"type": "ERROR", "error": error}), timeout=2)
            await socket.close(code=1008)
    except WebSocketDisconnect:
        pass
    finally:
        if subscriber is not None:
            async with write_lock:
                room = connections[room_id]
                room.pop(socket, None)
                if not any(sub.member_id == subscriber.member_id for sub in room.values()):
                    broadcast(room_id, {"type": "MEMBER_STATUS",
                                        "payload": {"member_id": subscriber.member_id,
                                                    "display_name": profile["name"], "online": False}})
                if not room:
                    del connections[room_id]
            if not subscriber.writer.done() and not subscriber.writer.cancelling():
                subscriber.writer.cancel()
            with suppress(asyncio.CancelledError):
                await subscriber.writer
