"""Pack the 2.5D table's art from the scratch renders made by tools/render-sprites.cjs.

Reads   <scratch>/meta.json, table.png, <set>-<pose>.png      (default scratch: /tmp/mj-sprites)
        table3d/assets/atlas3d.js + <set>-faces3d.*.webp      (the premium faces the 3D table uses)
Writes  play/assets/table-<w>.<hash>.webp                     background at 1600 and 2560 px
        play/assets/<set>-bodies[@2x].<hash>.webp             the 12 tile-body poses in one strip
        play/assets/<set>-faces[@2x].<hash>.webp              the 42 faces in one 7 x 6 sheet
        play/assets/manifest.js                               file names, sprite rectangles, camera matrix
Every file name carries a hash of its content, so they can be cached for a year.
Run from the repo root:  python3 tools/pack_sprites.py [scratch]
"""
import hashlib, io, json, sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

root = Path(__file__).resolve().parents[1]
scratch = Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/mj-sprites')
meta = json.loads((scratch / 'meta.json').read_text())
play = root / 'play' / 'assets'
A3 = json.loads((root / 'table3d' / 'assets' / 'atlas3d.js').read_text().split('export default ', 1)[1].rstrip().rstrip(';'))
play.mkdir(parents=True, exist_ok=True)
for old in play.glob('*.webp'):
    old.unlink()

KINDS = [f'{s}-{n}' for s in ('dots', 'bamboo', 'characters') for n in range(1, 10)] + \
    ['winds-east', 'winds-south', 'winds-west', 'winds-north', 'dragons-red', 'dragons-green', 'dragons-white',
     'flowers-plum', 'flowers-orchid', 'flowers-bamboo', 'flowers-chrysanthemum',
     'seasons-spring', 'seasons-summer', 'seasons-autumn', 'seasons-winter']
POSES = [f'{name}{r}' for r in range(4) for name in ('up', 'down', 'stand')]
LOGICAL = 1280                      # stage width in CSS pixels; renders are 2x this
PAD = 12                            # room around each body for its shadow, in render pixels
CELL = (150, 200)                   # one face in the 2x sheet


def save(im, folder, stem, quality):
    buf = io.BytesIO()
    im.save(buf, 'WEBP', quality=quality, method=6)
    data = buf.getvalue()
    name = f'{stem}.{hashlib.sha256(data).hexdigest()[:8]}.webp'
    (folder / name).write_bytes(data)
    return name, len(data)


manifest = {'stage': [LOGICAL, LOGICAL * meta['H'] // meta['W']], 'vp': meta['vp'], 'cell': [CELL[0] // 2, CELL[1] // 2],
            'kinds': KINDS, 'table': {}, 'sets': {}, 'poses': {}}
total = {}

table = Image.open(scratch / 'table.png').convert('RGB')
# Darker, deeper felt than the 3D render, so the tiles stand out more on the flat table.
table = ImageEnhance.Color(ImageEnhance.Brightness(table).enhance(0.74)).enhance(1.15)
# The lamp itself is left out of the render (it would hide the far wall); its warm pool
# of light is added here as a soft glow over the far half of the table.
glow = Image.new('L', table.size, 0)
gw, gh = table.size
ImageDraw.Draw(glow).ellipse((gw * 0.18, -gh * 0.42, gw * 0.82, gh * 0.62), fill=255)
glow = glow.filter(ImageFilter.GaussianBlur(gw * 0.07)).point(lambda a: int(a * 0.12))
table = ImageChops.screen(table, Image.composite(Image.new('RGB', table.size, (255, 196, 120)), Image.new('RGB', table.size, 0), glow))
for w in (2560, 1600):
    im = table if w == table.width else table.resize((w, w * table.height // table.width), Image.LANCZOS)
    manifest['table'][str(w)], total[f'table-{w}'] = save(im, play, f'table-{w}', 80)

scale = meta['W'] / LOGICAL
for set_name, poses in meta['sets'].items():
    # Bodies: each pose on a soft contact shadow, side by side.
    cells, x = [], 0
    for pose in POSES:
        body = Image.open(scratch / f'{set_name}-{pose}.png').convert('RGBA')
        cell = Image.new('RGBA', (body.width + 2 * PAD, body.height + 2 * PAD), (0, 0, 0, 0))
        shadow = Image.new('L', cell.size, 0)
        shadow.paste(body.getchannel('A'), (PAD, PAD + 5))
        shadow = shadow.filter(ImageFilter.GaussianBlur(5)).point(lambda a: int(a * 0.42))
        cell.putalpha(shadow)
        cell.alpha_composite(body, (PAD, PAD))
        cells.append((pose, cell, x))
        x += cell.width + 2
    strip = Image.new('RGBA', (x + (x % 2), max(c.height for _, c, _ in cells) + 1 & ~1), (0, 0, 0, 0))
    for pose, cell, cx in cells:
        strip.alpha_composite(cell, (cx, 0))
        p = poses[pose]
        if set_name == 'neon':          # geometry is the same for every set
            manifest['poses'][pose] = {
                'x': cx / scale, 'w': cell.width / scale, 'h': cell.height / scale,
                'ax': round((p['ax'] + PAD) / scale, 2), 'ay': round((p['ay'] + PAD) / scale, 2),
                'quad': [[round((qx + PAD) / scale, 2), round((qy + PAD) / scale, 2)] for qx, qy in p['quad']],
                'face': p['faceVisible'], 'depth': round(p['depth'], 2)}
    files = {'strip': [strip.width / scale, strip.height / scale]}
    files['bodies2'], total[f'{set_name}-bodies@2x'] = save(strip, play, f'{set_name}-bodies@2x', 88)
    files['bodies1'], total[f'{set_name}-bodies'] = save(strip.resize((strip.width // 2, strip.height // 2), Image.LANCZOS), play, f'{set_name}-bodies', 88)

    # Faces: 7 x 6 sheet, cut from the 3D table's atlas (table3d/tools/make_atlas3d.py) so
    # both tables show the same designed faces.
    atlas = Image.open(root / 'table3d' / 'assets' / A3['sets'][set_name]).convert('RGB')
    (cw, ch), pad, grid = A3['cell'], A3['pad'], A3['grid']
    sheet = Image.new('RGB', (7 * CELL[0], 6 * CELL[1]))
    for i in range(len(KINDS)):
        x, y = (i % grid) * cw + pad, (i // grid) * ch + pad
        face = atlas.crop((x, y, x + cw - 2 * pad, y + ch - 2 * pad))
        sheet.paste(face.resize(CELL, Image.LANCZOS), ((i % 7) * CELL[0], (i // 7) * CELL[1]))
    files['faces2'], total[f'{set_name}-faces@2x'] = save(sheet, play, f'{set_name}-faces@2x', 84)
    files['faces1'], total[f'{set_name}-faces'] = save(sheet.resize((sheet.width // 2, sheet.height // 2), Image.LANCZOS), play, f'{set_name}-faces', 86)
    manifest['sets'][set_name] = files

(play / 'manifest.js').write_text('// Generated by tools/pack_sprites.py. Do not edit by hand.\nexport default ' + json.dumps(manifest, separators=(',', ':')) + ';\n')
for k, v in total.items():
    print(f'{k:24} {v / 1024:7.1f} KB')
first = total['table-1600'] + total['neon-bodies'] + total['neon-faces']
print(f'first load at 1x (table + one set): {first / 1024:.0f} KB; at 2x: {(total["table-2560"] + total["neon-bodies@2x"] + total["neon-faces@2x"]) / 1024:.0f} KB')
