// Shared helpers: browser launch, error capture, reading the table's state, and a "player"
// that drives the human seat through the page's real controls (tiles, buttons, keys, taps).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export const { chromium } = require('playwright');

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// Headless Chromium has no graphics card; these flags give it software WebGL so the 3D table runs.
export const GL_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'];

export async function launch() {
  return chromium.launch({ args: GL_ARGS });
}

// Hosts the cloud cannot reach (and that a test should never depend on). They are answered with
// an empty stub so the page does not hang; each is listed in the report.
const EXTERNAL_OK = /^(127\.0\.0\.1|localhost)$/;

export async function newPage(browser, { viewport = { width: 1440, height: 900 }, touch = false, dpr = 1, storage = null, pretendGpu = false, noStub = false } = {}) {
  const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: dpr, serviceWorkers: 'allow' });
  const log = { console: [], pageErrors: [], failed: [], external: new Set(), requests: 0 };
  // Playwright turns the browser's HTTP cache off while requests are routed, so cache tests ask for no stub.
  if (!noStub) await context.route(url => !EXTERNAL_OK.test(new URL(url).hostname) && /^https?:/.test(String(url)), route => {
    log.external.add(new URL(route.request().url()).host);
    route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
  });
  // How to play opens by itself on a first game; these tests are not first-time players.
  await context.addInitScript(() => { try { localStorage.setItem('cm:guide-seen', '1'); } catch { /* ignore */ } });
  if (storage) await context.addInitScript(s => { try { if (!localStorage.getItem('mahjong3d')) localStorage.setItem('mahjong3d', JSON.stringify(s)); } catch { /* ignore */ } }, storage);
  // The page offers the "Enhanced table" button only with hardware graphics. Software WebGL fails
  // that check, so tests that start in 2.5D and switch to 3D ask the check to pass.
  if (pretendGpu) await context.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, opts) {
      if (opts && opts.failIfMajorPerformanceCaveat) opts = { ...opts, failIfMajorPerformanceCaveat: false };
      return real.call(this, type, opts);
    };
  });
  const page = await context.newPage();
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') log.console.push({ type: m.type(), text: m.text().slice(0, 500) }); });
  page.on('pageerror', e => log.pageErrors.push(String(e && e.stack || e).slice(0, 800)));
  page.on('requestfailed', r => log.failed.push(`${r.url()} ${r.failure()?.errorText}`));
  page.on('response', r => { if (r.status() >= 400) log.failed.push(`${r.status()} ${r.url()}`); });
  page.on('request', () => { log.requests++; });
  return { context, page, log };
}

// Errors that count as a failure: uncaught page errors, console errors, and what the page's own
// audit collected. Software-WebGL chatter is not the page's fault.
const NOISE = /GPU stall due to ReadPixels|Automatic fallback to software WebGL|GL Driver Message|WebGL: INVALID_OPERATION: getContext|failIfMajorPerformanceCaveat|swiftshader/i;
export async function errorsOf(page, log) {
  let audit = [];
  try { audit = await page.evaluate(() => window.__audit?.errors || []); } catch { /* page gone */ }
  return [
    ...log.pageErrors.map(e => 'pageerror: ' + e),
    ...log.console.filter(c => c.type === 'error' && !NOISE.test(c.text)).map(c => 'console: ' + c.text),
    ...audit.map(e => 'audit: ' + String(e).slice(0, 400)),
    ...log.failed.filter(f => !/favicon/.test(f)).map(f => 'request: ' + f),
  ];
}

