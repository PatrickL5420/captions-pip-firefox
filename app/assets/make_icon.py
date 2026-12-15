# Draws the app icon: two caption lines on a blue rounded square.
# Writes icon.ico (for the .exe) and icon-64.rgba (raw pixels for the window).
# Run: python3 make_icon.py   (needs Pillow)
from pathlib import Path
from PIL import Image, ImageDraw

here = Path(__file__).parent
S = 1024  # drawn large, then scaled down smoothly

img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
top, bottom = (95, 150, 255), (52, 100, 230)
grad = Image.new("RGBA", (S, S))
gd = ImageDraw.Draw(grad)
for y in range(S):
    t = y / (S - 1)
    gd.line([(0, y), (S, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)) + (255,))
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([40, 40, S - 40, S - 40], radius=230, fill=255)
img.paste(grad, (0, 0), mask)

d = ImageDraw.Draw(img)
h = 110
for y, w, alpha in ((520, 480, 170), (690, 700, 255)):
    x = (S - w) // 2
    d.rounded_rectangle([x, y, x + w, y + h], radius=h // 2, fill=(255, 255, 255, alpha))

img.resize((256, 256), Image.LANCZOS).save(here / "icon.ico", sizes=[(16, 16), (20, 20), (24, 24), (32, 32), (40, 40), (48, 48), (64, 64), (128, 128), (256, 256)])
(here / "icon-64.rgba").write_bytes(img.resize((64, 64), Image.LANCZOS).tobytes())
img.resize((256, 256), Image.LANCZOS).save(here.parent.parent / "site" / "icon.png")
