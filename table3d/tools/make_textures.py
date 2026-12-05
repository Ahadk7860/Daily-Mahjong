"""Build the 3D table's tile textures from the full-size tile art.

Reads   images/tiles/<set>/front/*.png   (480 x 600, transparent margin)
Writes  table3d/assets/src/<set>/*.webp (300 x 400, cropped to the tile, corners
        filled with the set's body colour so the texture maps cleanly onto a mesh).
These are sources only: tools/pack_sprites.py packs them into the atlases the pages load.
Run from the repo root:  python3 table3d/tools/make_textures.py
"""
from pathlib import Path
from PIL import Image
import numpy as np

SETS = {'neon': (9, 40, 41), 'after-dark': (110, 14, 6)}   # body colour behind the corners
root = Path(__file__).resolve().parents[2]
for name, body in SETS.items():
    src = root / 'images' / 'tiles' / name / 'front'
    out = root / 'table3d' / 'assets' / 'src' / name
    out.mkdir(parents=True, exist_ok=True)
    box = None
    for png in sorted(src.glob('*.png')):
        im = Image.open(png).convert('RGBA')
        if box is None:
            a = np.array(im)[:, :, 3]
            ys, xs = np.where(a > 128)
            box = (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)
            row = a[box[1] + 2, :]                       # how far the corner cuts in, two rows down
            first = int(np.argmax(row > 128))
            print(name, 'bbox', box, 'size', box[2] - box[0], box[3] - box[1], 'corner inset at row 2:', first - box[0])
            col = a[:, box[0] + 2]; firsty = int(np.argmax(col > 128)); print('  corner inset at col 2:', firsty - box[1])
        bg = Image.new('RGBA', im.size, body + (255,))
        bg.alpha_composite(im)
        bg.crop(box).convert('RGB').resize((300, 400), Image.LANCZOS).save(out / (png.stem + '.webp'), quality=90, method=6)
    print(name, len(list(out.glob('*.webp'))), 'files', sum(f.stat().st_size for f in out.glob('*.webp')) // 1024, 'KB')
