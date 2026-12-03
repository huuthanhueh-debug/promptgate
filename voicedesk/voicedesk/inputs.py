"""Mouse and keyboard injection.

pynput drives the mouse and key combinations. Typing text on Windows goes through our own SendInput
call instead: pynput sends plain letters as real key presses, and a Vietnamese input method (Unikey,
EVKey) in Telex mode would then rewrite them ("as" -> "á"). Sending every character as a Unicode
packet bypasses the input method.
"""
from __future__ import annotations

import sys
import threading
import time
import unicodedata

from pynput.keyboard import Controller as Keyboard
from pynput.keyboard import Key, KeyCode
from pynput.mouse import Button
from pynput.mouse import Controller as Mouse

BUTTONS = {"left": Button.left, "right": Button.right, "middle": Button.middle}

_NAMED = {
    "return": "enter", "enter": "enter", "kp_enter": "enter",
    "tab": "tab", "escape": "esc", "esc": "esc",
    "backspace": "backspace", "delete": "delete", "del": "delete", "insert": "insert",
    "space": "space", "spacebar": "space",
    "up": "up", "down": "down", "left": "left", "right": "right",
    "home": "home", "end": "end",
    "page_up": "page_up", "pageup": "page_up", "prior": "page_up", "pgup": "page_up",
    "page_down": "page_down", "pagedown": "page_down", "next": "page_down", "pgdn": "page_down",
    "ctrl": "ctrl", "control": "ctrl", "control_l": "ctrl_l", "control_r": "ctrl_r",
    "alt": "alt", "alt_l": "alt_l", "alt_r": "alt_r", "option": "alt",
    "shift": "shift", "shift_l": "shift_l", "shift_r": "shift_r",
    "super": "cmd", "super_l": "cmd", "super_r": "cmd_r", "win": "cmd", "windows": "cmd",
    "cmd": "cmd", "command": "cmd", "meta": "cmd",
    "caps_lock": "caps_lock", "capslock": "caps_lock",
    "print": "print_screen", "printscreen": "print_screen", "print_screen": "print_screen",
    "menu": "menu",
    "volumeup": "media_volume_up", "audioraisevolume": "media_volume_up",
    "volumedown": "media_volume_down", "audiolowervolume": "media_volume_down",
    "mute": "media_volume_mute", "audiomute": "media_volume_mute",
    "playpause": "media_play_pause", "audioplay": "media_play_pause",
    "medianext": "media_next", "audionext": "media_next",
    "mediaprev": "media_previous", "audioprev": "media_previous",
}
_SYMBOLS = {
    "plus": "+", "minus": "-", "equal": "=", "comma": ",", "period": ".", "slash": "/",
    "backslash": "\\", "semicolon": ";", "apostrophe": "'", "grave": "`",
    "bracketleft": "[", "bracketright": "]",
}
MODIFIERS = {"ctrl", "ctrl_l", "ctrl_r", "alt", "alt_l", "alt_r", "shift", "shift_l", "shift_r", "cmd", "cmd_r"}


class KeyError_(ValueError):
    """A key name that this machine cannot press."""


def parse_combo(text: str) -> list:
    """'ctrl+shift+s', 'Return', 'alt+Tab' -> pynput keys, in press order."""
    raw = text.strip()
    if not raw:
        raise KeyError_("empty key")
    parts = raw.replace(" ", "").split("+")
    if raw == "+" or raw.endswith("++"):            # "ctrl++" means Ctrl and the plus key
        parts = [p for p in parts if p] + ["plus"]
    keys = []
    for part in parts:
        if not part:
            raise KeyError_(f"bad key combination: {text!r}")
        low = part.lower()
        if low in _NAMED:
            key = getattr(Key, _NAMED[low], None)
            if key is None:
                raise KeyError_(f"key not available here: {part}")
            keys.append(key)
        elif len(low) > 1 and low[0] == "f" and low[1:].isdigit() and hasattr(Key, low):
            keys.append(getattr(Key, low))
        elif low in _SYMBOLS:
            keys.append(KeyCode.from_char(_SYMBOLS[low]))
        elif len(part) == 1:
            keys.append(KeyCode.from_char(low))
        else:
            raise KeyError_(f"unknown key: {part}")
    return keys


