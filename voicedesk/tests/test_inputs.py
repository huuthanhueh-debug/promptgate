"""Key names, and real typing and clicking into a real window (needs a display)."""
from __future__ import annotations

import threading
import time

import pytest
from conftest import HAS_DISPLAY

pytestmark = pytest.mark.skipif(not HAS_DISPLAY, reason="needs a display (run under xvfb-run on Linux)")

if HAS_DISPLAY:
    from pynput.keyboard import Key, KeyCode

    from voicedesk.inputs import Inputs, modifier_keys, parse_combo

VIETNAMESE = "Kính gửi phòng Kế toán: tiếng Việt có dấu ắ ề ở ữ đ Đ, as os aw dd (Telex)"


def test_key_names_from_the_model_and_from_speech():
    assert parse_combo("ctrl+c") == [Key.ctrl, KeyCode.from_char("c")]
    assert parse_combo("Return") == [Key.enter]
    assert parse_combo("alt+Tab") == [Key.alt, Key.tab]
    assert parse_combo("ctrl+shift+s") == [Key.ctrl, Key.shift, KeyCode.from_char("s")]
    assert parse_combo("super+d") == [Key.cmd, KeyCode.from_char("d")]
    assert parse_combo("win+d") == [Key.cmd, KeyCode.from_char("d")]
    assert parse_combo("ctrl++") == [Key.ctrl, KeyCode.from_char("+")]
    assert parse_combo("+") == [KeyCode.from_char("+")]
    assert parse_combo("F5") == [Key.f5]
    assert parse_combo("Page_Down") == [Key.page_down]
    assert parse_combo("A") == [KeyCode.from_char("a")]
    for bad in ("", "hyper+q", "ctrl+", "ctrl+banana"):
        with pytest.raises(ValueError):
            parse_combo(bad)


def test_only_modifiers_may_be_held_during_a_click():
    assert modifier_keys(None) == [] and modifier_keys("") == []
    assert modifier_keys("ctrl+shift") == [Key.ctrl, Key.shift]
    for bad in ("a", "ctrl+a", "enter"):
        with pytest.raises(ValueError):
            modifier_keys(bad)


def test_pointer_can_be_read_from_another_thread():
    inputs = Inputs()
    inputs.move(40, 50)
    seen = []
    worker = threading.Thread(target=lambda: seen.append(inputs.position()))
    worker.start()
    worker.join(5)
    assert seen == [(40, 50)]
    inputs.move_rel(7, -3)
    assert inputs.position() == (47, 47)


def test_click_and_type_vietnamese_into_a_real_window():
    """The end of the chain on a real desktop: a click lands on the widget and the text arrives intact.

    On Windows this exercises the Unicode SendInput path that keeps a Telex input method from
    rewriting the text.
    """
    tk = pytest.importorskip("tkinter")
    try:
        root = tk.Tk()
    except tk.TclError as e:
        pytest.skip(f"no usable display for Tk: {e}")
    try:
        root.geometry("640x200+60+60")
        root.attributes("-topmost", True)
        clicks = []
        entry = tk.Entry(root, font=("TkDefaultFont", 14))
        entry.pack(fill="x", padx=20, pady=20)
        entry.bind("<Button-1>", lambda e: clicks.append((e.x, e.y)), add="+")
        root.update()
        root.focus_force()
        root.update()

        inputs = Inputs()
        cx, cy = entry.winfo_rootx() + entry.winfo_width() // 2, entry.winfo_rooty() + entry.winfo_height() // 2

        def pump(until, seconds):
            end = time.time() + seconds
            while time.time() < end and not until():
                root.update()
                time.sleep(0.02)

        worker = threading.Thread(target=lambda: (inputs.click(cx, cy), time.sleep(0.4), inputs.type_text(VIETNAMESE)))
        worker.start()
        pump(lambda: entry.get() == VIETNAMESE, 15)
        worker.join(5)

        assert clicks, "the click did not reach the window"
        assert abs(clicks[0][0] - entry.winfo_width() // 2) <= 2 and abs(clicks[0][1] - entry.winfo_height() // 2) <= 2
        assert entry.get() == VIETNAMESE

        # A shortcut with a modifier: select back to the start of the line, then delete.
        worker = threading.Thread(target=lambda: (inputs.combo("End"), inputs.combo("shift+Home"), time.sleep(0.2), inputs.combo("BackSpace")))
        worker.start()
        pump(lambda: entry.get() == "", 8)
        worker.join(5)
        assert entry.get() == ""
    finally:
        root.destroy()
