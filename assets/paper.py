#!/usr/bin/env python3
"""Draws the paper images the recipe grid uses in place of effects that are slow to paint:
the grain, and an index card's face and shadows. Run it after changing the colors below,
which match those in src/styles.css. Writes src/paper/*.png at twice CSS size.

    python3 assets/paper.py      (needs Pillow and numpy, and rsvg-convert for the grain)
"""
import os, subprocess
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "paper")
S = 2  # pixels per CSS pixel

# The grain shared by every paper surface: the same SVG noise the stylesheet used to draw live.
GRAIN = """<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='3' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .4 0 0 0 0 .3 0 0 0 0 .15 0 0 0 .08 0'/></filter><rect width='100%' height='100%' filter='url(#n)'/></svg>"""

# A card's shadow is drawn around a BOX-square card with PAD of room for it, and the
# stylesheet slices it 9 ways (see `card-cast` in styles.css), 90px in from each edge.
BOX, PAD, RADIUS = 120, 40, 3
# A card's face is drawn at a grid card's usual size and stretched to fit each card (see
# `card-face`). Slicing it 9 ways would keep its edges exact, but WebKit leaves hairline
# seams between the slices of a card tipped as it's pointed at.
FACE = (282, 380)
THEMES = {
    # From `card-stock` and its colors in styles.css: --stock, --stock-edge,
    # --stock-mottle as (rx, ry, x, y, color) for radial-gradient(rx ry at x y, color,
    # transparent 70%), and --card-drop and --card-cast. Colors are (r, g, b, alpha).
    "light": {
        "stock": (0xF9, 0xF2, 0xE1, 1), "edge": (160, 112, 40, 0.12),
        "mottle": [(420, 300, 0.22, 0.30, (190, 140, 60, 0.05)), (380, 320, 0.80, 0.75, (190, 140, 60, 0.04))],
        "drop": (60, 40, 20, 0.1), "cast": (60, 40, 20, 0.32),
    },
    "dark": {
        "stock": (0x36, 0x2B, 0x23, 1), "edge": (0, 0, 0, 0.22),
        "mottle": [(420, 300, 0.22, 0.30, (190, 140, 60, 0.04))],
        "drop": (0, 0, 0, 0.3), "cast": (0, 0, 0, 0.6),
    },
}


def mask(rect, size):
    """A rounded rectangle (x0, y0, x1, y1 in CSS px) as a float mask."""
    im = Image.new("L", size, 0)
    ImageDraw.Draw(im).rounded_rectangle([v * S for v in rect], RADIUS * S, fill=255)
    return np.asarray(im, np.float32) / 255


def blur(m, blur_px):
    """A CSS shadow blur: a Gaussian with a standard deviation of half the blur radius."""
    if blur_px <= 0:
        return m
    im = Image.fromarray((m * 255).astype(np.uint8))
    return np.asarray(im.filter(ImageFilter.GaussianBlur(blur_px / 2 * S)), np.float32) / 255


def shadow(box, x, y, blur_px, spread, size):
    x0, y0, x1, y1 = box
    return blur(mask((x0 - spread + x, y0 - spread + y, x1 + spread + x, y1 + spread + y), size), blur_px)


def solid(color, alpha):
    """A layer of one color, faded by an alpha mask."""
    r, g, b, a = color
    return np.array([r, g, b], np.float32) / 255, alpha * a


def save(name, layers, size, crop=None):
    """Stacks (rgb, alpha) layers, first at the bottom, into a PNG, cropped to (x0, y0, x1, y1) CSS px."""
    rgb = np.zeros(size[::-1] + (3,), np.float32)  # premultiplied
    alpha = np.zeros(size[::-1], np.float32)
    for color, a in layers:
        rgb = color * a[..., None] + rgb * (1 - a[..., None])
        alpha = a + alpha * (1 - a)
    straight = np.where(alpha[..., None] > 0, rgb / np.maximum(alpha, 1e-6)[..., None], 0)
    im = Image.fromarray((np.dstack([straight, alpha]) * 255 + 0.5).clip(0, 255).astype(np.uint8))
    if crop:
        im = im.crop([v * S for v in crop])
    im.save(os.path.join(OUT, name), optimize=True)


def face(theme, grain):
    """`card-stock` on a FACE-sized card, as the browser paints it: the stock, the grain, the
    mottle, the yellowing toward the edges, then the inset glow of `shadow-card`. Its 1px
    rim is left to the stylesheet, so it stays 1px on any card."""
    w, h = FACE
    size = (w * S, h * S)
    y, x = (np.mgrid[0 : size[1], 0 : size[0]].astype(np.float32) + 0.5) / S
    card = mask((0, 0, w, h), size)
    reps = (size[1] // grain.shape[0] + 1, size[0] // grain.shape[1] + 1, 1)
    tiled = np.tile(grain, reps)[: size[1], : size[0]]
    layers = [solid(theme["stock"], card), (tiled[..., :3], tiled[..., 3] * card)]
    for rx, ry, px, py, color in reversed(theme["mottle"]):
        t = np.hypot((x - px * w) / rx, (y - py * h) / ry)
        layers.append(solid(color, np.clip(1 - t / 0.7, 0, 1) * card))
    # radial-gradient(ellipse 75% 70% at 50% 45%, transparent 55%, edge 100%)
    t = np.hypot((x - 0.5 * w) / (0.75 * w), (y - 0.45 * h) / (0.7 * h))
    layers.append(solid(theme["edge"], np.clip((t - 0.55) / 0.45, 0, 1) * card))
    layers.append(solid(theme["edge"], blur(1 - card, 22) * card))
    return layers, size


def main():
    os.makedirs(OUT, exist_ok=True)
    subprocess.run(["rsvg-convert", "-z", str(S), "-o", os.path.join(OUT, "grain.png")], input=GRAIN.encode(), check=True)
    grain = np.asarray(Image.open(os.path.join(OUT, "grain.png")).convert("RGBA"), np.float32) / 255
    size = ((BOX + 2 * PAD) * S,) * 2
    box = (PAD, PAD, PAD + BOX, PAD + BOX)
    for name, theme in THEMES.items():
        save(f"card-face-{name}.png", *face(theme, grain))
        # A resting card's: `0 1px 1px` and `0 10px 22px -10px`. Unlike box-shadow, it carries
        # on under the card, which hides it.
        save(f"card-shadow-{name}.png", [solid(theme["cast"], shadow(box, 0, 10, 22, -10, size)), solid(theme["drop"], shadow(box, 0, 1, 1, 0, size))], size)
        # A lifted card's: `0 2px 3px` and `0 18px 30px -12px` under a card raised 3px.
        save(f"card-lift-{name}.png", [solid(theme["cast"], shadow(box, 0, 15, 30, -12, size)), solid(theme["drop"], shadow(box, 0, -1, 3, 0, size))], size)


if __name__ == "__main__":
    main()
