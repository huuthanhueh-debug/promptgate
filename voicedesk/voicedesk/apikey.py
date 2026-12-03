"""Enter the Claude API key once, check it, and keep it on this PC."""
from __future__ import annotations

import os
from pathlib import Path

from . import config

OK, BAD, UNSURE = "ok", "bad", "unsure"


PREFIX = "sk-ant-"      # how keys from the Claude Console start


def path() -> Path:
    return config.key_path()


def looks_like_key(text: str) -> bool:
    """Strict on purpose: decides whether something found on the clipboard is offered as the key."""
    return text.startswith(PREFIX) and problem(text) is None


def tail(key: str) -> str:
    """The only part of a key that is ever shown."""
    return "…" + key[-4:]


def problem(key: str) -> str | None:
    """Why this cannot be a key, or None when it looks like one. Nothing is sent anywhere."""
    if not key:
        return "Chưa nhập gì."
    if any(c.isspace() for c in key) or not key.isascii() or not key.isprintable():
        return "Khóa có khoảng trắng hoặc ký tự lạ. Hãy sao chép lại nguyên một dòng."
    if len(key) < 20:
        return "Khóa quá ngắn. Hãy sao chép lại đầy đủ."
    return None


def save(key: str) -> Path:
    """Store the key in the data folder (readable by this Windows user only where the system allows)."""
    p = path()
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(key + "\n", encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, p)
    return p


def stored() -> bool:
    try:
        return bool(path().read_text(encoding="utf-8-sig").strip())
    except OSError:
        return False


def verify(key: str, model: str, client_factory=None) -> tuple[str, str]:
    """Ask the API whether it accepts this key (a free lookup, no tokens spent).

    Returns (OK | BAD | UNSURE, a sentence for the user). UNSURE means the answer could not be had,
    for example with no internet; the key is then kept and tried at the first spoken command.
    """
    import anthropic

    make = client_factory or (lambda k: anthropic.Anthropic(api_key=k, max_retries=1, timeout=20.0))
    try:
        make(key).models.retrieve(model)
    except anthropic.AuthenticationError:
        return BAD, "Claude không nhận khóa này. Kiểm tra lại, hoặc tạo khóa mới trong Claude Console."
    except anthropic.PermissionDeniedError:
        return UNSURE, f"Khóa đúng nhưng chưa có quyền dùng model {model}. Kiểm tra tài khoản API."
    except anthropic.NotFoundError:
        return UNSURE, f"Khóa đúng nhưng không thấy model {model}. Sửa mục model trong config.json."
    except anthropic.APIConnectionError:
        return UNSURE, "Không kết nối được tới Claude để kiểm tra (mất mạng?). Khóa vẫn được lưu."
    except anthropic.APIStatusError as e:
        return UNSURE, f"Chưa kiểm tra được khóa (Claude báo lỗi {e.status_code}). Khóa vẫn được lưu."
    return OK, "Claude đã nhận khóa."
