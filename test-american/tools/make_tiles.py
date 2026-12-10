"""Makes the American tile set in test-american/tiles/ from our own Neon tile art (images/tiles/neon/front).

What changes, so the set is ours and reads as American at a glance:
  - every tile gets a corner index (1-9, N E S W, R G 0, F, J), the way American players read a rack
  - the edge glow is gold over indigo instead of the Hong Kong set's pink over cyan
  - the white dragon becomes a "soap" tile marked 0, because year hands use it as a zero
  - the eight flowers are one family, each marked F
  - eight jokers, drawn here: a cloud and a star (no art from any published set)

Run from the repo root:  python3 test-american/tools/make_tiles.py
"""
import colorsys
import glob
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFont


SRC = 'images/tiles/neon/front'
OUT = 'test-american/tiles'
SIZE = (206, 268)
BOLD = '/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf'
if not os.path.exists(BOLD):
    BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

INK = (38, 44, 58, 255)
RED = (186, 38, 46, 255)
GREEN = (22, 110, 84, 255)
BLUE = (36, 76, 150, 255)


BOX = (34, 36, 446, 572)          # where the tile sits in the 480 x 600 source, with a little room for its glow


def load(name):
    return Image.open(f'{SRC}/{name}.png').convert('RGBA').crop(BOX)


def reglow(im):
    """Turn the pink and cyan edge light to gold and indigo. Only strongly coloured pixels near the rim move."""
    a = np.asarray(im).astype(np.float32) / 255
    h, w, _ = a.shape
    rgb = a[..., :3]
    mx, mn = rgb.max(-1), rgb.min(-1)
    d = mx - mn
    sat = np.where(mx > 0, d / np.maximum(mx, 1e-6), 0)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    hue = np.zeros_like(mx)
    nz = d > 1e-6
    hr = nz & (mx == r)
    hg = nz & (mx == g) & ~hr
    hb = nz & ~hr & ~hg
    hue[hr] = ((g - b)[hr] / d[hr]) % 6
    hue[hg] = (b - r)[hg] / d[hg] + 2
    hue[hb] = (r - g)[hb] / d[hb] + 4
    hue /= 6
    yy, xx = np.mgrid[0:h, 0:w]
    rim = np.minimum.reduce([xx, w - 1 - xx, yy, h - 1 - yy]) < w * 0.07
    pink = rim & (sat > 0.3) & ((hue > 0.86) | (hue < 0.02))
    cyan = rim & (sat > 0.3) & (hue > 0.42) & (hue < 0.58)

    def paint(mask, new_hue):
        v, s = mx[mask], np.minimum(1, sat[mask] * 1.05)
        i = np.floor(new_hue * 6)
        f = new_hue * 6 - i
        p, q, t = v * (1 - s), v * (1 - f * s), v * (1 - (1 - f) * s)
        table = [(v, t, p), (q, v, p), (p, v, t), (p, q, v), (t, p, v), (v, p, q)][int(i) % 6]
        out[mask, 0], out[mask, 1], out[mask, 2] = table

    out = a.copy()
    paint(pink, 0.115)
    paint(cyan, 0.68)
    return Image.fromarray((out * 255).round().astype(np.uint8), 'RGBA')


def blank_face(tiles):
    """The tile with no art. The art is always darker than the ivory under it, so at each pixel take a bright one."""
    stack = np.stack([np.asarray(t).astype(np.float32) for t in tiles])
    lum = stack[..., :3].sum(-1)
    order = np.argsort(lum, axis=0)
    pick = order[int(len(tiles) * 0.8)]
    yy, xx = np.mgrid[0:pick.shape[0], 0:pick.shape[1]]
    return Image.fromarray(stack[pick, yy, xx].astype(np.uint8), 'RGBA')


def index(im, text, colour=INK, size=92):
    """A corner index, top left, the way a card reader looks for it."""
    d = ImageDraw.Draw(im)
    font = ImageFont.truetype(BOLD, size)
    x, y = int(im.width * 0.085), int(im.height * 0.035)
    d.text((x + 2, y + 3), text, font=font, fill=(255, 244, 222, 170))
    d.text((x, y), text, font=font, fill=colour)
    return im


def star(d, cx, cy, r, fill):
    import math
    pts = []
    for i in range(10):
        ang = -math.pi / 2 + i * math.pi / 5
        rr = r if i % 2 == 0 else r * 0.42
        pts.append((cx + rr * math.cos(ang), cy + rr * math.sin(ang)))
    d.polygon(pts, fill=fill)


def joker(blank):
    im = blank.copy()
    d = ImageDraw.Draw(im)
    w, h = im.size
    cx, cy = w / 2 + 6, h * 0.47
    # A cloud: our mark. Indigo with a gold star over it.
    for dx, dy, r in ((-78, 24, 58), (-10, -22, 84), (76, 18, 64)):
        d.ellipse((cx + dx - r, cy + dy - r, cx + dx + r, cy + dy + r), fill=BLUE)
    d.rounded_rectangle((cx - 136, cy + 16, cx + 140, cy + 84), radius=34, fill=BLUE)
    star(d, cx - 4, cy + 14, 56, (244, 196, 86, 255))
    font = ImageFont.truetype(BOLD, 66)
    text = 'JOKER'
    tw = d.textlength(text, font=font)
    d.text((w / 2 - tw / 2, h * 0.72), text, font=font, fill=RED)
    return index(im, 'J', RED)


def soap(blank):
    im = blank.copy()
    d = ImageDraw.Draw(im)
    w, h = im.size
    box = (w * 0.27, h * 0.27, w * 0.73, h * 0.78)
    d.rounded_rectangle(box, radius=30, outline=BLUE, width=14)
    d.rounded_rectangle((box[0] + 28, box[1] + 28, box[2] - 28, box[3] - 28), radius=16, outline=(36, 76, 150, 150), width=6)
    return index(im, '0', BLUE)


def save(im, name):
    im.resize(SIZE, Image.LANCZOS).save(f'{OUT}/{name}.webp', 'WEBP', quality=90, method=6)


def main():
    os.makedirs(OUT, exist_ok=True)
    faces = [load(os.path.basename(f)[:-4]) for f in sorted(glob.glob(f'{SRC}/*.png')) if 'tile-back' not in f]
    blank = reglow(blank_face(faces))
    for suit, name, colour in (('dots', 'dot', BLUE), ('bamboo', 'bam', GREEN), ('characters', 'crak', RED)):
        for n in range(1, 10):
            save(index(reglow(load(f'{suit}-{n}')), str(n), colour), f'{name}-{n}')
    for wind, letter in (('east', 'E'), ('south', 'S'), ('west', 'W'), ('north', 'N')):
        save(index(reglow(load(f'winds-{wind}')), letter), f'wind-{letter.lower()}')
    save(index(reglow(load('dragons-red')), 'R', RED), 'dragon-red')
    save(index(reglow(load('dragons-green')), 'G', GREEN), 'dragon-green')
    save(soap(blank), 'dragon-soap')
    flowers = ['flowers-plum', 'flowers-orchid', 'flowers-bamboo', 'flowers-chrysanthemum', 'seasons-spring', 'seasons-summer', 'seasons-autumn', 'seasons-winter']
    for i, f in enumerate(flowers):
        save(index(reglow(load(f)), 'F', (150, 60, 120, 255)), f'flower-{i + 1}')
    save(joker(blank), 'joker')
    save(reglow(load('tile-back')), 'back')
    print('wrote', len(os.listdir(OUT)), 'tiles to', OUT)


if __name__ == '__main__':
    main()
