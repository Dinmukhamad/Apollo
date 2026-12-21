"""Draws the app icon (1024×1024, no rounded corners: iOS rounds it itself) from the Apollo logo of the site:
public/icons/apollo-dawn.svg — graphite gradient, white letter A, orange sun instead of the crossbar.
Usage: python3 ios/tools/app_icon.py  (needs Pillow)"""
import os
from PIL import Image, ImageDraw

S = 4  # drawn 4× larger, then scaled down: smooth edges
N = 1024 * S
k = N / 512  # the logo's viewBox is 512

img = Image.new("RGB", (N, N))
top, bottom = (0x48, 0x48, 0x4A), (0x1D, 0x1D, 0x1F)
d = ImageDraw.Draw(img)
for y in range(N):
    t = y / (N - 1)
    d.line([(0, y), (N, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)))

def p(x, y):
    return (x * k, y * k)

# the sun: circle (256, 328) r 48
cx, cy = p(256, 328)
r = 48 * k
d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(0xFF, 0x9F, 0x0A))
# the letter A: M136 404 L256 110 L376 404, stroke 56, round caps and joins
w = 56 * k
pts = [p(136, 404), p(256, 110), p(376, 404)]
d.line(pts, fill="white", width=round(w), joint="curve")
for x, y in pts:
    d.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill="white")

out = os.path.join(os.path.dirname(__file__), "..", "Apollo", "Assets.xcassets", "AppIcon.appiconset", "AppIcon.png")
img.resize((1024, 1024), Image.LANCZOS).save(out)
print("wrote", os.path.normpath(out))
