"""Staying signed in: the Claude key entered once and kept, starting with Windows, Tailscale after a reboot."""
from __future__ import annotations

import asyncio
import os
import signal
import socket
import stat
import subprocess
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import anthropic
import pytest
from conftest import needs_display
from fakes import FakeActions, FakeInputs, FakeScreen

from voicedesk import __main__ as cli
from voicedesk import apikey, autostart, config, pairing
from voicedesk.agent import Agent
from voicedesk.config import Config

ROOT = Path(__file__).resolve().parent.parent
KEY = "sk-ant-api03-" + "k" * 40 + "WXYZ"
OTHER = "sk-ant-api03-" + "n" * 40 + "QRST"
windows_only = pytest.mark.skipif(sys.platform != "win32", reason="Windows batch files and Startup folder")


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


# ---- the stored key -------------------------------------------------------------------------------

def test_key_is_kept_in_the_private_folder_and_survives_a_restart(private_home):
    assert not apikey.stored() and not config.ai_ready()
    where = apikey.save(KEY)
    assert where == private_home / "api_key.txt" and where.read_text(encoding="utf-8") == KEY + "\n"
    if os.name == "posix":
        assert stat.S_IMODE(where.stat().st_mode) == 0o600
    assert apikey.stored() and config.ai_ready() and os.environ["ANTHROPIC_API_KEY"] == KEY
    # A new run of the program starts with nothing in memory and finds the key again.
    os.environ["ANTHROPIC_API_KEY"] = ""
    config._file_key = ""
    assert config.ai_ready() and os.environ["ANTHROPIC_API_KEY"] == KEY


def test_key_replaced_or_removed_while_running_takes_effect_without_a_restart():
    apikey.save(KEY)
    assert config.ai_ready()
    apikey.save(OTHER)
    assert config.ai_ready() and os.environ["ANTHROPIC_API_KEY"] == OTHER
    apikey.path().unlink()
    assert not config.ai_ready() and not os.environ.get("ANTHROPIC_API_KEY")


def test_key_set_in_the_environment_by_the_user_is_left_alone(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "from-the-environment")
    apikey.save(KEY)
    assert config.ai_ready() and os.environ["ANTHROPIC_API_KEY"] == "from-the-environment"
    apikey.path().unlink()
    assert config.ai_ready() and os.environ["ANTHROPIC_API_KEY"] == "from-the-environment"


def test_agent_uses_a_key_entered_after_it_started(monkeypatch):
    made: list[str | None] = []

    def fake_client():
        made.append(os.environ.get("ANTHROPIC_API_KEY"))
        return SimpleNamespace(key=made[-1])

    monkeypatch.setattr(anthropic, "AsyncAnthropic", fake_client)

    async def no(*_):
        return None

    agent = Agent(Config(token="x" * 43), FakeScreen(), FakeInputs(), FakeActions(), run_io=no, emit=no, confirm=no)
    monkeypatch.setenv("ANTHROPIC_API_KEY", KEY)
    assert agent._api().key == KEY and agent._api().key == KEY and made == [KEY], "one client per key"
    monkeypatch.setenv("ANTHROPIC_API_KEY", OTHER)
    assert agent._api().key == OTHER and made == [KEY, OTHER]


@pytest.mark.parametrize("text, why", [
    ("", "Chưa nhập"), ("sk-ant-short", "quá ngắn"), (KEY[:20] + " " + KEY[20:], "khoảng trắng"),
    (KEY + "\x16", "ký tự lạ"), ("khóa-tiếng-việt-" + "x" * 30, "ký tự lạ"),
])
def test_things_that_cannot_be_a_key_are_refused_before_anything_is_sent(text, why):
    assert why in apikey.problem(text)
    assert not apikey.looks_like_key(text)