// ---- Reading the table ----
// The page exposes window.__mj = { game, view, ui, driver } and window.__audit; the tests read state
// from those and from the DOM, and only ever act through the DOM.
export function readState(page) {
  return page.evaluate(() => {
    const mj = window.__mj, g = mj?.game, a = window.__audit || {};
    const open = id => !!document.getElementById(id)?.open;
    const actions = [...document.querySelectorAll('#actions button')].map(b => ({ label: b.dataset.act || b.textContent, id: b.id, disabled: b.disabled }));
    return {
      view: document.documentElement.dataset.view,
      loading: !!document.getElementById('loading') && !document.getElementById('loading').classList.contains('done'),
      start: open('start'), result: open('result'), guide: open('guide'),
      actions,
      turnPrompt: actions.some(b => b.id === 'discard'),
      claimPrompt: actions.some(b => b.label === 'Pass'),
      status: document.getElementById('status')?.textContent || '',
      errorBox: getComputedStyle(document.getElementById('error')).display !== 'none' ? document.getElementById('error').textContent : '',
      seat: g?.seat, phase: g?.phase, turn: g?.turn, wall: g?.wall?.length, discardCount: g?.discardCount, handCount: g?.handCount,
      hand: g && g.hands ? [...g.hands[g.seat]] : [],
      hands: a.hands || 0, results: a.results || [], auditErrors: (a.errors || []).length,
      selected: mj?.ui?.selected ?? null,
      rackVisible: (() => { const r = document.getElementById('rack'); return !!r && r.getBoundingClientRect().width > 50; })(),
    };
  });
}

// Everything a player would call "the game": used to prove a view switch changed nothing.
export function snapshot(page) {
  return page.evaluate(() => {
    const g = window.__mj.game, k = u => g.kindOf(u);
    const sortN = a => [...a].sort((x, y) => x - y);
    return JSON.stringify({
      phase: g.phase, turn: g.turn, dealer: g.dealer, roundWind: g.roundWind, wall: g.wall.length, discardCount: g.discardCount,
      scores: g.scores, dice: g.dice,
      hand: sortN(g.hands[g.seat].map(k)), handIds: sortN(g.hands[g.seat]),
      handSizes: g.hands.map(h => h.length),
      discards: g.discards.map(d => d.map(k)),
      melds: g.melds.map(ms => ms.map(m => m.tiles.map(k))),
      flowers: g.flowers.map(f => f.map(k)),
      hud: [...document.querySelectorAll('.seat .score')].map(e => e.textContent), round: document.getElementById('round').textContent, wallText: document.getElementById('wall').textContent,
    });
  });
}

// Where on screen can this tile of the player's hand be clicked? Returns a point where the tile is
// really the top-most thing (nothing from the HUD covers it), or null with what is in the way.
export function hitPoint(page, uid) {
  return page.evaluate(uid => {
    const mj = window.__mj, vw = innerWidth, vh = innerHeight;
    const is3d = document.documentElement.dataset.view === '3d';
    const describe = el => el ? `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().replace(/\s+/g, '.') : ''}` : 'nothing';
    if (!is3d) {
      const el = document.querySelector(`#stage2d .t[data-uid="${uid}"]`);
      if (!el) return { point: null, why: 'no element' };
      const r = el.firstElementChild.getBoundingClientRect();
      const rect = { x: r.left, y: r.top, w: r.width, h: r.height };
      let covered = null, total = 0, free = 0;
      let point = null;
      for (const gy of [0.3, 0.5, 0.15, 0.7, 0.85]) for (const gx of [0.5, 0.3, 0.7, 0.15, 0.85]) {
        const x = r.left + r.width * gx, y = r.top + r.height * gy;
        total++;
        if (x < 0 || y < 0 || x >= vw || y >= vh) { covered ??= 'off-screen'; continue; }
        const top = document.elementFromPoint(x, y);
        const tile = top?.closest?.('.t');
        if (tile === el) { free++; point ??= { x, y }; }
        else if (!tile) covered ??= describe(top);      // another tile overlapping is normal; HUD on top is not
      }
      // How wide a strip of this tile can really be hit, on the row a finger would aim for.
      let freeW = 0;
      if (point) { let n = 0; for (let i = 0; i < 21; i++) { const x = r.left + r.width * (i + 0.5) / 21; if (document.elementFromPoint(x, point.y)?.closest?.('.t') === el) n++; } freeW = r.width * n / 21; }
      return { point, rect, free, total, freeW, why: covered, inView: r.left >= -1 && r.top >= -1 && r.right <= vw + 1 && r.bottom <= vh + 1 };
    }
    const v = mj.view, t = v.tiles[uid], canvas = v.canvas, cr = canvas.getBoundingClientRect();
    const p = t.mesh.position.clone().project(v.camera);
    const cx = cr.left + (p.x * 0.5 + 0.5) * cr.width, cy = cr.top + (-p.y * 0.5 + 0.5) * cr.height;
    let covered = null, point = null, free = 0, total = 0;
    for (const dy of [0, -8, 8, -16, 16, -26, 26]) for (const dx of [0, -5, 5, -10, 10]) {
      const x = cx + dx, y = cy + dy;
      total++;
      if (x < 0 || y < 0 || x >= vw || y >= vh) { covered ??= 'off-screen'; continue; }
      if (v.pickAt(x, y) !== uid) continue;
      const top = document.elementFromPoint(x, y);
      if (top === canvas) { free++; point ??= { x, y }; } else covered ??= describe(top);
    }
    return { point, rect: { x: cx, y: cy, w: 0, h: 0 }, free, total, why: covered, inView: cx >= 0 && cy >= 0 && cx <= vw && cy <= vh };
  }, uid);
}

