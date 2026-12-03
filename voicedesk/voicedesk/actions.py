"""Launching things on the PC: applications, folders, web pages, and a few system actions."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
import unicodedata
import webbrowser
from pathlib import Path
from urllib.parse import quote_plus, urlsplit


class ActionError(Exception):
    """Something the PC could not do; the message is shown to the user as-is."""


def fold(text: str) -> str:
    """Lowercase and strip Vietnamese accents, one output character per input character.

    Keeping the length equal lets callers match on the folded text and slice the original.
    """
    out = []
    for ch in unicodedata.normalize("NFC", text):
        if ch in "đĐ":
            out.append("d")
            continue
        base = unicodedata.normalize("NFD", ch)[0]
        out.append(base.lower() if len(base.lower()) == 1 else base)
    return "".join(out)


def squash(text: str) -> str:
    return " ".join(fold(text).split())


# Spoken name (folded) -> (what Windows can start directly or None, name to type into Start search)
APPS: dict[str, tuple[str | None, str]] = {}


def _app(target: str | None, display: str, *names: str) -> None:
    for n in names:
        APPS[n] = (target, display)


_app("outlook", "Outlook", "outlook", "microsoft outlook")
_app("chrome", "Google Chrome", "chrome", "google chrome", "trinh duyet chrome")
_app("msedge", "Microsoft Edge", "edge", "microsoft edge")
_app("firefox", "Firefox", "firefox")
_app("excel", "Excel", "excel", "microsoft excel")
_app("winword", "Word", "word", "microsoft word", "winword")
_app("powerpnt", "PowerPoint", "powerpoint", "power point", "microsoft powerpoint")
_app("onenote", "OneNote", "onenote", "one note")
_app("notepad", "Notepad", "notepad")
_app("calc", "Calculator", "calculator", "may tinh bo tui", "may tinh cam tay")
_app("mspaint", "Paint", "paint")
_app("explorer", "File Explorer", "file explorer", "explorer", "quan ly tep", "this pc")
_app("ms-settings:", "Settings", "settings", "cai dat", "phan cai dat")
_app("taskmgr", "Task Manager", "task manager", "quan ly tac vu")
_app("cmd", "Command Prompt", "cmd", "command prompt")
_app("wt", "Terminal", "terminal", "windows terminal")
_app(None, "Microsoft Teams", "teams", "microsoft teams")
_app(None, "Zalo", "zalo")
_app(None, "Telegram", "telegram")
_app(None, "Spotify", "spotify")
_app(None, "Visual Studio Code", "vs code", "vscode", "visual studio code")
_app(None, "Claude", "claude desktop", "ung dung claude")

SITES = {
    "google": "https://www.google.com", "youtube": "https://www.youtube.com",
    "gmail": "https://mail.google.com", "facebook": "https://www.facebook.com",
    "chatgpt": "https://chatgpt.com", "chat gpt": "https://chatgpt.com",
    "claude": "https://claude.ai", "gemini": "https://gemini.google.com",
    "zalo web": "https://chat.zalo.me", "google drive": "https://drive.google.com",
    "drive": "https://drive.google.com", "google calendar": "https://calendar.google.com",
    "google maps": "https://maps.google.com", "ban do": "https://maps.google.com",
    "tiktok": "https://www.tiktok.com", "linkedin": "https://www.linkedin.com",
}

# Spoken name (folded) -> (Windows shell name, folder under the home directory elsewhere)
FOLDERS = {
    "desktop": ("shell:Desktop", "Desktop"), "man hinh nen": ("shell:Desktop", "Desktop"),
    "downloads": ("shell:Downloads", "Downloads"), "download": ("shell:Downloads", "Downloads"),
    "tai xuong": ("shell:Downloads", "Downloads"), "tai ve": ("shell:Downloads", "Downloads"),
    "documents": ("shell:Personal", "Documents"), "document": ("shell:Personal", "Documents"),
    "tai lieu": ("shell:Personal", "Documents"),
    "pictures": ("shell:My Pictures", "Pictures"), "hinh anh": ("shell:My Pictures", "Pictures"),
    "anh": ("shell:My Pictures", "Pictures"),
    "music": ("shell:My Music", "Music"), "nhac": ("shell:My Music", "Music"),
    "videos": ("shell:My Video", "Videos"), "video": ("shell:My Video", "Videos"),
}

SEARCH = {
    "google": "https://www.google.com/search?q={}",
    "youtube": "https://www.youtube.com/results?search_query={}",
}


def _spawn(args: list[str]) -> None:
    kwargs = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if sys.platform != "win32":
        kwargs["start_new_session"] = True
    subprocess.Popen(args, **kwargs)        # noqa: S603 - argument list, no shell


class Actions:
    def __init__(self, cfg, inputs) -> None:
        self.cfg = cfg
        self.inputs = inputs

    # ---- applications ------------------------------------------------------------------------

    def known_app(self, name: str) -> bool:
        key = squash(name)
        return key in {squash(k) for k in self.cfg.apps} or key in APPS

    def open_app(self, name: str) -> str:
        key = squash(name)
        for spoken, target in self.cfg.apps.items():       # the user's own names win
            if squash(spoken) == key:
                self._start(target)
                return spoken
        target, display = APPS.get(key, (None, name.strip()))
        if sys.platform == "win32":
            if target:
                try:
                    os.startfile(target)                    # noqa: S606 - resolves "App Paths" names
                    return display
                except OSError:
                    pass                                    # not registered: use Start search instead
            self.start_search(display)
            return display
        exe = shutil.which(target or key)
        if sys.platform == "darwin" and not exe:
            _spawn(["open", "-a", display])
            return display
        if not exe:
            raise ActionError(f"Không tìm thấy ứng dụng “{name.strip()}” trên máy này.")
        _spawn([exe])
        return display

    def _start(self, target: str) -> None:
        if sys.platform == "win32":
            os.startfile(os.path.expandvars(target))        # noqa: S606
        else:
            _spawn([os.path.expanduser(target)])

    def start_search(self, text: str) -> None:
        """Open the Start menu, type a name and press Enter: finds any installed app."""
        self.inputs.combo("win")
        time.sleep(0.7)
        self.inputs.type_text(text)
        time.sleep(0.9)
        self.inputs.combo("enter")

    # ---- folders and files -------------------------------------------------------------------

    def find_folder(self, name: str) -> str | None:
        """Turn a spoken folder name into something open_path accepts, or None when unknown."""
        raw = name.strip().strip('"')
        key = squash(raw)
        for spoken, target in self.cfg.folders.items():
            if squash(spoken) == key:
                return target
        if key in FOLDERS:
            shell, sub = FOLDERS[key]
            return shell if sys.platform == "win32" else str(Path.home() / sub)
        if sys.platform == "win32" and len(key) == 1 and key.isalpha():
            return f"{key.upper()}:\\"                       # "ổ D"
        p = Path(os.path.expandvars(os.path.expanduser(raw)))
        if p.is_absolute() and p.exists():
            return str(p)
        home = Path.home()
        roots = [Path(r) for r in self.cfg.search_roots] + [home / "Desktop", home / "Documents", home / "Downloads", home]
        for root in roots:
            try:
                for child in root.iterdir():
                    if child.is_dir() and squash(child.name) == key:
                        return str(child)
            except OSError:
                continue
        return None

    def open_path(self, target: str) -> str:
        target = target.strip().strip('"')
        if sys.platform == "win32" and target.lower().startswith("shell:"):
            _spawn(["explorer.exe", target])
            return target
        key = squash(target)
        if key in FOLDERS or any(squash(k) == key for k in self.cfg.folders):
            return self.open_path(self.find_folder(target))
        p = Path(os.path.expandvars(os.path.expanduser(target)))
        if not p.exists():
            raise ActionError(f"Không thấy đường dẫn: {target}")
        if sys.platform == "win32":
            os.startfile(str(p))                             # noqa: S606
        elif sys.platform == "darwin":
            _spawn(["open", str(p)])
        else:
            opener = shutil.which("xdg-open")
            if not opener:
                raise ActionError("Máy này không có trình mở thư mục (xdg-open).")
            _spawn([opener, str(p)])
        return str(p)

    # ---- web ---------------------------------------------------------------------------------

    @staticmethod
    def normalize_url(url: str) -> str:
        url = url.strip()
        if "://" not in url:
            url = "https://" + url
        parts = urlsplit(url)
        # Only web pages: a spoken command must not be able to fire file: or app-specific links.
        if parts.scheme not in ("http", "https") or not parts.netloc or " " in url:
            raise ActionError(f"Địa chỉ không hợp lệ: {url}")
        return url

    def open_url(self, url: str) -> str:
        url = self.normalize_url(url)
        if not webbrowser.open(url):
            raise ActionError("Không mở được trình duyệt.")
        return url

    def web_search(self, query: str, where: str = "google") -> str:
        return self.open_url(SEARCH.get(where, SEARCH["google"]).format(quote_plus(query.strip())))

    # ---- system ------------------------------------------------------------------------------

    def lock(self) -> None:
        if sys.platform == "win32":
            import ctypes
            if not ctypes.windll.user32.LockWorkStation():
                raise ActionError("Windows từ chối khóa máy.")
        elif sys.platform == "darwin":
            _spawn(["pmset", "displaysleepnow"])
        else:
            tool = shutil.which("loginctl")
            if not tool:
                raise ActionError("Máy này không hỗ trợ khóa màn hình từ xa.")
            _spawn([tool, "lock-session"])


def workstation_locked() -> bool:
    """True while Windows shows the lock screen, the sign-in screen or a UAC prompt.

    Those run on a separate secure desktop that a normal program can neither see nor type into. Windows
    refuses a normal program access to the desktop that currently receives input, and that refusal
    ("access denied") is the signal. Any other outcome, and any other system, counts as not locked.
    """
    if sys.platform != "win32":
        return False
    import ctypes
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    user32.OpenInputDesktop.restype = ctypes.c_void_p
    user32.OpenInputDesktop.argtypes = [ctypes.c_uint32, ctypes.c_int, ctypes.c_uint32]
    user32.CloseDesktop.argtypes = [ctypes.c_void_p]
    ctypes.set_last_error(0)
    handle = user32.OpenInputDesktop(0, False, 0x0100)          # DESKTOP_SWITCHDESKTOP
    if handle:
        user32.CloseDesktop(handle)
        return False
    return ctypes.get_last_error() == 5                         # ERROR_ACCESS_DENIED
