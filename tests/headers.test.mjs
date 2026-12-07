// Run: node --test tests/headers.test.mjs
// _headers (Cloudflare Pages, Netlify) and vercel.json (Vercel) must send the same caching rules,
// so the site behaves the same on either host.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);

// "/play/assets/*.webp" and "/play/assets/(.*).webp" both become "/play/assets/*.webp".
const norm = (path) => path.replace(/\(\.\*\)/g, '*');

function fromHeadersFile() {
  const rules = new Map();
  let path = null;
  for (const line of readFileSync(new URL('_headers', root), 'utf8').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    if (!/^\s/.test(line)) { path = norm(line.trim()); continue; }
    const [key, ...rest] = line.trim().split(':');
    const set = rules.get(path) ?? {};
    set[key.trim().toLowerCase()] = rest.join(':').trim();
    rules.set(path, set);
  }
  return rules;
}

function fromVercel() {
  const rules = new Map();
  for (const rule of JSON.parse(readFileSync(new URL('vercel.json', root), 'utf8')).headers) {
    const set = rules.get(norm(rule.source)) ?? {};
    for (const h of rule.headers) set[h.key.toLowerCase()] = h.value;
    rules.set(norm(rule.source), set);
  }
  return rules;
}

test('_headers and vercel.json send the same headers for the same paths', () => {
  const a = fromHeadersFile();
  const b = fromVercel();
  assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort(), 'same paths');
  for (const [path, set] of a) assert.deepEqual(set, b.get(path), path);
});

test('built page scripts are cached for a year', () => {
  assert.equal(fromHeadersFile().get('/build/*')['cache-control'], 'public, max-age=31536000, immutable');
});