export async function settle(page, ms = 4000) {
  // Wait for tiles to stop gliding (3D reports it; 2.5D glides for .3s).
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const busy = await page.evaluate(() => { try { return !!window.__mj?.view?.busy; } catch { return false; } });
    if (!busy) break;
    await sleep(60);
  }
  await sleep(350);
}

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

// Plays the human seat with real clicks until `hands` hands have ended (each must show the result
// sheet). Throws on a stall. Returns what happened.
export async function playHands(page, { hands = 3, touch = false, stallMs = 30000, seed = 1, onTurn = null, maxMs = 15 * 60000, log = () => {} } = {}) {
  const rand = rng(seed);
  const out = { handsDone: 0, results: [], discards: 0, claimsTaken: 0, claimsPassed: 0, wins: 0, kongs: 0, missedClicks: [], blocked: [], methods: {}, turnMs: [] };
  const click = async (x, y) => { if (touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y); };
  const press = async sel => { if (touch) await page.locator(sel).tap({ timeout: 4000 }); else await page.locator(sel).click({ timeout: 4000 }); };
  let lastSig = '', lastChange = Date.now(), turnNo = 0;
  const t0 = Date.now();
  while (out.handsDone < hands) {
    if (Date.now() - t0 > maxMs) throw new Error(`gave up after ${Math.round(maxMs / 1000)} s with ${out.handsDone}/${hands} hands done`);
    const s = await readState(page);
    if (s.errorBox) throw new Error('error box shown: ' + s.errorBox);
    const sig = [s.phase, s.turn, s.wall, s.discardCount, s.hands, s.result, s.start, s.actions.map(a => a.label).join(','), s.status].join('|');
    if (sig !== lastSig) { lastSig = sig; lastChange = Date.now(); }
    else if (Date.now() - lastChange > stallMs) throw new Error(`stalled for ${stallMs / 1000} s: phase=${s.phase} turn=${s.turn} wall=${s.wall} discards=${s.discardCount} status="${s.status}" actions=[${s.actions.map(a => a.label)}] result=${s.result}`);

    if (s.start) { await press('#start button.primary'); await sleep(150); continue; }
    if (s.result) {
      const title = await page.locator('#resultBody h2').textContent();
      const scores = await page.locator('#resultBody table').last().innerText();
      out.results.push({ title, scores: scores.replace(/\s+/g, ' ').slice(0, 160) });
      out.handsDone++;
      log(`hand ${out.handsDone}: ${title}`);
      await sleep(200);
      if (out.handsDone >= hands) break;      // leave the last result sheet open for the caller
      await press('#again');
      await sleep(200);
      continue;
    }
    if (s.claimPrompt) {
      const win = s.actions.find(a => a.label.startsWith('Win'));
      const takes = s.actions.filter(a => a.label !== 'Pass' && !a.label.startsWith('Win'));
      const choice = win || (takes.length && rand() < 0.6 ? takes[Math.floor(rand() * takes.length)] : s.actions.find(a => a.label === 'Pass'));
      try { await press(`#actions button[data-act="${choice.label}"]`); } catch { /* the prompt may have timed out */ }
      if (win) out.wins++; else if (choice.label === 'Pass') out.claimsPassed++; else out.claimsTaken++;
      await sleep(120);
      continue;
    }
    if (s.turnPrompt) {
      const tTurn = Date.now();
      turnNo++;
      if (onTurn) { const stop = await onTurn(turnNo, s); if (stop === 'stop') return out; }
      const win = s.actions.find(a => a.label.startsWith('Win'));
      if (win) { await press(`#actions button[data-act="${win.label}"]`); out.wins++; await sleep(150); continue; }
      const kong = s.actions.find(a => a.label.startsWith('Kong'));
      if (kong && rand() < 0.7) { await press(`#actions button[data-act="${kong.label}"]`); out.kongs++; await sleep(150); continue; }
      const cur = await readState(page);
      if (!cur.turnPrompt || !cur.hand.length) continue;
      const uid = cur.hand[Math.floor(rand() * cur.hand.length)];
      let method;
      if (cur.rackVisible) method = 'rack';
      else method = ['double', 'button', 'keys'][turnNo % 3];
      if (touch && method === 'keys') method = 'double';
      let done = false;
      try {
        if (method === 'rack') {
          // The narrow-screen rack: one button per tile, in sorted order with the drawn tile last.
          const idx = await page.evaluate(uid => {
            const g = window.__mj.game, jd = g.justDrew && g.justDrew.p === g.seat ? g.justDrew.uid : null;
            const hand = g.hands[g.seat].filter(u => u !== jd).sort((a, b) => g.kindOf(a) - g.kindOf(b) || a - b);
            return [...hand, ...(jd !== null ? [jd] : [])].indexOf(uid);
          }, uid);
          const btn = page.locator('#rack button').nth(idx);
          if (touch) { await btn.tap({ timeout: 4000 }); await btn.tap({ timeout: 4000 }); } else { await btn.click({ timeout: 4000 }); await btn.click({ timeout: 4000 }); }
          done = true;
        } else if (method === 'keys') {
          // Arrow keys walk the hand; Enter throws the lifted tile.
          await page.keyboard.press('ArrowRight');
          const steps = Math.floor(rand() * 4);
          for (let i = 0; i < steps; i++) await page.keyboard.press('ArrowRight');
          await page.keyboard.press('Enter');
          done = true;
        } else {
          await settle(page, 2500);
          const h = await hitPoint(page, uid);
          if (!h.point) { out.blocked.push({ turn: turnNo, uid, why: h.why, rect: h.rect }); method = 'keys-fallback'; await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); done = true; }
          else {
            await click(h.point.x, h.point.y);
            await sleep(90);
            const sel = (await readState(page)).selected;
            if (sel !== uid) { out.missedClicks.push({ turn: turnNo, uid, got: sel, at: h.point, view: cur.view }); }
            if (method === 'button') await press('#discard');
            else { const h2 = await hitPoint(page, uid); const pt = h2.point || h.point; await click(pt.x, pt.y); }
            done = true;
          }
        }
      } catch (e) { out.missedClicks.push({ turn: turnNo, uid, error: String(e).slice(0, 200), method }); }
      out.methods[method] = (out.methods[method] || 0) + 1;
      // The prompt must go away once the tile is thrown.
      const tEnd = Date.now() + 6000;
      let gone = false;
      while (Date.now() < tEnd) { const n = await readState(page); if (!n.turnPrompt || n.discardCount !== cur.discardCount || n.result) { gone = true; break; } await sleep(50); }
      if (done && gone) { out.discards++; out.turnMs.push(Date.now() - tTurn); }
      else if (!gone) {
        out.missedClicks.push({ turn: turnNo, uid, method, note: 'prompt still up 6 s after the discard gesture' });
        // Recover with the keyboard so the hand can go on; the miss is already recorded.
        await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Enter'); await sleep(300);
      }
      continue;
    }
    await sleep(80);
  }
  return out;
}

