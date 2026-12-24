"""The server as the phone sees it: static files, the pairing door, the live picture, input, commands."""
from __future__ import annotations

import asyncio
import json
import struct

import pytest
from aiohttp import WSMsgType
from aiohttp.test_utils import TestClient, TestServer
from conftest import needs_display
from fakes import FakeClaude, FakeInputs, FakeScreen, custom, done, reply, tool

from voicedesk import __version__
from voicedesk.auth import Gate
from voicedesk.config import Config
from voicedesk.server import FRAME, HUB, make_app

TOKEN = "s" * 43


class Phone:
    """One connected phone. Collects what the server sends and answers frames like the real app."""

    def __init__(self, ws) -> None:
        self.ws = ws
        self.json: list[dict] = []
        self.frames: list[tuple] = []

    async def pump(self, until, timeout=5.0):
        """Read messages until `until(self)` is true."""
        async def loop():
            while not until(self):
                msg = await self.ws.receive()
                if msg.type == WSMsgType.TEXT:
                    self.json.append(json.loads(msg.data))
                elif msg.type == WSMsgType.BINARY:
                    head = FRAME.unpack(msg.data[:FRAME.size])
                    self.frames.append((head, msg.data[FRAME.size:]))
                    await self.ws.send_json({"t": "ack", "seq": head[3]})
                else:
                    raise ConnectionError(f"socket closed: {msg.type}")
        await asyncio.wait_for(loop(), timeout)

    def got(self, t, **match):
        return [m for m in self.json if m.get("t") == t and all(m.get(k) == v for k, v in match.items())]

    async def send(self, **msg):
        await self.ws.send_json(msg)

    async def lines(self, who, count=1):
        await self.pump(lambda p: len(p.got("log", who=who)) >= count)
        return [m["text"] for m in self.got("log", who=who)]


def serve(scenario, *, claude=None, inputs=None, screen=None, ai_poll=3.0, **cfg):
    """Run `scenario(client, inputs, paired)` against a live server on a free local port."""
    async def main():
        the_inputs = inputs or FakeInputs()
        paired: list[int] = []
        app = make_app(Config(token=TOKEN, **cfg), inputs=the_inputs, screen=screen or FakeScreen(), agent_client=claude,
                       on_paired=lambda: paired.append(1), log=lambda *_: None, ai_poll=ai_poll)
        async with TestClient(TestServer(app)) as client:
            return await scenario(client, the_inputs, paired)
    return asyncio.run(main())


async def join(client, token=TOKEN) -> Phone:
    phone = Phone(await client.ws_connect("/ws"))
    await phone.send(t="auth", token=token)
    await phone.pump(lambda p: p.got("hello") or p.got("auth", ok=False))
    return phone


# ---- static files -------------------------------------------------------------------------------

def test_app_files_are_served_with_strict_headers():
    async def scenario(client, *_):
        for path, kind in {"/": "text/html", "/app.js": "text/javascript", "/style.css": "text/css", "/sw.js": "text/javascript",
                           "/manifest.webmanifest": "application/manifest+json", "/icon-192.png": "image/png", "/icon.svg": "image/svg+xml"}.items():
            res = await client.get(path)
            assert res.status == 200 and res.content_type == kind, path
            assert res.headers["X-Content-Type-Options"] == "nosniff" and res.headers["X-Frame-Options"] == "DENY"
            assert "default-src 'self'" in res.headers["Content-Security-Policy"]
        manifest = json.loads(await (await client.get("/manifest.webmanifest")).text())
        assert manifest["display"] == "standalone" and {i["sizes"] for i in manifest["icons"]} == {"192x192", "512x512"}
        html = await (await client.get("/")).text()
        assert "<script src=\"/app.js\" defer></script>" in html and "style=" not in html, "inline styles would break the CSP"
        for path in ("/config.json", "/audit.jsonl", "/../config.py", "/%2e%2e/voicedesk/config.py", "/server.py", "/pair"):
            assert (await client.get(path)).status == 404, path
    serve(scenario)


# ---- the pairing door ---------------------------------------------------------------------------

def test_wrong_token_gets_nothing_and_five_misses_lock_the_door():
    async def scenario(client, inputs, paired):
        for _ in range(5):
            phone = await join(client, "wrong" * 9)
            assert phone.got("auth", ok=False) and not phone.frames and not phone.got("hello")
            assert (await phone.ws.receive()).type in (WSMsgType.CLOSE, WSMsgType.CLOSING, WSMsgType.CLOSED)
        locked = await join(client)                                    # the right token, too late
        assert locked.got("auth", ok=False)[0]["wait"] > 0 and not locked.got("hello")
        assert not paired and not inputs.calls
    serve(scenario)


