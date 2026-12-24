"""The PC shows Windows' lock screen: nothing here can see or type into it, so say so, and never lock on one spoken word."""
from __future__ import annotations

import asyncio
import sys

import pytest
from aiohttp.test_utils import TestClient, TestServer
from fakes import FakeActions, FakeInputs, FakeScreen
from test_server import TOKEN, join

from voicedesk import actions
from voicedesk.config import Config
from voicedesk.server import HUB, LOCK_WARNING, LOCKED_TEXT, UNLOCKED_TEXT, make_app


class Probe:
    """A stand-in for 'is Windows showing the lock screen right now'."""

    def __init__(self, locked: bool = False) -> None:
        self.locked = locked
        self.broken = False

    def __call__(self) -> bool:
        if self.broken:
            raise OSError("cannot ask")
        return self.locked


def run(scenario, *, probe=None, poll=0.03, inputs=None):
    probe = probe or Probe()

    async def main():
        the_inputs = inputs or FakeInputs()
        app = make_app(Config(token=TOKEN), inputs=the_inputs, screen=FakeScreen(), log=lambda *_: None,
                       ai_poll=60, lock_probe=probe, lock_poll=poll)
        async with TestClient(TestServer(app)) as client:
            client.app[HUB].actions = FakeActions()
            return await scenario(client, probe, client.app[HUB].actions)
    return asyncio.run(main())


def texts(phone, who):
    return [m["text"] for m in phone.got("log", who=who)]


# ---- telling the phone ----------------------------------------------------------------------------------

def test_the_phone_is_told_when_the_pc_locks_and_when_it_unlocks(private_home):
    async def scenario(client, probe, _):
        phone = await join(client)
        probe.locked = True
        await phone.pump(lambda p: LOCKED_TEXT in texts(p, "err"))
        assert "mở khóa trực tiếp tại máy tính" in LOCKED_TEXT
        probe.locked = False
        await phone.pump(lambda p: UNLOCKED_TEXT in texts(p, "pc"))
        assert texts(phone, "err").count(LOCKED_TEXT) == 1, "told once per change, not on every check"
    run(scenario)


def test_a_phone_that_connects_while_the_pc_is_locked_is_told_at_once(private_home):
    async def scenario(client, probe, _):
        probe.locked = True
        await asyncio.sleep(0.2)                    # the watcher has seen it
        phone = await join(client)
        await phone.pump(lambda p: LOCKED_TEXT in texts(p, "err"))
    run(scenario)


def test_a_failing_check_never_stops_the_host_or_claims_a_lock(private_home):
    async def scenario(client, probe, _):
        phone = await join(client)
        probe.broken = True
        await asyncio.sleep(0.2)
        assert not texts(phone, "err")
        probe.broken = False
        probe.locked = True                         # the watcher is still alive
        await phone.pump(lambda p: LOCKED_TEXT in texts(p, "err"))
    run(scenario)


def test_a_failed_keystroke_on_a_locked_pc_says_why(private_home):
    class Refusing(FakeInputs):
        def combo(self, text):
            raise OSError(5, "SendInput was blocked")

    async def scenario(client, probe, _):
        phone = await join(client)
        probe.locked = True
        await phone.pump(lambda p: LOCKED_TEXT in texts(p, "err"))
        before = len(texts(phone, "err"))
        await phone.send(t="k", combo="ctrl+a")
        await phone.pump(lambda p: len(texts(p, "err")) > before)
        assert texts(phone, "err")[-1] == LOCKED_TEXT and "SendInput" not in texts(phone, "err")[-1]
    run(scenario, inputs=Refusing())


def test_an_error_on_an_unlocked_pc_keeps_its_own_words(private_home):
    class Refusing(FakeInputs):
        def combo(self, text):
            raise OSError(5, "something else broke")

    async def scenario(client, probe, _):
        phone = await join(client)
        await phone.send(t="k", combo="ctrl+a")
        await phone.pump(lambda p: texts(p, "err"))
        assert "something else broke" in texts(phone, "err")[-1]
    run(scenario, inputs=Refusing())


# ---- locking is never done on one spoken word ------------------------------------------------------------

def test_locking_asks_first_and_warns_that_the_phone_cannot_unlock(private_home):
    async def scenario(client, _probe, acts):
        phone = await join(client)
        await phone.send(t="cmd", text="khóa máy")
        await phone.pump(lambda p: p.got("confirm"))
        ask = phone.got("confirm")[0]
        assert ask["action"] == "Khóa máy tính" and ask["details"] == LOCK_WARNING and "tại máy tính" in LOCK_WARNING
        assert acts.calls == [], "nothing is locked before the answer"
        await phone.send(t="confirm", id=ask["id"], ok=True)
        await phone.pump(lambda p: p.got("state", busy=False))
        assert acts.calls == [("lock",)] and "Đã khóa máy." in texts(phone, "pc")
    run(scenario)


@pytest.mark.parametrize("answer", ["hủy", "không"])
def test_a_spoken_no_does_not_lock(private_home, answer):
    async def scenario(client, _probe, acts):
        phone = await join(client)
        await phone.send(t="cmd", text="khóa máy")
        await phone.pump(lambda p: p.got("confirm"))
        await phone.send(t="cmd", text=answer)
        await phone.pump(lambda p: p.got("state", busy=False))
        assert acts.calls == [] and "Đã hủy, chưa khóa máy." in texts(phone, "pc")
    run(scenario)


def test_a_spoken_yes_locks(private_home):
    async def scenario(client, _probe, acts):
        phone = await join(client)
        await phone.send(t="cmd", text="khóa máy")
        await phone.pump(lambda p: p.got("confirm"))
        await phone.send(t="cmd", text="đồng ý")
        await phone.pump(lambda p: p.got("state", busy=False))
        assert acts.calls == [("lock",)]
    run(scenario)


def test_stop_cancels_a_pending_lock(private_home):
    async def scenario(client, _probe, acts):
        phone = await join(client)
        await phone.send(t="cmd", text="lock")
        await phone.pump(lambda p: p.got("confirm"))
        await phone.send(t="stop")
        await phone.pump(lambda p: p.got("state", busy=False))
        assert acts.calls == [] and texts(phone, "pc").count("Đã hủy, chưa khóa máy.") == 1
    run(scenario)


def test_a_refused_lock_is_reported_not_silent(private_home):
    class Refusing(FakeActions):
        def lock(self):
            raise actions.ActionError("Windows từ chối khóa máy.")

    async def scenario(client, _probe, _acts):
        client.app[HUB].actions = Refusing()
        phone = await join(client)
        await phone.send(t="cmd", text="khóa máy")
        await phone.pump(lambda p: p.got("confirm"))
        await phone.send(t="confirm", id=phone.got("confirm")[0]["id"], ok=True)
        await phone.pump(lambda p: p.got("state", busy=False))
        assert "Windows từ chối khóa máy." in texts(phone, "err")
    run(scenario)


# ---- the check itself ------------------------------------------------------------------------------------

@pytest.mark.skipif(sys.platform == "win32", reason="the real check only exists on Windows")
def test_the_check_says_not_locked_off_windows():
    assert actions.workstation_locked() is False


@pytest.mark.skipif(sys.platform != "win32", reason="needs the real Windows desktop")
def test_the_check_says_not_locked_on_an_ordinary_desktop():
    assert actions.workstation_locked() is False