// Frame pacing as the browser saw it, over `ms` of whatever the page is doing.
export function measureFrames(page, ms) {
  return page.evaluate(ms => new Promise(resolve => {
    const gaps = []; let last = performance.now(); const t0 = last;
    const v = window.__mj?.view, f0 = v?.frames || 0;
    const tick = t => {
      gaps.push(t - last); last = t;
      if (t - t0 < ms) requestAnimationFrame(tick);
      else {
        gaps.sort((a, b) => a - b);
        const secs = (t - t0) / 1000;
        resolve({
          seconds: +secs.toFixed(1), rafFrames: gaps.length, rafFps: +(gaps.length / secs).toFixed(1),
          p50ms: +gaps[Math.floor(gaps.length * 0.5)].toFixed(1), p95ms: +gaps[Math.floor(gaps.length * 0.95)].toFixed(1), maxMs: +gaps[gaps.length - 1].toFixed(1),
          over50ms: gaps.filter(g => g > 50).length, over100ms: gaps.filter(g => g > 100).length,
          drawn3d: v?.frames != null ? (window.__mj.view.frames || 0) - f0 : null,
          pixelRatio3d: window.__mj?.view?.pixelRatio ?? null,
        });
      }
    };
    requestAnimationFrame(tick);
  }), ms);
}

