// The site test suite: every page, link and file reference, console errors, phone and desktop sizes,
// a slow network, outside hosts being down, and repeat visits.
// Usage: node tests/e2e/run.mjs            (all checks)
//        node tests/e2e/run.mjs links slow (only the named checks: links, pages, slow, down, repeat)
// Exit code 1 when anything fails. Results also go to tests/e2e/results/suite-latest.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, ROOT } from './server.mjs';
import { loadPlaywright, GL_ARGS, NO_OUTSIDE_ARGS, PAGES, VIEWPORTS, SLOW, throttle, stubExternal, watchPage, settle } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const wanted = process.argv.slice(2);
const want = name => !wanted.length || wanted.includes(name);
const { chromium } = loadPlaywright();
const browser = await chromium.launch({ args: GL_ARGS });
const cacheBrowser = await chromium.launch({ args: [...GL_ARGS, ...NO_OUTSIDE_ARGS] });   // real HTTP cache, see lib.mjs
const serverLog = [];
const server = await startServer({ port: Number(process.env.PORT) || 4120, headers: true, log: l => serverLog.push(l) });
const origin = server.origin;
const results = [];   // { check, name, ok, detail }
const record = (check, name, ok, detail = '') => {
  results.push({ check, name, ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} [${check}] ${name}${detail ? '\n       ' + String(detail).split('\n').join('\n       ') : ''}`);
};
const rel = u => u.startsWith(origin) ? u.slice(origin.length) : u;
const problemsText = p => [...p.pageErrors.map(e => 'uncaught: ' + e.split('\n')[0]), ...p.console.map(e => 'console: ' + e), ...p.badResponses.map(e => 'http: ' + e), ...p.failedRequests.map(e => 'failed: ' + e)];
// A missing favicon is reported once by the link check, not on every page.
const noise = line => /favicon\.ico/.test(line) || /Failed to load resource/.test(line);

async function open(pagePath, { viewport = VIEWPORTS[3], external = 'stub', slow = false, offlineAfter = false } = {}) {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: !!viewport.isMobile, hasTouch: !!viewport.hasTouch, deviceScaleFactor: viewport.deviceScaleFactor ?? 1, serviceWorkers: 'block' });
  const seen = await stubExternal(context, origin, external);
  const page = await context.newPage();
  const problems = watchPage(page, origin);
  if (slow) await throttle(page, SLOW);
  const res = await settle(page, origin + pagePath, { cap: slow ? 90000 : 45000 });
  return { context, page, problems, seen, res };
}

// ---------- 1. Links and file references ----------
if (want('links')) {
  const queue = PAGES.map(p => p.path), visited = new Set(), refs = new Map();   // target -> Set(of pages that point at it)
  const anchors = [];   // { from, page, id }
  const note = (target, from) => { if (!refs.has(target)) refs.set(target, new Set()); refs.get(target).add(from); };
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await stubExternal(context, origin);
  const externalLinks = new Map();
  while (queue.length) {
    const p = queue.shift();
    const key = p.replace(/#.*$/, '');
    if (visited.has(key)) continue;
    visited.add(key);
    const page = await context.newPage();
    page.on('response', r => { if (r.url().startsWith(origin)) note(rel(r.url()).replace(/#.*$/, ''), key + ' (loaded while the page ran)'); });
    await settle(page, origin + key, { quiet: 800 });
    const found = await page.evaluate(() => {
      const out = [];
      const add = (el, attr) => { const v = el.getAttribute(attr); if (v) out.push({ tag: el.tagName, raw: v, abs: new URL(v, document.baseURI).href }); };
      document.querySelectorAll('a[href], link[href], area[href]').forEach(el => add(el, 'href'));
      document.querySelectorAll('script[src], img[src], source[src], iframe[src], audio[src], video[src]').forEach(el => add(el, 'src'));
      document.querySelectorAll('img[srcset], source[srcset]').forEach(el => el.getAttribute('srcset').split(',').forEach(part => { const u = part.trim().split(/\s+/)[0]; if (u) out.push({ tag: 'SRCSET', raw: u, abs: new URL(u, document.baseURI).href }); }));
      return out;
    }).catch(() => []);
    await page.close();
    const landed = key;
    for (const f of found) {
      if (/^(data|blob|mailto|tel|javascript):/.test(f.raw)) continue;
      if (!f.abs.startsWith(origin)) { if (f.tag === 'A') { if (!externalLinks.has(f.abs)) externalLinks.set(f.abs, new Set()); externalLinks.get(f.abs).add(landed); } continue; }
      const u = new URL(f.abs);
      const target = u.pathname + u.search;
      note(target, landed);
      if (u.hash.length > 1) anchors.push({ from: landed, page: target, id: decodeURIComponent(u.hash.slice(1)) });
      if (f.tag === 'A' && !visited.has(target) && !/\.(png|jpe?g|webp|svg|pdf|wav|mp3|zip)$/i.test(u.pathname)) queue.push(target);
    }
  }
  // Every target answers without an error (redirects are followed).
  const broken = [];
  const finalOf = new Map();
  for (const [target, from] of refs) {
    const r = await fetch(origin + target, { redirect: 'follow' }).catch(e => ({ status: 0, url: '' }));
    finalOf.set(target, r.url ? rel(r.url) : target);
    if (r.status >= 400 || r.status === 0) broken.push(`${r.status} ${target}   (from ${[...from].slice(0, 4).join(', ')})`);
  }
  record('links', `${refs.size} internal links and files answer (crawled ${visited.size} pages)`, !broken.length, broken.join('\n'));
  // Links that only work through a redirect cost an extra round trip: listed, not failed.
  const hops = [];
  for (const [target, from] of refs) {
    const r = await fetch(origin + target, { redirect: 'manual' });
    if (r.status >= 300 && r.status < 400) hops.push(`${target} -> ${r.headers.get('location')}   (from ${[...from].filter(f => !f.includes('loaded while')).slice(0, 5).join(', ') || [...from][0]})`);
  }
  record('links', 'links that go through a redirect (information only)', true, hops.join('\n'));
  // In-page anchors exist on the page they point at.
  const badAnchors = [];
  const anchorPage = await context.newPage();
  const idCache = new Map();
  for (const a of anchors) {
    const k = a.page;
    if (a.page.startsWith('/admin/')) continue;   // the organizer console uses #... as its own page addresses
    if (!idCache.has(k)) {
      await settle(anchorPage, origin + a.page, { quiet: 300 });
      idCache.set(k, await anchorPage.evaluate(() => [...document.querySelectorAll('[id], a[name]')].map(e => e.id || e.getAttribute('name'))).catch(() => []));
    }
    if (!idCache.get(k).includes(a.id)) badAnchors.push(`#${a.id} is not on ${a.page}   (linked from ${a.from})`);
  }
  await anchorPage.close();
  record('links', `${anchors.length} in-page anchors point at something`, !badAnchors.length, [...new Set(badAnchors)].join('\n'));
  // Files named in stylesheets and scripts that the crawl did not load (url(...) in CSS).
  const cssMissing = [];
  for (const [target] of refs) {
    const file = target.replace(/\?.*$/, '');
    if (!file.endsWith('.css')) continue;
    const text = await fetch(origin + file).then(r => r.text()).catch(() => '');
    for (const m of text.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
      if (/^(data:|https?:|#|var\()/.test(m[1])) continue;
      const abs = new URL(m[1], origin + file);
      const r = await fetch(abs, { method: 'HEAD' });
      if (r.status >= 400) cssMissing.push(`${r.status} ${abs.pathname}   (named in ${file})`);
    }
  }
  record('links', 'files named inside stylesheets exist', !cssMissing.length, cssMissing.join('\n'));
  record('links', `outside links found (not checked, the test machine cannot reach them): ${externalLinks.size}`, true, [...externalLinks.keys()].join('\n'));
  await context.close();
}

// ---------- 2. Every page at every size: errors, overflow, off-screen controls ----------
if (want('pages')) {
  for (const p of PAGES) for (const vp of VIEWPORTS) {
    const { context, page, problems, res } = await open(p.path, { viewport: vp });
    const name = `${p.name} at ${vp.name} ${vp.width}x${vp.height}`;
    const status = res?.status?.() ?? 0;
    const lines = problemsText(problems).filter(l => !noise(l) || /^uncaught|^http: (?!404 \/favicon)/.test(l));
    const layout = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const doc = Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0);
      const visible = el => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05 && el.offsetParent !== null || s.position === 'fixed' && r.width > 1; };
      const scroller = el => { for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return true; } return false; };
      const label = el => (el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + ' "' + (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 30) + '"');
      const off = [], wide = [];
      for (const el of document.querySelectorAll('a[href], button, input, select, textarea, [role=button]')) {
        if (!visible(el) || scroller(el) || el.closest('dialog:not([open])')) continue;
        const r = el.getBoundingClientRect();
        if (r.right < -200) continue;   // "skip to content" links are parked off-screen on purpose until focused
        if (r.right > vw + 2 || r.left < -2) off.push(`${label(el)} spans x ${Math.round(r.left)} to ${Math.round(r.right)} of ${vw}`);
      }
      if (doc > vw + 1) for (const el of document.querySelectorAll('body *')) {
        if (scroller(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width > 1 && r.right > vw + 1 && getComputedStyle(el).position !== 'fixed') wide.push(`${label(el)} right edge ${Math.round(r.right)}`);
      }
      const text = (document.body?.innerText ?? '').trim().length;
      const brokenImages = [...document.images].filter(i => i.complete && i.naturalWidth === 0 && (i.currentSrc || i.getAttribute('src'))).map(i => i.currentSrc || i.getAttribute('src'));
      return { vw, doc, off: off.slice(0, 6), wide: wide.slice(0, 5), text, brokenImages, final: location.pathname + location.search };
    }).catch(e => ({ error: String(e) }));
    const fails = [];
    if (status >= 400 || status === 0) fails.push(`page answered ${status}`);
    if (lines.length) fails.push(...lines.slice(0, 8));
    if (layout.error) fails.push('could not inspect the page: ' + layout.error);
    else {
      if (layout.doc > layout.vw + 1) fails.push(`page is wider than the screen: ${layout.doc}px in a ${layout.vw}px window`, ...layout.wide.map(w => '  ' + w));
      if (layout.off.length) fails.push('controls partly or fully off the screen:', ...layout.off.map(w => '  ' + w));
      if (layout.text < 20) fails.push('page shows almost no text');
      if (layout.brokenImages.length) fails.push('broken images: ' + layout.brokenImages.join(', '));
    }
    record('pages', name + (layout.final && layout.final !== p.path ? ` (ends at ${layout.final})` : ''), !fails.length, fails.join('\n'));
    if (fails.length) await page.screenshot({ path: path.join(here, 'results', `fail-${p.name.replace(/[^a-z0-9.-]+/gi, '_')}-${vp.name}.png`) }).catch(() => {});
    await context.close();
  }
}