def modifier_keys(text: str | None) -> list:
    """Modifiers to hold during a click or scroll ('shift', 'ctrl+shift'); anything else is rejected."""
    if not text:
        return []
    keys = parse_combo(text)
    names = {k.name for k in keys if isinstance(k, Key)}
    if len(names) != len(keys) or not names <= MODIFIERS:
        raise KeyError_(f"only modifier keys can be held during a click: {text!r}")
    return keys


class Inputs:
    """All calls block; the server runs them one at a time on a single worker thread."""

    def __init__(self, typing: str = "unicode") -> None:
        self.mouse = Mouse()
        self.kb = Keyboard()
        self.typing = typing
        # A second connection just for reading the pointer, so the live picture can show the cursor
        # from another thread while a long action holds the input thread.
        self._reader = Mouse()
        self._reader_lock = threading.Lock()

    # ---- mouse -------------------------------------------------------------------------------

    def position(self) -> tuple[int, int]:
        """Where the pointer is. Safe to call from any thread."""
        with self._reader_lock:
            x, y = self._reader.position
        return int(x), int(y)

    def move(self, x: int, y: int) -> None:
        self.mouse.position = (x, y)

    def move_rel(self, dx: float, dy: float) -> None:
        x, y = self.mouse.position
        self.mouse.position = (int(x + dx), int(y + dy))

    def down(self, button: str = "left") -> None:
        self.mouse.press(BUTTONS[button])

    def up(self, button: str = "left") -> None:
        self.mouse.release(BUTTONS[button])

    def click(self, x: int | None = None, y: int | None = None, button: str = "left", count: int = 1,
              mods: str | None = None) -> None:
        held = modifier_keys(mods)
        if x is not None and y is not None:
            self.move(x, y)
            time.sleep(0.03)
        self._press_all(held)
        try:
            self.mouse.click(BUTTONS[button], max(1, min(int(count), 3)))
        finally:
            self._release_all(held)

    def drag(self, x0: int, y0: int, x1: int, y1: int, mods: str | None = None) -> None:
        held = modifier_keys(mods)
        self.move(x0, y0)
        time.sleep(0.05)
        self._press_all(held)
        self.mouse.press(Button.left)
        try:
            steps = 12
            for i in range(1, steps + 1):       # apps ignore a drag that teleports
                self.move(int(x0 + (x1 - x0) * i / steps), int(y0 + (y1 - y0) * i / steps))
                time.sleep(0.012)
            time.sleep(0.05)
        finally:
            self.mouse.release(Button.left)
            self._release_all(held)

    def scroll(self, dx: int, dy: int, x: int | None = None, y: int | None = None, mods: str | None = None) -> None:
        """dy > 0 scrolls up, dx > 0 scrolls right, in wheel clicks."""
        held = modifier_keys(mods)
        if x is not None and y is not None:
            self.move(x, y)
            time.sleep(0.02)
        self._press_all(held)
        try:
            self.mouse.scroll(int(dx), int(dy))
        finally:
            self._release_all(held)

    # ---- keyboard ----------------------------------------------------------------------------

    def _press_all(self, keys: list) -> None:
        for k in keys:
            self.kb.press(k)

    def _release_all(self, keys: list) -> None:
        for k in reversed(keys):
            self.kb.release(k)

    def combo(self, text: str, repeat: int = 1) -> None:
        keys = parse_combo(text)
        for _ in range(max(1, min(int(repeat), 100))):
            self._press_all(keys)
            time.sleep(0.02)
            self._release_all(keys)
            time.sleep(0.02)

    def hold(self, text: str, duration: float) -> None:
        keys = parse_combo(text)
        self._press_all(keys)
        try:
            time.sleep(max(0.0, min(float(duration), 30.0)))
        finally:
            self._release_all(keys)

    def type_text(self, text: str) -> None:
        text = unicodedata.normalize("NFC", text).replace("\r\n", "\n").replace("\r", "\n")
        if not text:
            return
        if self.typing == "paste" and "\n" not in text and self._paste(text):
            return
        if sys.platform == "win32":
            _win_type(text)
        else:
            self.kb.type(text)

    def _paste(self, text: str) -> bool:
        try:
            import pyperclip
            try:
                previous = pyperclip.paste()
            except Exception:
                previous = None
            pyperclip.copy(text)
        except Exception:
            return False        # no clipboard here: fall back to key events
        time.sleep(0.05)
        self.combo("ctrl+v")
        time.sleep(0.25)        # let the app read the clipboard before it is restored
        if previous is not None:
            try:
                pyperclip.copy(previous)
            except Exception:
                pass
        return True

    def release_everything(self) -> None:
        """Called when a run is stopped half-way: never leave a button or modifier held down."""
        for b in BUTTONS.values():
            try:
                self.mouse.release(b)
            except Exception:
                pass
        for name in ("ctrl", "alt", "shift", "cmd"):
            try:
                self.kb.release(getattr(Key, name))
            except Exception:
                pass


