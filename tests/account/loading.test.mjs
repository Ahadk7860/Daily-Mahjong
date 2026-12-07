// Run: node --test tests/account/loading.test.mjs
// How fast a returning player's pages fill in: one profile request per page open, and the
// signed-in pages preloading exactly the modules sign-in imports.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createProfiles } from '../../lib/account/profiles.js';
import { SUPABASE_JS_URL, resolveConfig } from '../../lib/account/config.js';
import { fakeSupabase } from './fake-supabase.mjs';

const root = new URL('../../', import.meta.url);
const session = { access_token: 'jwt', user: { id: 'u1', is_anonymous: false } };
const tables = {
  profiles: { data: { id: 'u1', display_name: 'sky', avatar: 'dragons-white' }, error: null },
  profiles_private: { data: { user_id: 'u1', settings: {} }, error: null },
};
const profileReads = (sb) => sb.calls.filter((c) => c.name === 'from.profiles.select').length;

test('profile: the header, menu and page share one request', async () => {
  const sb = fakeSupabase({ session, tables });
  const profiles = createProfiles(sb);
  const [a, b, c] = await Promise.all([profiles.getMyProfile(), profiles.getMyProfile(), profiles.getMyProfile()]);
  assert.equal(profileReads(sb), 1);
  assert.equal(a.displayName, 'sky');
  assert.equal(a, b); assert.equal(b, c);
  await profiles.getMyProfile();
  assert.equal(profileReads(sb), 1, 'a second ask right after reuses the answer');
});

test('profile: a save starts afresh, and a failed read is not kept', async () => {
  let fail = true;
  const sb = fakeSupabase({ session, tables: { ...tables,
    profiles: () => (fail ? { data: null, error: { message: 'offline' } } : tables.profiles) } });
  const profiles = createProfiles(sb);
  await assert.rejects(profiles.getMyProfile());
  fail = false;
  assert.equal((await profiles.getMyProfile()).displayName, 'sky');
  const before = profileReads(sb);
  await profiles.updateProfile({ avatar: 'dragons-white' }).catch(() => {});
  await profiles.getMyProfile();
  assert.equal(profileReads(sb), before + 2, 'the save itself, then a fresh read');
});

test('signed-in pages load built, hashed scripts, and sign-in with supabase-js comes along', () => {
  const pages = ['home', 'account', 'friends', 'inbox', 'settings', 'profile'];
  for (const page of pages) {
    const html = readFileSync(new URL(`${page}/index.html`, root), 'utf8');
    const preloads = [...html.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]);
    const scripts = [...html.matchAll(/<script type="module" src="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(scripts.length, 3, `${page}: account button, page, menu`);
    for (const src of [...preloads, ...scripts]) {
      assert.match(src, /^\/build\/.+-[A-Z0-9]{8}\.js$/, `${page}: ${src} is a hashed build file`);
      assert.ok(existsSync(new URL(src.slice(1), root)), `${page}: ${src} exists`);
    }
    assert.ok(!html.includes('cdn.jsdelivr.net'), `${page} no longer uses the CDN`);
    // Stylesheets and plain scripts are hashed copies too, so a repeat visit re-checks only the page.
    for (const [, href] of html.matchAll(/<(?:link rel="stylesheet" href|script src)="([^"]+)"/g)) {
      assert.match(href, /^\/build\/s\/.+-[0-9a-f]{10}\.(css|js)$/, `${page}: ${href} is hashed`);
      assert.ok(existsSync(new URL(href.slice(1), root)), `${page}: ${href} exists`);
    }
    // supabase-js is bundled into one of the preloaded files, so sign-in needs no extra trip.
    const preloaded = preloads.map((src) => readFileSync(new URL(src.slice(1), root), 'utf8')).join('\n');
    assert.ok(preloaded.includes('supabase'), `${page} preloads supabase-js`);
    assert.ok(html.includes(`rel="preconnect" href="${resolveConfig({}).supabaseUrl}"`), `${page} preconnects`);
  }
});

test('read as source, sign-in still takes supabase-js from the pinned CDN URL', () => {
  assert.equal(resolveConfig({}).supabaseJsUrl, SUPABASE_JS_URL);
});