def test_a_paired_phone_is_told_to_wait_during_a_lockout_and_gets_back_in_after_it():
    async def scenario(client, _inputs, paired):
        client.app[HUB].gate = Gate(TOKEN, base_lock=0.4)
        for _ in range(5):
            await join(client, "wrong" * 9)
        waiting = await join(client)
        # Rounded up: with a fraction of a second left the phone must still hear "wait", never "wrong code".
        assert waiting.got("auth", ok=False)[0]["wait"] == 1 and not paired
        await asyncio.sleep(0.45)
        assert (await join(client)).got("hello") and paired
    serve(scenario)


def test_messages_before_pairing_are_not_obeyed():
    async def scenario(client, inputs, _paired):
        ws = await client.ws_connect("/ws")
        await ws.send_json({"t": "m", "a": "click", "x": 0.5, "y": 0.5})      # not an auth message
        assert json.loads((await ws.receive()).data) == {"t": "auth", "ok": False, "wait": 0}
        assert not inputs.calls
    serve(scenario)


def test_pairing_then_live_picture_with_backpressure():
    async def scenario(client, _inputs, paired):
        phone = await join(client)
        hello = phone.got("hello")[0]
        assert hello["version"] == __version__ and hello["monitors"] == [{"i": 1, "w": 1920, "h": 1080}] and hello["ai"] is False
        assert paired == [1]
        await phone.pump(lambda p: len(p.frames) >= 3)
        (magic, kind, _flags, seq, w, h, cx, cy), jpeg = phone.frames[0]
        assert magic == b"VD" and kind == 1 and seq == 1 and (w, h) == (1280, 720), "auto mode starts at 1280 on the long edge"
        assert jpeg[:2] == b"\xff\xd8" and 0 <= cx <= 65535 and 0 <= cy <= 65535
        assert [f[0][3] for f in phone.frames[:3]] == [1, 2, 3]

        await phone.send(t="set", mode="low")
        await phone.pump(lambda p: p.frames[-1][0][4] == 960)
        await phone.send(t="set", paused=True)
        await asyncio.sleep(0.4)
        seen = len(phone.frames)
        with pytest.raises(asyncio.TimeoutError):
            await phone.pump(lambda p: len(p.frames) > seen + 1, timeout=0.8)
    serve(scenario, screen=FakeScreen(1920, 1080))


def test_no_new_frame_until_the_phone_acknowledges():
    async def scenario(client, *_):
        ws = await client.ws_connect("/ws")
        await ws.send_json({"t": "auth", "token": TOKEN})
        binary = 0
        with pytest.raises(asyncio.TimeoutError):
            while True:
                msg = await asyncio.wait_for(ws.receive(), 1.2)
                binary += msg.type == WSMsgType.BINARY
        assert binary == 1, "a slow phone gets one frame, not a backlog"
    serve(scenario)


# ---- touch, keys, text --------------------------------------------------------------------------

def test_touches_become_mouse_actions_on_the_right_pixels():
    async def scenario(client, inputs, _):
        phone = await join(client)
        await phone.send(t="m", a="click", x=0.5, y=0.25, b="left", n=1)
        await phone.send(t="m", a="click", x=1, y=1, b="right", n=1)
        await phone.send(t="m", a="down", x=0, y=0, b="left")
        await phone.send(t="m", a="move", x=0.5, y=0.5)
        await phone.send(t="m", a="up", b="left")
        await phone.send(t="m", a="scroll", x=0.5, y=0.5, dx=0, dy=-3)
        await phone.send(t="m", a="rel", dx=12, dy=-7)
        await phone.send(t="m", a="click", b="hack", n=99, x="NaN")          # nonsense is clamped, not obeyed
        await phone.send(t="k", combo="ctrl+shift+esc")
        await phone.send(t="text", text="Kính gửi", enter=True)
        await phone.send(t="ping", id=7)
        await phone.pump(lambda p: p.got("pong"))
        assert inputs.calls == [
            ("click", 1200, 525, "left", 1, None),       # monitor at (100, 50), 2201 x 1901
            ("click", 2300, 1950, "right", 1, None),
            ("move", 100, 50), ("down", "left"),
            ("move", 1200, 1000),
            ("up", "left"),
            ("scroll", 0, -3, 1200, 1000, None),
            ("move_rel", 12.0, -7.0),
            ("click", None, None, "left", 3, None),
            ("combo", "ctrl+shift+esc", 1),
            ("type", "Kính gửi\n"),
        ]
    serve(scenario, screen=FakeScreen(2201, 1901, left=100, top=50))


