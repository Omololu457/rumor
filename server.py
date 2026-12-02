import asyncio
import io
import os
import time
import urllib.parse
import uuid
from contextlib import asynccontextmanager, suppress
from typing import Optional

import qrcode
from fastapi import FastAPI, Form, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from PIL import Image

from game_state import HOST, game
from net import DEFAULT_PORT, get_local_ip, public_url, wifi_name, wifi_qr_payload

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.path.join(BASE_DIR, "static", "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)


def clear_uploads(keep=frozenset()):
    """Delete uploaded photos, except the filenames in keep."""
    for entry in os.scandir(UPLOAD_DIR):
        if entry.is_file() and entry.name not in keep and not entry.name.startswith("."):
            with suppress(OSError):
                os.remove(entry.path)


PHOTO_FORMATS = {".jpg": "JPEG", ".jpeg": "JPEG", ".png": "PNG", ".webp": "WEBP", ".gif": "GIF"}


# ---------- Connection registry for the WebSocket ----------

class ConnectionManager:
    def __init__(self):
        self.active: dict[WebSocket, str] = {}
        # Shared big screens -> whether that screen is the host (this computer).
        self.screens: dict[WebSocket, bool] = {}
        self._lock = None

    @property
    def broadcast_lock(self):
        # Made on first use, inside uvicorn's running loop. On Python 3.9 a
        # lock created at import time is tied to a different loop and raises
        # "attached to a different loop" as soon as two broadcasts overlap.
        if self._lock is None:
            self._lock = asyncio.Lock()
        return self._lock

    async def connect(self, pid: str, ws: WebSocket):
        await ws.accept()
        self.active[ws] = pid

    def disconnect(self, ws: WebSocket):
        self.active.pop(ws, None)
        self.screens.pop(ws, None)

    async def broadcast(self):
        async with self.broadcast_lock:
            for ws, pid in list(self.active.items()):
                try:
                    if pid in game.state["players"]:
                        await ws.send_json(game.public_view_for(pid))
                    else:
                        self.disconnect(ws)
                        await ws.close(code=4001)
                except (WebSocketDisconnect, OSError, RuntimeError):
                    self.disconnect(ws)
            if self.screens:
                view = game.screen_view()
                for ws, is_host in list(self.screens.items()):
                    try:
                        await ws.send_json({**view, "you_are_host": is_host})
                    except (WebSocketDisconnect, OSError, RuntimeError):
                        self.disconnect(ws)

    async def send_all(self, payload):
        async with self.broadcast_lock:
            for ws in [*self.active, *self.screens]:
                try:
                    await ws.send_json(payload)
                except (WebSocketDisconnect, OSError, RuntimeError):
                    self.disconnect(ws)


# Live emoji reactions: not saved, just shown on everyone's screen.
REACTIONS = ("😱", "🫢", "🐍", "💀", "😂", "🔥", "🙏🏾", "👀")
REACTION_COOLDOWN = 1.2
last_reaction: dict[str, float] = {}


async def handle_reaction(pid, emoji):
    now = time.monotonic()
    if emoji not in REACTIONS or now - last_reaction.get(pid, 0) < REACTION_COOLDOWN:
        return
    last_reaction[pid] = now
    player = game.state["players"].get(pid)
    if player:
        await manager.send_all({"reaction": {"emoji": emoji, "name": player["name"]}})


manager = ConnectionManager()


# ---------- Background clock: drives phase timers for everyone ----------

LOBBY_GRACE_SECONDS = 180  # a lobby seat with no open screen for 3 minutes is released
last_seen: dict[str, float] = {}


def prune_lobby():
    """Release lobby seats whose phone or tab has been gone for a while."""
    if game.state["phase"] != "lobby":
        last_seen.clear()
        return False
    now = time.monotonic()
    connected = set(manager.active.values())
    gone = []
    for pid in game.state["players"]:
        if pid in connected:
            last_seen[pid] = now
        elif now - last_seen.setdefault(pid, now) > LOBBY_GRACE_SECONDS:
            gone.append(pid)
    if not gone:
        return False
    for pid in gone:
        last_seen.pop(pid, None)
    for photo in game.drop_lobby_players(gone):
        with suppress(OSError):
            os.remove(os.path.join(UPLOAD_DIR, photo))
    return True


async def run_clock():
    while True:
        if game.state["phase"] in ("action", "vote"):
            game.tick()
            await manager.broadcast()
        elif prune_lobby():
            await manager.broadcast()
        await asyncio.sleep(1)


@asynccontextmanager
async def lifespan(app):
    clear_uploads(keep=game.photos_in_use())  # drop photos left over from old lobbies
    clock = asyncio.create_task(run_clock())
    try:
        yield
    finally:
        clock.cancel()
        with suppress(asyncio.CancelledError):
            await clock


app = FastAPI(title="Rumor", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=os.path.join(BASE_DIR, "static")), name="static")
templates = Jinja2Templates(directory=os.path.join(BASE_DIR, "templates"))


