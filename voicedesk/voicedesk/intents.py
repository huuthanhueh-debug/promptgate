"""Instant commands: spoken phrases that map straight to one action, with no AI call and no cost.

Anything this module does not recognise with certainty returns None and goes to the AI agent.
Matching runs on accent-stripped text (so "mở" and "mo" both work); text to type is cut from the
original so its accents and capitals survive.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from .actions import APPS, FOLDERS, SITES, fold, squash


@dataclass
class Intent:
    kind: str                       # app | search_app | folder | url | search | type | keys | scroll | lock
    args: dict = field(default_factory=dict)
    say: str = ""                   # short confirmation shown and spoken on the phone


_OPEN = r"(?:hay\s+)?(?:mo|bat|khoi dong|chay|vao|truy cap|open|launch|start|go to)\s+"
_RE_FOLDER = re.compile(_OPEN + r"(?:thu muc|folder|o dia|o)\s+(?P<name>.+)$")
_RE_APP = re.compile(_OPEN + r"(?:ung dung|app|phan mem|chuong trinh)\s+(?P<name>.+)$")
_RE_SITE = re.compile(_OPEN + r"(?:trang web|website|trang|web)\s+(?P<name>.+)$")
_RE_OPEN = re.compile(_OPEN + r"(?P<name>.+)$")
_RE_DOMAIN = re.compile(r"^(?:https?://)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:/\S*)?$")
_RE_WINPATH = re.compile(r"^[a-z]:[\\/]")
_RE_SEARCH = re.compile(r"^(?:tim kiem|tim|search|tra cuu|tra)\s+(?P<q>.+?)\s+tren\s+(?P<where>google|youtube)$")
_RE_SEARCH2 = re.compile(r"^(?:google|search for|search|tim tren google|tim kiem tren google)\s+(?P<q>.+)$")
_RE_TYPE = re.compile(r"^(?:go chu|go|nhap chu|danh chu|type)\s+(?P<text>.+)$")
_RE_KEYS = re.compile(r"^(?:nhan|bam|an|press|hit)\s+(?:to hop phim\s+|to hop\s+|phim\s+)?(?P<combo>.+)$")
_RE_SCROLL = re.compile(
    r"^(?:cuon|lan|keo|scroll)\s+(?:chuot\s+|trang\s+|man hinh\s+)?"
    r"(?P<dir>xuong|len|down|up|trai|phai|left|right)(?:\s+(?P<n>\d+))?(?:\s+lan)?$")
_DEICTIC = re.compile(r"\b(?:nay|do|kia|day|dang chon|dang mo|hien tai|this|that)\b")

_DIRS = {"xuong": (0, -1), "down": (0, -1), "len": (0, 1), "up": (0, 1),
         "trai": (-1, 0), "left": (-1, 0), "phai": (1, 0), "right": (1, 0)}

# Whole-utterance shortcuts.
_PHRASES: dict[str, tuple[str, str]] = {}


def _phrase(combo: str, say: str, *names: str) -> None:
    for n in names:
        _PHRASES[n] = (combo, say)


_phrase("alt+f4", "Đã đóng cửa sổ.", "dong cua so", "dong ung dung", "close window")
_phrase("ctrl+w", "Đã đóng tab.", "dong tab", "close tab")
_phrase("ctrl+t", "Đã mở tab mới.", "tab moi", "mo tab moi", "new tab")
_phrase("ctrl+n", "Đã mở cửa sổ mới.", "cua so moi", "mo cua so moi", "new window")
_phrase("alt+tab", "Đã chuyển cửa sổ.", "chuyen cua so", "doi cua so", "cua so truoc", "switch window")
_phrase("ctrl+tab", "Đã chuyển tab.", "chuyen tab", "tab tiep theo", "tab ke tiep", "next tab")
_phrase("ctrl+shift+tab", "Đã về tab trước.", "tab truoc", "previous tab")
_phrase("win+down", "Đã thu nhỏ.", "thu nho", "thu nho cua so", "minimize")
_phrase("win+up", "Đã phóng to.", "phong to", "phong to cua so", "maximize")
_phrase("win+d", "Đã về màn hình nền.", "man hinh nen", "ve man hinh nen", "hien man hinh nen", "show desktop")
_phrase("ctrl+c", "Đã sao chép.", "sao chep", "copy")
_phrase("ctrl+v", "Đã dán.", "dan", "paste")
_phrase("ctrl+x", "Đã cắt.", "cat", "cut")
_phrase("ctrl+z", "Đã hoàn tác.", "hoan tac", "undo")
_phrase("ctrl+y", "Đã làm lại.", "lam lai", "redo")
_phrase("ctrl+a", "Đã chọn tất cả.", "chon tat ca", "chon het", "select all")
_phrase("ctrl+s", "Đã lưu.", "luu", "luu lai", "save")
_phrase("f5", "Đã tải lại.", "tai lai", "tai lai trang", "lam moi", "refresh", "reload")
_phrase("alt+left", "Đã quay lại.", "quay lai", "tro lai", "tro ve", "go back", "back")
_phrase("alt+right", "Đã tiến tới.", "tien toi", "di toi", "go forward", "forward")
_phrase("ctrl+f", "Đã mở ô tìm kiếm.", "tim trong trang", "find")
_phrase("enter", "Đã nhấn Enter.", "xuong dong", "enter")
_phrase("esc", "Đã nhấn Esc.", "thoat", "escape")
_phrase("f11", "Đã bật toàn màn hình.", "toan man hinh", "full screen", "fullscreen")
_phrase("win", "Đã mở Start.", "mo start", "menu start", "start menu")
_phrase("ctrl+end", "Đã xuống cuối trang.", "xuong cuoi trang", "cuoi trang", "cuon xuong cuoi")
_phrase("ctrl+home", "Đã lên đầu trang.", "len dau trang", "dau trang", "cuon len dau")
_phrase("volumeup", "Đã tăng âm lượng.", "tang am luong", "to len", "volume up")
_phrase("volumedown", "Đã giảm âm lượng.", "giam am luong", "nho lai", "volume down")
_phrase("mute", "Đã tắt hoặc bật tiếng.", "tat tieng", "bat tieng", "mute")
_phrase("playpause", "Đã phát hoặc tạm dừng.", "tam dung nhac", "phat nhac", "play", "pause")

_LOCK = {"khoa may", "khoa man hinh", "khoa may tinh", "lock", "lock screen", "lock the computer"}

# Spoken key names -> names inputs.parse_combo understands.
_KEYWORDS = {
    "control": "ctrl", "ctrl": "ctrl", "con tron": "ctrl", "alt": "alt", "shift": "shift", "sip": "shift",
    "windows": "win", "window": "win", "win": "win", "cua so": "win",
    "enter": "enter", "en to": "enter", "tab": "tab", "escape": "esc", "esc": "esc",
    "backspace": "backspace", "xoa lui": "backspace", "delete": "delete", "xoa": "delete",
    "space": "space", "cach": "space", "dau cach": "space", "phim cach": "space",
    "len": "up", "xuong": "down", "trai": "left", "phai": "right",
    "mui ten len": "up", "mui ten xuong": "down", "mui ten trai": "left", "mui ten phai": "right",
    "up": "up", "down": "down", "left": "left", "right": "right",
    "home": "home", "end": "end", "page up": "page_up", "page down": "page_down",
    "insert": "insert", "print screen": "print_screen",
}
_MODS = {"ctrl", "alt", "shift", "win"}
_KEYWORD_RE = re.compile(
    r"\s*(?:" + "|".join(sorted((re.escape(k) for k in _KEYWORDS), key=len, reverse=True))
    + r"|f(?:1[0-2]|[1-9])|[a-z0-9])(?:\s*(?:\+|cong|plus|va)\s*|\s+|$)")


def spoken_combo(text: str) -> str | None:
    """'control c', 'alt + tab', 'windows d' -> 'ctrl+c', 'alt+tab', 'win+d'. None unless every word is a key."""
    s = squash(text).strip(" .")
    keys: list[str] = []
    pos = 0
    while pos < len(s):
        m = _KEYWORD_RE.match(s, pos)
        if not m:
            return None
        token = re.sub(r"\s*(?:\+|cong|plus|va)\s*$", "", m.group(0)).strip()
        keys.append(_KEYWORDS.get(token, token))
        pos = m.end()
    if not keys or len(keys) > 4:
        return None
    # A chord is modifiers plus at most one other key, pressed last. "nhấn a b c" is not a chord.
    if any(k not in _MODS for k in keys[:-1]) or len(set(keys)) != len(keys):
        return None
    return "+".join(keys)


def parse(text: str, actions) -> Intent | None:
    """Return the instant action for a spoken command, or None when the AI agent should take it."""
    original = " ".join(text.split()).strip(" .!?,;")
    if not original:
        return None
    s = fold(original)              # same length as `original`

    if s in _LOCK:
        return Intent("lock", say="Đã khóa máy.")
    if s in _PHRASES:
        combo, say = _PHRASES[s]
        return Intent("keys", {"combo": combo}, say)

    m = _RE_SCROLL.match(s)
    if m:
        dx, dy = _DIRS[m["dir"]]
        n = min(int(m["n"] or 1), 20) * 5
        return Intent("scroll", {"dx": dx * n, "dy": dy * n}, "Đã cuộn.")

    m = _RE_SEARCH.match(s) or _RE_SEARCH2.match(s)
    if m:
        where = m.groupdict().get("where") or "google"
        q = original[m.start("q"):m.end("q")]
        return Intent("search", {"query": q, "where": where}, f"Đang tìm “{q}” trên {where.capitalize()}.")

    # "gõ ..." types literally. English "go to ..." is an open command, handled below.
    m = _RE_TYPE.match(s)
    if m and not s.startswith("go to "):
        typed = original[m.start("text"):m.end("text")]
        return Intent("type", {"text": typed}, "Đã gõ.")

    m = _RE_KEYS.match(s)
    if m:
        combo = spoken_combo(m["combo"])
        if combo:
            return Intent("keys", {"combo": combo}, f"Đã nhấn {combo}.")
        return None                 # "nhấn nút Gửi" needs eyes: AI

    # A name the user gave an app wins, even when it starts with a word like "phần mềm" or "thư mục".
    m = _RE_OPEN.match(s)
    if m and squash(m["name"]) in {squash(k) for k in actions.cfg.apps}:
        name = original[m.start("name"):m.end("name")]
        return Intent("app", {"name": name}, f"Đã mở {name}.")

    m = _RE_FOLDER.match(s)
    if m:
        name = original[m.start("name"):m.end("name")]
        if _DEICTIC.search(m["name"]):
            return None             # "mở thư mục này" refers to something on screen: AI
        found = actions.find_folder(name)
        return Intent("folder", {"path": found}, f"Đã mở thư mục {name}.") if found else None

    m = _RE_APP.match(s)
    if m:
        name = original[m.start("name"):m.end("name")]
        if _DEICTIC.search(m["name"]):
            return None
        if actions.known_app(name):
            return Intent("app", {"name": name}, f"Đã mở {name}.")
        if len(name.split()) <= 3:
            return Intent("search_app", {"name": name}, f"Đang mở {name}.")
        return None

    m = _RE_SITE.match(s)
    if m:
        key = " ".join(m["name"].split())
        if key in SITES:
            return Intent("url", {"url": SITES[key]}, f"Đã mở {key}.")
        if _RE_DOMAIN.match(key):
            return Intent("url", {"url": original[m.start("name"):m.end("name")]}, f"Đã mở {key}.")
        return None

    m = _RE_OPEN.match(s)
    if m:
        name = original[m.start("name"):m.end("name")]
        key = " ".join(m["name"].split())
        if actions.known_app(name):
            return Intent("app", {"name": name}, f"Đã mở {name}.")
        if key in SITES:
            return Intent("url", {"url": SITES[key]}, f"Đã mở {key}.")
        if _RE_DOMAIN.match(key):
            return Intent("url", {"url": name}, f"Đã mở {key}.")
        if key in FOLDERS or _RE_WINPATH.match(key) or any(squash(k) == key for k in actions.cfg.folders):
            found = actions.find_folder(name)
            if found:
                return Intent("folder", {"path": found}, f"Đã mở thư mục {name}.")
    return None


def run(intent: Intent, actions, inputs) -> str:
    """Carry out an instant action (blocking) and return what to tell the user."""
    a = intent.args
    if intent.kind == "app":
        actions.open_app(a["name"])
    elif intent.kind == "search_app":
        actions.start_search(a["name"])
    elif intent.kind == "folder":
        actions.open_path(a["path"])
    elif intent.kind == "url":
        actions.open_url(a["url"])
    elif intent.kind == "search":
        actions.web_search(a["query"], a["where"])
    elif intent.kind == "type":
        inputs.type_text(a["text"])
    elif intent.kind == "keys":
        inputs.combo(a["combo"])
    elif intent.kind == "scroll":
        inputs.scroll(a["dx"], a["dy"])
    elif intent.kind == "lock":
        actions.lock()
    else:
        raise ValueError(f"unknown intent: {intent.kind}")
    return intent.say


__all__ = ["Intent", "parse", "run", "spoken_combo", "APPS"]
