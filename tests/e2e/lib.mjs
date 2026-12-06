// Shared helpers for the end-to-end scripts: browser launch, stubs for outside hosts, page list, throttling.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

export function loadPlaywright() {
  try { return require('playwright'); }
  catch { throw new Error('Playwright is not installed. See tests/e2e/README.md.'); }
}

// Software WebGL so the 3D table can start in a headless browser without a graphics card.
export const GL_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

// Answering outside hosts with route() switches the browser's HTTP cache off, so checks that depend on the
// cache use a second browser where outside hosts simply fail to resolve (as if blocked) and nothing is routed.
export const NO_OUTSIDE_ARGS = ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'];

// The pages every script visits. The crawler adds anything else it finds by following links.
export const PAGES = [
  { name: 'home', path: '/' },
  { name: 'neon', path: '/neon/' },
  { name: 'learn', path: '/learn/' },
  { name: 'learn-hong-kong', path: '/learn/hong-kong/' },
  { name: 'learn-american', path: '/learn/american/' },
  { name: 'play-2.5d', path: '/play/?view=2d' },
  { name: 'play-3d', path: '/play/?view=3d' },
  { name: 'table (old flat table)', path: '/table/' },
  { name: 'table-sounds (old)', path: '/table/sounds.html' },
  { name: 'table3d (old 3D page)', path: '/table3d/' },
  { name: 'admin', path: '/admin/' },
  { name: 'admin-demo', path: '/admin/?demo=1' },
];

export const VIEWPORTS = [
  { name: 'phone-portrait', width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  { name: 'phone-landscape', width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  { name: 'tablet', width: 768, height: 1024, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
  { name: 'desktop', width: 1440, height: 900, isMobile: false, hasTouch: false, deviceScaleFactor: 1 },
];

// About a slow phone connection: 1.6 Mbps down, 750 kbps up, 150 ms latency, CPU four times slower.
export const SLOW = { downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8, latency: 150, cpu: 4 };

export async function throttle(page, profile) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, downloadThroughput: profile.downloadThroughput, uploadThroughput: profile.uploadThroughput, latency: profile.latency });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
  return cdp;
}

const SUPABASE_STUB = `
// Stand-in for supabase-js used by the tests: no session, every call answers "nothing".
const answer = { data: null, error: null };
const chain = () => new Proxy(function () {}, {
  get: (_, p) => p === 'then' ? (res) => Promise.resolve(answer).then(res) : chain(),
  apply: () => chain(),
});
export function createClient() {
  return {
    from: () => chain(), rpc: () => chain(), channel: () => chain(), removeChannel: async () => {},
    auth: {
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
      async getSession() { return { data: { session: null }, error: null }; },
      async getUser() { return { data: { user: null }, error: null }; },
      async signInAnonymously() { return { data: { session: null, user: null }, error: { message: 'stub', status: 400 } }; },
      async signInWithOtp() { return { data: {}, error: null }; },
      async signInWithOAuth() { return { data: {}, error: null }; },
      async signOut() { return { error: null }; },
      async exchangeCodeForSession() { return { data: { session: null }, error: null }; },
      mfa: { async listFactors() { return { data: { totp: [], all: [] }, error: null }; }, async getAuthenticatorAssuranceLevel() { return { data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null }; } },
    },
  };
}
export default { createClient };
`;
const TURNSTILE_STUB = `window.turnstile = { render: (c, o) => { setTimeout(() => o && o.callback && o.callback('stub-token'), 10); return 'w1'; }, execute() {}, reset() {}, remove() {}, getResponse: () => 'stub-token' };`;

/**
 * Outside hosts cannot be reached from the test machine, so answer them here.
 * mode 'stub' (default): working stand-ins. mode 'down': every outside request fails, as if the CDN were blocked.
 * Returns the list that fills with every outside request seen.
 */
export async function stubExternal(context, origin, mode = 'stub') {
  const seen = [];
  await context.route(url => !url.href.startsWith(origin) && /^https?:/.test(url.protocol), async route => {
    const url = route.request().url();
    seen.push({ url, type: route.request().resourceType(), page: route.request().frame()?.page()?.url?.() ?? '' });
    if (mode === 'down') return route.abort('internetdisconnected');
    if (/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js/.test(url)) return route.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: SUPABASE_STUB });
    if (/challenges\.cloudflare\.com\/turnstile/.test(url)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: TURNSTILE_STUB });
    if (/\.supabase\.co\//.test(url)) return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    return route.fulfill({ status: 204, body: '' });
  });
  return seen;
}

// Collects console errors, uncaught errors and failed same-site requests for one page.
export function watchPage(page, origin) {
  const problems = { console: [], pageErrors: [], badResponses: [], failedRequests: [] };
  page.on('console', m => { if (m.type() === 'error') problems.console.push(m.text().slice(0, 300)); });
  page.on('pageerror', e => problems.pageErrors.push(String(e?.stack || e).slice(0, 400)));
  page.on('response', r => { if (r.url().startsWith(origin) && r.status() >= 400) problems.badResponses.push(`${r.status()} ${r.url().slice(origin.length)}`); });
  page.on('requestfailed', r => { if (r.url().startsWith(origin) && !/ERR_ABORTED/.test(r.failure()?.errorText ?? '')) problems.failedRequests.push(`${r.failure()?.errorText} ${r.url().slice(origin.length)}`); });
  return problems;
}

// Goes to a page and waits until it has loaded and the network has been quiet, or the cap passes.
export async function settle(page, url, { cap = 45000, quiet = 1500 } = {}) {
  const res = await page.goto(url, { waitUntil: 'load', timeout: cap }).catch(e => ({ error: e }));
  await page.waitForLoadState('networkidle', { timeout: cap }).catch(() => {});
  await page.waitForTimeout(quiet);
  return res;
}

export const kb = n => Math.round(n / 102.4) / 10;