def test_only_a_claude_key_is_ever_taken_from_the_clipboard():
    assert apikey.problem(KEY) is None and apikey.looks_like_key(KEY)
    assert apikey.problem("x" * 40) is None and not apikey.looks_like_key("x" * 40)
    assert apikey.tail(KEY) == "…WXYZ"


def sdk_error(cls, status):
    request = SimpleNamespace(method="GET", url="https://api.anthropic.com/v1/models/x")
    return cls("no", response=SimpleNamespace(request=request, status_code=status, headers={}), body=None)


@pytest.mark.parametrize("error, status, says", [
    (None, apikey.OK, "đã nhận khóa"),
    (sdk_error(anthropic.AuthenticationError, 401), apikey.BAD, "không nhận khóa"),
    (sdk_error(anthropic.PermissionDeniedError, 403), apikey.UNSURE, "chưa có quyền"),
    (sdk_error(anthropic.NotFoundError, 404), apikey.UNSURE, "không thấy model"),
    (sdk_error(anthropic.InternalServerError, 500), apikey.UNSURE, "lỗi 500"),
    (anthropic.APIConnectionError(request=SimpleNamespace(method="GET", url="x")), apikey.UNSURE, "Không kết nối được"),
])
def test_key_check_distinguishes_a_wrong_key_from_a_check_that_could_not_be_done(error, status, says):
    seen = []

    def factory(key):
        def retrieve(model):
            seen.append((key, model))
            if error:
                raise error
        return SimpleNamespace(models=SimpleNamespace(retrieve=retrieve))

    got, said = apikey.verify(KEY, "claude-opus-5-5", client_factory=factory)
    assert got == status and says in said and seen == [(KEY, "claude-opus-5-5")]


# ---- ApiKey.cmd: entering the key ---------------------------------------------------------------------

class Clip:
    def __init__(self, text=""):
        self.text = text

    def paste(self):
        return self.text

    def copy(self, text):
        self.text = text


def enter_key(*, typed=(), lines=(), clip="", verdicts=((apikey.OK, "Claude đã nhận khóa."),)):
    """Run the key dialogue with scripted answers. Returns (exit code, everything shown, clipboard, keys checked)."""
    shown, checked = [], []
    typed, lines, verdicts, board = list(typed), list(lines), list(verdicts), Clip(clip)

    def secret(prompt):
        shown.append(prompt)
        return typed.pop(0) if typed else ""

    def line(prompt):
        shown.append(prompt)
        return lines.pop(0) if lines else ""

    def verify(key, model):
        checked.append(key)
        return verdicts.pop(0) if len(verdicts) > 1 else verdicts[0]

    code = cli.set_key(Config(token="x" * 43), line=line, secret=secret, clipboard=board, verify=verify, out=shown.append)
    return code, "\n".join(shown), board, checked


def test_key_typed_once_is_checked_saved_and_never_shown():
    code, shown, _, checked = enter_key(typed=[KEY])
    assert code == 0 and checked == [KEY] and apikey.path().read_text(encoding="utf-8").strip() == KEY
    assert KEY not in shown and "…WXYZ" in shown and "Lần sau không phải nhập lại" in shown


def test_key_copied_beforehand_is_offered_and_then_wiped_from_the_clipboard():
    code, shown, board, checked = enter_key(clip=f"  {KEY}\n", lines=[""])
    assert code == 0 and checked == [KEY] and board.text == "" and KEY not in shown
    assert "Thấy một khóa vừa sao chép (…WXYZ)" in shown and "Đã xóa khóa khỏi bộ nhớ tạm" in shown


def test_copied_key_can_be_declined_and_other_clipboard_text_is_never_touched():
    code, _, board, checked = enter_key(clip=KEY, lines=["k"], typed=[OTHER])
    assert code == 0 and checked == [OTHER] and board.text == KEY, "a key the user declined stays where it was"
    code, shown, board, _ = enter_key(clip="mật khẩu ngân hàng 123456789012345678", typed=[KEY])
    assert code == 0 and board.text.startswith("mật khẩu") and "Thấy một khóa" not in shown


