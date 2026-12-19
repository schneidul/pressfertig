#!/usr/bin/env python3
"""Symbol für Nur MP3: Bordeaux, Note und drei Balken."""
import os
from PIL import Image, ImageDraw
here = os.path.dirname(os.path.abspath(__file__)); u = 2
im = Image.new("RGBA", (1024 * u, 1024 * u), (0, 0, 0, 0)); d = ImageDraw.Draw(im); BD, AC = (0x5E, 0x1A, 0x2B), (0xC9, 0x56, 0x6E)
R = lambda a, r, f: d.rounded_rectangle([v * u for v in a], radius=r * u, fill=f)
R((100, 100, 924, 924), 185, BD)
d.polygon([(x * u, y * u) for x, y in [(400, 270), (740, 205), (740, 320), (400, 385)]], fill="white")
R((400, 270, 446, 690), 10, "white"); R((694, 210, 740, 620), 10, "white")
d.ellipse([276 * u, 610 * u, 446 * u, 750 * u], fill="white"); d.ellipse([570 * u, 545 * u, 740 * u, 685 * u], fill="white")
for i, h in enumerate([40, 70, 100, 60, 85, 45, 95, 55]): R((276 + i * 60, 830 - h / 2, 304 + i * 60, 830 + h / 2), 14, AC)
im = im.resize((1024, 1024), Image.LANCZOS); im.save(os.path.join(here, "..", "nurmp3", "AppIcon.icns")); im.resize((256, 256), Image.LANCZOS).save("/tmp/icon2.png")
