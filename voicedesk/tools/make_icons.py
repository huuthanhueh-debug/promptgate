"""Draw the app icons (same artwork as web/icon.svg).  Usage: python tools/make_icons.py"""
from pathlib import Path

from PIL import Image, ImageDraw

WEB = Path(__file__).resolve().parent.parent / "voicedesk" / "web"
INK, MINT, WHITE = "#0b0f17", "#5eead4", "#e7ecf3"


def draw(size: int) -> Image.Image:
    k = 4                                   # draw large, shrink for smooth edges
    s = size * k / 512
    img = Image.new("RGB", (size * k, size * k), INK)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([116 * s, 146 * s, 396 * s, 328 * s], radius=22 * s, outline=MINT, width=round(20 * s))
    d.line([212 * s, 376 * s, 300 * s, 376 * s], fill=MINT, width=round(20 * s))
    for x in (212, 300):
        d.ellipse([(x - 10) * s, 366 * s, (x + 10) * s, 386 * s], fill=MINT)
    for x, top, bottom in ((186, 224, 250), (221, 204, 270), (256, 190, 284), (291, 204, 270), (326, 224, 250)):
        d.line([x * s, top * s, x * s, bottom * s], fill=WHITE, width=round(18 * s))
        for y in (top, bottom):
            d.ellipse([(x - 9) * s, (y - 9) * s, (x + 9) * s, (y + 9) * s], fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    for size in (192, 512):
        draw(size).save(WEB / f"icon-{size}.png", optimize=True)
        print("wrote", WEB / f"icon-{size}.png")