# ---------- Pages ----------

def render_join(request, error=None, persona_id=""):
    characters = game.roster()
    gender = request.query_params.get("gender", "")
    if gender not in ("female", "male"):
        gender = next((card["gender"] for card in characters if card["id"] == persona_id), "")
    return templates.TemplateResponse("join.html", {
        "request": request,
        "error": error,
        "selected_id": persona_id,
        "characters": characters,
        "gender": gender,
        "lobby_open": game.state["phase"] == "lobby",
    })


@app.get("/", response_class=HTMLResponse)
async def join_page(request: Request):
    pid = request.cookies.get("player_id")
    if pid and pid in game.state["players"]:
        return RedirectResponse("/game")
    return render_join(request)


@app.post("/join")
async def join(request: Request, persona_id: str = Form(""),
               photo: Optional[UploadFile] = None):
    pid = request.cookies.get("player_id")
    if pid in game.state["players"]:
        return RedirectResponse("/game", status_code=303)

    error = game.character_join_error(persona_id)
    if error:
        return render_join(request, error, persona_id)

    photo_filename = None
    if photo is not None and photo.filename:
        ext = os.path.splitext(photo.filename)[1].lower()
        if ext not in PHOTO_FORMATS:
            return render_join(request, "Choose a JPG, PNG, WebP, or GIF photo.", persona_id)
        photo_filename = f"{uuid.uuid4().hex}{ext}"
        contents = await photo.read(5 * 1024 * 1024 + 1)
        if len(contents) > 5 * 1024 * 1024:
            return render_join(request, "Choose a photo up to 5 MB.", persona_id)
        try:
            with Image.open(io.BytesIO(contents), formats=[PHOTO_FORMATS[ext]]) as image:
                image.verify()
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            return render_join(request, "That image couldn't be opened. Choose another photo or skip it.", persona_id)
        # Another player may have claimed the character while the upload was being read.
        error = game.character_join_error(persona_id)
        if error:
            return render_join(request, error, persona_id)
        try:
            with open(os.path.join(UPLOAD_DIR, photo_filename), "wb") as f:
                f.write(contents)
        except OSError:
            return render_join(request, "The server couldn't save that photo. Try again or join without it.", persona_id)

    pid, error = game.add_player(None, None, photo_filename, persona_id)
    if error:
        if photo_filename:
            clear_uploads(keep=game.photos_in_use())
        return render_join(request, error, persona_id)
    await manager.broadcast()
    resp = RedirectResponse("/game", status_code=303)
    resp.set_cookie("player_id", pid, max_age=60 * 60 * 12, httponly=True)
    return resp


@app.get("/game", response_class=HTMLResponse)
async def game_page(request: Request):
    pid = request.cookies.get("player_id")
    if not pid or pid not in game.state["players"]:
        return RedirectResponse("/")
    return templates.TemplateResponse("game.html", {"request": request})


@app.get("/display", response_class=HTMLResponse)
async def display_page(request: Request):
    """Meant for a laptop/TV screen, not a phone -- shows the QR + address
    so everyone else can join."""
    host_screen = on_this_computer(request)
    return templates.TemplateResponse(
        "display.html",
        {
            "request": request,
            "url": join_url(request),
            "online": bool(public_url()),
            # The Wi-Fi QR holds the password, so only the host computer sees it.
            "wifi_name": wifi_name() if not public_url() else None,
            "wifi_qr": bool(host_screen and wifi_qr_payload() and not public_url()),
        },
    )


LOOPBACK = {"127.0.0.1", "::1", "localhost"}
# Set by proxies. Anything arriving through the --online tunnel carries one,
# even though the tunnel itself connects from this computer.
PROXY_HEADERS = ("cf-connecting-ip", "cf-ray", "x-forwarded-for", "forwarded", "x-real-ip")


def on_this_computer(conn) -> bool:
    """True only for a browser on the computer running the server: the
    host. Phones on the WiFi and people on the internet link never pass."""
    client = conn.client.host if conn.client else None
    if client not in LOOPBACK and client != get_local_ip():
        return False
    if any(header in conn.headers for header in PROXY_HEADERS):
        return False
    origin = conn.headers.get("origin")
    if origin:  # a web page on another site must not drive the host screen
        hostname = urllib.parse.urlsplit(origin).hostname or ""
        if hostname not in LOOPBACK and hostname != get_local_ip():
            return False
    return True


def join_url(request: Request):
    online = public_url()
    if online:
        return online
    address = request.scope.get("server")
    port = address[1] if address and address[1] else DEFAULT_PORT
    return f"http://{get_local_ip()}:{port}"


