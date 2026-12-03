"""HTTP + WebSocket server: serves the phone app, streams the screen, and routes touch, keys and commands."""
from __future__ import annotations

import asyncio
import json
import math
import secrets
import struct
import time
import traceback
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from aiohttp import WSMsgType, web

from . import __version__, config, intents
from .actions import ActionError, Actions, squash, workstation_locked
from .agent import Agent, AgentError
from .auth import Gate
from .dpi import enable_dpi_awareness
from .screen import Screen

WEB = Path(__file__).parent / "web"
FRAME = struct.Struct("<2sBBIHHHH")      # magic, type, flags, seq, width, height, cursor x, cursor y
EDGES = (800, 1024, 1280, 1600)
PRESETS = {"low": (960, 40, 8), "auto": (1280, 55, 15), "high": (1920, 80, 15)}   # long edge, quality, fps
# Answers to "shall I go ahead?". Speech arrives with accents, so "đúng" (yes) and "dừng" (stop) are told
# apart; text typed without accents is accepted too, except where it could mean either.
YES_WORDS = {"đồng ý", "xác nhận", "ok", "oke", "okay", "được", "có", "yes", "gửi đi", "gửi", "làm đi", "tiếp tục",
             "approve", "đúng", "đúng rồi"}
NO = {"khong", "khong dong y", "huy", "huy bo", "thoi", "dung", "dung lai", "no", "cancel", "stop", "tu choi"}
STOP = {"dung", "dung lai", "stop", "huy", "huy bo", "thoi", "cancel"}
YES_PLAIN = {squash(w) for w in YES_WORDS} - NO


def is_yes(text: str) -> bool:
    said = " ".join(unicodedata.normalize("NFC", text).lower().split()).strip(" .!?,")
    return said in YES_WORDS or (said.isascii() and said in YES_PLAIN)


HEADERS = {
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' blob: data:; connect-src 'self' ws: wss:; "
                               "style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
}
STATIC = {
    "/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
    "/style.css": ("style.css", "text/css"), "/sw.js": ("sw.js", "text/javascript"),
    "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json"),
    "/icon.svg": ("icon.svg", "image/svg+xml"),
    "/icon-192.png": ("icon-192.png", "image/png"), "/icon-512.png": ("icon-512.png", "image/png"),
}


class Audit:
    """Append-only record of what was asked and done. Typed text is logged by length only."""

    def __init__(self, path: Path, limit: int = 5_000_000) -> None:
        self.path, self.limit = path, limit
        path.parent.mkdir(parents=True, exist_ok=True)

    def write(self, ev: str, **data) -> None:
        try:
            if self.path.exists() and self.path.stat().st_size > self.limit:
                self.path.replace(self.path.with_suffix(".1.jsonl"))
            with self.path.open("a", encoding="utf-8") as f:
                f.write(json.dumps({"ts": time.strftime("%Y-%m-%dT%H:%M:%S"), "ev": ev, **data}, ensure_ascii=False) + "\n")
        except OSError:
            pass        # a full disk must not take remote control down with it


class Client:
    def __init__(self, ws: web.WebSocketResponse, monitor: int) -> None:
        self.ws = ws
        self.monitor = monitor
        self.mode = "auto"
        self.edge, self.quality, self.fps = PRESETS["auto"]
        self.paused = False
        self.force = True           # send the next frame even if the screen has not changed
        self.ack = asyncio.Event()
        self.rtt = 0.0

    def set_mode(self, mode: str) -> None:
        if mode in PRESETS:
            self.mode = mode
            self.edge, self.quality, self.fps = PRESETS[mode]
            self.force = True

    def adapt(self, rtt: float) -> None:
        """Auto mode: trade sharpness for speed when frames take long to arrive, and back."""
        self.rtt = rtt if not self.rtt else self.rtt * 0.7 + rtt * 0.3
        if self.mode != "auto":
            return
        i = EDGES.index(self.edge) if self.edge in EDGES else 2
        if self.rtt > 0.40:
            if self.quality > 36:
                self.quality -= 6
            elif i > 0:
                self.edge, self.quality = EDGES[i - 1], 48
        elif self.rtt < 0.15:
            if self.quality < 70:
                self.quality += 3
            elif i < len(EDGES) - 1:
                self.edge, self.quality = EDGES[i + 1], 55


