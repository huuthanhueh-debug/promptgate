"""Pairing gate, settings, coordinate maths, pairing page, command line."""
from __future__ import annotations

import json
import os
import stat
import subprocess
import sys
from pathlib import Path

import pytest
from conftest import needs_display

from voicedesk import __version__, config, pairing
from voicedesk.auth import Gate
from voicedesk.screen import Frame, Monitor, Screen, fit_scale, scaled_size

TOKEN = "t" * 43
ROOT = Path(__file__).resolve().parent.parent


# ---- the pairing gate ---------------------------------------------------------------------------

def test_gate_accepts_only_the_exact_token():
    gate = Gate(TOKEN)
    assert gate.check(TOKEN)
    for wrong in (TOKEN[:-1], TOKEN + "x", "", None, 123, ["t"], TOKEN.upper()):
        assert not Gate(TOKEN).check(wrong)


def test_gate_locks_after_five_misses_and_the_lock_doubles():
    now = [1000.0]
    gate = Gate(TOKEN, clock=lambda: now[0])
    for _ in range(5):
        assert not gate.check("guess")
    assert gate.locked_for() == 60
    assert not gate.check(TOKEN), "while locked even the right token is refused"
    now[0] += 61
    for _ in range(5):
        gate.check("guess")
    assert gate.locked_for() == 120
    now[0] += 121
    assert gate.check(TOKEN)
    for _ in range(5):
        gate.check("guess")
    assert gate.locked_for() == 60, "a good login resets the penalty"


def test_gate_refuses_a_weak_token():
    with pytest.raises(ValueError):
        Gate("short")


# ---- settings -----------------------------------------------------------------------------------

def test_first_run_creates_a_256_bit_token_and_keeps_it(private_home):
    cfg = config.load()
    assert len(cfg.token) >= 43 and not cfg.paired
    assert config.load().token == cfg.token
    saved = json.loads((private_home / "config.json").read_text(encoding="utf-8"))
    assert saved["token"] == cfg.token and saved["bind"] == "127.0.0.1" and saved["confirm"] == "risky"
    if sys.platform != "win32":
        assert stat.S_IMODE(os.stat(private_home / "config.json").st_mode) == 0o600


def test_new_token_unpairs_every_phone():
    cfg = config.load()
    cfg.paired = True
    old = cfg.token
    assert config.new_token(cfg) != old
    assert not config.load().paired


def test_settings_file_edited_in_notepad_still_loads(private_home):
    private_home.mkdir(parents=True)
    (private_home / "config.json").write_text('﻿{"model": "claude-haiku-5-5", "unknown": 1, "token": "%s"}' % TOKEN, encoding="utf-8")
    cfg = config.load()
    assert cfg.model == "claude-haiku-5-5" and cfg.token == TOKEN


@pytest.mark.parametrize("bad", [{"confirm": "never"}, {"effort": "extreme"}, {"port": 0}, {"typing": "magic"}, {"max_steps": 0}])
def test_bad_settings_are_rejected(private_home, bad):
    private_home.mkdir(parents=True)
    (private_home / "config.json").write_text(json.dumps(bad), encoding="utf-8")
    with pytest.raises(ValueError):
        config.load()


def test_api_key_file_is_picked_up(private_home):
    assert not config.ai_ready()
    private_home.mkdir(parents=True, exist_ok=True)
    (private_home / "api_key.txt").write_text("﻿key-from-file\n", encoding="utf-8")
    assert config.ai_ready()
    assert os.environ["ANTHROPIC_API_KEY"] == "key-from-file"


# ---- coordinates --------------------------------------------------------------------------------

def test_phone_and_model_coordinates_map_onto_the_right_monitor():
    second = Monitor(2, 1920, -200, 2560, 1440)                 # a monitor to the right, set higher
    assert second.from_norm(0, 0) == (1920, -200)
    assert second.from_norm(1, 1) == (1920 + 2559, -200 + 1439)
    assert second.from_norm(5, -3) == (1920 + 2559, -200), "out-of-range input is clamped to the monitor"
    nx, ny = second.to_norm(1920 + 1280, -200 + 720)
    assert second.from_norm(nx, ny) == (1920 + 1280, -200 + 720)
    assert second.clamp(99999, 99999) == (1920 + 2559, -200 + 1439)