def test_a_wrong_key_is_not_saved_and_can_be_retyped():
    code, shown, _, checked = enter_key(typed=["oops", OTHER, KEY],
                                        verdicts=[(apikey.BAD, "Claude không nhận khóa này."), (apikey.OK, "Claude đã nhận khóa.")])
    assert code == 0 and checked == [OTHER, KEY], "the malformed one was never sent"
    assert "quá ngắn" in shown and apikey.path().read_text(encoding="utf-8").strip() == KEY

    apikey.path().unlink()
    code, shown, _, checked = enter_key(typed=[KEY, KEY, KEY], verdicts=[(apikey.BAD, "Claude không nhận khóa này.")])
    assert code == 1 and len(checked) == 3 and not apikey.stored() and "Chưa lưu được khóa" in shown


def test_key_is_kept_when_it_could_not_be_checked_right_now():
    code, shown, _, _ = enter_key(typed=[KEY], verdicts=[(apikey.UNSURE, "Không kết nối được tới Claude để kiểm tra.")])
    assert code == 0 and apikey.stored() and "Không kết nối được" in shown


def test_entering_nothing_changes_nothing():
    code, shown, _, checked = enter_key()
    assert code == 1 and not checked and not apikey.stored() and "Chưa lưu khóa nào" in shown
    apikey.save(KEY)
    code, shown, _, checked = enter_key()
    assert code == 0 and not checked and apikey.path().read_text(encoding="utf-8").strip() == KEY and "Giữ nguyên" in shown


def test_set_key_reads_a_piped_line_and_stops_at_end_of_input(monkeypatch, capsys):
    import io
    monkeypatch.setattr(sys, "stdin", io.StringIO(""))
    monkeypatch.setattr(cli, "_clipboard", lambda: None)
    assert cli.main(["--set-key"]) == 1
    assert "Chưa nhập gì" in capsys.readouterr().out


# ---- Autostart.cmd: starting with Windows ---------------------------------------------------------------

def test_startup_entry_is_a_small_readable_script(tmp_path):
    folder, target = tmp_path / "Startup", Path(r"C:\Users\someone\100% mine\VoiceDesk\Start.cmd")
    assert not autostart.enabled(folder) and not autostart.disable(folder)
    entry = autostart.enable(target, folder)
    raw = entry.read_bytes()
    assert entry == folder / "VoiceDesk.cmd" and autostart.enabled(folder)
    assert raw.startswith(b"@echo off\r\nchcp 65001 >nul\r\n") and raw.endswith(b"\r\n") and b"\n" not in raw.replace(b"\r\n", b"")
    line = raw.decode("utf-8").split("\r\n")[3]
    quoted = str(target).replace("%", "%%")
    assert line == f'if exist "{quoted}" start "VoiceDesk" /min cmd /c ""{quoted}""', "minimised, visible, percent signs escaped"
    assert autostart.disable(folder) and not autostart.enabled(folder)
    with pytest.raises(OSError):
        autostart.enable(Path('C:\\bad"name\\Start.cmd'), folder)


def test_startup_entry_follows_the_folder_when_it_is_moved(tmp_path):
    folder = tmp_path / "Startup"
    assert not autostart.refresh(folder=folder), "nothing to refresh while it is off"
    autostart.enable(Path(r"C:\old\Start.cmd"), folder)
    assert autostart.refresh(Path(r"D:\new\Start.cmd"), folder)
    assert rb"D:\new\Start.cmd" in (folder / "VoiceDesk.cmd").read_bytes()
    assert not autostart.refresh(Path(r"D:\new\Start.cmd"), folder), "already right"


