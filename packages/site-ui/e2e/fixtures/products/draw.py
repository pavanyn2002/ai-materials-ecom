"""Draws the demo catalogue's product photos (guide.ts guideProductPhoto, scripts/smoke*.ts).

Simple, made-up product pictures on a soft studio background: tile swatches, a bag of adhesive, a
basin mixer and a stack of plywood. Run with Pillow: `python draw.py` writes the PNGs beside it.
"""

import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

SIZE = 480
HERE = Path(__file__).parent


def studio(top=(246, 243, 238), bottom=(226, 221, 212)):
    img = Image.new("RGB", (SIZE, SIZE), top)
    d = ImageDraw.Draw(img)
    for y in range(SIZE):
        t = y / SIZE
        d.line([(0, y), (SIZE, y)], fill=tuple(int(a + (b - a) * t) for a, b in zip(top, bottom)))
    return img


def shadow(img, box, radius=18, offset=(10, 14), strength=90):
    layer = Image.new("L", img.size, 0)
    x0, y0, x1, y1 = box
    ImageDraw.Draw(layer).rectangle(
        [x0 + offset[0], y0 + offset[1], x1 + offset[0], y1 + offset[1]], fill=strength
    )
    layer = layer.filter(ImageFilter.GaussianBlur(radius))
    img.paste(Image.new("RGB", img.size, (60, 50, 40)), (0, 0), layer)


def shade(color, k):
    return tuple(max(0, min(255, int(c * k))) for c in color)


def veins(d, box, color, count, rnd, width=2):
    x0, y0, x1, y1 = box
    for _ in range(count):
        x, y = rnd.uniform(x0, x1), rnd.uniform(y0, y1)
        angle = rnd.uniform(-0.6, 0.6) + math.pi / 4
        points = []
        for _ in range(14):
            points.append((min(max(x, x0), x1), min(max(y, y0), y1)))
            angle += rnd.uniform(-0.35, 0.35)
            x += math.cos(angle) * 18
            y += math.sin(angle) * 18
        d.line(points, fill=color, width=width)


def save(img, name):
    # A small palette keeps each file well under 60 KB.
    img.quantize(colors=96, method=Image.Quantize.MEDIANCUT).save(HERE / f"{name}.png", optimize=True)


def tiles(name, base, grout, cols, rows, pattern=None, seed=1, brick=False):
    """A swatch of laid tiles, `cols` by `rows`, with grout lines and a pattern on each tile."""
    rnd = random.Random(seed)
    img = studio()
    box = (70, 70, 410, 410)
    shadow(img, box)
    d = ImageDraw.Draw(img)
    d.rectangle(box, fill=grout)
    x0, y0, x1, y1 = box
    w, h = (x1 - x0) / cols, (y1 - y0) / rows
    gap = 4
    for r in range(rows):
        shift = w / 2 if brick and r % 2 else 0
        for c in range(-1, cols + 1):
            tx0 = x0 + c * w + shift + gap / 2
            ty0 = y0 + r * h + gap / 2
            tx1, ty1 = tx0 + w - gap, ty0 + h - gap
            cx0, cx1 = max(tx0, x0 + gap / 2), min(tx1, x1 - gap / 2)
            if cx1 - cx0 < 2:
                continue
            tone = shade(base, rnd.uniform(0.96, 1.04))
            tile_box = (cx0, ty0, cx1, ty1)
            d.rectangle(tile_box, fill=tone)
            if pattern:
                pattern(d, tile_box, tone, rnd)
            d.line([(cx0, ty0), (cx1, ty0)], fill=shade(tone, 1.08), width=2)
    save(img, name)


def marble(d, box, tone, rnd):
    veins(d, box, shade(tone, 0.86), 2, rnd, 1)


def speckle(color_fn, count, size=(2, 5)):
    def draw(d, box, tone, rnd):
        x0, y0, x1, y1 = box
        for _ in range(count):
            s = rnd.uniform(*size)
            x, y = rnd.uniform(x0, max(x0, x1 - s)), rnd.uniform(y0, max(y0, y1 - s))
            d.ellipse([x, y, x + s, y + s], fill=color_fn(tone, rnd))

    return draw


