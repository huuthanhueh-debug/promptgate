"""Start the VoiceDesk host:  python -m voicedesk"""
from __future__ import annotations

import argparse
import asyncio
import sys
import webbrowser

from . import __version__, config, pairing
from .dpi import enable_dpi_awareness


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
    p.add_argument("--version", action="version", version=f"VoiceDesk {__version__}")
    return p.parse_args(argv)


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
    try:
        await web.TCPSite(runner, cfg.bind, cfg.port).start()
    except OSError as e:
        print(f"\n  Không mở được cổng {cfg.port}: {e}\n  Có thể VoiceDesk đang chạy sẵn ở một cửa sổ khác.")
        await runner.cleanup()
        return 1

    local = f"http://127.0.0.1:{cfg.port}"
    base, remote, hint = cfg.public_url.strip(), bool(cfg.public_url.strip()), ""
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
            hint = "Tailscale đã cài nhưng chưa đăng nhập. Mở Tailscale, đăng nhập, rồi chạy lại."
        elif not args.no_tailscale:
            hint = "Chưa thấy Tailscale. Cài Tailscale để dùng từ xa (xem README)."
        base = base or local

    ai = f"sẵn sàng ({cfg.model}, effort {cfg.effort})" if config.ai_ready() else \
        "chưa có khóa API (lệnh tức thì vẫn chạy, xem README mục “Bật AI”)"
    ask = "trước mọi thao tác của AI" if cfg.confirm == "always" else "trước hành động khó hoàn tác"
    print(f"\n  VoiceDesk {__version__}")
    print("  " + "-" * 58)
    print(f"  Trên máy này      {local}")
    print(f"  Từ điện thoại     {base if remote else 'chưa có (cần Tailscale)'}")
    print(f"  AI                {ai}")
    print(f"  Hỏi xác nhận      {ask}")
    print(f"  Dữ liệu, nhật ký  {config.home()}")
    if cfg.bind not in ("127.0.0.1", "localhost", "::1"):
        print(f"  CẢNH BÁO          đang lắng nghe trên {cfg.bind}: mạng nội bộ truy cập được, không mã hóa.")
    if hint:
        print(f"  Lưu ý             {hint}")

    if args.pair or not cfg.paired:
        page = pairing.write_page(base, cfg.token, remote)
        opened = not args.no_browser and webbrowser.open(page.as_uri())
        print("  Ghép nối          " + ("đã mở trang mã QR trong trình duyệt" if opened else f"mở tệp {page}"))
    else:
        pairing.remove_page()
        print("  Ghép nối          đã ghép (thêm máy: Start.cmd --pair)")
    print("  " + "-" * 58)
    print("  Giữ cửa sổ này mở khi cần điều khiển. Nhấn Ctrl+C để tắt.\n")

    try:
        while True:
            await asyncio.sleep(1)
    finally:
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
