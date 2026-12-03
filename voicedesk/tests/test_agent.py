"""The AI loop, driven by a scripted stand-in for the Claude API (no key, no network, no cost).

These tests pin the wire contract of `computer_toolset_20260801` as documented: one result per call,
`toolset_name` echoed, calls run in order, nothing runs after a failure.
"""
from __future__ import annotations

import asyncio
from types import SimpleNamespace

import anthropic
import pytest
from fakes import FakeActions, FakeClaude, FakeInputs, FakeScreen, custom, done, reply, results_of, text, tool

from voicedesk.agent import FALLBACK_BETA, HALT, Agent, AgentError
from voicedesk.config import Config


class Rig:
    def __init__(self, script, *, screen=None, answers=(), beta_error=None, **cfg):
        self.cfg = Config(token="x" * 43, **cfg)
        self.inputs, self.actions, self.screen = FakeInputs(), FakeActions(), screen or FakeScreen()
        self.claude = FakeClaude(script, beta_error=beta_error)
        self.events: list[dict] = []
        self.asked: list[tuple[str, str]] = []
        self._answers = list(answers)
        self.agent = Agent(self.cfg, self.screen, self.inputs, self.actions, run_io=self._io, emit=self._emit,
                           confirm=self._confirm, client=self.claude, settle=0)

    async def _io(self, fn, *args):
        return fn(*args)

    async def _emit(self, ev):
        self.events.append(ev)

    async def _confirm(self, action, details):
        self.asked.append((action, details))
        return self._answers.pop(0)

    def run(self, command="làm việc này"):
        return asyncio.run(self.agent.run(command))


REQUEST = SimpleNamespace(method="POST", url="https://api.anthropic.com/v1/messages")


def api_error(cls, status, message):
    """An SDK error as the API would raise it. A stand-in response keeps the test off the SDK's HTTP library."""
    response = SimpleNamespace(request=REQUEST, status_code=status, headers={})
    return cls(message, response=response, body={"error": {"message": message}})


def test_request_matches_the_documented_shape():
    rig = Rig([done("Đã xong.")])
    assert rig.run("mở báo cáo") == "Đã xong."
    req = rig.claude.requests[0]
    assert req["_route"] == "beta" and req["betas"] == [FALLBACK_BETA] and req["fallbacks"] == "default"
    assert req["model"] == "claude-opus-5-5" and req["output_config"] == {"effort": "medium"}
    assert req["tools"][0] == {"type": "computer_toolset_20260801"}, "no name, no display size, no beta header"
    assert [t["name"] for t in req["tools"][1:]] == ["open_app", "open_path", "open_url", "request_confirmation"]
    first = req["messages"][0]["content"]
    assert first[0] == {"type": "text", "text": "mở báo cáo"} and first[1]["type"] == "image", "instruction before screenshot"
    assert "thinking" not in req and "tool_choice" not in req


def test_calls_run_in_order_and_every_result_echoes_the_toolset():
    click, typing, shot = tool("left_click", {"coordinate": [640, 360]}), tool("type", {"text": "Xin chào"}), tool("screenshot")
    rig = Rig([reply(text("Tôi bắt đầu."), click, typing), reply(shot), done("Xong.")])
    assert rig.run() == "Xong."
    assert rig.inputs.calls[:2] == [("click", 640, 360, "left", 1, None), ("type", "Xin chào")]

    first = results_of(rig.claude.requests[1])
    assert [r["tool_use_id"] for r in first] == [click.id, typing.id]
    assert all(r["toolset_name"] == "computer" and "is_error" not in r for r in first)
    assert [c["type"] for c in first[0]["content"]] == ["text"]
    assert [c["type"] for c in first[1]["content"]] == ["text", "image"], "fresh screenshot rides on the last result"

    second = results_of(rig.claude.requests[2])
    assert [c["type"] for c in second[0]["content"]] == ["image"], "a screenshot call is not followed by a second image"
    assert [e["text"] for e in rig.events if e["ev"] == "step"] == ["Nhấp (640, 360)", "Gõ: Xin chào"]
    assert rig.inputs.calls[-1] == ("release",)


def test_model_pixels_are_scaled_back_to_the_real_screen():
    # A 2560x1440 monitor placed at (100, 50), shown to the model at half size.
    rig = Rig([reply(tool("left_click", {"coordinate": [640, 360]}), tool("cursor_position")), done("ok")],
              screen=FakeScreen(2560, 1440, left=100, top=50), agent_max_edge=1280)
    rig.run()
    assert rig.inputs.calls[0] == ("click", 100 + 1280, 50 + 720, "left", 1, None)
    position = results_of(rig.claude.requests[1])[1]["content"][0]["text"]
    assert position == "X=640, Y=360", "cursor position is reported in the model's own pixels"


def test_a_failed_call_stops_the_rest_of_the_turn():
    bad, never, also_never = tool("left_click", {"coordinate": [99999, 5]}), tool("type", {"text": "x"}), custom("open_app", {"name": "excel"})
    rig = Rig([reply(bad, never, also_never), done("Tôi sẽ thử cách khác.")])
    rig.run()
    r = results_of(rig.claude.requests[1])
    assert r[0]["is_error"] and "outside" in r[0]["content"][0]["text"]
    assert r[1]["is_error"] and r[1]["content"] == [{"type": "text", "text": HALT}] and r[1]["toolset_name"] == "computer"
    assert r[2]["is_error"] and "toolset_name" not in r[2]
    assert "type" not in rig.inputs.names() and rig.actions.calls == []
    assert all(c["type"] != "image" for res in r for c in res["content"]), "no screenshot after a failed turn"