def grain(d, box, tone, rnd):
    x0, y0, x1, y1 = box
    y = y0 + 4
    while y < y1 - 3:
        drift = rnd.uniform(-2, 2)
        d.line([(x0 + 2, y), (x1 - 2, min(y1 - 2, y + drift))], fill=shade(tone, rnd.uniform(0.84, 0.94)))
        y += rnd.uniform(4, 9)
    if rnd.random() < 0.6 and x1 - x0 > 50:
        cx, cy = rnd.uniform(x0 + 20, x1 - 20), rnd.uniform(y0 + 8, y1 - 8)
        d.ellipse([cx - 9, cy - 4, cx + 9, cy + 4], outline=shade(tone, 0.75), width=2)


def athangudi(d, box, tone, rnd):
    x0, y0, x1, y1 = box
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    r = (x1 - x0) / 2 - 6
    d.rectangle([x0 + 4, y0 + 4, x1 - 4, y1 - 4], outline=(46, 82, 120), width=4)
    for i in range(8):
        a = i * math.pi / 4
        px, py = cx + math.cos(a) * r * 0.55, cy + math.sin(a) * r * 0.55
        d.ellipse([px - r * 0.28, py - r * 0.28, px + r * 0.28, py + r * 0.28], fill=(214, 160, 52))
    d.ellipse([cx - r * 0.35, cy - r * 0.35, cx + r * 0.35, cy + r * 0.35], fill=(46, 82, 120))
    d.ellipse([cx - r * 0.15, cy - r * 0.15, cx + r * 0.15, cy + r * 0.15], fill=(242, 232, 210))


def studs(d, box, tone, rnd):
    x0, y0, x1, y1 = box
    step = (x1 - x0) / 4
    for i in range(4):
        for j in range(4):
            cx, cy = x0 + step * (i + 0.5), y0 + step * (j + 0.5)
            d.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], fill=shade(tone, 0.82))
            d.ellipse([cx - 4, cy - 5, cx + 3, cy + 1], fill=shade(tone, 1.1))


def gloss(d, box, tone, rnd):
    x0, y0, x1, y1 = box
    if x1 - x0 < 40:
        return
    d.polygon(
        [(x0 + 8, y1 - 10), (x0 + 30, y1 - 10), (x1 - 10, y0 + 30), (x1 - 10, y0 + 8)],
        fill=shade(tone, 1.07),
    )


def adhesive():
    img = studio()
    body = (130, 70, 350, 420)
    shadow(img, body, radius=22)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(body, radius=26, fill=(214, 209, 198))
    d.rectangle((130, 70, 350, 96), fill=(196, 190, 178))
    d.rectangle((130, 394, 350, 420), fill=(196, 190, 178))
    d.rectangle((130, 170, 350, 300), fill=(205, 92, 42))
    d.rectangle((150, 190, 330, 214), fill=(250, 244, 236))
    d.rectangle((150, 226, 290, 240), fill=(250, 244, 236))
    d.rectangle((150, 252, 250, 266), fill=(250, 244, 236))
    d.ellipse((290, 320, 334, 364), fill=(205, 92, 42))
    d.rectangle((150, 330, 270, 344), fill=(120, 112, 100))
    d.rectangle((150, 352, 240, 362), fill=(150, 142, 130))
    save(img, "adhesive")


def mixer():
    img = studio((240, 243, 246), (214, 220, 226))
    shadow(img, (150, 380, 330, 400), radius=14, offset=(0, 6), strength=110)
    d = ImageDraw.Draw(img)
    chrome, light, dark = (182, 190, 198), (236, 240, 244), (120, 128, 138)
    d.ellipse((150, 370, 330, 404), fill=dark)
    d.ellipse((152, 366, 328, 398), fill=chrome)
    d.rounded_rectangle((205, 170, 275, 384), radius=30, fill=chrome)
    d.rectangle((214, 180, 228, 370), fill=light)
    d.rounded_rectangle((120, 190, 245, 226), radius=18, fill=chrome)
    d.rectangle((126, 196, 236, 204), fill=light)
    d.rounded_rectangle((122, 222, 150, 250), radius=8, fill=dark)
    d.rounded_rectangle((220, 120, 330, 150), radius=14, fill=chrome)
    d.rounded_rectangle((260, 126, 326, 134), radius=4, fill=light)
    d.rounded_rectangle((225, 140, 255, 178), radius=10, fill=chrome)
    save(img, "mixer")