def test_a_bad_key_name_is_reported_and_the_connection_survives():
    async def scenario(client, inputs, _):
        phone = await join(client)
        await phone.send(t="k", combo="hyper+q")
        assert "unknown key" in (await phone.lines("err"))[0]
        await phone.send(t="k", combo="enter")
        await phone.send(t="ping", id=1)
        await phone.pump(lambda p: p.got("pong"))
        assert inputs.calls == [("combo", "enter", 1)]
    serve(scenario, inputs=FakeInputs(bad_keys=("hyper+q",)))


# ---- commands -----------------------------------------------------------------------------------

def test_instant_command_runs_without_ai_and_is_echoed():
    async def scenario(client, inputs, _):
        phone = await join(client)
        await phone.send(t="cmd", text="  gõ   Xin chào  ")
        assert await phone.lines("pc") == ["Đã gõ."]
        assert phone.got("log", who="you")[0]["text"] == "gõ Xin chào"
        assert inputs.calls == [("type", "Xin chào")]
    serve(scenario)


def test_ai_command_without_a_key_explains_what_to_do():
    async def scenario(client, inputs, _):
        phone = await join(client)
        await phone.send(t="cmd", text="trả lời thư mới nhất giúp tôi")
        assert "khóa Claude API" in (await phone.lines("err"))[0]
        assert not inputs.calls
    serve(scenario)


def test_a_key_entered_while_running_is_announced_and_then_used(private_home):
    claude = FakeClaude([done("Đã trả lời thư.")])

    async def scenario(client, _inputs, _):
        phone = await join(client)
        assert phone.got("hello")[0]["ai"] is False
        await phone.send(t="cmd", text="trả lời thư mới nhất giúp tôi")
        assert "ApiKey.cmd" in (await phone.lines("err"))[0]

        private_home.mkdir(parents=True, exist_ok=True)
        (private_home / "api_key.txt").write_text("sk-ant-entered-later-000000\n", encoding="utf-8")
        await phone.pump(lambda p: p.got("ai", on=True))
        assert any("đã có khóa Claude API" in t for t in await phone.lines("pc"))

        await phone.send(t="cmd", text="trả lời thư mới nhất giúp tôi")
        await phone.pump(lambda p: p.got("state", busy=False))
        assert "Đã trả lời thư." in await phone.lines("pc", 2)

        (private_home / "api_key.txt").unlink()
        await phone.pump(lambda p: p.got("ai", on=False))
    serve(scenario, claude=claude, ai_poll=0.05)


