"""Windows display scaling. Kept free of other imports so it can run before anything touches a window."""
from __future__ import annotations

import sys


def enable_dpi_awareness() -> None:
    """Make screen capture and mouse coordinates agree on scaled displays (125 %, 150 %, ...).

    Windows fixes this setting for the life of the process on first use, so later calls are harmless.
    """
    if sys.platform != "win32":
        return
    import ctypes
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)       # per-monitor
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass
