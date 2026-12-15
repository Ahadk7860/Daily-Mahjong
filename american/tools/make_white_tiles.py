"""Makes the white American tile set in american/tiles/white/ from the ivory set in american/tiles/.

Only the warm ivory face turns white. The art (dots, bams, craks, dragons, the gold star on the
joker, the corner indexes) and the indigo edge keep their colours, because they are either a
different hue or much more saturated than the face.

Run from the repo root:  python3 american/tools/make_white_tiles.py
"""
import glob
import os
import numpy as np
from PIL import Image

SRC = 'american/tiles'
OUT = 'american/tiles/white'


def whiten(im):
    a = np.asarray(im.convert('RGBA')).astype(np.float32) / 255
    rgb = a[..., :3]
    mx, mn = rgb.max(-1), rgb.min(-1)
    d = mx - mn
    sat = np.where(mx > 0, d / np.maximum(mx, 1e-6), 0)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    # Hue in degrees for warm pixels (red is the largest channel).
    hue = np.where((mx == r) & (d > 1e-6), 60 * ((g - b) / np.maximum(d, 1e-6)), -1)
    h, wd = mx.shape
    yy, xx = np.mgrid[0:h, 0:wd]
    rim = np.minimum.reduce([xx, wd - 1 - xx, yy, h - 1 - yy]) < wd * 0.05   # keep the gold rim
    bright_gold = (sat > 0.6) & (mx > 0.93)                                      # the joker's star, the bird's head
    face = (hue > 15) & (hue < 50) & ~rim & ~bright_gold & (mx > 0.3)
    # Fade the change out towards saturated and dark pixels so shading stays smooth.
    w = np.clip((0.8 - sat) / 0.12, 0, 1) * np.clip((mx - 0.3) / 0.12, 0, 1) * face
    v = np.minimum(1, 0.55 + mx * 0.5)               # flatten the texture a little, lift to white
    white = np.stack([v * 0.975, v * 0.98, v * 0.985], -1)
    out = rgb * (1 - w[..., None]) + white * w[..., None]
    a[..., :3] = out
    return Image.fromarray((a * 255).round().astype(np.uint8), 'RGBA')


os.makedirs(OUT, exist_ok=True)
for path in sorted(glob.glob(f'{SRC}/*.webp')):
    name = os.path.basename(path)
    im = Image.open(path)
    (im if name == 'back.webp' else whiten(im)).save(f'{OUT}/{name}', 'WEBP', quality=88, method=6)
print('made', len(glob.glob(f'{OUT}/*.webp')), 'tiles in', OUT)