def test_modifiers_scroll_drag_and_keys_reach_the_pc():
    rig = Rig([reply(tool("left_click", {"coordinate": [10, 10], "text": "shift"}),
                     tool("scroll", {"coordinate": [100, 100], "scroll_direction": "down", "scroll_amount": 4}),
                     tool("left_click_drag", {"start_coordinate": [5, 5], "coordinate": [50, 60]}),
                     tool("key", {"text": "ctrl+s", "repeat": 2}),
                     tool("double_click", {"coordinate": [7, 8]}),
                     tool("zoom", {"region": [0, 0, 200, 100]})), done("ok")])
    rig.run()
    assert rig.inputs.calls[:5] == [("click", 10, 10, "left", 1, "shift"), ("scroll", 0, -4, 100, 100, None),
                                    ("drag", 5, 5, 50, 60, None), ("combo", "ctrl+s", 2), ("click", 7, 8, "left", 2, None)]


def test_confirmation_approved_then_declined():
    ask = custom("request_confirmation", {"action": "Gửi email", "details": "Đến: ketoan@example.com"})
    send = tool("left_click", {"coordinate": [1, 1]})
    rig = Rig([reply(ask), reply(send), done("Đã gửi.")], answers=[True])
    assert rig.run() == "Đã gửi."
    assert rig.asked == [("Gửi email", "Đến: ketoan@example.com")]
    assert results_of(rig.claude.requests[1])[0]["content"][0]["text"] == "approved"

    rig = Rig([reply(custom("request_confirmation", {"action": "Xóa tệp", "details": "bao-cao.xlsx"})), done("Đã hủy.")], answers=[False])
    assert rig.run() == "Đã hủy."
    assert results_of(rig.claude.requests[1])[0]["content"][0]["text"].startswith("declined")
    assert "click" not in rig.inputs.names()


def test_confirm_always_asks_before_any_action_but_not_before_looking():
    rig = Rig([reply(tool("screenshot")), reply(tool("left_click", {"coordinate": [3, 4]}), tool("type", {"text": "a"})), done("Dừng.")],
              answers=[False], confirm="always")
    rig.run()
    assert len(rig.asked) == 1 and "Nhấp (3, 4)" in rig.asked[0][1]
    declined = results_of(rig.claude.requests[2])
    assert all(r["is_error"] for r in declined) and rig.inputs.names() == ["release"]


def test_custom_tools_and_their_errors():
    rig = Rig([reply(custom("open_app", {"name": "outlook"}), custom("open_url", {"url": "https://example.com"})), done("ok")])
    rig.run()
    assert rig.actions.calls == [("open_app", "outlook"), ("open_url", "https://example.com")]
    assert [e["text"] for e in rig.events] == ["Mở ứng dụng outlook", "Mở trang https://example.com"]

    rig = Rig([reply(custom("no_such_tool")), done("ok")])
    rig.run()
    assert results_of(rig.claude.requests[1])[0]["is_error"]


def test_refusal_cut_off_pause_and_step_limit():
    assert "từ chối" in Rig([reply(text("Không."), stop="refusal")]).run()
    assert "cắt giữa chừng" in Rig([reply(stop="max_tokens")]).run()
    assert Rig([reply(text("đang làm"), stop="pause_turn"), done("Xong rồi.")]).run() == "Xong rồi."
    rig = Rig([reply(tool("wait", {"duration": 0})) for _ in range(3)], max_steps=3)
    assert "Đã dừng sau 3 bước" in rig.run()


def test_falls_back_to_the_plain_route_when_fallbacks_are_not_accepted():
    rig = Rig([done("Đã xong."), done("Lần hai.")], beta_error=api_error(anthropic.BadRequestError, 400, "fallbacks: not supported for this model"))
    assert rig.run() == "Đã xong."
    assert rig.claude.requests[0]["_route"] == "plain" and "fallbacks" not in rig.claude.requests[0]
    assert any(e["ev"] == "note" for e in rig.events)
    rig.run()
    assert rig.claude.requests[1]["_route"] == "plain", "remembered for the rest of the session"


@pytest.mark.parametrize("error, says", [
    (api_error(anthropic.AuthenticationError, 401, "invalid x-api-key"), "Khóa API Claude không hợp lệ"),
    (api_error(anthropic.RateLimitError, 429, "slow down"), "giới hạn tốc độ"),
    (api_error(anthropic.NotFoundError, 404, "model"), "Không tìm thấy model"),
    (api_error(anthropic.InternalServerError, 500, "boom"), "báo lỗi 500"),
    (anthropic.APIConnectionError(request=REQUEST), "không kết nối được"),
])
def test_api_failures_become_plain_vietnamese(error, says):
    rig = Rig([error], fallbacks=False)
    with pytest.raises(AgentError, match=says):
        rig.run()
    assert rig.inputs.calls[-1] == ("release",), "nothing is left held down"


def test_earlier_commands_are_remembered_as_text_only():
    rig = Rig([done("Đã mở Outlook."), done("Đã trả lời.")])
    rig.run("mở Outlook")
    rig.run("trả lời thư đầu tiên")
    second = rig.claude.requests[1]["messages"]
    assert len(second) == 1 and "mở Outlook" in second[0]["content"][0]["text"] and "Đã mở Outlook." in second[0]["content"][0]["text"]
    assert sum(1 for b in second[0]["content"] if b["type"] == "image") == 1, "old screenshots are not resent"


def test_stopping_mid_run_releases_the_keyboard_and_mouse():
    async def hang(_request):
        await asyncio.sleep(30)

    async def scenario():
        rig = Rig([hang])
        task = asyncio.create_task(rig.agent.run("việc dài"))
        await asyncio.sleep(0.05)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        return rig

    assert asyncio.run(scenario()).inputs.calls == [("release",)]
