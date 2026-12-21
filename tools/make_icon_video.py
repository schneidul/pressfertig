#!/usr/bin/env python3
"""Symbol für Video kleiner: Bordeaux, Filmbild mit Pfeilen nach innen, Tonbalken."""
import os
from PIL import Image, ImageDraw
here = os.path.dirname(os.path.abspath(__file__)); u = 2
im = Image.new("RGBA", (1024 * u, 1024 * u), (0, 0, 0, 0)); d = ImageDraw.Draw(im); BD, AC = (0x5E, 0x1A, 0x2B), (0xC9, 0x56, 0x6E)
R = lambda a, r, f: d.rounded_rectangle([v * u for v in a], radius=r * u, fill=f)
P = lambda pts, f: d.polygon([(x * u, y * u) for x, y in pts], fill=f)
R((100, 100, 924, 924), 185, BD)
R((322, 300, 702, 600), 34, "white")                     # kleines Bild
P([(470, 395), (470, 505), (565, 450)], BD)              # Abspielen
for sx, sy in [(-1, -1), (1, -1), (-1, 1), (1, 1)]:      # Pfeile von den Ecken nach innen
    cx, cy = 512 + sx * 290, 450 + sy * 225
    tx, ty = 512 + sx * 215, 450 + sy * 170
    d.line([(cx * u, cy * u), (tx * u, ty * u)], fill=AC, width=30 * u)
    P([(tx - sx * 10, ty - sy * 10), (tx + sx * 62, ty - sy * 10), (tx - sx * 10, ty + sy * 62)], AC)
for i, h in enumerate([40, 70, 100, 60, 85, 45, 95, 55]): R((276 + i * 60, 800 - h / 2, 304 + i * 60, 800 + h / 2), 14, "white")
im = im.resize((1024, 1024), Image.LANCZOS); im.save(os.path.join(here, "..", "videokleiner", "AppIcon.icns")); im.resize((256, 256), Image.LANCZOS).save("/tmp/icon3.png")