def test_autostart_command_turns_it_on_off_and_reports(tmp_path):
    folder, said = tmp_path / "Startup", []

    def run(mode, **kw):
        said.clear()
        return cli.autostart_cmd(mode, out=said.append, folder=folder, **kw), "\n".join(said)

    assert run("status") == (0, "  Tự khởi động cùng Windows: đang tắt. Chạy Autostart.cmd để bật.")
    code, text = run("toggle")
    assert code == 0 and "ĐÃ BẬT" in text and autostart.enabled(folder)
    assert "đang bật" in run("status")[1]
    code, text = run("toggle")
    assert code == 0 and "ĐÃ TẮT" in text and not autostart.enabled(folder)
    assert run("on")[0] == 0 and run("on")[0] == 0 and autostart.enabled(folder), "on twice is fine"
    assert run("off")[0] == 0 and run("off")[0] == 0 and not autostart.enabled(folder)


def test_setup_asks_once_and_never_blocks_an_unattended_run(tmp_path):
    folder, asked = tmp_path / "Startup", []

    def answer(text):
        def line(prompt):
            asked.append(prompt)
            return text
        return line

    out = []
    assert cli.autostart_cmd("ask", line=answer(""), out=out.append, folder=folder, interactive=False) == 0
    assert not asked and not autostart.enabled(folder), "no keyboard: nothing is asked, nothing is changed"
    assert cli.autostart_cmd("ask", line=answer("k"), out=out.append, folder=folder, interactive=True) == 0
    assert len(asked) == 1 and not autostart.enabled(folder), "declined"
    assert cli.autostart_cmd("ask", line=answer(""), out=out.append, folder=folder, interactive=True) == 0
    assert len(asked) == 2 and autostart.enabled(folder), "Enter turns it on"
    assert cli.autostart_cmd("ask", line=answer(""), out=out.append, folder=folder, interactive=True) == 0
    assert len(asked) == 2, "already on: not asked again"


@pytest.mark.skipif(sys.platform == "win32", reason="the other platforms")
def test_autostart_says_so_where_there_is_no_windows_startup_folder(capsys):
    assert cli.main(["--autostart", "status"]) == 0 and cli.main(["--autostart", "on"]) == 1
    assert "chỉ có trên Windows" in capsys.readouterr().out


@windows_only
def test_batch_helpers_run_on_windows(private_home, tmp_path, monkeypatch):
    monkeypatch.setenv("CI", "1")           # the helpers do not wait for a key press
    monkeypatch.setenv("APPDATA", str(tmp_path / "AppData"))     # a Startup folder of our own
    startup = autostart.startup_dir()
    assert startup is not None and str(startup).startswith(str(tmp_path))

    def run(*args, stdin=b""):
        done = subprocess.run(["cmd", "/c", *args], cwd=ROOT, input=stdin, capture_output=True, timeout=120)
        return done.returncode, done.stdout.decode("utf-8", "replace")

    code, text = run("Autostart.cmd", "status")
    assert code == 0 and "đang tắt" in text, text
    code, text = run("Autostart.cmd")
    assert code == 0 and "ĐÃ BẬT" in text and (startup / "VoiceDesk.cmd").exists(), text
    code, text = run("Autostart.cmd")
    assert code == 0 and "ĐÃ TẮT" in text and not (startup / "VoiceDesk.cmd").exists(), text
    code, text = run("ApiKey.cmd", stdin=b"\r\n")
    assert code == 1 and "Chưa nhập gì" in text and not apikey.stored(), text


