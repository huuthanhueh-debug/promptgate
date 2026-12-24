"""Screen capture and the coordinate maths shared by the live stream and the AI agent."""
from __future__ import annotations

import io
import threading
from dataclasses import dataclass

import mss
from PIL import Image


@dataclass(frozen=True)
class Monitor:
    index: int      # 1-based, as mss numbers them
    left: int
    top: int
    width: int
    height: int

    def clamp(self, x: float, y: float) -> tuple[int, int]:
        """Clamp a point in monitor pixels and return absolute desktop pixels."""
        px = min(max(int(round(x)), 0), self.width - 1)
        py = min(max(int(round(y)), 0), self.height - 1)
        return self.left + px, self.top + py

    def from_norm(self, nx: float, ny: float) -> tuple[int, int]:
        """0..1 position on this monitor -> absolute desktop pixels."""
        return self.clamp(nx * (self.width - 1), ny * (self.height - 1))

    def to_norm(self, ax: int, ay: int) -> tuple[float, float]:
        """Absolute desktop pixels -> 0..1 on this monitor (clamped to its edges)."""
        nx = (ax - self.left) / max(1, self.width - 1)
        ny = (ay - self.top) / max(1, self.height - 1)
        return min(max(nx, 0.0), 1.0), min(max(ny, 0.0), 1.0)


@dataclass
class Frame:
    monitor: Monitor
    raw: bytes      # BGRA, top-down

    def image(self) -> Image.Image:
        return Image.frombytes("RGB", (self.monitor.width, self.monitor.height), self.raw, "raw", "BGRX")


def fit_scale(width: int, height: int, max_edge: int) -> float:
    """Scale factor (never above 1) that brings the long edge down to max_edge."""
    return min(1.0, max_edge / max(width, height))


def scaled_size(width: int, height: int, scale: float) -> tuple[int, int]:
    return max(1, round(width * scale)), max(1, round(height * scale))


def encode_jpeg(img: Image.Image, quality: int) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=int(quality))
    return buf.getvalue()


class Screen:
    """Thin wrapper over mss. mss keeps per-thread OS handles, so each thread gets its own instance."""

    def __init__(self) -> None:
        self._local = threading.local()

    def _sct(self):
        sct = getattr(self._local, "sct", None)
        if sct is None:
            sct = self._local.sct = (getattr(mss, "MSS", None) or mss.mss)()     # MSS is the newer name
        return sct

    def _reset(self) -> None:
        sct = getattr(self._local, "sct", None)
        if sct is not None:
            try:
                sct.close()
            finally:
                self._local.sct = None

    def monitors(self, refresh: bool = False) -> list[Monitor]:
        if refresh:
            self._reset()     # mss caches the monitor list; a new instance re-reads it
        mons = self._sct().monitors[1:]
        return [Monitor(i + 1, m["left"], m["top"], m["width"], m["height"]) for i, m in enumerate(mons)]

    def monitor(self, index: int) -> Monitor:
        mons = self.monitors()
        if not mons:
            raise RuntimeError("no display found")
        return mons[index - 1] if 1 <= index <= len(mons) else mons[0]

    def grab(self, index: int) -> Frame:
        try:
            mon = self.monitor(index)
            shot = self._sct().grab({"left": mon.left, "top": mon.top, "width": mon.width, "height": mon.height})
        except Exception:
            # A resolution change or a locked session invalidates the handles: retry once on a new instance.
            self._reset()
            mon = self.monitor(index)
            shot = self._sct().grab({"left": mon.left, "top": mon.top, "width": mon.width, "height": mon.height})
        return Frame(mon, bytes(shot.raw))

    # ---- live stream -------------------------------------------------------------------------

    @staticmethod
    def stream_jpeg(frame: Frame, max_edge: int, quality: int) -> tuple[bytes, int, int]:
        img = frame.image()
        scale = fit_scale(img.width, img.height, max_edge)
        if scale < 1.0:
            img = img.resize(scaled_size(img.width, img.height, scale), Image.BILINEAR)
        return encode_jpeg(img, quality), img.width, img.height

    # ---- AI agent ----------------------------------------------------------------------------

    def model_shot(self, index: int, max_edge: int) -> tuple[bytes, float, Monitor]:
        """Screenshot for the model: JPEG bytes, the scale used (model px = screen px * scale), the monitor."""
        frame = self.grab(index)
        img = frame.image()
        scale = fit_scale(img.width, img.height, max_edge)
        if scale < 1.0:
            img = img.resize(scaled_size(img.width, img.height, scale), Image.LANCZOS)
        return encode_jpeg(img, 85), scale, frame.monitor

    def model_zoom(self, index: int, region: list[float], scale: float, max_edge: int) -> bytes:
        """Crop a region (given in model pixels) at native resolution, shrunk only if it exceeds max_edge."""
        frame = self.grab(index)
        mon = frame.monitor
        x0, y0, x1, y1 = (v / scale for v in region)
        left, right = sorted((min(max(int(x0), 0), mon.width), min(max(int(round(x1)), 0), mon.width)))
        top, bottom = sorted((min(max(int(y0), 0), mon.height), min(max(int(round(y1)), 0), mon.height)))
        if right - left < 2 or bottom - top < 2:
            raise ValueError("zoom region is empty or outside the screen")
        img = frame.image().crop((left, top, right, bottom))
        s = fit_scale(img.width, img.height, max_edge)
        if s < 1.0:
            img = img.resize(scaled_size(img.width, img.height, s), Image.LANCZOS)
        return encode_jpeg(img, 90)