def qr_png(text):
    img = qrcode.make(text, border=2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return StreamingResponse(buf, media_type="image/png", headers={"Cache-Control": "no-store"})


@app.get("/qr.png")
async def qr_code(request: Request):
    return qr_png(join_url(request))


@app.get("/wifi-qr.png")
async def wifi_qr(request: Request):
    """Scan to join the host's Wi-Fi. Never served off this computer, since
    it carries the Wi-Fi password."""
    payload = wifi_qr_payload()
    if not payload or not on_this_computer(request) or public_url():
        return Response(status_code=404)
    return qr_png(payload)


# ---------- WebSocket: real-time state sync ----------

def handle_game_message(pid, message):
    game.tick()
    state = game.state
    if not isinstance(message, dict):
        return False, "Invalid game message."
    if (message.get("round") != state["round_number"]
            or message.get("phase") != state["phase"]):
        return False, "The game has moved on. Try again in the current phase."

    msg_type = message.get("type")
    if msg_type in ("action", "vote"):
        ids = {p["public_id"]: key for key, p in state["players"].items()}
        if msg_type == "action":
            target = message.get("target_id")
            return game.submit_action(pid, message.get("action"), message.get("rumor_id"),
                                      ids.get(target) if isinstance(target, str) else None)
        ballot = message.get("ballot")
        if not isinstance(ballot, dict) or any(target not in ids for target in ballot):
            return False, "Invalid ballot."
        return game.submit_vote(pid, {ids[target]: points for target, points in ballot.items()})

    if msg_type == "accuse":
        return game.call_source(pid, message.get("rumor_id"), message.get("suspect_id"))
    return False, "Unknown game command."


def handle_host_message(message):
    """Commands from the host computer's big screen."""
    game.tick()
    state = game.state
    if not isinstance(message, dict):
        return False, "Invalid host command."
    if (message.get("round") != state["round_number"]
            or message.get("phase") != state["phase"]):
        return False, "The game has moved on. Try again."
    msg_type = message.get("type")
    if msg_type == "host_start":
        return game.start_game(HOST)
    if msg_type == "host_end_round":
        return game.host_end_round_early(HOST)
    if msg_type == "host_end_game":
        return game.host_end_game(HOST)
    if msg_type == "host_set_mature":
        return game.host_set_mature(HOST, message.get("enabled"))
    if msg_type == "host_settings":
        return game.host_set_settings(HOST, message.get("settings"))
    if msg_type == "host_pause":
        return game.host_pause(HOST, message.get("paused"))
    if msg_type == "host_rematch":
        return game.host_rematch(HOST)
    if msg_type == "host_kick":
        ok, error, photo = game.host_kick(HOST, message.get("player_id"))
        if photo:
            with suppress(OSError):
                os.remove(os.path.join(UPLOAD_DIR, photo))
        return ok, error
    if msg_type == "host_reset":
        ok, error = game.reset_lobby(HOST)
        if ok:
            clear_uploads()
        return ok, error
    return False, "Unknown host command."


@app.websocket("/ws/screen")
async def screen_socket(ws: WebSocket):
    """Feed for the shared big screen. Sends nothing private. When the screen
    runs on the computer hosting the game, it also takes the host commands."""
    is_host = on_this_computer(ws)
    await ws.accept()
    manager.screens[ws] = is_host
    try:
        async with manager.broadcast_lock:
            await ws.send_json({**game.screen_view(), "you_are_host": is_host})
        while True:
            try:
                message = await ws.receive_json()
            except ValueError:
                continue
            if not is_host:
                continue  # other screens are read-only
            ok, error = handle_host_message(message)
            if not ok:
                async with manager.broadcast_lock:
                    await ws.send_json({"error": error})
            await manager.broadcast()
    except WebSocketDisconnect:
        pass
    finally:
        manager.disconnect(ws)


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    cookies = ws.cookies
    pid = cookies.get("player_id")
    if not pid or pid not in game.state["players"]:
        await ws.accept()
        await ws.close(code=4001)
        return

    await manager.connect(pid, ws)

    try:
        await manager.broadcast()
        while ws in manager.active:
            try:
                message = await ws.receive_json()
                if pid not in game.state["players"]:
                    return
                if isinstance(message, dict) and message.get("type") == "react":
                    await handle_reaction(pid, message.get("emoji"))
                    continue
                ok, error = handle_game_message(pid, message)
            except ValueError:
                ok, error = False, "Invalid game message."
            if not ok:
                async with manager.broadcast_lock:
                    if ws in manager.active:
                        await ws.send_json({"error": error})
            await manager.broadcast()
    except WebSocketDisconnect:
        pass
    finally:
        manager.disconnect(ws)
