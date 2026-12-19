#!/usr/bin/env python3
"""Zeichnet das App-Symbol: Bordeaux, CD mit Häkchen."""
import os
from PIL import Image, ImageDraw
here = os.path.dirname(os.path.abspath(__file__)); k = 2; u = k
im = Image.new("RGBA", (1024 * k, 1024 * k), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
BD, BD2, AC = (0x5E, 0x1A, 0x2B), (0x4A, 0x12, 0x20), (0xC9, 0x56, 0x6E)
def c(x, y, r, **a): d.ellipse([(x - r) * u, (y - r) * u, (x + r) * u, (y + r) * u], **a)
d.rounded_rectangle([100 * u, 100 * u, 924 * u, 924 * u], radius=185 * u, fill=BD)
c(490, 490, 285, fill="white")
d.pieslice([205 * u, 205 * u, 775 * u, 775 * u], 200, 245, fill=(0xF1, 0xD3, 0xD9)); d.pieslice([205 * u, 205 * u, 775 * u, 775 * u], 20, 65, fill=(0xF1, 0xD3, 0xD9))
c(490, 490, 112, fill=(0xE2, 0xB4, 0xBD)); c(490, 490, 46, fill=BD)
c(700, 700, 152, fill=BD); c(700, 700, 124, fill=AC)
d.line([(642 * u, 702 * u), (686 * u, 746 * u), (762 * u, 660 * u)], fill="white", width=36 * u, joint="curve")
for x, y in [(642, 702), (762, 660)]: c(x, y, 18, fill="white")
im = im.resize((1024, 1024), Image.LANCZOS)
im.save(os.path.join(here, "..", "mac", "AppIcon.icns")); im.resize((256, 256), Image.LANCZOS).save(os.path.join(here, "icon.png"))