def test_scaling():
    assert fit_scale(1920, 1080, 1280) == pytest.approx(2 / 3)
    assert fit_scale(1280, 720, 1568) == 1.0, "never enlarged"
    assert scaled_size(2560, 1440, 0.5) == (1280, 720)


def test_frame_colours_and_stream_size():
    mon = Monitor(1, 0, 0, 400, 200)
    frame = Frame(mon, bytes([255, 128, 0, 255]) * (400 * 200))            # B, G, R, X
    assert frame.image().getpixel((5, 5)) == (0, 128, 255)
    jpeg, w, h = Screen.stream_jpeg(frame, 100, 60)
    assert (w, h) == (100, 50) and jpeg[:2] == b"\xff\xd8"


@needs_display
def test_real_screen_capture():
    screen = Screen()
    mon = screen.monitor(1)
    frame = screen.grab(1)
    assert len(frame.raw) == mon.width * mon.height * 4
    jpeg, scale, shot_mon = screen.model_shot(1, 800)
    assert jpeg[:2] == b"\xff\xd8" and shot_mon == mon and scale == fit_scale(mon.width, mon.height, 800)
    assert screen.model_zoom(1, [0, 0, 100 * scale, 80 * scale], scale, 800)[:2] == b"\xff\xd8"
    with pytest.raises(ValueError):
        screen.model_zoom(1, [10, 10, 10, 10], scale, 800)
    assert screen.monitor(99) == mon, "an unknown monitor number falls back to the first"


# ---- pairing page -------------------------------------------------------------------------------

def test_pairing_link_carries_the_secret_in_the_fragment():
    assert pairing.link("https://pc.example.ts.net/", TOKEN) == f"https://pc.example.ts.net/#k={TOKEN}"


def test_pairing_page_is_written_privately_and_removed(private_home):
    page = pairing.write_page("https://pc.example.ts.net", TOKEN, remote=True)
    html = page.read_text(encoding="utf-8")
    assert page.parent == private_home
    assert "<svg" in html and "<path" in html and f"#k={TOKEN}" in html and "Tailscale" in html
    assert "chỉ mở được ngay trên máy tính này" not in html
    assert "chỉ mở được ngay trên máy tính này" in pairing.write_page("http://127.0.0.1:8765", TOKEN, remote=False).read_text(encoding="utf-8")
    pairing.remove_page()
    assert not page.exists()
    pairing.remove_page()       # removing twice is fine


@pytest.mark.skipif(sys.platform == "win32", reason="uses a shell script as a stand-in for tailscale")
def test_tailscale_is_read_through_its_cli(tmp_path):
    exe = tmp_path / "tailscale"
    exe.write_text("""#!/bin/sh
case "$1 $2" in
  "status --json") echo '{"BackendState":"Running","Self":{"DNSName":"office-pc.example.ts.net."}}' ;;
  "serve status") echo 'https://office-pc.example.ts.net (tailnet only)'; echo '|-- / proxy http://127.0.0.1:8765' ;;
  "serve --bg") echo "$3" > "$(dirname "$0")/served" ;;
esac
""")
    exe.chmod(0o755)
    assert pairing.tailnet_name(str(exe)) == "office-pc.example.ts.net"
    assert pairing.serve(str(exe), 8765) and (tmp_path / "served").read_text().strip() == "8765"
    assert not pairing.serving(str(exe), 9999)

    exe.write_text("#!/bin/sh\necho '{\"BackendState\":\"NeedsLogin\",\"Self\":{\"DNSName\":\"\"}}'\n")
    assert pairing.tailnet_name(str(exe)) is None
    assert pairing.tailnet_name(str(tmp_path / "missing")) is None


# ---- command line -------------------------------------------------------------------------------

def test_version_flag_needs_no_display():
    env = {k: v for k, v in os.environ.items() if k != "DISPLAY"}
    out = subprocess.run([sys.executable, "-m", "voicedesk", "--version"], cwd=ROOT, env=env, capture_output=True, timeout=60)
    assert out.returncode == 0 and f"VoiceDesk {__version__}".encode() in out.stdout
