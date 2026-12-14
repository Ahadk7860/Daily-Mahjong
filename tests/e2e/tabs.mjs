// How fast the side rail's tabs open for a returning, signed-in player.
//
//   node tests/e2e/tabs.mjs [label] [--rounds=3] [--sb=800] [--site=150] [--nospec]
//   TRACE=Mailbox node tests/e2e/tabs.mjs   # also lists the requests and timings for one tab
//   --nospec drops the Speculation-Rules header (prerendering) to compare with and without it.
//
// A local copy of the site answers every page after `--site` ms (a round trip to the host), and
// a fake Supabase answers every read after `--sb` ms (US East from Asia is 0.4 to 2 s, see the
// perf-and-testing note). The player starts on Home, then moves through the rail like a person:
// the pointer rests on a link for 150 ms, then clicks. For each tab it reports the time from the
// click until the page shows its real content (no skeleton, no "Loading"), and how many
// Supabase requests the page waited for. Results go to tests/e2e/results/tabs-<label>.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { startServer, ROOT } from './server.mjs';
import { loadPlaywright } from './lib.mjs';

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const label = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'latest';
const ROUNDS = Number(args.rounds ?? 3);
const SB_DELAY = Number(args.sb ?? 800);
const SITE_DELAY = Number(args.site ?? 150);
const USER = '11111111-2222-3333-4444-555555555555';

// ---- fake Supabase ------------------------------------------------------------------------------
const PROFILE = { id: USER, display_name: 'sky', avatar: 'dragons-white', is_guest: false, created_at: '2026-11-01T00:00:00Z' };
const MAIL = [{ id: 'm1', kind: 'friend_request', data: { request_id: 'r1' }, created_at: new Date().toISOString(), read_at: null,
  done_at: null, expires_at: null, from_user: 'u2', from_name: 'Ahad', from_avatar: 'dragons-red' }];