export async function cdpMetrics(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const get = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const gc = async () => { await cdp.send('HeapProfiler.enable'); await cdp.send('HeapProfiler.collectGarbage'); };
  return { cdp, get, gc };
}

// Count requests and bytes on the wire for one page, the way DevTools does.
export async function netCounter(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const n = { requests: 0, bytes: 0, fromCache: 0, fromSW: 0, urls: [] };
  const seen = new Map();
  cdp.on('Network.requestWillBeSent', e => { if (/^https?:/.test(e.request.url)) { n.requests++; seen.set(e.requestId, e.request.url); } });
  cdp.on('Network.responseReceived', e => { if (e.response.fromDiskCache || e.response.fromPrefetchCache) n.fromCache++; if (e.response.fromServiceWorker) n.fromSW++; });
  cdp.on('Network.requestServedFromCache', () => { n.fromCache++; });
  cdp.on('Network.loadingFinished', e => { n.bytes += e.encodedDataLength; n.urls.push([seen.get(e.requestId), e.encodedDataLength]); });
  return { cdp, n, reset() { n.requests = 0; n.bytes = 0; n.fromCache = 0; n.fromSW = 0; n.urls = []; } };
}

export const NET = {
  // The profile the table thread used for its numbers: 10 Mbps, 120 ms latency.
  cable: { offline: false, latency: 120, downloadThroughput: 10e6 / 8, uploadThroughput: 5e6 / 8 },
  // A slow phone connection: about 1.6 Mbps down, 150 ms latency.
  slow: { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 },
};
export async function throttle(counter, profile, cpu = 1) {
  await counter.cdp.send('Network.emulateNetworkConditions', profile);
  if (cpu !== 1) await counter.cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
}

// Time from navigation to: the loading screen gone ("ready"), and (with a seed) the player's first turn ("playable").
export async function timeToReady(page, url, { waitTurn = false, timeout = 120000 } = {}) {
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'commit', timeout });
  const h = await page.waitForFunction(() => {
    const l = document.getElementById('loading');
    return window.__audit && (!l || l.classList.contains('done')) ? Math.round(performance.now()) : 0;
  }, null, { timeout, polling: 'raf' }).catch(() => null);
  const ready = h ? await h.jsonValue() : null;
  let playable = null;
  if (waitTurn) {
    await page.waitForFunction(() => !!document.getElementById('discard'), null, { timeout, polling: 50 });
    playable = await page.evaluate(() => Math.round(performance.now()));
  }
  return { ready, playable, wall: Date.now() - t0 };
}

// Get to the player's own turn, passing on any claim offered on the way.
export async function toMyTurn(page, timeout = 120000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const s = await readState(page);
    if (s.errorBox) throw new Error('error box shown: ' + s.errorBox);
    if (s.turnPrompt) return s;
    if (s.start) await page.locator('#start button.primary').click().catch(() => {});
    else if (s.claimPrompt) await page.locator('#actions button[data-act="Pass"]').click({ timeout: 2000 }).catch(() => {});
    await sleep(80);
  }
  throw new Error(`never reached the player's turn within ${timeout / 1000} s`);
}
