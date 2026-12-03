"""VoiceDesk host for the end-to-end test: the real server, screen capture and input injection, with
the Claude API replaced by a scripted stand-in so the run needs no API key and costs nothing.

The stand-in decides nothing by itself: it replays fixed tool calls. It proves the plumbing between the
phone, the agent loop and the PC, not the model's judgement.
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace as NS

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from aiohttp import web  # noqa: E402

from voicedesk import config  # noqa: E402
from voicedesk.auth import Gate  # noqa: E402
from voicedesk.server import HUB, make_app  # noqa: E402

TARGETS = json.loads(os.environ["VD_E2E_TARGETS"])      # element name -> [x, y] in screen pixels


def text(s):
    return NS(type="text", text=s)


def tool(name, input=None, toolset="computer", n=[0]):
    n[0] += 1
    return NS(type="tool_use", id=f"toolu_{n[0]:03d}", name=name, input=input or {}, toolset_name=toolset)


def reply(*blocks, stop="tool_use"):
    return NS(content=list(blocks), stop_reason=stop)


def last_result(messages) -> str:
    """Text of the last tool result the 'model' received."""
    for block in reversed(messages[-1]["content"]):
        if isinstance(block, dict) and block.get("type") == "tool_result":
            return " ".join(c.get("text", "") for c in block["content"] if c.get("type") == "text")
    return ""


class ScriptedClaude:
    """Answers like the Messages API would, from a fixed script chosen by the command text."""

    def __init__(self) -> None:
        self.calls: list[dict] = []
        self.beta = NS(messages=NS(create=self._create))
        self.messages = NS(create=self._create)

    async def _create(self, **kw):
        self.calls.append(kw)
        messages = kw["messages"]
        command = messages[0]["content"][0]["text"].lower()
        turn = sum(1 for m in messages if m["role"] == "assistant")

        if "chờ" in command:                             # a long task, for testing the Stop button
            await asyncio.sleep(60)
            return reply(text("Xong."), stop="end_turn")

        steps = [
            reply(text("Tôi sẽ soạn thư theo yêu cầu."),
                  tool("left_click", {"coordinate": TARGETS["subject"]}),
                  tool("type", {"text": "Báo cáo doanh thu tuần"})),
            reply(tool("left_click", {"coordinate": TARGETS["body"]}),
                  tool("type", {"text": "Kính gửi phòng Kế toán,\nXin gửi báo cáo doanh thu tuần này."})),
            reply(tool("request_confirmation",
                       {"action": "Gửi email", "details": "Đến: ketoan@example.com\nTiêu đề: Báo cáo doanh thu tuần"},
                       toolset=None)),
        ]
        if turn < len(steps):
            return steps[turn]
        if turn == len(steps):
            if last_result(messages).startswith("approved"):
                return reply(tool("left_click", {"coordinate": TARGETS["send"]}))
            return reply(text("Đã hủy theo yêu cầu, thư vẫn là bản nháp."), stop="end_turn")
        return reply(text("Đã gửi thư báo cáo doanh thu tuần cho phòng Kế toán."), stop="end_turn")


async def main() -> None:
    if not os.environ.get("VD_E2E_NO_KEY"):                            # "no key yet" is its own scenario
        os.environ.setdefault("ANTHROPIC_API_KEY", "not-a-real-key")  # only so the host reports AI as available
    cfg = config.load()
    cfg.port = int(os.environ.get("VD_E2E_PORT", "8791"))
    app = make_app(cfg, agent_client=ScriptedClaude(), log=lambda *_: None, ai_poll=0.5)
    if os.environ.get("VD_E2E_LOCK"):                                  # a lockout short enough to sit through
        app[HUB].gate = Gate(cfg.token, base_lock=float(os.environ["VD_E2E_LOCK"]))
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    await web.TCPSite(runner, "127.0.0.1", cfg.port).start()
    print(f"READY {cfg.port} {cfg.token}", flush=True)
    try:
        await asyncio.Event().wait()
    finally:
        await runner.cleanup()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
