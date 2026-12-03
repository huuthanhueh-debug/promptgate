"""Spoken phrases that must run instantly, and the ones that must be left to the AI."""
from __future__ import annotations

import sys

import pytest
from fakes import FakeInputs

from voicedesk import intents
from voicedesk.actions import ActionError, Actions, fold, squash
from voicedesk.config import Config


@pytest.fixture
def actions():
    return Actions(Config(token="x" * 43, apps={"Phần mềm lễ tân": "C:/PMS/pms.exe"}, folders={"Báo cáo": "D:/Reports"}), FakeInputs())


@pytest.mark.parametrize("said, kind, args", [
    ("mở Outlook", "app", {"name": "Outlook"}),
    ("Mở outlook.", "app", {"name": "outlook"}),
    ("mo chrome", "app", {"name": "chrome"}),
    ("hãy mở ứng dụng Zalo", "app", {"name": "Zalo"}),
    ("bật excel", "app", {"name": "excel"}),
    ("open Word", "app", {"name": "Word"}),
    ("mở Phần mềm lễ tân", "app", {"name": "Phần mềm lễ tân"}),
    ("mở phần mềm Phần mềm lễ tân", "app", {"name": "Phần mềm lễ tân"}),
    ("mở ứng dụng Sổ Tay Mới", "search_app", {"name": "Sổ Tay Mới"}),
    ("mở trang youtube", "url", {"url": "https://www.youtube.com"}),
    ("mở chatgpt", "url", {"url": "https://chatgpt.com"}),
    ("vào claude", "url", {"url": "https://claude.ai"}),
    ("go to google.com", "url", {"url": "google.com"}),
    ("mở trang web vnexpress.net", "url", {"url": "vnexpress.net"}),
    ("tìm khách sạn Đà Nẵng trên google", "search", {"query": "khách sạn Đà Nẵng", "where": "google"}),
    ("tìm nhạc không lời trên youtube", "search", {"query": "nhạc không lời", "where": "youtube"}),
    ("gõ Xin chào, tôi là Quản Lý", "type", {"text": "Xin chào, tôi là Quản Lý"}),
    ("type Hello World", "type", {"text": "Hello World"}),
    ("nhấn control c", "keys", {"combo": "ctrl+c"}),
    ("bấm alt tab", "keys", {"combo": "alt+tab"}),
    ("nhấn enter", "keys", {"combo": "enter"}),
    ("nhấn phím f5", "keys", {"combo": "f5"}),
    ("nhấn tổ hợp phím control shift s", "keys", {"combo": "ctrl+shift+s"}),
    ("press windows d", "keys", {"combo": "win+d"}),
    ("đóng cửa sổ", "keys", {"combo": "alt+f4"}),
    ("sao chép", "keys", {"combo": "ctrl+c"}),
    ("Chọn tất cả", "keys", {"combo": "ctrl+a"}),
    ("tab mới", "keys", {"combo": "ctrl+t"}),
    ("màn hình nền", "keys", {"combo": "win+d"}),
    ("cuộn xuống", "scroll", {"dx": 0, "dy": -5}),
    ("cuộn lên 3 lần", "scroll", {"dx": 0, "dy": 15}),
    ("scroll down 2", "scroll", {"dx": 0, "dy": -10}),
    ("khóa máy", "lock", {}),
])
def test_instant_commands(actions, said, kind, args):
    intent = intents.parse(said, actions)
    assert intent is not None, f"{said!r} should run instantly"
    assert intent.kind == kind
    for key, value in args.items():
        assert intent.args[key] == value
    assert intent.say


@pytest.mark.parametrize("said", [
    "",
    "   ",
    "mở thư mục này",                                   # points at something on screen
    "mở file đang chọn",
    "nhấn nút Gửi",                                     # needs eyes
    "nhấn a b c",                                       # not a key chord
    "gửi email cho kế toán báo cáo doanh thu tuần",
    "mở file báo cáo trong Outlook rồi chuyển tiếp cho phòng nhân sự",
    "trả lời thư mới nhất là tôi sẽ họp lúc 3 giờ",
    "mở ứng dụng cái gì đó có tên rất dài mà tôi không nhớ",
    "tóm tắt trang web đang mở",
])
def test_left_to_the_ai(actions, said):
    assert intents.parse(said, actions) is None


def test_named_folders(actions):
    intent = intents.parse("mở thư mục Tải xuống", actions)
    assert intent.kind == "folder"
    assert intent.args["path"] == ("shell:Downloads" if sys.platform == "win32" else intent.args["path"])
    assert "ownloads" in intent.args["path"]
    assert intents.parse("mở thư mục báo cáo", actions).args["path"] == "D:/Reports"     # the user's own name wins
    assert intents.parse("mở thư mục Không Hề Tồn Tại 9731", actions) is None


def test_accents_and_case_do_not_matter():
    assert fold("Đặng Thị Ánh") == "dang thi anh"
    assert len(fold("Mở thư mục Tải xuống")) == len("Mở thư mục Tải xuống")
    assert squash("  MỞ   Outlook ") == "mo outlook"


def test_spoken_key_combinations():
    assert intents.spoken_combo("control c") == "ctrl+c"
    assert intents.spoken_combo("Ctrl + Shift + T") == "ctrl+shift+t"
    assert intents.spoken_combo("alt cộng f4") == "alt+f4"
    assert intents.spoken_combo("mũi tên xuống") == "down"
    assert intents.spoken_combo("a b") is None
    assert intents.spoken_combo("nút gửi") is None
    assert intents.spoken_combo("control control") is None


def test_run_dispatches_to_the_pc(actions):
    inp = actions.inputs
    assert intents.run(intents.parse("gõ Kính gửi", actions), actions, inp) == "Đã gõ."
    intents.run(intents.parse("nhấn control s", actions), actions, inp)
    intents.run(intents.parse("cuộn xuống 2", actions), actions, inp)
    assert inp.calls == [("type", "Kính gửi"), ("combo", "ctrl+s", 1), ("scroll", 0, -10, None, None, None)]


def test_only_web_addresses_can_be_opened(actions):
    assert actions.normalize_url("example.com/a") == "https://example.com/a"
    for bad in ("file:///C:/Windows/system32", "javascript://alert(1)", "ms-settings://x", "http://", "exa mple.com"):
        with pytest.raises(ActionError):
            actions.normalize_url(bad)