def test_ai_command_with_confirmation_from_the_phone(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key-not-real")
    ask = custom("request_confirmation", {"action": "Gửi email", "details": "Đến: ketoan@example.com"})
    claude = FakeClaude([reply(tool("type", {"text": "Báo cáo"})), reply(ask), reply(tool("key", {"text": "ctrl+Return"})), done("Đã gửi thư.")])

    async def scenario(client, inputs, _):
        phone, second = await join(client), await join(client)
        assert phone.got("hello")[0]["ai"] is True
        await phone.send(t="cmd", text="soạn và gửi báo cáo cho kế toán")
        await phone.pump(lambda p: p.got("confirm"))
        await second.pump(lambda p: p.got("confirm"))
        ask_msg = phone.got("confirm")[0]
        assert (ask_msg["action"], ask_msg["details"]) == ("Gửi email", "Đến: ketoan@example.com")
        assert phone.got("state", busy=True) and inputs.names() == ["type"], "nothing is sent before the answer"

        await phone.send(t="cmd", text="mở Outlook")                 # anything but yes or no is not an answer
        await phone.pump(lambda p: any("Đang chờ xác nhận" in m["text"] for m in p.got("log", who="pc")))
        await phone.send(t="confirm", id="not-the-right-id", ok=True)
        await asyncio.sleep(0.2)
        assert inputs.names() == ["type"]

        await second.send(t="confirm", id=ask_msg["id"], ok=True)   # any paired phone may answer
        await phone.pump(lambda p: p.got("state", busy=False))
        assert phone.got("confirm_done", id=ask_msg["id"])
        assert [m["text"] for m in phone.got("log", who="pc")][-1] == "Đã gửi thư."
        assert inputs.names() == ["type", "combo", "release"]
    serve(scenario, claude=claude)


@pytest.mark.parametrize("word, sent", [
    ("đồng ý", True), ("Xác nhận.", True), ("ok", True), ("dong y", True), ("Đúng rồi", True), ("đúng", True),
    ("hủy", False), ("Không", False), ("dừng", False), ("dung", False),      # typed "dung" could be either: not a yes
])
def test_confirmation_can_be_answered_by_voice(monkeypatch, word, sent):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key-not-real")
    ask = custom("request_confirmation", {"action": "Xóa tệp", "details": "bao-cao-cu.xlsx"})

    def after_answer(request):
        approved = request["messages"][-1]["content"][0]["content"][0]["text"] == "approved"
        return reply(tool("key", {"text": "delete"})) if approved else done("Đã giữ nguyên tệp.")

    async def scenario(client, inputs, _):
        phone = await join(client)
        await phone.send(t="cmd", text="xóa tệp báo cáo cũ đang chọn")
        await phone.pump(lambda p: p.got("confirm"))
        await phone.send(t="cmd", text=word)
        await phone.pump(lambda p: p.got("state", busy=False))
        assert ("combo" in inputs.names()) is sent
    serve(scenario, claude=FakeClaude([reply(ask), after_answer, done("Đã xóa.")]))


def test_stop_cancels_the_ai_and_a_second_command_waits(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key-not-real")

    async def hang(_request):
        await asyncio.sleep(30)

    async def scenario(client, inputs, _):
        phone = await join(client)
        await phone.send(t="cmd", text="dọn dẹp hộp thư giúp tôi")
        await phone.pump(lambda p: p.got("state", busy=True))
        await phone.send(t="cmd", text="mở Outlook")
        await phone.pump(lambda p: any("Đang làm lệnh trước" in m["text"] for m in p.got("log", who="pc")))
        await phone.send(t="stop")
        await phone.pump(lambda p: p.got("state", busy=False))
        assert [m["text"] for m in phone.got("log", who="pc")][-1] == "Đã dừng."
        assert inputs.calls == [("release",)]
        await phone.send(t="cmd", text="dừng")
        await phone.pump(lambda p: any("Không có lệnh nào đang chạy" in m["text"] for m in p.got("log", who="pc")))
    serve(scenario, claude=FakeClaude([hang]))


def test_everything_is_logged_but_typed_text_is_not(private_home):
    async def scenario(client, *_):
        phone = await join(client)
        await phone.send(t="text", text="mật khẩu rất riêng tư")
        await phone.send(t="cmd", text="cuộn xuống")
        await phone.lines("pc")
        await phone.ws.close()
        await asyncio.sleep(0.2)
    serve(scenario)
    entries = [json.loads(line) for line in (private_home / "audit.jsonl").read_text(encoding="utf-8").splitlines()]
    assert [e["ev"] for e in entries] == ["connected", "typed", "command", "instant", "disconnected"]
    assert entries[1] == {"ts": entries[1]["ts"], "ev": "typed", "chars": 21}
    assert "riêng tư" not in (private_home / "audit.jsonl").read_text(encoding="utf-8")
    assert sorted(p.name for p in private_home.iterdir()) == ["audit.jsonl"], "no screenshots on disk"


# ---- the real mouse and screen ------------------------------------------------------------------

@needs_display
def test_real_mouse_moves_where_the_phone_points():
    from voicedesk.inputs import Inputs
    from voicedesk.screen import Screen

    real = Inputs()

    async def scenario(client, inputs, _):
        phone = await join(client)
        mon = Screen().monitor(1)
        await phone.pump(lambda p: p.frames)
        head = phone.frames[0][0]
        assert max(head[4], head[5]) <= 1280 and head[4] / head[5] == pytest.approx(mon.width / mon.height, rel=0.01)
        for nx, ny in ((0.25, 0.25), (0.6, 0.4)):
            await phone.send(t="m", a="move", x=nx, y=ny)
            await phone.send(t="ping", id=1)
            await phone.pump(lambda p: p.got("pong"))
            phone.json.clear()
            want = mon.from_norm(nx, ny)
            got = inputs.position()
            assert abs(got[0] - want[0]) <= 1 and abs(got[1] - want[1]) <= 1
    serve(scenario, inputs=real, screen=Screen())
