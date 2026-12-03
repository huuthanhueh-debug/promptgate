"""Start VoiceDesk when the user signs in to Windows.

Opt-in and visible: a small script in the user's own Startup folder opens Start.cmd in a minimised
window. Nothing is installed as a service and nothing runs hidden; deleting the script undoes it.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

NAME = "VoiceDesk.cmd"


def start_cmd() -> Path:
    """The Start.cmd that sits next to this package."""
    return Path(__file__).resolve().parent.parent / "Start.cmd"


def startup_dir() -> Path | None:
    """The signed-in user's Startup folder, or None where there is no such thing."""
    if sys.platform != "win32":
        return None
    appdata = os.environ.get("APPDATA")
    return Path(appdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup" if appdata else None


def script(target: Path) -> str:
    path = str(target).replace("%", "%%")       # a percent sign in a folder name must survive the batch parser
    return "\r\n".join([
        "@echo off",
        "chcp 65001 >nul",
        "rem Created by VoiceDesk (Autostart.cmd). Delete this file to stop starting with Windows.",
        f'if exist "{path}" start "VoiceDesk" /min cmd /c ""{path}""',
        "",
    ])


def entry(folder: Path | None = None) -> Path | None:
    folder = folder or startup_dir()
    return folder / NAME if folder else None


def enabled(folder: Path | None = None) -> bool:
    e = entry(folder)
    return bool(e and e.exists())


def enable(target: Path | None = None, folder: Path | None = None) -> Path:
    e = entry(folder)
    if e is None:
        raise OSError("Tự khởi động chỉ có trên Windows.")
    target = target or start_cmd()
    if '"' in str(target):
        raise OSError("Đường dẫn thư mục VoiceDesk có ký tự không hợp lệ.")
    e.parent.mkdir(parents=True, exist_ok=True)
    e.write_bytes(script(target).encode("utf-8"))
    return e


def disable(folder: Path | None = None) -> bool:
    """Remove the Startup entry. True when there was one."""
    e = entry(folder)
    if e is None or not e.exists():
        return False
    e.unlink()
    return True


def refresh(target: Path | None = None, folder: Path | None = None) -> bool:
    """If the VoiceDesk folder was moved, point the Startup entry at where it is now. True when rewritten."""
    e = entry(folder)
    if e is None or not e.exists():
        return False
    want = script(target or start_cmd()).encode("utf-8")
    try:
        if e.read_bytes() == want:
            return False
        e.write_bytes(want)
    except OSError:
        return False
    return True
