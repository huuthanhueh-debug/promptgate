"""Settings, pairing token and data paths. Everything here stays on this PC."""
from __future__ import annotations

import json
import os
import secrets
import sys
from dataclasses import asdict, dataclass, field, fields
from pathlib import Path

APP = "VoiceDesk"
KEY_FILE = "api_key.txt"
EFFORTS = ("low", "medium", "high", "xhigh", "max")


def home() -> Path:
    """Folder that holds config.json, the audit log and the optional API key file."""
    env = os.environ.get("VOICEDESK_HOME")
    if env:
        return Path(env)
    if sys.platform == "win32":
        return Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming") / APP
    return Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "voicedesk"


@dataclass
class Config:
    port: int = 8765
    bind: str = "127.0.0.1"      # loopback only; Tailscale Serve publishes it to your own devices
    token: str = ""              # pairing secret, generated on first run
    paired: bool = False         # a phone has connected with this token at least once
    public_url: str = ""         # optional, overrides Tailscale auto-detection
    model: str = "claude-opus-5-5"
    effort: str = "medium"
    fallbacks: bool = True       # let the API hand a declined request to a fallback model
    max_steps: int = 40          # model turns per spoken command
    confirm: str = "risky"       # risky: ask before hard-to-undo actions; always: ask before every action
    typing: str = "unicode"      # unicode: key events; paste: clipboard + Ctrl+V
    monitor: int = 1
    agent_max_edge: int = 1568   # long edge of screenshots sent to the model
    apps: dict[str, str] = field(default_factory=dict)       # spoken name -> program or path
    folders: dict[str, str] = field(default_factory=dict)    # spoken name -> folder path
    search_roots: list[str] = field(default_factory=list)    # extra places to look for a named folder

    def validate(self) -> None:
        if not 1 <= int(self.port) <= 65535:
            raise ValueError("port must be 1..65535")
        if self.effort not in EFFORTS:
            raise ValueError(f"effort must be one of {', '.join(EFFORTS)}")
        if self.confirm not in ("risky", "always"):
            raise ValueError("confirm must be 'risky' or 'always'")
        if self.typing not in ("unicode", "paste"):
            raise ValueError("typing must be 'unicode' or 'paste'")
        if not 1 <= int(self.max_steps) <= 200:
            raise ValueError("max_steps must be 1..200")
        if not 640 <= int(self.agent_max_edge) <= 2000:
            raise ValueError("agent_max_edge must be 640..2000")


def path() -> Path:
    return home() / "config.json"


def load() -> Config:
    """Read config.json, creating it (with a fresh pairing token) on first run."""
    p = path()
    data: dict = {}
    if p.exists():
        data = json.loads(p.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict):
            raise ValueError(f"{p} must contain a JSON object")
    known = {f.name for f in fields(Config)}
    cfg = Config(**{k: v for k, v in data.items() if k in known})
    cfg.validate()
    if len(cfg.token) < 32:
        cfg.token = secrets.token_urlsafe(32)   # 256 bits
        save(cfg)
    elif not p.exists():
        save(cfg)
    return cfg


def save(cfg: Config) -> None:
    p = path()
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(asdict(cfg), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, p)


def new_token(cfg: Config) -> str:
    """Rotate the pairing secret; every paired phone must pair again."""
    cfg.token = secrets.token_urlsafe(32)
    cfg.paired = False
    save(cfg)
    return cfg.token


def key_path() -> Path:
    return home() / KEY_FILE


_file_key = ""      # the key this process took from api_key.txt, so a changed file can replace it


def ai_ready() -> bool:
    """True when a Claude API credential is available.

    A key the user put in the environment wins. Otherwise api_key.txt is read every time, so a key
    entered, replaced or removed while VoiceDesk is running takes effect at the next command.
    """
    global _file_key
    env = os.environ.get("ANTHROPIC_API_KEY", "")
    if os.environ.get("ANTHROPIC_AUTH_TOKEN") or (env and env != _file_key):
        return True
    try:
        key = key_path().read_text(encoding="utf-8-sig").strip()
    except (OSError, ValueError):
        key = ""
    if key:
        os.environ["ANTHROPIC_API_KEY"] = _file_key = key
        return True
    if _file_key:
        os.environ.pop("ANTHROPIC_API_KEY", None)
        _file_key = ""
    return False
