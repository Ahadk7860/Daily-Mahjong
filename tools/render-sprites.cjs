// Dev tool: renders the 2.5D table's background and tile-body sprites from the 3D
// scene in headless Chromium, into a scratch folder that tools/pack_sprites.py packs.
// Usage (repo root, with `python3 -m http.server 8123` running):
//   node tools/render-sprites.cjs [out-dir]
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const out = process.argv[2] || '/tmp/mj-sprites';
const W = 2560, H = 1440;
const save = (file, dataUrl) => fs.writeFileSync(path.join(out, file), Buffer.from(dataUrl.split(',')[1], 'base64'));

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
  page.on('pageerror', e => console.error('page error:', e.message));
  await page.goto('http://localhost:8123/table3d/tools/sprites.html');
  await page.waitForFunction(() => window.ready);
  const meta = { W, H, sets: {} };
  for (const set of ['neon', 'after-dark']) {
    const table = await page.evaluate(([s, w, h]) => window.renderTable(s, w, h), [set, W, H]);
    if (set === 'neon') { save('table.png', table.png); meta.vp = table.vp; }
    const poses = await page.evaluate(([s, w, h]) => window.renderPoses(s, w, h), [set, W, H]);
    meta.sets[set] = {};
    for (const [name, p] of Object.entries(poses)) {
      save(`${set}-${name}.png`, p.png);
      const { png, ...rest } = p;
      meta.sets[set][name] = rest;
    }
    console.log(set, Object.keys(poses).length, 'poses');
  }
  fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 1));
  await browser.close();
})();