@windows_only
def test_startup_entry_really_starts_the_host_on_windows(private_home, tmp_path, monkeypatch):
    """Runs the generated script the way Windows does at sign-in and waits for the host to answer."""
    import json
    import urllib.request

    port = free_port()
    private_home.mkdir(parents=True, exist_ok=True)
    # Already paired, so no pairing page is opened in a browser on the test machine.
    (private_home / "config.json").write_text(json.dumps({"port": port, "token": "p" * 43, "paired": True}), encoding="utf-8")
    monkeypatch.setenv("CI", "1")
    entry = autostart.enable(folder=tmp_path / "Startup with space")
    subprocess.run(["cmd", "/c", str(entry)], timeout=60, check=True)
    try:
        deadline, page = time.monotonic() + 60, b""
        while time.monotonic() < deadline and not page:
            try:
                page = urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2).read()     # noqa: S310
            except OSError:
                time.sleep(0.5)
        assert b"VoiceDesk" in page, "the host did not come up from the Startup entry"
    finally:
        subprocess.run(["taskkill", "/F", "/T", "/FI", "WINDOWTITLE eq VoiceDesk*"], capture_output=True, timeout=30)


# ---- Tailscale after a reboot ---------------------------------------------------------------------------

def test_host_keeps_trying_until_tailscale_is_up(monkeypatch):
    states, served, ready = [None, None, "office-pc.example.ts.net"], [], []
    monkeypatch.setattr(pairing, "tailnet_name", lambda exe: states.pop(0))
    monkeypatch.setattr(pairing, "serve", lambda exe, port: served.append((exe, port)) or True)
    asyncio.run(asyncio.wait_for(cli._await_tailscale("tailscale", 8765, ready.append, delay=0.01), 5))
    assert served == [("tailscale", 8765)] and ready == ["https://office-pc.example.ts.net"] and not states


@needs_display
@pytest.mark.skipif(sys.platform == "win32", reason="uses a shell script as a stand-in for tailscale")
def test_host_started_before_tailscale_is_ready_publishes_itself_once_it_is(private_home, tmp_path):
    """The real program, started the way the Startup entry starts it, with Tailscale still waking up."""
    fake = tmp_path / "bin" / "tailscale"
    fake.parent.mkdir()
    fake.write_text("""#!/bin/sh
d="$(dirname "$0")"
case "$1 $2" in
  "status --json")
    n=$(cat "$d/asked" 2>/dev/null || echo 0); echo $((n + 1)) > "$d/asked"
    if [ "$n" -lt 1 ]; then echo '{"BackendState":"Starting","Self":{"DNSName":""}}'
    else echo '{"BackendState":"Running","Self":{"DNSName":"office-pc.example.ts.net."}}'; fi ;;
  "serve status") echo "|-- / proxy http://127.0.0.1:$(cat "$d/served")" ;;
  "serve --bg") echo "$3" > "$d/served" ;;
esac
""")
    fake.chmod(0o755)
    port, log = free_port(), tmp_path / "out.txt"
    env = {**os.environ, "PATH": f"{fake.parent}{os.pathsep}{os.environ['PATH']}", "PYTHONUNBUFFERED": "1"}
    with open(log, "wb") as out:
        host = subprocess.Popen([sys.executable, "-m", "voicedesk", "--no-browser", "--port", str(port)],
                                cwd=ROOT, env=env, stdout=out, stderr=subprocess.STDOUT)
    try:
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline and "Tailscale đã sẵn sàng" not in log.read_text(encoding="utf-8"):
            assert host.poll() is None, log.read_text(encoding="utf-8")
            time.sleep(0.2)
        host.send_signal(signal.SIGINT)
        assert host.wait(20) == 0
    finally:
        if host.poll() is None:
            host.kill()
    text = log.read_text(encoding="utf-8")
    assert "Tailscale chưa sẵn sàng" in text and "VoiceDesk tự thử lại" in text
    assert "Tailscale đã sẵn sàng. Từ điện thoại: https://office-pc.example.ts.net" in text
    assert "chưa có khóa API" in text and "ApiKey.cmd" in text and "Đã tắt VoiceDesk" in text
    assert (tmp_path / "bin" / "served").read_text().strip() == str(port)
    # Not paired yet, so the QR page was rewritten with the address that works from outside.
    assert "https://office-pc.example.ts.net/#k=" in (private_home / "pair.html").read_text(encoding="utf-8")
