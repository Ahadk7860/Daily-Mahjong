// Run: node --test tests/account/page-cache.test.mjs
// The last-known copies the signed-in pages draw from: tied to one player, cleared on sign-out,
// warmed in the background without repeating a fresh fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

class MemoryStorage {
  #m = new Map();
  get length() { return this.#m.size; }
  key(i) { return [...this.#m.keys()][i] ?? null; }
  getItem(k) { return this.#m.has(k) ? this.#m.get(k) : null; }
  setItem(k, v) { this.#m.set(k, String(v)); }
  removeItem(k) { this.#m.delete(k); }
  clear() { this.#m.clear(); }
}
globalThis.localStorage = new MemoryStorage();
const signIn = (id) => localStorage.setItem('sb-proj-auth-token', JSON.stringify({ user: { id, is_anonymous: false } }));

const { readCache, writeCache, clearPageCache, warmPageCache, savedUserId } = await import('../../account/page-cache.js');

test('a copy belongs to the player who saved it', () => {
  localStorage.clear();
  signIn('a');
  assert.equal(savedUserId(), 'a');
  writeCache('mail', [{ id: 1 }]);
  assert.deepEqual(readCache('mail'), [{ id: 1 }]);
  signIn('b');
  assert.equal(readCache('mail'), null, 'another player on the same browser sees nothing');
});

test('guests and signed-out visitors keep nothing private', () => {
  localStorage.clear();
  assert.equal(writeCache('mail', [1]), false);
  localStorage.setItem('sb-proj-auth-token', JSON.stringify({ user: { id: 'g', is_anonymous: true } }));
  assert.equal(writeCache('mail', [1]), false);
  assert.equal(readCache('mail'), null);
});

test('shared copies (public data) are read by anyone; sign-out clears only private ones', () => {
  localStorage.clear();
  signIn('a');
  writeCache('mail', [1]);
  writeCache('tournaments', { rows: [] }, { shared: true });
  clearPageCache();
  assert.equal(readCache('mail'), null);
  assert.deepEqual(readCache('tournaments', { shared: true }), { rows: [] });
});

test('writeCache says whether the data changed', () => {
  localStorage.clear();
  signIn('a');
  assert.equal(writeCache('friends', { n: 1 }), true);
  assert.equal(writeCache('friends', { n: 1 }), false);
  assert.equal(writeCache('friends', { n: 2 }), true);
});

test('old copies are ignored', () => {
  localStorage.clear();
  signIn('a');
  localStorage.setItem('cm:cache:mail', JSON.stringify({ at: Date.now() - 8 * 24 * 3600e3, user: 'a', data: [1] }));
  assert.equal(readCache('mail'), null);
});

test('warming fetches once, and not again while the copy is fresh', async () => {
  localStorage.clear();
  signIn('a');
  let mailReads = 0;
  const account = {
    auth: { state: () => ({ signedIn: true, isGuest: false, user: { id: 'a' } }) },
    friends: { mail: async () => { mailReads++; return [{ id: 'm' }]; } },
  };
  await Promise.all([warmPageCache(account, ['mail']), warmPageCache(account, ['mail'])]);
  assert.equal(mailReads, 1, 'two warm-ups at once share one read');
  assert.deepEqual(readCache('mail'), [{ id: 'm' }]);
  await warmPageCache(account, ['mail']);
  assert.equal(mailReads, 1, 'fresh copy: no read');
  await warmPageCache(account, ['mail'], { fresh: 0 });
  assert.equal(mailReads, 2);
});

test('warming does nothing for guests', async () => {
  let reads = 0;
  await warmPageCache({ auth: { state: () => ({ signedIn: true, isGuest: true }) }, friends: { mail: async () => { reads++; } } }, ['mail']);
  assert.equal(reads, 0);
});

test('the Mailbox does not mark letters read while prerendered', () => {
  const src = readFileSync(new URL('../../inbox/inbox.js', import.meta.url), 'utf8');
  assert.ok(src.indexOf('await whenShown()') < src.indexOf('account.friends.markRead()'));
});

test('speculation rules: served from every page, never the table or links with side effects', () => {
  const rules = JSON.parse(readFileSync(new URL('../../speculation-rules.json', import.meta.url), 'utf8'));
  const text = JSON.stringify(rules);
  for (const path of ['/play/*', '/new', '/r/*', '/admin/*']) assert.ok(text.includes(`"href_matches":"${path}"`), path);
  assert.match(text, /\[href\*='\?'\]/, 'links with a query (?join=tonight) are left alone');
  const headers = readFileSync(new URL('../../_headers', import.meta.url), 'utf8');
  assert.match(headers, /Speculation-Rules: "\/speculation-rules.json"/);
  assert.match(headers, /application\/speculationrules\+json/);
});

test('built pages: the rail script blocks the first paint; other tabs\' scripts are prefetched', () => {
  for (const page of ['lobby', 'inbox', 'friends', 'settings', 'learn', 'tournaments/rules']) {
    const html = readFileSync(new URL(`../../${page}/index.html`, import.meta.url), 'utf8');
    assert.match(html, /<script type="module" src="\/build\/site-nav-[A-Z0-9]{8}\.js" blocking="render"><\/script>/, page);
    if (page !== 'learn' && page !== 'tournaments/rules') assert.match(html, /<link rel="prefetch" href="\/build\/[^"]+" as="script" crossorigin>/, page);
  }
});
