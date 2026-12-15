// The policy pages: every page is built from its source, every piece of their text has a
// translation in both languages, the footers carry the policy links, and the facts that other
// pages and other companies rely on (stable addresses, the contact address, the house player
// disclosure) are there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES, FOOTER_PAGES, FOOTER_LINKS, SCRIPT_TEXT, render, withFooterLinks, footerNav } from '../../scripts/build-legal.mjs';
import { LEGAL } from '../../legal/config.mjs';
import { TERMS_VERSION } from '../../lib/account/terms.js';
import zhHans from '../../legal/lang/zh-Hans.js';
import yue from '../../legal/lang/yue.js';
import mainZh from '../../lang/zh-Hans.js';
import mainYue from '../../lang/yue.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file) => readFileSync(join(root, file), 'utf8');

test('each policy page on disk is what its source builds', () => {
  for (const page of PAGES) assert.equal(read(`${page.slug}/index.html`), render(page).html, `${page.slug}: run npm run build`);
});

test('the addresses other companies were given still exist', () => {
  const slugs = PAGES.map((p) => p.slug);
  for (const slug of ['terms', 'privacy']) assert.ok(slugs.includes(slug), slug);   // Google sign-in and Stripe point at these
  // Every footer link is a policy page or another page that exists on disk (About, Answers).
  for (const [, href] of FOOTER_LINKS) assert.ok(slugs.includes(href.replaceAll('/', '')) || existsSync(join(root, href, 'index.html')), href);
  const sitemap = read('sitemap.xml');
  for (const slug of slugs) assert.ok(sitemap.includes(`${LEGAL.site}/${slug}/`), `sitemap: ${slug}`);
});

test('every piece of text on the policy pages is translated, in both languages', () => {
  const need = new Set(PAGES.flatMap((p) => render(p).text));
  for (const [name, dict] of [['zh-Hans', zhHans], ['yue', yue]]) {
    const missing = [...need].filter((t) => !(t in dict));
    assert.deepEqual(missing, [], `${name}: untranslated`);
    const unused = Object.keys(dict).filter((k) => !need.has(k));
    assert.deepEqual(unused, [], `${name}: translations of text no longer on any page`);
    for (const [key, value] of Object.entries(dict)) assert.ok(typeof value === 'string' && value.trim(), `${name}: empty for ${key}`);
  }
  assert.ok(!/[們這個說對時間還點]/.test(Object.values(zhHans).join('')), 'Traditional characters in the Simplified file');
  assert.ok(!/[们这个说对时间还点]/.test(Object.values(yue).join('')), 'Simplified characters in the Cantonese file');
});

test('text that scripts and shared parts show is in the main dictionaries', () => {
  const shared = [...FOOTER_LINKS.map(([label]) => label), ...SCRIPT_TEXT, 'Cookies and tracking', 'No thanks', 'Allow',
    'May we measure how this site is used? Our own analytics only: no ads, no other companies.',
    'By continuing, you confirm you are 18 or older and agree to our terms:', 'Terms of Service', 'Privacy Policy',
    'Subscription Terms', 'Refund Policy', 'Privacy and policies', 'All policies'];
  for (const [name, dict] of [['zh-Hans', mainZh], ['yue', mainYue]]) {
    for (const text of shared) assert.ok(text in dict, `${name}: ${text}`);
  }
});

test('every page footer carries the policy links, and adding them twice changes nothing', () => {
  for (const file of FOOTER_PAGES) {
    const html = read(file);
    assert.ok(html.includes(footerNav()), `${file}: run npm run build`);
    assert.equal(withFooterLinks(html), html, file);
    assert.equal(html.split('class="footer-legal"').length, 2, `${file}: one row only`);
  }
});

test('the pages say what the product does', () => {
  const text = (slug) => render(PAGES.find((p) => p.slug === slug)).html;
  // House players are disclosed as computer-controlled wherever players would look.
  for (const slug of ['terms', 'fair-play', 'community', 'legal']) assert.match(text(slug), /computer-controlled/, slug);
  assert.match(text('terms'), /not labelled as computer-controlled/);
  assert.match(text('fair-play'), /never take a prize/);
  // No real-money play, and prize events need no purchase.
  assert.match(text('terms'), /no real-money wagers/i);
  assert.match(text('fair-play'), /No purchase or payment of any kind is needed/);
  // Renewal, cancelling and refunds are spelled out.
  assert.match(text('subscription-terms'), /renews automatically/);
  assert.match(text('subscription-terms'), /Manage billing/);
  assert.match(text('refunds'), /14 days/);
  // Everyone who processes players' data is named.
  for (const name of ['Supabase', 'Vercel', 'Railway', 'Cloudflare', 'Stripe', 'Anthropic', 'Google']) assert.ok(text('privacy').includes(name), name);
  assert.match(text('privacy'), /Limited Use/);
  // One contact address, the same one the account pages give.
  for (const page of PAGES) if (page.slug !== 'legal') assert.ok(render(page).html.includes(`mailto:${LEGAL.email}`) || page.slug === 'cookies', page.slug);
  assert.ok(read('account/account-cards.js').includes(`'${LEGAL.email}'`));
  // The word players never see outside practice mode.
  for (const page of PAGES) assert.ok(!/\bbots?\b/i.test(render(page).html.replace(/<[^>]+>/g, ' ')), `${page.slug}: "bot"`);
  assert.ok(!/\bbots?\b/i.test(read('tournaments/rules/index.html').replace(/<script[\s\S]*?<\/script>|<[^>]+>/g, ' ')), 'Nightly 7 rules: "bot"');
});

test('the version recorded at sign-in is the one in the config', () => {
  assert.equal(TERMS_VERSION, LEGAL.version);
  assert.match(LEGAL.version, /^\d{4}-\d{2}-\d{2}$/);
});

test('a signed-in account has the terms version noted once, and a guest never', async () => {
  const { recordTerms } = await import('../../lib/account/terms.js');
  const calls = [];
  const supabase = { auth: { updateUser: async (arg) => { calls.push(arg); return { data: {}, error: null }; } } };
  const wait = () => new Promise((r) => setTimeout(r, 5));
  recordTerms(supabase, { user: { id: 'g', is_anonymous: true } });
  recordTerms(supabase, null);
  await wait();
  assert.equal(calls.length, 0);
  recordTerms(supabase, { user: { id: 'u', is_anonymous: false, user_metadata: {} } });
  recordTerms(supabase, { user: { id: 'u', is_anonymous: false, user_metadata: {} } });   // the event fires twice: one note
  await wait();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].data.terms_version, LEGAL.version);
  assert.ok(!Number.isNaN(Date.parse(calls[0].data.terms_recorded_at)));
  recordTerms(supabase, { user: { id: 'u', is_anonymous: false, user_metadata: { terms_version: LEGAL.version } } });
  await wait();
  assert.equal(calls.length, 1);
});