const RPC = {
  my_mail: MAIL, mail_unread_count: 1, my_friends: [{ user_id: 'u3', display_name: 'Lee', avatar: 'dragons-green', since: '2026-11-02T00:00:00Z' }],
  my_friend_requests: [{ id: 'r1', user_id: 'u2', display_name: 'Ahad', avatar: 'dragons-red', incoming: true, created_at: new Date().toISOString() }],
  my_blocks: [], mark_mail_read: null, my_stats: null, tournament_field: [{ registered: 3 }], tournament_results: [],
};
const sbCalls = [];
function startFakeSupabase() {
  const server = http.createServer((req, res) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*',
      'access-control-expose-headers': '*', 'content-type': 'application/json' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      sbCalls.push({ at: Date.now(), path: url.pathname, referer: req.headers.referer ?? '' });
      let out = [];
      const rpc = url.pathname.match(/\/rest\/v1\/rpc\/(\w+)/);
      if (rpc) out = RPC[rpc[1]] ?? null;
      else if (url.pathname.endsWith('/profiles')) out = [PROFILE];
      else if (url.pathname.endsWith('/profiles_private')) out = [{ user_id: USER, settings: {}, friend_requests: 'everyone' }];
      else if (url.pathname.startsWith('/auth/v1/user')) out = { id: USER, is_anonymous: false, email: 'p@example.com' };
      if (Array.isArray(out) && /vnd\.pgrst\.object/.test(req.headers.accept ?? '')) out = out[0] ?? null;
      setTimeout(() => { res.writeHead(200, cors); res.end(JSON.stringify(out)); }, SB_DELAY);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

// A site that takes SITE_DELAY to answer, like a host on the far side of the Pacific.
async function startSlowSite() {
  const s = await startServer({ root: ROOT });
  const port = s.port;
  // startServer listens on its own; put a delaying proxy in front of it.
  const proxy = http.createServer((req, res) => {
    setTimeout(() => {
      const up = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers }, (r) => {
        if ('nospec' in args) delete r.headers['speculation-rules'];
        res.writeHead(r.statusCode, r.headers); r.pipe(res);
      });
      up.on('error', () => res.destroy());
      req.pipe(up);
    }, SITE_DELAY);
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${proxy.address().port}`, close: () => { proxy.close(); return s.close(); } };
}

const TABS = [
  { name: 'Friends', href: '/friends/' },
  { name: 'Mailbox', href: '/inbox/' },
  { name: 'Settings', href: '/settings/' },
  { name: 'Profile', href: '/u/sky', selector: '.rail-me' },
  { name: 'Home', href: '/home/' },
  { name: 'Play', href: '/lobby/' },
  { name: 'Tournaments', href: '/tournaments/' },
  { name: 'Learn', href: '/learn/' },
];

// Runs in every page: notes the first moment the page shows real content.
const READY_PROBE = `(() => {
  const t0 = () => (performance.getEntriesByType('navigation')[0]?.activationStart ?? 0);
  const busy = () => document.querySelector('main .acct-skeleton, main [aria-busy="true"]')
    || /Loading|Opening your/.test(document.querySelector('main')?.innerText ?? 'Loading');
  const check = () => {
    if (window.__ready != null || document.prerendering) return;
    if (!document.querySelector('.site-rail .rail-rows a') || busy()) return;
    window.__ready = Math.max(0, performance.now() - t0());
  };
  new MutationObserver(check).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  document.addEventListener('prerenderingchange', check);
  addEventListener('DOMContentLoaded', check);
})();`;

async function main() {
  const sb = await startFakeSupabase();
  const site = await startSlowSite();
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch();
  const results = {};
  for (let round = 0; round < ROUNDS; round++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(`globalThis.MAHJONG8_CONFIG = { supabaseUrl: ${JSON.stringify(sb.url)}, supabaseAnonKey: 'anon' };`);
    await ctx.addInitScript(READY_PROBE);
    const page = await ctx.newPage();
    // A returning player: a saved session and the last profile, as the live site leaves them.
    await page.goto(site.origin + '/terms/');
    await page.evaluate(({ user }) => {
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const jwt = ['eyJhbGciOiJIUzI1NiJ9', btoa(JSON.stringify({ sub: user, exp, role: 'authenticated' })).replace(/=+$/, ''), 'sig'].join('.');
      localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: jwt, refresh_token: 'r', token_type: 'bearer',
        expires_in: 3600, expires_at: exp, user: { id: user, aud: 'authenticated', role: 'authenticated', is_anonymous: false, email: 'p@example.com' } }));
      localStorage.setItem('cm:last-profile', JSON.stringify({ id: user, displayName: 'sky', avatar: 'dragons-white' }));
      localStorage.setItem('cm:home', '1');
    }, { user: USER });
    await page.goto(site.origin + '/home/');
    await page.waitForFunction(() => window.__ready != null, null, { timeout: 30000 });
    await page.waitForTimeout(2500); // the player reads Home for a moment; idle work happens here
    for (const tab of TABS) {
      const link = page.locator(tab.selector ? `.site-rail ${tab.selector}` : `.site-rail .rail-rows > li > a[href="${tab.href}"], .site-rail .rail-tools a[href="${tab.href}"]`).first();
      await link.hover();
      await page.waitForTimeout(150);
      const before = sbCalls.length;
      const clickedAt = Date.now();
      const reqLog = [];
      const onReq = (r) => reqLog.push([Date.now() - clickedAt, r.url().replace(site.origin, "").replace(sb.url, "SB").slice(0, 90)]);
      if (process.env.TRACE === tab.name) page.on("request", onReq);
      await link.click();
      await page.waitForFunction((href) => location.pathname.startsWith(href.replace(/\/u\/.*/, '/profile/')) && window.__ready != null,
        tab.href, { timeout: 30000 }).catch(() => null);
      const ready = await page.evaluate(() => window.__ready);
      if (process.env.TRACE === tab.name) console.log('RES', JSON.stringify(await page.evaluate(() => [...performance.getEntriesByType('resource').map((e) => [e.name.replace(location.origin, '').slice(0, 50), Math.round(e.startTime), Math.round(e.responseEnd), e.transferSize]), ['dcl', Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd)], ['ready', window.__ready]])));
      const wall = Date.now() - clickedAt;
      if (process.env.TRACE === tab.name) { page.off("request", onReq); console.log(tab.name, JSON.stringify(reqLog)); }
      (results[tab.name] ??= []).push({ ready: ready == null ? null : Math.round(ready), wall, sbDuring: sbCalls.length - before });
      await page.waitForTimeout(2000);
    }
    await ctx.close();
  }
  await browser.close();
  await site.close(); sb.server.close();
  const median = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const summary = Object.fromEntries(Object.entries(results).map(([k, v]) => [k, { clickToContentMs: median(v.map((r) => r.wall)),
    pageReadyMs: median(v.map((r) => r.ready)), runs: v }]));
  console.log(`\nTabs, signed in. Site ${SITE_DELAY} ms, Supabase ${SB_DELAY} ms, median of ${ROUNDS}:`);
  for (const [k, v] of Object.entries(summary)) console.log(`  ${k.padEnd(12)} click -> content ${String(v.clickToContentMs).padStart(5)} ms`);
  mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
  writeFileSync(new URL(`./results/tabs-${label}.json`, import.meta.url), JSON.stringify({ label, SB_DELAY, SITE_DELAY, summary }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