LOCKED_TEXT = ("Máy tính đang khóa màn hình. VoiceDesk không nhìn thấy và không gõ được vào màn hình khóa, "
               "nên hình trên điện thoại có thể là hình cũ. Hãy mở khóa trực tiếp tại máy tính.")
UNLOCKED_TEXT = "Máy tính đã mở khóa. VoiceDesk dùng lại được."
LOCK_WARNING = ("Sau khi khóa, điện thoại không mở khóa lại được: phải nhập PIN hoặc mật khẩu trực tiếp tại máy tính. "
                "Chỉ đồng ý nếu đang ngồi trước máy, hoặc có người mở khóa giúp.")


class Hub:
    """Everything shared between connected phones: the screen, the input thread, the one running agent."""

    def __init__(self, cfg: config.Config, *, inputs=None, screen=None, agent_client=None, log=print,
                 lock_probe=None) -> None:
        enable_dpi_awareness()
        self.cfg = cfg
        self.log = log
        self.gate = Gate(cfg.token)
        self.screen = screen or Screen()
        if inputs is None:
            from .inputs import Inputs  # imported late: needs a display to load
            inputs = Inputs(cfg.typing)
        self.inputs = inputs
        self.actions = Actions(cfg, self.inputs)
        self.audit = Audit(config.home() / "audit.jsonl")
        self.clients: set[Client] = set()
        self._cap = ThreadPoolExecutor(1, thread_name_prefix="vd-capture")
        self._io_pool = ThreadPoolExecutor(1, thread_name_prefix="vd-input")
        self.agent = Agent(cfg, self.screen, self.inputs, self.actions, run_io=self.io,
                           emit=self._agent_event, confirm=self.ask, client=agent_client)
        self.task: asyncio.Task | None = None
        self.pending: dict | None = None        # the confirmation currently shown on the phone
        self.probe = lock_probe or workstation_locked
        self.locked = False                     # Windows is showing its lock screen: nothing here can see or type into it

    async def io(self, fn, *args):
        return await asyncio.get_running_loop().run_in_executor(self._io_pool, fn, *args)

    async def cap(self, fn, *args):
        return await asyncio.get_running_loop().run_in_executor(self._cap, fn, *args)

    @property
    def busy(self) -> bool:
        return self.task is not None and not self.task.done()

    def close(self) -> None:
        if self.busy:
            self.task.cancel()
        self._cap.shutdown(wait=False, cancel_futures=True)
        self._io_pool.shutdown(wait=False, cancel_futures=True)

    # ---- talking to the phones ---------------------------------------------------------------

    async def send(self, msg: dict) -> None:
        for c in list(self.clients):
            try:
                await c.ws.send_json(msg)
            except (ConnectionError, RuntimeError):
                pass        # that phone is going away; its own handler cleans up

    async def say(self, text: str, who: str = "pc", speak: bool = False) -> None:
        await self.send({"t": "log", "who": who, "text": text, "speak": speak})

    async def _agent_event(self, ev: dict) -> None:
        self.audit.write("agent_" + ev.get("ev", ""), text=ev.get("text", ""))
        await self.say(ev.get("text", ""), who="step" if ev.get("ev") == "step" else "pc")

    def hello(self, c: Client) -> dict:
        mons = self.screen.monitors()
        return {"t": "hello", "version": __version__, "ai": config.ai_ready(), "busy": self.busy,
                "monitor": c.monitor, "mode": c.mode,
                "monitors": [{"i": m.index, "w": m.width, "h": m.height} for m in mons]}

    async def watch_ai(self, every: float) -> None:
        """Tell the phones when a Claude key is entered or removed on the PC while they are connected."""
        last = config.ai_ready()
        while True:
            await asyncio.sleep(every)
            now = config.ai_ready()
            if now == last:
                continue
            last = now
            self.audit.write("ai_key", ready=now)
            await self.send({"t": "ai", "on": now})
            await self.say("Máy tính đã có khóa Claude API. Lệnh nhiều bước dùng được rồi." if now else
                           "Khóa Claude API trên máy tính đã bị gỡ. Lệnh tức thì vẫn chạy.")

    async def watch_lock(self, every: float) -> None:
        """Tell the phones when Windows locks or unlocks: a locked screen cannot be seen or typed into from here."""
        while True:
            try:
                now = bool(await asyncio.to_thread(self.probe))
            except Exception:       # a failed check must never stop the host; assume "not locked"
                now = False
            if now != self.locked:
                self.locked = now
                self.audit.write("pc_locked", locked=now)
                await self.say(LOCKED_TEXT if now else UNLOCKED_TEXT, who="err" if now else "pc")
            await asyncio.sleep(every)

    def pc_locked(self) -> bool:
        try:
            return bool(self.probe())
        except Exception:
            return False

    def explain(self, e: Exception | str) -> str:
        """What to tell the phone about a failed capture or keystroke: the real cause when the PC is locked."""
        return LOCKED_TEXT if self.pc_locked() else str(e)

    # ---- confirmations -----------------------------------------------------------------------

    async def ask(self, action: str, details: str, timeout: float = 120.0) -> bool:
        """Show a confirmation on every phone and wait for Đồng ý / Hủy. No answer counts as no."""
        fut = asyncio.get_running_loop().create_future()
        self.pending = {"id": secrets.token_hex(6), "action": action[:200], "details": details[:2000], "fut": fut}
        self.audit.write("confirm_ask", action=action, details=details)
        await self.send(self._confirm_msg())
        try:
            ok = await asyncio.wait_for(fut, timeout)
        except asyncio.TimeoutError:
            ok = False
        finally:
            pid = self.pending["id"]
            self.pending = None
            await self.send({"t": "confirm_done", "id": pid})
        self.audit.write("confirm_answer", action=action, approved=ok)
        return ok

    def _confirm_msg(self) -> dict:
        p = self.pending
        return {"t": "confirm", "id": p["id"], "action": p["action"], "details": p["details"]}

    def answer(self, pid: str | None, ok: bool) -> bool:
        p = self.pending
        if not p or p["fut"].done() or (pid is not None and pid != p["id"]):
            return False
        p["fut"].set_result(bool(ok))
        return True

    # ---- commands ----------------------------------------------------------------------------

    async def command(self, text: str) -> None:
        text = " ".join(str(text).split())[:2000]
        if not text:
            return
        self.audit.write("command", text=text)
        await self.say(text, who="you")
        key = squash(text).strip(" .!?,")

        if self.pending:
            if is_yes(text):
                self.answer(None, True)
            elif key in NO:
                self.answer(None, False)
            else:
                await self.say("Đang chờ xác nhận. Nói “đồng ý” hoặc “hủy”.", speak=True)
            return
        if self.busy:
            if key in STOP and not is_yes(text):
                await self.stop()
            else:
                await self.say("Đang làm lệnh trước. Nói “dừng” để hủy rồi ra lệnh mới.", speak=True)
            return
        if key in STOP and not is_yes(text):
            await self.say("Không có lệnh nào đang chạy.")
            return

        intent = intents.parse(text, self.actions)
        if intent and intent.kind == "lock":
            self.task = asyncio.create_task(self._lock_after_asking(intent))     # runs as a task so the phone can answer
            return
        if intent:
            try:
                said = await self.io(intents.run, intent, self.actions, self.inputs)
                self.audit.write("instant", kind=intent.kind)
                await self.say(said, speak=True)
            except (ActionError, ValueError, OSError) as e:
                await self.say(self.explain(e), who="err", speak=True)
            return
        if not config.ai_ready():
            await self.say("Lệnh này cần AI nhìn màn hình, mà máy tính chưa có khóa Claude API. "
                           "Trên máy tính, chạy ApiKey.cmd để nhập khóa (chỉ một lần).", who="err", speak=True)
            return
        self.task = asyncio.create_task(self._run_agent(text))

    async def _lock_after_asking(self, intent) -> None:
        """Locking cannot be undone from the phone, so it is never done on a single spoken word."""
        await self.send({"t": "state", "busy": True})
        try:
            if not await self.ask("Khóa máy tính", LOCK_WARNING):
                await self.say("Đã hủy, chưa khóa máy.", speak=True)
                return
            said = await self.io(intents.run, intent, self.actions, self.inputs)
            self.audit.write("instant", kind=intent.kind)
            await self.say(said, speak=True)
        except asyncio.CancelledError:
            await self.say("Đã hủy, chưa khóa máy.", speak=True)
        except (ActionError, ValueError, OSError) as e:
            await self.say(self.explain(e), who="err", speak=True)
        finally:
            await self.send({"t": "state", "busy": False})

    async def _run_agent(self, text: str) -> None:
        await self.send({"t": "state", "busy": True})
        try:
            answer = await self.agent.run(text)
            self.audit.write("agent_done", text=answer)
            await self.say(answer, speak=True)
        except asyncio.CancelledError:
            self.audit.write("agent_stopped")
            await self.say("Đã dừng.", speak=True)
        except AgentError as e:
            self.audit.write("agent_error", text=str(e))
            await self.say(str(e), who="err", speak=True)
        except Exception as e:     # an unexpected fault must reach the user, not vanish in a task
            self.log(traceback.format_exc())
            self.audit.write("agent_crash", text=repr(e))
            await self.say(LOCKED_TEXT if self.pc_locked() else
                           f"Lỗi không mong đợi: {type(e).__name__}. Chi tiết nằm trong cửa sổ VoiceDesk trên máy tính.",
                           who="err", speak=True)
        finally:
            await self.send({"t": "state", "busy": False})

    async def stop(self) -> None:
        if self.pending:
            self.answer(None, False)
        if self.busy:
            self.task.cancel()

    # ---- messages from a phone ---------------------------------------------------------------

    async def handle(self, c: Client, m: dict) -> None:
        t = m.get("t")
        if t == "ack":
            c.ack.set()
        elif t == "m":
            await self._mouse(c, m)
        elif t == "k":
            await self.io(self.inputs.combo, str(m.get("combo", ""))[:60])
        elif t == "text":
            text = str(m.get("text", ""))[:5000]
            self.audit.write("typed", chars=len(text))
            await self.io(self.inputs.type_text, text + ("\n" if m.get("enter") else ""))
        elif t == "cmd":
            await self.command(m.get("text", ""))
        elif t == "confirm":
            self.answer(str(m.get("id", "")), bool(m.get("ok")))
        elif t == "stop":
            await self.stop()
        elif t == "set":
            if "mode" in m:
                c.set_mode(str(m["mode"]))
            if "paused" in m:
                c.paused = bool(m["paused"])
                c.force = True
            if "monitor" in m:
                c.monitor = self.cfg.monitor = self.screen.monitor(int(m["monitor"])).index
                c.force = True
                await c.ws.send_json(self.hello(c))
        elif t == "ping":
            await c.ws.send_json({"t": "pong", "id": m.get("id")})

    async def _mouse(self, c: Client, m: dict) -> None:
        a = m.get("a")
        mon = self.screen.monitor(c.monitor)
        at = (None, None)
        if isinstance(m.get("x"), (int, float)) and isinstance(m.get("y"), (int, float)):
            at = mon.from_norm(float(m["x"]), float(m["y"]))
        button = m.get("b") if m.get("b") in ("left", "right", "middle") else "left"
        inp = self.inputs
        if a == "move" and at[0] is not None:
            await self.io(inp.move, *at)
        elif a == "rel":
            await self.io(inp.move_rel, _clip(m.get("dx"), 3000), _clip(m.get("dy"), 3000))
        elif a == "click":
            await self.io(inp.click, at[0], at[1], button, int(_clip(m.get("n", 1), 3)) or 1)
        elif a in ("down", "up"):
            if at[0] is not None:
                await self.io(inp.move, *at)
            await self.io(inp.down if a == "down" else inp.up, button)
        elif a == "scroll":
            await self.io(inp.scroll, int(_clip(m.get("dx"), 50)), int(_clip(m.get("dy"), 50)), at[0], at[1])

    # ---- the live picture --------------------------------------------------------------------

    async def stream(self, c: Client) -> None:
        loop = asyncio.get_running_loop()
        seq, last_raw, last_cur = 0, None, None
        while not c.ws.closed:
            started = loop.time()
            if c.paused:
                await asyncio.sleep(0.25)
                continue
            frame = await self.cap(self.screen.grab, c.monitor)
            nx, ny = frame.monitor.to_norm(*await self.cap(self.inputs.position))
            cur = (round(nx * 65535), round(ny * 65535))
            if c.force or frame.raw != last_raw:
                c.force = False
                jpeg, w, h = await self.cap(Screen.stream_jpeg, frame, c.edge, c.quality)
                seq = (seq + 1) & 0xFFFFFFFF
                c.ack.clear()
                sent = loop.time()
                await c.ws.send_bytes(FRAME.pack(b"VD", 1, 0, seq, w, h, *cur) + jpeg)
                last_raw, last_cur = frame.raw, cur
                try:        # one frame in flight at a time: a slow link gets fewer frames, never a backlog
                    await asyncio.wait_for(c.ack.wait(), 3.0)
                    c.adapt(loop.time() - sent)
                except asyncio.TimeoutError:
                    c.adapt(3.0)
            elif cur != last_cur:
                last_cur = cur
                await c.ws.send_json({"t": "cur", "x": cur[0], "y": cur[1]})
            await asyncio.sleep(max(0.01, 1.0 / c.fps - (loop.time() - started)))


