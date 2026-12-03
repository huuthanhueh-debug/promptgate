"""Start the VoiceDesk host:  python -m voicedesk"""
from __future__ import annotations

import argparse
import asyncio
import errno
import getpass
import http.client
import json
import sys
import urllib.request
import webbrowser

from . import __version__, apikey, autostart, config, pairing
from .dpi import enable_dpi_awareness

RULE = "  " + "-" * 58
NO = {"k", "khong", "không", "n", "no"}


def _utf8_console() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass


def _args(argv: list[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="voicedesk", description="Điều khiển máy tính này từ điện thoại, bằng chạm và giọng nói.")
    p.add_argument("--pair", action="store_true", help="hiện lại mã QR để ghép thêm điện thoại")
    p.add_argument("--new-token", action="store_true", help="đổi mã bí mật; mọi điện thoại phải ghép lại")
    p.add_argument("--no-tailscale", action="store_true", help="không tự bật Tailscale Serve")
    p.add_argument("--no-browser", action="store_true", help="không tự mở trang ghép nối")
    p.add_argument("--port", type=int, help="cổng nội bộ (mặc định lấy từ config.json)")
    p.add_argument("--set-key", action="store_true", help="nhập khóa Claude API một lần, lưu trên máy này")
    p.add_argument("--autostart", choices=("on", "off", "toggle", "status", "ask"),
                   help="tự chạy VoiceDesk mỗi khi đăng nhập Windows")
    p.add_argument("--version", action="version", version=f"VoiceDesk {__version__}")
    return p.parse_args(argv)


def _read_line(prompt: str) -> str:
    try:
        return input(prompt).strip()
    except EOFError:
        return ""


def _read_secret(prompt: str) -> str:
    """One line that is not shown while typed. From a pipe it is read as it comes."""
    if sys.stdin is not None and sys.stdin.isatty():
        return getpass.getpass(prompt).strip()
    print(prompt, end="", flush=True)
    return sys.stdin.readline().strip() if sys.stdin is not None else ""


def _clipboard():
    try:
        import pyperclip
        return pyperclip
    except ImportError:
        return None


def _copied_key(clip) -> str:
    """A Claude key sitting on the clipboard, or nothing. Anything else on the clipboard is ignored."""
    try:
        text = str(clip.paste() or "").strip() if clip else ""
    except (RuntimeError, OSError):     # no clipboard on this system
        return ""
    return text if apikey.looks_like_key(text) else ""


def set_key(cfg: config.Config, *, line=_read_line, secret=_read_secret, clipboard=None,
            verify=apikey.verify, out=print) -> int:
    """Ask for the Claude API key once, check it with Claude, and keep it on this PC."""
    clip = clipboard if clipboard is not None else _clipboard()
    had = apikey.stored()
    out("\n  VoiceDesk - khóa Claude API")
    out(RULE)
    out("  Khóa tạo tại Claude Console, mục API Keys. Nhập một lần, máy này giữ lại cho các lần sau.")
    if had:
        out("  Máy này đang lưu sẵn một khóa. Nhập khóa mới để thay, hoặc nhấn Enter để giữ nguyên.")
    for attempt in range(3):
        key, copied = "", False
        found = _copied_key(clip) if attempt == 0 else ""
        if found:
            answer = line(f"  Thấy một khóa vừa sao chép ({apikey.tail(found)}). "
                          "Nhấn Enter để dùng khóa này, hoặc gõ K rồi Enter để nhập tay: ")
            if answer.lower() not in NO:
                key, copied = found, True
        if not key:
            key = secret("  Dán khóa vào đây rồi nhấn Enter (chữ không hiện ra, để giữ kín): ")
        if not key:
            out("  Chưa nhập gì. " + ("Giữ nguyên khóa đang lưu." if had else "Chưa lưu khóa nào."))
            return 0 if had else 1
        wrong = apikey.problem(key)
        if wrong:
            out(f"  {wrong}")
            continue
        out("  Đang hỏi Claude xem khóa có dùng được không...")
        status, said = verify(key, cfg.model)
        out(f"  {said}")
        if status == apikey.BAD:
            continue
        where = apikey.save(key)
        if copied:
            try:
                clip.copy("")
                out("  Đã xóa khóa khỏi bộ nhớ tạm.")
            except (RuntimeError, OSError):
                pass
        out(f"  Đã lưu khóa {apikey.tail(key)} tại {where}")
        out("  Lần sau không phải nhập lại. VoiceDesk đang chạy sẽ tự nhận khóa sau vài giây.")
        return 0
    out("  Chưa lưu được khóa sau 3 lần thử. Chạy lại ApiKey.cmd khi có khóa đúng.")
    return 1


def autostart_cmd(mode: str, *, line=_read_line, out=print, folder=None, interactive: bool | None = None) -> int:
    """Turn starting with Windows on or off, or say which it is."""
    if folder is None and autostart.startup_dir() is None:
        out("  Tự khởi động chỉ có trên Windows.")
        return 0 if mode in ("status", "ask") else 1
    on = autostart.enabled(folder)
    if mode == "ask":
        if interactive is None:
            interactive = sys.stdin is not None and sys.stdin.isatty()
        if on or not interactive:
            mode = "status"
        else:
            answer = line("  Tự chạy VoiceDesk mỗi khi đăng nhập Windows? "
                          "Nhấn Enter để bật, hoặc gõ K rồi Enter để bỏ qua: ")
            mode = "status" if answer.lower() in NO else "on"
    if mode == "toggle":
        mode = "off" if on else "on"
    if mode == "on":
        try:
            entry = autostart.enable(folder=folder)
        except OSError as e:
            out(f"  Không bật được tự khởi động: {e}")
            return 1
        out("  ĐÃ BẬT tự khởi động: mỗi lần đăng nhập Windows, VoiceDesk tự chạy trong một cửa sổ thu nhỏ.")
        out(f"  Tệp khởi động: {entry}")
        out("  Muốn tắt: chạy Autostart.cmd lần nữa.")
    elif mode == "off":
        autostart.disable(folder)
        out("  ĐÃ TẮT tự khởi động. Khi cần dùng, bấm đúp Start.cmd. Muốn bật lại: chạy Autostart.cmd.")
    else:
        out("  Tự khởi động cùng Windows: " + ("đang bật." if on else "đang tắt. Chạy Autostart.cmd để bật."))
    return 0


async def _await_tailscale(exe: str, port: int, on_ready, delay: float = 3.0) -> None:
    """Right after Windows starts, Tailscale can need a moment. Keep trying, then publish the port."""
    while True:
        await asyncio.sleep(delay)
        delay = min(30.0, delay * 1.5)
        name = await asyncio.to_thread(pairing.tailnet_name, exe)
        if not name:
            continue
        if await asyncio.to_thread(pairing.serve, exe, port):
            on_ready(f"https://{name}")
        else:
            print("  Tailscale đã sẵn sàng nhưng Serve chưa bật được. Xem mục “Gỡ lỗi” trong README.")
        return


PORT_TRIES = 20         # ports tried, starting at the configured one, when another program holds it


def _port_taken(e: OSError) -> bool:
    """The port cannot be used right now: held by another program, or reserved by Windows."""
    return e.errno in (errno.EADDRINUSE, errno.EACCES) or getattr(e, "winerror", None) in (10048, 10013)


def _voicedesk_answers(port: int) -> bool:
    """True when the program holding this port is a VoiceDesk host (its manifest names it)."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))      # never through a system proxy
    try:
        with opener.open(f"http://127.0.0.1:{port}/manifest.webmanifest", timeout=2) as page:
            return json.load(page).get("name") == "VoiceDesk"
    except (OSError, ValueError, AttributeError, http.client.HTTPException):
        return False


async def _listen(runner, host: str, wanted: int, tries: int = PORT_TRIES) -> tuple[int | None, str]:
    """Open the host on the wanted port, or on the next free one when another program holds it.

    Returns (port, "") or (None, what to tell the user). A port held by another VoiceDesk is never
    taken over or skipped: two hosts would fight over the one Tailscale address.
    """
    from aiohttp import web

    last = min(wanted + tries, 65536)
    for port in range(wanted, last):
        try:
            await web.TCPSite(runner, host, port).start()
            return port, ""
        except OSError as e:
            if not _port_taken(e):
                return None, f"Không mở được cổng {port}: {e}"
            if await asyncio.to_thread(_voicedesk_answers, port):
                return None, (f"VoiceDesk đang chạy sẵn trên cổng {port} (một cửa sổ khác, hoặc đã tự chạy cùng Windows). "
                              "Dùng bản đang chạy, hoặc đóng nó rồi chạy lại. Hiện lại mã QR: đóng bản cũ, rồi chạy Start.cmd --pair.")
    return None, (f"Không mở được cổng nào từ {wanted} đến {last - 1}: đều có chương trình khác đang dùng. "
                  "Ghi một cổng khác vào mục \"port\" trong config.json.")


async def _serve(cfg: config.Config, args: argparse.Namespace) -> int:
    from aiohttp import web

    from .server import make_app        # imported here: it needs a display to load

    def on_paired() -> None:
        if not cfg.paired:
            cfg.paired = True
            config.save(cfg)
        pairing.remove_page()           # the QR page has done its job; do not leave the secret lying open

    runner = web.AppRunner(make_app(cfg, on_paired=on_paired), access_log=None)
    await runner.setup()
    port, problem = await _listen(runner, cfg.bind, cfg.port)
    if port is None:
        print(f"\n  {problem}")
        await runner.cleanup()
        return 1
    if port != cfg.port:
        print(f"\n  Cổng {cfg.port} đang có chương trình khác dùng. VoiceDesk chuyển sang cổng {port}.")
        cfg.port = port
        if not args.port:           # a port typed on the command line is for this run only
            config.save(cfg)
            print("  Đã nhớ cổng này, lần sau không cần làm gì thêm.")

    local = f"http://127.0.0.1:{cfg.port}"
    base, remote, hint, waiting = cfg.public_url.strip(), bool(cfg.public_url.strip()), "", None
    if not base:
        exe = None if args.no_tailscale else pairing.tailscale_exe()
        name = await asyncio.to_thread(pairing.tailnet_name, exe) if exe else None
        if name:
            print("  Đang bật Tailscale Serve...")
            if await asyncio.to_thread(pairing.serve, exe, cfg.port):
                base, remote = f"https://{name}", True
            else:
                hint = "Tailscale Serve chưa bật được. Xem mục “Gỡ lỗi” trong README."
        elif exe:
            hint = "Tailscale chưa sẵn sàng (máy vừa bật, hoặc chưa đăng nhập). VoiceDesk tự thử lại, không cần chạy lại."
            waiting = exe
        elif not args.no_tailscale:
            hint = "Chưa thấy Tailscale. Cài Tailscale để dùng từ xa (xem README)."
        base = base or local

    ai = f"sẵn sàng ({cfg.model}, effort {cfg.effort})" if config.ai_ready() else \
        "chưa có khóa API (lệnh tức thì vẫn chạy; nhập khóa: chạy ApiKey.cmd)"
    ask = "trước mọi thao tác của AI" if cfg.confirm == "always" else "trước hành động khó hoàn tác"
    print(f"\n  VoiceDesk {__version__}")
    print(RULE)
    print(f"  Trên máy này      {local}")
    print(f"  Từ điện thoại     {base if remote else 'chưa có (cần Tailscale)'}")
    print(f"  AI                {ai}")
    print(f"  Hỏi xác nhận      {ask}")
    print(f"  Dữ liệu, nhật ký  {config.home()}")
    if autostart.startup_dir() is not None:
        moved = autostart.refresh()
        print("  Tự khởi động      " + ("đang bật (đã cập nhật theo vị trí thư mục mới)" if moved else
                                       "đang bật" if autostart.enabled() else "chưa bật (chạy Autostart.cmd để bật)"))
    if cfg.bind not in ("127.0.0.1", "localhost", "::1"):
        print(f"  CẢNH BÁO          đang lắng nghe trên {cfg.bind}: mạng nội bộ truy cập được, không mã hóa.")
    if hint:
        print(f"  Lưu ý             {hint}")

    pairing_now = args.pair or not cfg.paired
    if pairing_now:
        page = pairing.write_page(base, cfg.token, remote)
        opened = not args.no_browser and webbrowser.open(page.as_uri())
        print("  Ghép nối          " + ("đã mở trang mã QR trong trình duyệt" if opened else f"mở tệp {page}"))
    else:
        pairing.remove_page()
        print("  Ghép nối          đã ghép, điện thoại tự kết nối lại (thêm máy: Start.cmd --pair)")
    print(RULE)
    print("  Giữ cửa sổ này mở khi cần điều khiển. Nhấn Ctrl+C để tắt.\n")

    def tailscale_ready(address: str) -> None:
        print(f"  Tailscale đã sẵn sàng. Từ điện thoại: {address}")
        if pairing_now and not cfg.paired:
            pairing.write_page(address, cfg.token, True)
            print("  Trang ghép nối đã có mã QR dùng được từ xa: tải lại trang đó (F5) rồi quét.")

    watcher = asyncio.create_task(_await_tailscale(waiting, cfg.port, tailscale_ready)) if waiting else None
    try:
        while True:
            await asyncio.sleep(1)
    finally:
        if watcher:
            watcher.cancel()
        await runner.cleanup()


def main(argv: list[str] | None = None) -> int:
    _utf8_console()
    args = _args(argv)
    enable_dpi_awareness()
    try:
        cfg = config.load()
    except (ValueError, OSError) as e:
        print(f"Tệp cấu hình {config.path()} có lỗi: {e}")
        return 2
    if args.autostart:
        return autostart_cmd(args.autostart)
    if args.set_key:
        try:
            return set_key(cfg)
        except ImportError as e:
            print(f"Thiếu thư viện ({e}). Chạy Setup.cmd trước.")
            return 2
        except KeyboardInterrupt:
            print("\n  Đã thoát, chưa lưu gì.")
            return 1
    if args.port:
        cfg.port = args.port
        cfg.validate()
    if args.new_token:
        config.new_token(cfg)
        print("  Đã đổi mã bí mật. Mọi điện thoại cần quét mã QR mới.")
    try:
        return asyncio.run(_serve(cfg, args))
    except KeyboardInterrupt:
        print("\n  Đã tắt VoiceDesk.")
        return 0
    except ImportError as e:
        print(f"Thiếu thư viện ({e}). Chạy Setup.cmd trước.")
        return 2


if __name__ == "__main__":
    sys.exit(main())
