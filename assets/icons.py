#!/usr/bin/env python3
"""Draws every size of the app icon from icon.svg. Writes src-tauri/icons/ and assets/icon.png.

    python3 assets/icons.py      (needs Pillow and rsvg-convert)
"""
import io, os, subprocess
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "src-tauri", "icons")


svg = os.path.join(HERE, "icon.svg")
png = subprocess.run(["rsvg-convert", "-w", "1024", svg], check=True, capture_output=True).stdout
icon = Image.open(io.BytesIO(png)).convert("RGBA")


def at(size):
    # Shrinking one 1024px drawing keeps the paper grain the same at every size.
    return icon.resize((size, size), Image.LANCZOS)


def save(image, path, **options):
    image.save(path, optimize=True, **options)


save(icon, os.path.join(HERE, "icon.png"))
for name, size in {"32x32": 32, "64x64": 64, "128x128": 128, "128x128@2x": 256, "icon": 512}.items():
    save(at(size), os.path.join(OUT, f"{name}.png"))
icon.save(os.path.join(OUT, "icon.icns"), append_images=[at(s) for s in (32, 64, 128, 256, 512)])
ICO = [16, 24, 32, 48, 64, 256]
at(256).save(os.path.join(OUT, "icon.ico"), sizes=[(s, s) for s in ICO], append_images=[at(s) for s in ICO])
