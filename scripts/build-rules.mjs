// Bundles the TypeScript packages into the single files the static pages import:
//   rules/engine.js   the rules engine, for the table
//   rules/review.js   the coach's hand review (uses rules/engine.js)
//   play/host.js      a room run in the host's browser (lobby + table), for rooms with no game server
//   admin/money.js    prize and settlement sums, for the admin console
//   american/rules/engine.js, american/play/host.js   the same two for the American test site
// The site has no build step on its host, so the bundles are committed;
// `--check` fails when one is out of date with its source.
// The bundles are minified (about a third fewer bytes over the wire after compression). Exported
// names are kept as they are; for a readable copy while debugging, run with `--readable`
// (do not commit that output, `--check` compares against the minified form).
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const bundles = [
  { out: 'rules/engine.js', entry: 'packages/engine/src/index.ts', from: 'packages/engine/src', target: 'es2020' },
  { out: 'play/host.js', entry: 'packages/server/src/host-bundle.ts', from: 'packages/server/src (peer.ts, lobby.ts, room.ts) and packages/engine/src', target: 'es2020',
    // The table page already has the engine: share it rather than carry a second copy.
    alias: { '@daily-mahjong/engine': '../rules/engine.js' }, external: ['../rules/engine.js'] },
  // The coach's hand review: loaded only when a player opens a review, on top of the engine the page already has.
  { out: 'rules/review.js', entry: 'packages/engine/src/review.ts', from: 'packages/engine/src/review.ts', target: 'es2020',
    alias: { '@daily-mahjong/engine': './engine.js' }, external: ['./engine.js'] },
  // The American test site (/american/): its own engine file, so the Hong Kong pages carry none of it.
  { out: 'american/rules/engine.js', entry: 'packages/engine/src/american/bundle.ts', from: 'packages/engine/src and packages/engine/src/american', target: 'es2020' },
  // The coach's review of American hands, on top of the American engine file.
  { out: 'american/rules/review.js', entry: 'packages/engine/src/american/review.ts', from: 'packages/engine/src/american/review.ts', target: 'es2020',
    alias: { '@daily-mahjong/engine/american': './engine.js' }, external: ['./engine.js'] },
  { out: 'american/play/host.js', entry: 'packages/server/src/american-host-bundle.ts', from: 'packages/server/src (american.ts, peer.ts, lobby.ts, room.ts)', target: 'es2020',
    alias: { '@daily-mahjong/engine': '../rules/engine.js', '@daily-mahjong/engine/american': '../rules/engine.js' }, external: ['../rules/engine.js'] },
  { out: 'admin/money.js', entry: 'packages/server/src/admin-bundle.ts', from: 'packages/payouts/src and packages/server/src/settle.ts', target: 'es2022' },
];
const check = process.argv.includes('--check');
const readable = process.argv.includes('--readable');
let stale = false;
for (const b of bundles) {
  const result = await build({
    entryPoints: [b.entry],
    bundle: true,
    format: 'esm',
    target: b.target,
    write: false,
    minify: !readable,
    legalComments: 'none',
    ...(b.alias ? { alias: b.alias, external: b.external } : {}),
    banner: { js: '// Generated from ' + b.from + ' by `npm run build`. Do not edit by hand.' },
  });
  const text = result.outputFiles[0].text;
  if (check) {
    let current = '';
    try { current = readFileSync(b.out, 'utf8'); } catch { /* missing counts as stale */ }
    if (current !== text) { console.error(b.out + ' is out of date. Run `npm run build` and commit the result.'); stale = true; }
    else console.log(b.out + ' is up to date');
  } else {
    writeFileSync(b.out, text);
    console.log('wrote ' + b.out + ' (' + (text.length / 1024).toFixed(1) + ' KB)');
  }
}
if (stale) process.exit(1);
