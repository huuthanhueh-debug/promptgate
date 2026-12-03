"""Stand-ins for the mouse, the screen and the Claude API, so the logic can be tested anywhere."""
from __future__ import annotations

import io
import itertools
from types import SimpleNamespace as NS

from PIL import Image

from voicedesk.screen import Frame, Monitor, fit_scale, scaled_size


class FakeInputs:
    """Records what would have been done to the PC."""

    def __init__(self, bad_keys: tuple[str, ...] = ()) -> None:
        self.calls: list[tuple] = []
        self.pos = (0, 0)
        self.bad_keys = bad_keys

    def _rec(self, name, *args):
        self.calls.append((name, *args))

    def names(self) -> list[str]:
        return [c[0] for c in self.calls]

    def position(self):
        return self.pos

    def move(self, x, y):
        self.pos = (x, y)
        self._rec("move", x, y)

    def move_rel(self, dx, dy):
        self._rec("move_rel", dx, dy)

    def down(self, button="left"):
        self._rec("down", button)

    def up(self, button="left"):
        self._rec("up", button)

    def click(self, x=None, y=None, button="left", count=1, mods=None):
        if x is not None:
            self.pos = (x, y)
        self._rec("click", x, y, button, count, mods)

    def drag(self, x0, y0, x1, y1, mods=None):
        self._rec("drag", x0, y0, x1, y1, mods)

    def scroll(self, dx, dy, x=None, y=None, mods=None):
        self._rec("scroll", dx, dy, x, y, mods)

    def combo(self, text, repeat=1):
        if text in self.bad_keys:
            raise ValueError(f"unknown key: {text}")
        self._rec("combo", text, repeat)

    def hold(self, text, duration):
        self._rec("hold", text, duration)

    def type_text(self, text):
        self._rec("type", text)

    def release_everything(self):
        self._rec("release")


class FakeScreen:
    """A screen of one flat colour that changes on every capture, so the stream always has news."""

    def __init__(self, width=1280, height=720, left=0, top=0) -> None:
        self.mon = Monitor(1, left, top, width, height)
        self._tick = itertools.count()

    def monitors(self, refresh=False):
        return [self.mon]

    def monitor(self, index):
        return self.mon

    def grab(self, index):
        shade = next(self._tick) % 200
        return Frame(self.mon, bytes([shade, 80, 160, 255]) * (self.mon.width * self.mon.height))

    @staticmethod
    def stream_jpeg(frame, max_edge, quality):
        img = frame.image()
        scale = fit_scale(img.width, img.height, max_edge)
        if scale < 1:
            img = img.resize(scaled_size(img.width, img.height, scale))
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=quality)
        return buf.getvalue(), img.width, img.height

    def model_shot(self, index, max_edge):
        scale = fit_scale(self.mon.width, self.mon.height, max_edge)
        buf = io.BytesIO()
        Image.new("RGB", scaled_size(self.mon.width, self.mon.height, scale), (10, 20, 30)).save(buf, "JPEG")
        return buf.getvalue(), scale, self.mon

    def model_zoom(self, index, region, scale, max_edge):
        buf = io.BytesIO()
        Image.new("RGB", (64, 64), (1, 2, 3)).save(buf, "JPEG")
        return buf.getvalue()


class FakeActions:
    def __init__(self) -> None:
        self.calls: list[tuple] = []

    def open_app(self, name):
        self.calls.append(("open_app", name))
        return name

    def open_path(self, path):
        self.calls.append(("open_path", path))
        return path

    def open_url(self, url):
        self.calls.append(("open_url", url))
        return url

    def lock(self):
        self.calls.append(("lock",))


# ---- Claude API ---------------------------------------------------------------------------------

_ids = itertools.count(1)


def text(s):
    return NS(type="text", text=s)


def tool(name, input=None, toolset="computer"):
    return NS(type="tool_use", id=f"toolu_{next(_ids):04d}", name=name, input=input or {}, toolset_name=toolset)


def custom(name, input=None):
    return tool(name, input, toolset=None)


def reply(*blocks, stop="tool_use"):
    return NS(content=list(blocks), stop_reason=stop)


def done(s):
    return reply(text(s), stop="end_turn")


class FakeClaude:
    """Plays back a list of replies. An item may be a callable (given the request) or an exception."""

    def __init__(self, script, beta_error=None) -> None:
        self.script = list(script)
        self.requests: list[dict] = []
        self.beta_error = beta_error
        self.beta = NS(messages=NS(create=self._beta))
        self.messages = NS(create=self._plain)

    async def _beta(self, **kw):
        if self.beta_error is not None:
            err, self.beta_error = self.beta_error, None
            raise err
        return await self._next({**kw, "_route": "beta"})

    async def _plain(self, **kw):
        return await self._next({**kw, "_route": "plain"})

    async def _next(self, kw):
        # Keep what the request looked like at this moment: the caller goes on appending to the list.
        self.requests.append({**kw, "messages": list(kw["messages"])})
        item = self.script.pop(0)
        if callable(item):
            item = item(kw)
            if hasattr(item, "__await__"):
                item = await item
        if isinstance(item, BaseException):
            raise item
        return item


def results_of(request: dict) -> list[dict]:
    """The tool results the model was sent in a request's last user turn."""
    return [b for b in request["messages"][-1]["content"] if isinstance(b, dict) and b.get("type") == "tool_result"]