// ---------- 3. Slow network ----------
if (want('slow')) {
  for (const p of PAGES) {
    const { context, page, problems, res } = await open(p.path, { viewport: VIEWPORTS[0], slow: true });
    const state = await page.evaluate(() => ({ ready: document.readyState, text: (document.body?.innerText ?? '').trim().length, broken: [...document.images].filter(i => i.complete && i.naturalWidth === 0 && (i.currentSrc || i.getAttribute('src'))).length, load: Math.round(performance.getEntriesByType('navigation')[0]?.loadEventEnd ?? 0), stuck: document.documentElement.dataset.neon === 'loading' })).catch(e => ({ error: String(e) }));
    const lines = problemsText(problems).filter(l => !noise(l) || /^uncaught/.test(l));
    const fails = [];
    if (res?.error) fails.push('did not finish loading: ' + String(res.error).split('\n')[0]);
    if (state.error) fails.push(state.error);
    else { if (state.ready !== 'complete') fails.push('document never finished: ' + state.ready); if (state.text < 20) fails.push('almost no text shown'); if (state.broken) fails.push(state.broken + ' broken images'); if (state.stuck) fails.push('landing page still in its "loading" state after the page went quiet'); }
    if (lines.length) fails.push(...lines.slice(0, 6));
    record('slow', `${p.name} on a slow phone connection (load ${state.load ?? '?'} ms)`, !fails.length, fails.join('\n'));
    await context.close();
  }
}

