"""Pairing: the address the phone opens, the QR code that carries the secret, and the Tailscale hookup."""
from __future__ import annotations

import html
import io
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

from . import config

PAGE = "pair.html"


# ---- Tailscale ------------------------------------------------------------------------------------

def tailscale_exe() -> str | None:
    exe = shutil.which("tailscale")
    if exe:
        return exe
    if sys.platform == "win32":
        for var in ("ProgramFiles", "ProgramFiles(x86)"):
            base = os.environ.get(var)
            if base and (Path(base) / "Tailscale" / "tailscale.exe").exists():
                return str(Path(base) / "Tailscale" / "tailscale.exe")
    return None


def _run(args: list[str], timeout: float = 10) -> str:
    out = subprocess.run(args, capture_output=True, timeout=timeout, stdin=subprocess.DEVNULL)   # noqa: S603
    return out.stdout.decode("utf-8", "replace")


def tailnet_name(exe: str) -> str | None:
    """This PC's name on the tailnet (pc.example.ts.net), or None when Tailscale is not signed in."""
    try:
        data = json.loads(_run([exe, "status", "--json"]))
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    if not isinstance(data, dict) or data.get("BackendState") != "Running":
        return None
    name = str((data.get("Self") or {}).get("DNSName") or "").rstrip(".")
    return name or None


def serve(exe: str, port: int) -> bool:
    """Publish 127.0.0.1:<port> to the user's own tailnet over HTTPS. True when Tailscale shows it."""
    try:
        # Not captured on purpose: when HTTPS is not enabled for the tailnet yet, Tailscale prints
        # the link that turns it on, and the user has to see that.
        subprocess.run([exe, "serve", "--bg", str(port)], timeout=300, stdin=subprocess.DEVNULL)   # noqa: S603
        return serving(exe, port)
    except (OSError, subprocess.SubprocessError):
        return False


def serving(exe: str, port: int) -> bool:
    try:
        return re.search(rf"(?:127\.0\.0\.1|localhost):{int(port)}\b", _run([exe, "serve", "status"])) is not None
    except (OSError, subprocess.SubprocessError):
        return False


# ---- the link and its QR code ---------------------------------------------------------------------

def link(base: str, token: str) -> str:
    """The secret rides in the fragment, which browsers never send to any server."""
    return f"{base.rstrip('/')}/#k={token}"


def qr_svg(text: str) -> str:
    import qrcode
    from qrcode.image.svg import SvgPathImage
    img = qrcode.make(text, image_factory=SvgPathImage, box_size=10, border=3)
    buf = io.BytesIO()
    img.save(buf)
    svg = buf.getvalue().decode("utf-8")
    svg = svg[svg.index("<svg"):]
    return re.sub(r'<svg width="[^"]*" height="[^"]*"', '<svg role="img" aria-label="Mã QR ghép nối"', svg, count=1)


_HTML = """<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>VoiceDesk · Ghép nối điện thoại</title>
<style>
  :root {{ color-scheme: dark; }}
  body {{ margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0b0f17; color: #e7ecf3;
         font: 16px/1.55 system-ui, "Segoe UI", Roboto, sans-serif; }}
  main {{ width: min(92vw, 860px); display: grid; grid-template-columns: auto 1fr; gap: 40px; align-items: center;
         padding: 40px; background: #131a26; border: 1px solid #233044; border-radius: 20px; }}
  .qr {{ background: #fff; border-radius: 14px; padding: 6px; line-height: 0; }}
  .qr svg {{ width: 300px; height: 300px; }}
  h1 {{ margin: 0 0 4px; font-size: 26px; letter-spacing: -.01em; }}
  .sub {{ margin: 0 0 22px; color: #8c9aae; }}
  ol {{ margin: 0; padding-left: 22px; }} li {{ margin: 0 0 10px; }}
  code {{ background: #0b0f17; border: 1px solid #233044; border-radius: 6px; padding: 1px 7px; font-size: 14px; }}
  .note {{ margin-top: 20px; padding: 12px 14px; border-left: 3px solid #f5b041; background: #1b2231;
          border-radius: 0 8px 8px 0; color: #c9d3e0; font-size: 14.5px; }}
  details {{ margin-top: 16px; color: #8c9aae; font-size: 14px; }}
  details code {{ display: block; margin-top: 8px; padding: 8px 10px; word-break: break-all; user-select: all; }}
  @media (max-width: 760px) {{ main {{ grid-template-columns: 1fr; justify-items: center; padding: 26px; }} }}
</style></head>
<body><main>
  <div class="qr">{svg}</div>
  <div>
    <h1>Ghép nối điện thoại</h1>
    <p class="sub">VoiceDesk đang chạy trên máy tính này.</p>
    <ol>{steps}</ol>
    <div class="note">Mã QR này là chìa khóa điều khiển máy tính. Không chụp gửi cho người khác.
      Nghi bị lộ thì chạy <code>Start.cmd --new-token</code> để đổi chìa.</div>
    <details><summary>Không quét được mã?</summary>
      Mở đường link này trong Chrome trên điện thoại (ai có link cũng điều khiển được máy):
      <code>{link}</code></details>
  </div>
</main></body></html>
"""

_STEPS_TAILNET = (
    "Trên điện thoại, mở ứng dụng <b>Tailscale</b> và bật kết nối (cùng tài khoản với máy tính).",
    "Mở <b>Camera</b>, quét mã QR bên cạnh, rồi mở link bằng <b>Chrome</b>.",
    "Trong Chrome, vào menu ⋮ và chọn <b>Thêm vào màn hình chính</b> để cài VoiceDesk như một ứng dụng.",
    "Lần sau chỉ cần mở ứng dụng VoiceDesk, không phải quét lại.",
)
_STEPS_LOCAL = (
    "Chưa thấy Tailscale trên máy này nên địa chỉ dưới đây <b>chỉ mở được ngay trên máy tính này</b>.",
    "Cài Tailscale trên máy tính và điện thoại (xem README), rồi chạy lại <code>Start.cmd --pair</code> "
    "để có mã QR dùng được từ xa.",
)


def write_page(base: str, token: str, remote: bool) -> Path:
    """Write the pairing page into the private data folder and return its path."""
    url = link(base, token)
    steps = "".join(f"<li>{s}</li>" for s in (_STEPS_TAILNET if remote else _STEPS_LOCAL))
    page = config.home() / PAGE
    page.parent.mkdir(parents=True, exist_ok=True)
    page.write_text(_HTML.format(svg=qr_svg(url), steps=steps, link=html.escape(url)), encoding="utf-8")
    try:
        os.chmod(page, 0o600)
    except OSError:
        pass
    return page


def remove_page() -> None:
    try:
        (config.home() / PAGE).unlink()
    except OSError:
        pass