HUB = web.AppKey("hub", Hub)
ON_PAIRED = web.AppKey("on_paired", object)


def _clip(value, limit: float) -> float:
    try:
        return max(-limit, min(limit, float(value)))
    except (TypeError, ValueError):
        return 0.0


# ---- HTTP -----------------------------------------------------------------------------------------

async def _static(request: web.Request) -> web.Response:
    name, ctype = STATIC[request.path]
    return web.Response(body=(WEB / name).read_bytes(), content_type=ctype, headers=HEADERS,
                        charset="utf-8" if not ctype.startswith("image/png") else None)


async def _ws(request: web.Request) -> web.WebSocketResponse:
    hub: Hub = request.app[HUB]
    ws = web.WebSocketResponse(heartbeat=20, max_msg_size=256 * 1024)
    await ws.prepare(request)

    # The first message must carry the pairing token. Nothing else is answered before that.
    try:
        first = await ws.receive(timeout=10)
        token = json.loads(first.data).get("token") if first.type == WSMsgType.TEXT else None
    except (asyncio.TimeoutError, ValueError, AttributeError):
        token = None
    if not hub.gate.check(token):
        hub.audit.write("auth_failed")
        # Rounded up: a paired phone that knocks in the last moment of a lockout must hear "wait", not "wrong code".
        await ws.send_json({"t": "auth", "ok": False, "wait": math.ceil(hub.gate.locked_for())})
        await ws.close()
        return ws

    c = Client(ws, hub.cfg.monitor)
    hub.clients.add(c)
    hub.audit.write("connected", clients=len(hub.clients))
    hub.log(f"  Điện thoại đã kết nối ({len(hub.clients)} thiết bị).")
    request.app[ON_PAIRED]()
    await ws.send_json({"t": "auth", "ok": True})
    await ws.send_json(hub.hello(c))
    if hub.locked:
        await ws.send_json({"t": "log", "who": "err", "text": LOCKED_TEXT})
    if hub.pending:
        await ws.send_json(hub._confirm_msg())
    streamer = asyncio.create_task(hub.stream(c))
    try:
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            try:
                data = json.loads(msg.data)
                if isinstance(data, dict):
                    await hub.handle(c, data)
            except (ValueError, TypeError, KeyError, ActionError, OSError) as e:
                await ws.send_json({"t": "log", "who": "err", "text": hub.explain(e)})
    finally:
        streamer.cancel()
        hub.clients.discard(c)
        hub.audit.write("disconnected", clients=len(hub.clients))
        hub.log(f"  Điện thoại đã ngắt ({len(hub.clients)} thiết bị còn lại).")
        if not hub.clients:
            await hub.io(hub.inputs.release_everything)
    return ws


def make_app(cfg: config.Config, *, inputs=None, screen=None, agent_client=None, on_paired=lambda: None,
             log=print, ai_poll: float = 3.0, lock_probe=None, lock_poll: float = 2.0) -> web.Application:
    app = web.Application()
    app[HUB] = Hub(cfg, inputs=inputs, screen=screen, agent_client=agent_client, log=log, lock_probe=lock_probe)
    app[ON_PAIRED] = on_paired
    for route in STATIC:
        app.router.add_get(route, _static)
    app.router.add_get("/ws", _ws)

    async def _background(app_: web.Application):
        watchers = [asyncio.create_task(app_[HUB].watch_ai(ai_poll)),
                    asyncio.create_task(app_[HUB].watch_lock(lock_poll))]
        yield
        for w in watchers:
            w.cancel()
        app_[HUB].close()

    app.cleanup_ctx.append(_background)
    return app
