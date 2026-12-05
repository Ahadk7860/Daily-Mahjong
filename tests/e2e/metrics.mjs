// Records load numbers for every page: requests, bytes by type, paint and load times, heaviest files.
// Usage: node tests/e2e/metrics.mjs [label]     -> tests/e2e/results/metrics-<label>.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './server.mjs';
import { loadPlaywright, GL_ARGS, NO_OUTSIDE_ARGS, PAGES, SLOW, throttle, stubExternal, settle, kb } from './lib.mjs';

const label = process.argv[2] || 'latest';
const only = process.env.PAGES ? process.env.PAGES.split(',') : null;
const { chromium } = loadPlaywright();
const here = path.dirname(fileURLToPath(import.meta.url));

const OBSERVE = () => {
  window.__m = { lcp: 0, lcpEl: '', cls: 0, longTasks: 0, tbt: 0 };
  try {
    new PerformanceObserver(l => { for (const e of l.getEntries()) { __m.lcp = e.startTime; __m.lcpEl = (e.element?.tagName || '') + (e.element?.className ? '.' + String(e.element.className).split(' ')[0] : '') + (e.url ? ' ' + e.url.split('/').pop() : ''); } }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) __m.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver(l => { for (const e of l.getEntries()) { __m.longTasks++; __m.tbt += Math.max(0, e.duration - 50); } }).observe({ type: 'longtask', buffered: true });
  } catch {}
};

function kind(type, url) {
  if (type === 'Document') return 'html';
  if (type === 'Stylesheet') return 'css';
  if (type === 'Script') return 'js';
  if (type === 'Image') return 'image';
  if (type === 'Font') return 'font';
  if (/\.(webp|png|jpe?g|svg|avif)(\?|$)/.test(url)) return 'image';
  if (/\.m?js(\?|$)/.test(url)) return 'js';
  return 'other';
}

async function measure(browser, server, pagePath, { viewport, slow, warm, sw }) {
  const origin = server.origin;
  // Repeat visits need the real HTTP cache, which route() would switch off: see NO_OUTSIDE_ARGS.
  const context = await (warm ? cacheBrowser : browser).newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: !!viewport.isMobile, hasTouch: !!viewport.hasTouch, deviceScaleFactor: 1, serviceWorkers: sw ? 'allow' : 'block' });
  const external = warm ? [] : await stubExternal(context, origin);
  if (warm) context.on('request', r => { if (/^https?:/.test(r.url()) && !r.url().startsWith(origin)) external.push({ url: r.url() }); });
  await context.addInitScript(OBSERVE);
  const page = await context.newPage();
  const url = origin + pagePath + (sw ? (pagePath.includes('?') ? '&' : '?') + 'sw=1' : '');
  if (warm) {   // first visit fills the cache (and installs the service worker), then measure the second
    await settle(page, url);
    if (sw) await page.evaluate(() => navigator.serviceWorker?.ready).catch(() => {});
    await page.waitForTimeout(500);
    await page.goto('about:blank');
    external.length = 0;
  }
  hits.length = 0;   // from here on, what reaches the server belongs to the measured visit
  const cdp = slow ? await throttle(page, SLOW) : await context.newCDPSession(page);
  await cdp.send('Network.enable');
  const reqs = new Map();
  cdp.on('Network.requestWillBeSent', e => { if (/^https?:/.test(e.request.url)) reqs.set(e.requestId, { url: e.request.url, type: e.type, raw: 0, wire: 0, status: 0, cache: '' }); });
  cdp.on('Network.responseReceived', e => { const r = reqs.get(e.requestId); if (r) { r.status = e.response.status; r.type = e.type; if (e.response.fromDiskCache) r.cache = 'disk'; if (e.response.fromServiceWorker) r.cache = 'sw'; r.cc = e.response.headers['cache-control'] || e.response.headers['Cache-Control'] || ''; } });
  cdp.on('Network.requestServedFromCache', e => { const r = reqs.get(e.requestId); if (r) r.cache = r.cache || 'memory'; });
  cdp.on('Network.dataReceived', e => { const r = reqs.get(e.requestId); if (r) r.raw += e.dataLength; });
  cdp.on('Network.loadingFinished', e => { const r = reqs.get(e.requestId); if (r) r.wire = e.encodedDataLength; });
  const res = await settle(page, url, { cap: slow ? 90000 : 45000 });
  const timing = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null;
    return { finalUrl: location.pathname + location.search, ttfb: nav?.responseStart, dcl: nav?.domContentLoadedEventEnd, load: nav?.loadEventEnd, fcp, lcp: __m?.lcp, lcpEl: __m?.lcpEl, cls: __m?.cls, longTasks: __m?.longTasks, tbt: __m?.tbt, domNodes: document.querySelectorAll('*').length };
  }).catch(e => ({ error: String(e) }));
  const all = [...reqs.values()];
  const local = all.filter(r => r.url.startsWith(origin));
  const byType = {};
  let wire = 0, raw = 0;
  for (const r of local) {
    const k = kind(r.type, r.url);
    byType[k] ??= { requests: 0, wire: 0, raw: 0 };
    byType[k].requests++; byType[k].raw += r.raw; byType[k].wire += r.wire; wire += r.wire; raw += r.raw;
  }
  // The server's own log is the truth about what was really fetched (the browser's cache flags miss memory-cache hits).
  const served = hits.filter(h => h.method === 'GET');
  const network = served.length;
  const serverBytes = served.reduce((n, h) => n + h.bytes, 0);
  const out = {
    page: pagePath, finalUrl: timing.finalUrl, status: res?.status?.() ?? null,
    requests: local.length, networkRequests: network, fromCache: Math.max(0, local.length - network), revalidated304: served.filter(h => h.status === 304).length,
    transferKB: kb(serverBytes), uncompressedKB: kb(raw),
    byType: Object.fromEntries(Object.entries(byType).map(([k, v]) => [k, { requests: v.requests, transferKB: kb(v.wire), uncompressedKB: kb(v.raw) }])),
    ms: Object.fromEntries(['ttfb', 'dcl', 'load', 'fcp', 'lcp', 'tbt'].map(k => [k, timing[k] == null ? null : Math.round(timing[k])])),
    lcpElement: timing.lcpEl, cls: timing.cls == null ? null : Math.round(timing.cls * 1000) / 1000, longTasks: timing.longTasks, domNodes: timing.domNodes,
    heaviest: [...local].sort((a, b) => b.wire - a.wire).slice(0, 10).map(r => ({ url: r.url.slice(origin.length), transferKB: kb(r.wire), uncompressedKB: kb(r.raw), cache: r.cache || undefined })),
    external: [...new Set(external.map(e => e.url.replace(/\?.*$/, '')))],
  };
  await context.close();
  return out;
}