// ---------- 4. Outside hosts down (sign-in library and human check cannot load) ----------
if (want('down')) {
  for (const p of PAGES) {
    const { context, page, problems, seen } = await open(p.path, { external: 'down' });
    const state = await page.evaluate(() => ({ text: (document.body?.innerText ?? '').trim().length, stuckLoading: /^\s*Loading…?\s*$/.test(document.body?.innerText ?? '') })).catch(e => ({ error: String(e) }));
    const fails = [];
    if (problems.pageErrors.length) fails.push(...problems.pageErrors.map(e => 'uncaught: ' + e.split('\n')[0]));
    if (state.error) fails.push(state.error); else { if (state.text < 20) fails.push('almost no text shown'); if (state.stuckLoading) fails.push('page stays on "Loading…" for ever with no message'); }
    record('down', `${p.name} with outside hosts unreachable (${new Set(seen.map(s => new URL(s.url).host)).size} outside hosts asked)`, !fails.length, fails.join('\n'));
    await context.close();
  }
}

// ---------- 5. Repeat visits ----------
if (want('repeat')) {
  for (const p of PAGES) {
    const context = await cacheBrowser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const first = new Set();
    const noteFirst = r => { if (r.status() === 200) first.add(rel(r.url())); };
    page.on('response', noteFirst);
    await settle(page, origin + p.path);
    await page.goto('about:blank');
    page.off('response', noteFirst);
    const problems = watchPage(page, origin);
    serverLog.length = 0;   // the server's own log is the truth about what the second visit really fetched
    await settle(page, origin + p.path);
    const hits = serverLog.filter(h => h.method === 'GET');
    const fails = [];
    // Outside hosts do not resolve in this browser, so the sign-in library's "could not load" message is expected.
    const lines = problemsText(problems).filter(l => (!noise(l) || /^uncaught/.test(l)) && !/\[account\]|ERR_NAME_NOT_RESOLVED/.test(l));
    if (lines.length) fails.push(...lines.slice(0, 6));
    // Files marked "immutable" must not be asked for again, and HTML must be checked with the server.
    const again = hits.filter(h => /immutable/.test(h.cacheControl) && first.has(h.url));
    if (again.length) fails.push('long-cached files were asked for again: ' + again.map(h => h.url).join(', '));
    const html = hits.find(h => /\/($|\?)|\.html/.test(h.url));
    if (!html) fails.push('the page itself was not checked with the server, so a new deploy would not show');
    else if (/max-age=[1-9]/.test(html.cacheControl) && !/must-revalidate|no-cache/.test(html.cacheControl)) fails.push(`HTML is cached without a check (${html.cacheControl}), so a new deploy would not show at once`);
    const full = hits.filter(h => h.status === 200).length, checked = hits.filter(h => h.status === 304).length;
    const text = await page.evaluate(() => (document.body?.innerText ?? '').trim().length).catch(() => 0);
    if (text < 20) fails.push('almost no text shown on the second visit');
    record('repeat', `${p.name} second visit (${hits.length} requests reached the server: ${full} full downloads, ${checked} "not changed" answers)`, !fails.length, fails.join('\n'));
    await context.close();
  }
  // The table page's own service worker, when it has one: second visit still opens with the network off.
  if (fs.existsSync(path.join(ROOT, 'play/sw.js'))) {
    for (const view of ['2d', '3d']) {
      const context = await cacheBrowser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'allow' });
      const page = await context.newPage();
      const url = `${origin}/play/?view=${view}&sw=1`;
      await settle(page, url);
      const active = await page.evaluate(() => Promise.race([navigator.serviceWorker.ready.then(r => !!r.active), new Promise(r => setTimeout(() => r(false), 5000))])).catch(() => false);
      await settle(page, url);   // a visit under the worker's control, so it stores what the page uses
      const problems = watchPage(page, origin);
      await context.setOffline(true);
      const res = await settle(page, url, { cap: 20000 });
      const text = await page.evaluate(() => (document.body?.innerText ?? '').trim().length).catch(() => 0);
      const tiles = await page.evaluate(() => document.querySelectorAll('canvas, [class*=tile]').length).catch(() => 0);
      const fails = [];
      if (!active) fails.push('service worker did not become active');
      if (res?.error) fails.push('offline reload failed: ' + String(res.error).split('\n')[0]);
      if (text < 20 || !tiles) fails.push(`table did not draw offline (text ${text}, tile or canvas elements ${tiles})`);
      if (problems.pageErrors.length) fails.push(...problems.pageErrors.map(e => 'uncaught: ' + e.split('\n')[0]));
      record('repeat', `play ${view === '2d' ? '2.5D' : '3D'} opens from the service worker with the network off`, !fails.length, fails.join('\n'));
      await context.close();
    }
  }
}

await browser.close(); await cacheBrowser.close(); await server.close();
const failed = results.filter(r => !r.ok);
fs.mkdirSync(path.join(here, 'results'), { recursive: true });
fs.writeFileSync(path.join(here, 'results', 'suite-latest.json'), JSON.stringify({ when: new Date().toISOString(), passed: results.length - failed.length, failed: failed.length, results }, null, 1));
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