def plywood():
    img = studio()
    for i in range(5):
        y = 330 - i * 44
        top = [(70 + i * 6, y), (330 + i * 6, y - 70), (420 - i * 4, y - 40), (160 - i * 4, y + 30)]
        shadow(img, (80, y - 40, 420, y + 70), radius=16, strength=40)
        d = ImageDraw.Draw(img)
        d.polygon(top, fill=(222, 190, 140))
        for k in range(6):
            t = (k + 1) / 7
            a = (top[0][0] + (top[3][0] - top[0][0]) * t, top[0][1] + (top[3][1] - top[0][1]) * t)
            b = (top[1][0] + (top[2][0] - top[1][0]) * t, top[1][1] + (top[2][1] - top[1][1]) * t)
            d.line([a, b], fill=(205, 170, 118), width=1)
        edge = [top[3], top[2], (top[2][0], top[2][1] + 22), (top[3][0], top[3][1] + 22)]
        d.polygon(edge, fill=(196, 152, 96))
        for k in range(1, 7):
            yy = k * 22 / 7
            ply = (150, 108, 60) if k % 2 else (228, 196, 146)
            d.line([(top[3][0], top[3][1] + yy), (top[2][0], top[2][1] + yy)], fill=ply, width=1)
        side = [top[2], top[1], (top[1][0], top[1][1] + 22), (top[2][0], top[2][1] + 22)]
        d.polygon(side, fill=(178, 136, 84))
    save(img, "plywood")


def tone_jitter(lo, hi):
    return lambda t, r: shade(t, r.uniform(lo, hi))


def main():
    tiles("tile-ivory", (238, 230, 214), (210, 202, 188), 2, 2, marble, seed=1)
    tiles("tile-grey", (178, 178, 174), (150, 150, 146), 2, 2, marble, seed=2)
    tiles("tile-slate", (98, 104, 110), (70, 74, 78), 2, 4, speckle(tone_jitter(0.8, 1.15), 30), 3, True)
    tiles("tile-wall", (244, 246, 246), (206, 210, 212), 2, 4, gloss, seed=4, brick=True)
    tiles("tile-blue", (54, 112, 160), (200, 210, 216), 2, 4, gloss, seed=11, brick=True)
    tiles(
        "tile-marble",
        (246, 244, 240),
        (222, 218, 212),
        1,
        2,
        lambda d, b, t, r: veins(d, b, (170, 166, 160), 4, r, 2),
        seed=5,
    )
    tiles("tile-oak", (176, 128, 82), (120, 84, 50), 1, 5, grain, seed=6, brick=True)
    chips = [(120, 120, 118), (196, 120, 90), (80, 110, 100), (240, 240, 236)]
    terrazzo = speckle(lambda t, r: r.choice(chips), 70, (4, 11))
    tiles("tile-terrazzo", (232, 226, 216), (200, 194, 184), 2, 2, terrazzo, seed=7)
    tiles("tile-kota", (110, 128, 130), (82, 94, 96), 2, 3, speckle(tone_jitter(0.85, 1.12), 60, (3, 9)), 8)
    tiles("tile-athangudi", (186, 52, 44), (150, 40, 34), 2, 2, athangudi, seed=9)
    tiles("tile-anti-skid", (196, 190, 178), (160, 154, 144), 4, 4, speckle(tone_jitter(0.85, 0.85), 40, (2, 4)), 10)
    tiles("tile-parking", (150, 150, 148), (110, 110, 108), 2, 2, studs, seed=12)
    tiles("tile-terracotta", (190, 102, 64), (150, 80, 50), 2, 2, speckle(tone_jitter(0.85, 1.1), 40, (3, 7)), 13)
    tiles("tile-charcoal", (64, 64, 66), (40, 40, 42), 2, 2, speckle(tone_jitter(0.8, 1.3), 50, (2, 6)), 14)
    adhesive()
    mixer()
    plywood()


if __name__ == "__main__":
    main()
