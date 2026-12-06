const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = readFileSync(require('node:path').join(__dirname, '../neon.js'), 'utf8');
function simulate({ broken = false } = {}) {
  const root = { dataset: {} };
  let animated = 0;
  const img = { complete: broken, naturalWidth: 0, getAttribute: () => 'sign.webp', addEventListener(_, fn) { this.onerror = fn; }, animate() { animated++; } };
  const stage = { querySelectorAll: () => [img] };
  const document = { documentElement: root, querySelector: name => name === '.neon-stage' ? stage : null };
  vm.runInNewContext(source, { document });
  return { root, img, animated: () => animated };
}
const open = simulate();
assert.equal(open.root.dataset.neon, 'settled', 'the sign is lit as soon as the script runs');
assert.equal(open.animated(), 0, 'nothing animates');
open.img.onerror();
assert.equal(open.root.dataset.neon, 'failed', 'a failed image shows the text fallback');
assert.equal(simulate({ broken: true }).root.dataset.neon, 'failed', 'an already-failed image shows the text fallback');
assert.doesNotMatch(source, /animate\(|setTimeout|setInterval|sessionStorage/, 'no warm-up code');
const page = readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
assert.match(page, /dataset\.neon='settled'/, 'the page starts with the sign lit');
assert.doesNotMatch(page, /neon-replay|dataset\.neon='loading'/, 'no relight button, no dim loading state');
console.log('Neon checks passed: the sign is lit on open with no warm-up; failed artwork falls back to text.');