# ---- Windows: Unicode typing through SendInput ---------------------------------------------------

if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes

    _ULONG_PTR = ctypes.c_size_t
    _INPUT_KEYBOARD = 1
    _KEYEVENTF_KEYUP = 0x0002
    _KEYEVENTF_UNICODE = 0x0004
    _VK_RETURN, _VK_TAB = 0x0D, 0x09

    class _KEYBDINPUT(ctypes.Structure):
        _fields_ = [("wVk", wintypes.WORD), ("wScan", wintypes.WORD), ("dwFlags", wintypes.DWORD),
                    ("time", wintypes.DWORD), ("dwExtraInfo", _ULONG_PTR)]

    class _MOUSEINPUT(ctypes.Structure):
        _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("mouseData", wintypes.DWORD),
                    ("dwFlags", wintypes.DWORD), ("time", wintypes.DWORD), ("dwExtraInfo", _ULONG_PTR)]

    class _HARDWAREINPUT(ctypes.Structure):
        _fields_ = [("uMsg", wintypes.DWORD), ("wParamL", wintypes.WORD), ("wParamH", wintypes.WORD)]

    class _INPUTUNION(ctypes.Union):
        # MOUSEINPUT is the largest member; without it sizeof(INPUT) is wrong and SendInput rejects the call.
        _fields_ = [("ki", _KEYBDINPUT), ("mi", _MOUSEINPUT), ("hi", _HARDWAREINPUT)]

    class _INPUT(ctypes.Structure):
        _anonymous_ = ("u",)
        _fields_ = [("type", wintypes.DWORD), ("u", _INPUTUNION)]

    _user32 = ctypes.WinDLL("user32", use_last_error=True)
    _user32.SendInput.argtypes = (wintypes.UINT, ctypes.POINTER(_INPUT), ctypes.c_int)
    _user32.SendInput.restype = wintypes.UINT

    def _key_event(vk: int, scan: int, flags: int) -> "_INPUT":
        return _INPUT(type=_INPUT_KEYBOARD, ki=_KEYBDINPUT(vk, scan, flags, 0, 0))

    def _win_type(text: str) -> None:
        events = []
        for ch in text:
            if ch == "\n":
                events += [_key_event(_VK_RETURN, 0, 0), _key_event(_VK_RETURN, 0, _KEYEVENTF_KEYUP)]
            elif ch == "\t":
                events += [_key_event(_VK_TAB, 0, 0), _key_event(_VK_TAB, 0, _KEYEVENTF_KEYUP)]
            else:
                units = ch.encode("utf-16-le")
                for i in range(0, len(units), 2):       # one event pair per UTF-16 code unit
                    unit = int.from_bytes(units[i:i + 2], "little")
                    events += [_key_event(0, unit, _KEYEVENTF_UNICODE),
                               _key_event(0, unit, _KEYEVENTF_UNICODE | _KEYEVENTF_KEYUP)]
        chunk = 40                                       # small bursts: slow apps drop long ones
        for i in range(0, len(events), chunk):
            part = events[i:i + chunk]
            arr = (_INPUT * len(part))(*part)
            sent = _user32.SendInput(len(part), arr, ctypes.sizeof(_INPUT))
            if sent != len(part):
                raise OSError(ctypes.get_last_error(), "SendInput was blocked (is an administrator window in front?)")
            time.sleep(0.01)
