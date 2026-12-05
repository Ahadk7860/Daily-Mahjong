// Bundles the TypeScript engine into rules/engine.js, the single file the static
// pages import. The site has no build step on its host, so the bundle is
// committed; `--check` fails when it is out of date with packages/engine/src.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const out = 'rules/engine.js';
const result = await build({
  entryPoints: ['packages/engine/src/index.ts'],
  bundle: true,
  format: 'esm',
  target: 'es2020',
  write: false,
  legalComments: 'none',
  banner: { js: '// Generated from packages/engine/src by `npm run build`. Do not edit by hand.' },
});
const text = result.outputFiles[0].text;
if (process.argv.includes('--check')) {
  let current = '';
  try { current = readFileSync(out, 'utf8'); } catch { /* missing counts as stale */ }
  if (current !== text) { console.error(`${out} is out of date. Run \`npm run build\` and commit the result.`); process.exit(1); }
  console.log(`${out} is up to date`);
} else {
  writeFileSync(out, text);
  console.log(`wrote ${out} (${(text.length / 1024).toFixed(1)} KB)`);
}