const DESKTOP = { name: 'desktop', width: 1440, height: 900 };
const PHONE = { name: 'phone', width: 390, height: 844, isMobile: true, hasTouch: true };
const browser = await chromium.launch({ args: GL_ARGS });
const cacheBrowser = await chromium.launch({ args: [...GL_ARGS, ...NO_OUTSIDE_ARGS] });
const hits = [];
const withHeaders = await startServer({ port: Number(process.env.PORT) || 4110, headers: true, log: l => hits.push(l) });
const noHeaders = await startServer({ port: (Number(process.env.PORT) || 4110) + 1, headers: false, log: l => hits.push(l) });
const commit = (await import('node:child_process')).execSync('git rev-parse --short HEAD', { cwd: here }).toString().trim();
const result = { label, commit, when: new Date().toISOString(), notes: 'Local static server with brotli; transferKB is response bodies the server actually sent (304 answers count as requests with no bytes); outside hosts (supabase-js CDN, Turnstile, Supabase) are stubbed on first visits and fail to resolve on repeat visits; either way they are not measured. 3D is software-rendered. Slow profile: 1.6 Mbps, 150 ms latency, 4x CPU slowdown. The slow profile does not slow down requests made by the table\'s service worker, so the phone-slow service-worker timings are too fast; trust their request counts only. A service worker only starts storing files on the first visit it controls, so its benefit shows from the third visit on.', profiles: {} };
const profiles = [
  ['desktop-cold', withHeaders, { viewport: DESKTOP }],
  ['phone-slow-cold', withHeaders, { viewport: PHONE, slow: true }],
  ['desktop-repeat-default-headers', noHeaders, { viewport: DESKTOP, warm: true }],
  ['desktop-repeat-with-_headers', withHeaders, { viewport: DESKTOP, warm: true }],
  ['phone-slow-repeat-default-headers', noHeaders, { viewport: PHONE, slow: true, warm: true }],
  ['phone-slow-repeat-with-_headers', withHeaders, { viewport: PHONE, slow: true, warm: true }],
];
const pages = PAGES.filter(p => !only || only.includes(p.name));
for (const [name, server, opts] of profiles) {
  result.profiles[name] = [];
  for (const p of pages) {
    const m = await measure(browser, server, p.path, opts);
    result.profiles[name].push({ name: p.name, ...m });
    console.log(`${name.padEnd(34)} ${p.name.padEnd(24)} req ${String(m.networkRequests).padStart(3)}/${String(m.requests).padEnd(3)} ${String(m.transferKB).padStart(7)} KB  dcl ${m.ms.dcl} load ${m.ms.load} fcp ${m.ms.fcp} lcp ${m.ms.lcp} tbt ${m.ms.tbt}`);
  }
}
// The table page's own service worker (only when the page has one): repeat visit with it switched on.
if (fs.existsSync(path.join(here, '../../play/sw.js'))) {
  for (const [name, opts] of [['desktop-repeat-service-worker', { viewport: DESKTOP, warm: true, sw: true }], ['phone-slow-repeat-service-worker', { viewport: PHONE, slow: true, warm: true, sw: true }]]) {
    result.profiles[name] = [];
    for (const p of pages.filter(p => p.path.startsWith('/play/'))) {
      const m = await measure(browser, noHeaders, p.path, opts);
      result.profiles[name].push({ name: p.name, ...m });
      console.log(`${name.padEnd(34)} ${p.name.padEnd(24)} req ${String(m.networkRequests).padStart(3)}/${String(m.requests).padEnd(3)} ${String(m.transferKB).padStart(7)} KB  dcl ${m.ms.dcl} load ${m.ms.load} fcp ${m.ms.fcp} lcp ${m.ms.lcp} tbt ${m.ms.tbt}`);
    }
  }
}
await browser.close(); await cacheBrowser.close(); await withHeaders.close(); await noHeaders.close();
fs.mkdirSync(path.join(here, 'results'), { recursive: true });
const file = path.join(here, 'results', `metrics-${label}.json`);
fs.writeFileSync(file, JSON.stringify(result, null, 1));
console.log('Saved', path.relative(process.cwd(), file));
