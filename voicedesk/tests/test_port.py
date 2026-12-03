"""The host's port is taken by another program: move to a free one, but never run two VoiceDesk hosts."""
from __future__ import annotations

import asyncio
import http.server
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from contextlib import contextmanager
from pathlib import Path

import pytest
from aiohttp import web
from conftest import needs_display

from voicedesk import __main__ as cli
from voicedesk import config

ROOT = Path(__file__).resolve().parent.parent


def free_port(count: int = 1) -> int:
    """First of `count` free ports in a row."""
    for _ in range(200):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            first = s.getsockname()[1]
        socks = []
        try:
            for p in range(first, first + count):
                t = socket.socket()
                socks.append(t)
                t.bind(("127.0.0.1", p))
            return first
        except OSError:
            continue
        finally:
            for t in socks:
                t.close()
    raise RuntimeError("no free ports in a row")


@contextmanager
def other_program(port: int, *, speaks_http: bool = True, manifest: bytes = b'{"name": "Some other app"}'):
    """A stand-in for another application that holds a port (the user's own app, for example)."""
    if speaks_http:
        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Length", str(len(manifest)))
                self.end_headers()
                self.wfile.write(manifest)

            def log_message(self, *args):
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield
        finally:
            server.shutdown()
            server.server_close()
    else:
        s = socket.socket()
        s.bind(("127.0.0.1", port))
        s.listen()
        try:
            yield
        finally:
            s.close()


def listen(wanted: int, tries: int = cli.PORT_TRIES) -> tuple[int | None, str]:
    async def go():
        runner = web.AppRunner(web.Application())
        await runner.setup()
        try:
            return await cli._listen(runner, "127.0.0.1", wanted, tries)
        finally:
            await runner.cleanup()
    return asyncio.run(go())


# ---- the choice of port ---------------------------------------------------------------------------------

def test_a_free_port_is_used_as_it_is():
    port = free_port()
    assert listen(port) == (port, "")


@pytest.mark.parametrize("speaks_http", [True, False])
def test_a_port_held_by_another_program_moves_to_the_next_free_one(speaks_http):
    port = free_port(2)
    with other_program(port, speaks_http=speaks_http):
        assert listen(port) == (port + 1, "")


def test_ports_in_a_row_are_skipped_until_one_is_free():
    port = free_port(3)
    with other_program(port), other_program(port + 1, speaks_http=False):
        assert listen(port) == (port + 2, "")


def test_a_running_voicedesk_is_recognised_and_not_started_twice():
    port = free_port(2)
    with other_program(port, manifest=json.dumps({"name": "VoiceDesk"}).encode()):
        got, said = listen(port)
    assert got is None and "đang chạy sẵn" in said and str(port) in said


def test_when_every_port_in_range_is_held_it_says_so():
    port = free_port(2)
    with other_program(port), other_program(port + 1, speaks_http=False):
        got, said = listen(port, tries=2)
    assert got is None and f"từ {port} đến {port + 1}" in said and "config.json" in said


def test_an_error_that_is_not_a_busy_port_is_reported_as_it_is():
    async def go():
        runner = web.AppRunner(web.Application())
        await runner.setup()
        try:
            return await cli._listen(runner, "203.0.113.1", free_port())    # an address this computer does not have
        finally:
            await runner.cleanup()
    got, said = asyncio.run(go())
    assert got is None and said.startswith("Không mở được cổng ") and "đang chạy sẵn" not in said


def test_the_last_port_number_is_not_passed():
    got, said = listen(65535, tries=20)
    assert got in (65535, None) and (got == 65535 or "từ 65535 đến 65535" in said)


# ---- the real program -----------------------------------------------------------------------------------

def _start(log: Path, *extra: str) -> subprocess.Popen:
    env = {**os.environ, "PYTHONUNBUFFERED": "1"}
    with open(log, "wb") as out:
        return subprocess.Popen([sys.executable, "-m", "voicedesk", "--no-browser", "--no-tailscale", *extra],
                                cwd=ROOT, env=env, stdout=out, stderr=subprocess.STDOUT)


def _wait_for(log: Path, text: str, host: subprocess.Popen, seconds: float = 40) -> str:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        said = log.read_text(encoding="utf-8", errors="replace")
        if text in said:
            return said
        assert host.poll() is None, said
        time.sleep(0.2)
    raise AssertionError(f"never printed {text!r}:\n{log.read_text(encoding='utf-8', errors='replace')}")


def _manifest_name(port: int) -> str:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    deadline = time.monotonic() + 30
    while True:
        try:
            with opener.open(f"http://127.0.0.1:{port}/manifest.webmanifest", timeout=2) as page:
                return json.load(page)["name"]
        except (OSError, ValueError):
            if time.monotonic() > deadline:
                raise
            time.sleep(0.2)


def _stop(host: subprocess.Popen) -> None:
    if host.poll() is None:
        host.terminate()
        try:
            host.wait(20)
        except subprocess.TimeoutExpired:
            host.kill()


@needs_display
def test_the_program_moves_aside_remembers_the_port_and_never_doubles_up(private_home, tmp_path):
    port = free_port(3)
    private_home.mkdir(parents=True, exist_ok=True)
    cfg = config.load()
    cfg.port = port
    config.save(cfg)
    token = config.load().token

    hosts = []
    try:
        with other_program(port):
            # 1. The configured port belongs to another program: VoiceDesk moves on and remembers.
            first = _start(tmp_path / "first.txt")
            hosts.append(first)
            said = _wait_for(tmp_path / "first.txt", "Đã nhớ cổng này", first)
            assert f"Cổng {port} đang có chương trình khác dùng" in said and f"chuyển sang cổng {port + 1}" in said
            assert _manifest_name(port + 1) == "VoiceDesk"
            saved = config.load()
            assert saved.port == port + 1 and saved.token == token       # only the port changed

            # 2. Started again while that VoiceDesk runs: recognised, exits, and nothing is overwritten.
            second = _start(tmp_path / "second.txt")
            hosts.append(second)
            assert second.wait(40) == 1
            said = (tmp_path / "second.txt").read_text(encoding="utf-8")
            assert f"đang chạy sẵn trên cổng {port + 1}" in said and "chuyển sang" not in said
            assert config.load().port == port + 1

            # 3. After the first one is closed, the next start goes straight to the remembered port.
            _stop(first)
            third = _start(tmp_path / "third.txt")
            hosts.append(third)
            assert _manifest_name(port + 1) == "VoiceDesk"
            said = (tmp_path / "third.txt").read_text(encoding="utf-8", errors="replace")
            assert "chuyển sang" not in said and config.load().port == port + 1
    finally:
        for host in hosts:
            _stop(host)


@needs_display
def test_a_port_given_on_the_command_line_is_for_that_run_only(private_home, tmp_path):
    port = free_port(2)
    private_home.mkdir(parents=True, exist_ok=True)
    cfg = config.load()
    asked = cfg.port
    host = None
    try:
        with other_program(port):
            host = _start(tmp_path / "run.txt", "--port", str(port))
            _wait_for(tmp_path / "run.txt", f"chuyển sang cổng {port + 1}", host)
            assert _manifest_name(port + 1) == "VoiceDesk"
            assert config.load().port == asked
            assert "Đã nhớ cổng này" not in (tmp_path / "run.txt").read_text(encoding="utf-8")
    finally:
        if host:
            _stop(host)
