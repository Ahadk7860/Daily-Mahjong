// Table play-through tests for /play/ (2.5D and 3D). Run:  node tests/e2e-table/run.mjs
//   --only=play2d,switch   run some scenarios      --hands=3   hands per play-through
//   --quick                one hand per play-through, fewer viewports
// Results: tests/e2e-table/results/report.json (+ screenshots). Exit code 1 if any scenario fails.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startServer, ROOT } from './server.mjs';
import * as L from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'results');
fs.mkdirSync(OUT, { recursive: true });
const arg = n => (process.argv.find(a => a.startsWith(`--${n}=`)) || '').split('=')[1];
const QUICK = process.argv.includes('--quick');
const ONLY = arg('only') ? arg('only').split(',') : null;
const HANDS = Number(arg('hands')) || (QUICK ? 1 : 3);
const PORT = Number(arg('port')) || 4210;
const WS_PORT = Number(arg('wsport')) || 8810;

const report = { startedAt: new Date().toISOString(), commit: null, scenarios: {}, findings: [], externalHosts: [] };
try { report.commit = execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim(); } catch { /* not a git checkout */ }
let current = '';
const finding = (severity, title, detail) => { report.findings.push({ severity, scenario: current, title, ...detail }); console.log(`   ! [${severity}] ${title}`); };
const shot = async (page, name) => { const f = path.join(OUT, name + '.jpg'); await page.screenshot({ path: f, type: 'jpeg', quality: 55 }); return path.relative(ROOT, f); };

let srv, raw, browser;
const scenarios = {};
const def = (name, fn) => { scenarios[name] = fn; };
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };

// The look of the table lives in the Settings sheet (gear). Open it before using a switch; close it after.
const sheetOpen = page => page.evaluate(() => document.getElementById('settings').open);
async function inSheet(page, fn) {
  if (!(await sheetOpen(page))) await page.locator('#gear').click();
  try { return await fn(); } finally { if (await sheetOpen(page)) await page.locator('#settingsDone').click(); }
}

async function withPage(opts, fn) {
  const p = await L.newPage(browser, opts);
  try { return await fn(p.page, p.log, p.context); }
  finally { for (const h of p.log.external) if (!report.externalHosts.includes(h)) report.externalHosts.push(h); await p.context.close(); }
}
const noErrors = async (page, log, where) => { const e = await L.errorsOf(page, log); assert(!e.length, `${where}: ${e.length} error(s): ${e.slice(0, 3).join(' | ')}`); };

// ---- 1 and 2: full hands with real clicks ----
async function playThrough(view, speed) {
  return withPage({}, async (page, log) => {
    const t0 = Date.now();
    await page.goto(`${srv.url}/play/?view=${view}&seed=11&speed=${speed}`);
    const r = await L.playHands(page, { hands: HANDS, seed: 3, stallMs: view === '3d' ? 60000 : 30000, log: m => console.log('   ' + m) });
    const s = await L.readState(page);
    assert(r.handsDone === HANDS, `only ${r.handsDone} of ${HANDS} hands finished`);
    assert(s.result, 'the last hand did not end on the result sheet');
    assert(s.view === view, `page ended in the ${s.view} view, wanted ${view}`);
    await noErrors(page, log, `${view} play`);
    if (r.missedClicks.length) finding('medium', `${view}: ${r.missedClicks.length} tile click(s) did not register`, { view, sample: r.missedClicks.slice(0, 4) });
    if (r.blocked.length) finding('medium', `${view}: ${r.blocked.length} hand tile(s) could not be clicked (covered)`, { view, sample: r.blocked.slice(0, 4) });
    assert(!r.missedClicks.length && !r.blocked.length, `${r.missedClicks.length} missed and ${r.blocked.length} blocked tile clicks`);
    return { hands: r.handsDone, results: r.results.map(x => x.title), discards: r.discards, claimsTaken: r.claimsTaken, claimsPassed: r.claimsPassed, kongs: r.kongs, wins: r.wins, methods: r.methods, seconds: Math.round((Date.now() - t0) / 1000) };
  });
}
def('play2d', () => playThrough('2d', 0.15));
def('play3d', () => playThrough('3d', 0.1));

// ---- 3: switch view mid-hand, both directions ----
async function switchOnce(page, want) {
  const before = await L.snapshot(page);
  const marker = Math.random().toString(36).slice(2);
  await page.evaluate(m => { window.__marker = m; }, marker);
  const navs = [];
  const onNav = f => { if (f === page.mainFrame()) navs.push(f.url()); };
  page.on('framenavigated', onNav);
  const t0 = Date.now();
  await inSheet(page, async () => {
    await page.locator('#enhanced').click();
    await page.waitForFunction(w => document.documentElement.dataset.view === w && document.getElementById('enhanced').getAttribute('aria-busy') !== 'true' && window.__mj, want, { timeout: 90000 });
  });
  const ms = Date.now() - t0;
  page.off('framenavigated', onNav);
  const reloaded = navs.length > 0 || (await page.evaluate(() => window.__marker)) !== marker;
  await L.settle(page);
  const after = await L.snapshot(page);
  // What the new view actually shows must be the same hand.
  const shown = await page.evaluate(() => {
    const g = window.__mj.game, v = window.__mj.view;
    if (document.documentElement.dataset.view === '2d') return { pick: document.querySelectorAll('#stage2d .t.pick').length, visible: [...document.querySelectorAll('#stage2d .t')].filter(e => e.style.display !== 'none').length, hand: g.hands[g.seat].length };
    return { pick: v.pickable.length, visible: v.tiles.filter(t => t.mesh.visible).length, hand: g.hands[g.seat].length };
  });
  return { ms, reloaded, same: before === after, before, after, shown };
}
def('switch', () => withPage({}, async (page, log) => {
  const out = { switches: [] };
  await page.goto(`${srv.url}/play/?view=3d&seed=7&speed=0.15`);
  let failure = null;
  const check = (label, r) => {
    out.switches.push({ label, ms: r.ms, reloaded: r.reloaded, stateSame: r.same, shown: r.shown });
    if (!r.same) { failure ??= `${label}: the game changed across the switch`; finding('high', `View switch changed the game (${label})`, { before: r.before.slice(0, 600), after: r.after.slice(0, 600) }); }
    if (r.shown.pick !== r.shown.hand) { failure ??= `${label}: ${r.shown.pick} clickable tiles for a hand of ${r.shown.hand}`; finding('high', `After switching (${label}) the hand shows ${r.shown.pick} clickable tiles, expected ${r.shown.hand}`, {}); }
  };
  const r = await L.playHands(page, {
    hands: 1, seed: 5, stallMs: 60000, log: m => console.log('   ' + m),
    onTurn: async turn => {
      if (turn === 2) check('3D to 2.5D on my turn', await switchOnce(page, '2d'));
      if (turn === 4) check('2.5D to 3D on my turn', await switchOnce(page, '3d'));
      if (turn === 6) check('3D to 2.5D again', await switchOnce(page, '2d'));
      if (turn === 7) {
        // Hammer the button: it is disabled while a switch is in flight, so extra clicks must do no harm.
        const before = await L.snapshot(page);
        await inSheet(page, async () => {
          for (let i = 0; i < 4; i++) { await page.locator('#enhanced').click({ force: true, timeout: 2000 }).catch(() => {}); await L.sleep(40); }
          await page.waitForFunction(() => document.getElementById('enhanced').getAttribute('aria-busy') !== 'true', null, { timeout: 60000 });
        });
        await L.settle(page);
        const after = await L.snapshot(page);
        out.rapid = { stateSame: before === after, endedIn: await page.evaluate(() => document.documentElement.dataset.view) };
        if (before !== after) { failure ??= 'rapid toggling changed the game'; finding('high', 'Rapid view toggling changed the game', {}); }
      }
      if (turn === 9) {
        // Switch while the bots are moving (not on my turn): throw a tile, then switch at once.
        const view0 = await page.evaluate(() => document.documentElement.dataset.view);
        await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
        await inSheet(page, async () => {
          await page.locator('#enhanced').click({ timeout: 3000 }).catch(() => {});
          await page.waitForFunction(v => document.documentElement.dataset.view !== v && document.getElementById('enhanced').getAttribute('aria-busy') !== 'true', view0, { timeout: 60000 });
        });
        out.midAnimation = { endedIn: await page.evaluate(() => document.documentElement.dataset.view) };
      }
      if (turn === 10) {
        const shown = await page.evaluate(() => {
          const g = window.__mj.game, v = window.__mj.view;
          return { pick: document.documentElement.dataset.view === '2d' ? document.querySelectorAll('#stage2d .t.pick').length : v.pickable.length, hand: g.hands[g.seat].length };
        });
        out.midAnimation.shown = shown;
        if (shown.pick !== shown.hand) { failure ??= 'after a switch during bot play the hand is wrong'; finding('high', 'Switch during bot play left the hand out of step', shown); }
      }
    },
  });
  out.handFinished = r.handsDone === 1;
  out.reloadsOnSwitch = out.switches.some(s => s.reloaded);
  assert(out.switches.length >= 3, `the hand ended after ${out.switches.length} switches (wanted 3); try another seed`);
  assert(!failure, failure);
  assert(r.handsDone === 1, 'hand did not finish after switching');
  assert(!r.missedClicks.length, `${r.missedClicks.length} tile clicks missed after switching: ${JSON.stringify(r.missedClicks.slice(0, 2))}`);
  await noErrors(page, log, 'switch');
  return out;
}));

// Starting in 2.5D and turning 3D on for the first time (code and art fetched on demand), and the choice being remembered.
def('switch-from-2d', () => withPage({ pretendGpu: true }, async (page, log) => {
  await page.goto(`${srv.url}/play/?seed=7&speed=0.15`);
  await L.toMyTurn(page, 60000);
  const s0 = await L.toMyTurn(page, 60000);
  assert(s0.view === '2d', `a first visit starts in ${s0.view}, expected 2d`);
  assert(await page.evaluate(() => !document.getElementById('enhancedRow').hidden), 'no Enhanced table switch although graphics were reported as available');
  const first = await switchOnce(page, '3d');
  assert(first.same, 'first 2.5D to 3D switch changed the game');
  assert(first.shown.pick === first.shown.hand, `3D shows ${first.shown.pick} clickable tiles for a hand of ${first.shown.hand}`);
  const back = await switchOnce(page, '2d');
  const again = await switchOnce(page, '3d');
  assert(back.same && again.same, 'a later switch changed the game');
  // The choice is remembered: a plain reload comes back in 3D. (speed=0 so the page's own
  // "too slow, go back to the standard table" check, which software graphics would trip, stays out of it.)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mahjong3d') || '{}').view);
  assert(saved === '3d', `the 3D choice was saved as "${saved}"`);
  await page.goto(`${srv.url}/play/?seed=7&speed=0`);
  await L.toMyTurn(page, 90000);
  const remembered = (await L.readState(page)).view;
  assert(remembered === '3d', `after choosing 3D a reload came back in ${remembered}`);
  await noErrors(page, log, 'switch-from-2d');
  return { firstSwitchMs: first.ms, backMs: back.ms, secondTo3dMs: again.ms, reloaded: first.reloaded || back.reloaded || again.reloaded, viewAfterReload: remembered };
}));

// Is the Enhanced table (3D) button offered here? The page offers it only when the browser reports
// real graphics hardware; whether headless Chromium's software renderer counts depends on its flags.
def('enhanced-offer', () => withPage({}, async (page, log) => {
  await page.goto(`${srv.url}/play/?seed=7&speed=0`);
  await L.toMyTurn(page, 60000);
  const visible = await page.evaluate(() => !document.getElementById('enhancedRow').hidden);
  await noErrors(page, log, 'enhanced-offer');
  return { enhancedButtonShown: visible, renderer: await page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2'); const e = gl?.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; }) };
}));

// ---- 4: every control ----
def('controls2d', () => withPage({}, async (page, log) => {
  const out = {};
  await page.goto(`${srv.url}/play/?view=2d&speed=0`);
  // New game sheet opens by itself on a plain visit.
  await page.waitForFunction(() => document.getElementById('start').open, null, { timeout: 30000 });
  out.startTitle = await page.locator('#start h2').textContent();
  if (/3D/.test(out.startTitle)) finding('low', `The New game sheet is titled "${out.startTitle}" in the standard (2.5D) view`, { where: 'play/index.html dialog#start h2' });
  // Each setting, one at a time.
  out.newGame = [];
  for (const [field, value, read] of [['faan', '1', 'minFaan'], ['faan', '0', 'minFaan'], ['faan', '3', 'minFaan'], ['skill', '0', null], ['skill', '1', null], ['skill', '2', null], ['tiles', 'after-dark', null], ['tiles', 'neon', null]]) {
    if (!(await page.evaluate(() => document.getElementById('start').open))) { await page.locator('#newgame').click(); }
    await page.locator(`#start label:has(input[name="${field}"][value="${value}"])`).click();
    await page.evaluate(() => { if (window.__mj) window.__mj.game.__old = true; });
    await page.locator('#start button.primary').click();
    await page.waitForFunction(() => !document.getElementById('start').open && window.__mj && !window.__mj.game.__old && document.querySelectorAll('#actions button').length > 0, null, { timeout: 30000 });
    const got = await page.evaluate(() => ({ minFaan: window.__mj.game.minFaan, saved: JSON.parse(localStorage.getItem('mahjong3d') || '{}'), label: document.querySelector('#settings input[name=settiles]:checked')?.value, faces: getComputedStyle(document.querySelector('#stage2d .flat')).getPropertyValue('--faces') }));
    out.newGame.push({ field, value, minFaan: got.minFaan, saved: got.saved[field], label: got.label });
    assert(String(got.saved[field]) === value, `New game: ${field}=${value} was not saved (${got.saved[field]})`);
    if (read === 'minFaan') assert(String(got.minFaan) === value, `New game: minimum faan is ${got.minFaan}, chose ${value}`);
    if (field === 'tiles') assert(got.faces.includes(value), `New game: tile art did not change to ${value} (${got.faces})`);
  }
  await L.toMyTurn(page, 30000);
  // The Settings sheet pauses a game against bots, changes the look without touching the game, and resumes.
  const before = await L.snapshot(page);
  await page.locator('#gear').click();
  assert(await sheetOpen(page), 'Settings did not open');
  const q0 = await page.evaluate(() => window.__mj.game.discardCount);
  await page.locator('#settings label:has(input[value="after-dark"])').click();
  await L.sleep(400);
  const faces = await page.evaluate(() => getComputedStyle(document.querySelector('#stage2d .flat')).getPropertyValue('--faces'));
  assert(/after-dark/.test(faces), 'Tile set picture did not change the art');
  await page.locator('#settings label:has(input[value="neon"])').click();
  // Large tiles.
  const width = () => page.evaluate(() => { const g = window.__mj.game; return document.querySelector(`#stage2d .t[data-uid="${g.hands[g.seat][0]}"] i`).getBoundingClientRect().width; });
  const w0 = await width();
  await page.locator('#large').click(); await L.sleep(500);
  const w1 = await width();
  assert((await page.locator('#large').getAttribute('aria-checked')) === 'true' && w1 > w0 * 1.1, `Large tiles did not enlarge the hand (${w0.toFixed(1)} to ${w1.toFixed(1)} px)`);
  out.largeTiles = { normalPx: +w0.toFixed(1), largePx: +w1.toFixed(1) };
  // Sound.
  const s0 = await page.locator('#sound').getAttribute('aria-checked');
  await page.locator('#sound').click();
  const s1 = await page.locator('#sound').getAttribute('aria-checked');
  assert(s0 !== s1, 'Sound switch did not toggle');
  out.sound = { before: s0, after: s1 };
  await page.locator('#sound').click();
  await L.sleep(800);
  assert(q0 === await page.evaluate(() => window.__mj.game.discardCount), 'the bots kept playing while Settings was open');
  await page.keyboard.press('Escape');
  assert(!(await sheetOpen(page)), 'Escape did not close Settings');
  assert(await page.evaluate(() => document.activeElement?.id === 'gear'), 'focus did not return to the gear');
  assert(before === await L.snapshot(page), 'changing settings changed the game');
  const st = await L.readState(page);
  await page.locator('#gear').click(); await page.locator('#large').click(); await page.locator('#settingsDone').click(); await L.sleep(500);
  for (const uid of st.hand) { const h = await L.hitPoint(page, uid); assert(h.point, `with Large tiles on, tile ${uid} cannot be clicked (${h.why})`); }
  await page.locator('#gear').click(); await page.locator('#large').click(); await page.locator('#settingsDone').click();
  // Guide.
  await page.locator('#help').click();
  assert(await page.evaluate(() => document.getElementById('guide').open), 'Guide did not open');
  await page.locator('#guide form button').last().click();
  assert(!(await page.evaluate(() => document.getElementById('guide').open)), 'Guide did not close');
  // Tapping a discard shows it large. Play two tiles to have discards on the table.
  await L.playHands(page, { hands: 99, onTurn: async t => (t > 2 ? 'stop' : undefined) });
  const zoomed = await page.evaluate(async () => {
    const el = [...document.querySelectorAll('#stage2d .t.look')].find(e => e.querySelector('b').style.display !== 'none');
    if (!el) return 'no face-up tile';
    const r = el.firstElementChild.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 4, clientY: r.top + 4 }));
    await new Promise(r => setTimeout(r, 100));
    return getComputedStyle(document.querySelector('.flat-zoom')).display;
  });
  out.zoomOnDiscard = zoomed;
  // Escape must not close the New game or result sheets into a dead end; New game mid-hand restarts cleanly.
  await page.locator('#newgame').click();
  await page.evaluate(() => { window.__mj.game.__old = true; });
  await page.locator('#start button.primary').click();
  await page.waitForFunction(() => !window.__mj.game.__old && document.querySelectorAll('#actions button').length > 0 && window.__mj.game.discardCount <= 1, null, { timeout: 30000 });
  await noErrors(page, log, 'controls2d');
  return out;
}));

def('controls3d', () => withPage({}, async (page, log) => {
  const out = {};
  await page.goto(`${srv.url}/play/?view=3d&seed=9&speed=0.1`);
  await L.toMyTurn(page, 120000);
  await L.settle(page, 8000);
  const allClickable = async label => {
    await L.settle(page, 8000); await L.sleep(1200);
    const st = await L.readState(page);
    const bad = [];
    for (const uid of st.hand) { const h = await L.hitPoint(page, uid); if (!h.point) bad.push({ uid, why: h.why }); }
    out[label] = { hand: st.hand.length, notClickable: bad.length };
    if (bad.length) finding('medium', `3D ${label}: ${bad.length} of ${st.hand.length} hand tiles cannot be clicked`, { sample: bad.slice(0, 3) });
    return bad.length;
  };
  let bad = await allClickable('seatView');
  const before = await L.snapshot(page);
  await inSheet(page, () => page.locator('#settings [data-cam="top"]').click());
  assert(await page.evaluate(() => window.__mj.view.rig.mode === 'top'), 'From above did not switch the camera');
  bad += await allClickable('topView');
  out.topViewShot = await shot(page, 'controls3d-top-view');
  await inSheet(page, () => page.locator('#settings [data-cam="seat"]').click());
  assert(await page.evaluate(() => window.__mj.view.rig.mode !== 'top'), 'From your seat did not switch back');
  await inSheet(page, () => page.locator('#settings [data-layout="classic"]').click());
  const lay = await page.evaluate(() => ({ label: document.querySelector('#settings [data-layout][aria-pressed=true]').dataset.layout, name: window.__mj.view.layoutName }));
  assert(lay.label === 'classic', `Layout did not change (${lay.label})`);
  out.layout = lay;
  bad += await allClickable('classicLayout');
  out.classicLayoutShot = await shot(page, 'controls3d-classic-layout');
  await inSheet(page, async () => {
    await page.locator('#settings [data-layout="render"]').click();
    await page.locator('#settings label:has(input[value="after-dark"])').click();
    await page.waitForFunction(() => window.__mj.view.setName === 'after-dark', null, { timeout: 60000 });
    await page.locator('#settings label:has(input[value="neon"])').click();
    await page.waitForFunction(() => window.__mj.view.setName === 'neon', null, { timeout: 60000 });
  });
  assert(before === await L.snapshot(page), 'camera, layout or tile-set buttons changed the game');
  // Dragging the felt tilts the camera and it springs back.
  await page.mouse.move(720, 330); await page.mouse.down(); await page.mouse.move(820, 300, { steps: 6 });
  const dragged = await page.evaluate(() => Math.abs(window.__mj.view.rig.dragAz) + Math.abs(window.__mj.view.rig.dragPol));
  await page.mouse.up();
  const released = await page.evaluate(() => Math.abs(window.__mj.view.rig.dragAz) + Math.abs(window.__mj.view.rig.dragPol));
  out.drag = { tilted: dragged > 0, springsBack: released === 0 };
  assert(dragged > 0 && released === 0, 'dragging the felt did not tilt the camera and spring back');
  assert(!bad, `${bad} hand tiles not clickable in some 3D camera or layout`);
  await noErrors(page, log, 'controls3d');
  return out;
}));

// In the standard view each tile is a picture with see-through margins. A click on the visible face of
// one tile must pick that tile, not the neighbour whose invisible margin lies on top of it.
def('tile-hit-areas', async () => {
  const out = {};
  for (const [name, opts] of [['laptop-1440x900', {}], ['phone-landscape-844x390', { viewport: { width: 844, height: 390 }, touch: true, dpr: 3 }]]) {
    await withPage(opts, async (page, log) => {
      await page.goto(`${srv.url}/play/?view=2d&speed=0&seed=5`);
      await L.toMyTurn(page, 60000); await L.settle(page);
      const scan = await page.evaluate(() => {
        const g = window.__mj.game, rows = [];
        for (const uid of g.hands[g.seat]) {
          const el = document.querySelector(`#stage2d .t[data-uid="${uid}"]`), f = el.querySelector('b').getBoundingClientRect();
          let own = 0, other = 0, wrongAt = null;
          for (let i = 0; i < 20; i++) for (const fy of [0.2, 0.5, 0.8]) {
            const x = f.left + f.width * (i + 0.5) / 20, y = f.top + f.height * fy, hit = document.elementFromPoint(x, y)?.closest?.('.t');
            if (hit === el) own++; else if (hit) { other++; if (fy === 0.5) wrongAt ??= { x, y, picks: Number(hit.dataset.uid) }; }
          }
          rows.push({ uid, faceW: f.width, wrongShare: other / (own + other), wrongAt });
        }
        return rows;
      });
      const bad = scan.filter(t => t.wrongShare > 0.1);
      const o = out[name] = { hand: scan.length, faceWidthPx: +scan[0].faceW.toFixed(1), tilesWithStolenFace: bad.length, worstSharePct: Math.round(Math.max(...scan.map(t => t.wrongShare)) * 100) };
      if (bad.length) {
        // Prove it with a real click: aim at one tile's face, see which tile lifts.
        const t = bad.find(b => b.wrongAt);
        if (opts.touch) await page.touchscreen.tap(t.wrongAt.x, t.wrongAt.y); else await page.mouse.click(t.wrongAt.x, t.wrongAt.y);
        await L.sleep(150);
        const picked = (await L.readState(page)).selected;
        o.realClick = { aimedAt: t.uid, lifted: picked, at: { x: Math.round(t.wrongAt.x), y: Math.round(t.wrongAt.y) } };
        o.shot = await shot(page, `tile-hit-areas-${name}`);
        finding('high', `${name} 2.5D: on ${bad.length} of ${scan.length} hand tiles, up to ${o.worstSharePct}% of the visible face picks the neighbouring tile instead (clicked the face of tile ${t.uid}, tile ${picked} lifted)`, { cause: 'play/view2d.js: each .t box is the whole sprite cell (about 40% wider than the face) and takes pointer events, so the see-through margin of the tile drawn later covers part of its neighbour; a second click in the same spot discards the wrong tile', fix: 'take pointer events on the face only (.t b) or size the hit box to the face', shot: o.shot, realClick: o.realClick });
      }
      await noErrors(page, log, 'tile-hit-areas');
    });
  }
  const worst = Math.max(...Object.values(out).map(o => o.worstSharePct));
  assert(worst <= 10, `clicking a tile's visible face can pick its neighbour (up to ${worst}% of the face): ${JSON.stringify(out)}`);
  return out;
});

// ---- 5: screen sizes ----
const VIEWPORTS = [
  { name: 'phone-portrait-390x844', width: 390, height: 844, touch: true, dpr: 3 },
  { name: 'phone-landscape-844x390', width: 844, height: 390, touch: true, dpr: 3 },
  { name: 'phone-landscape-932x430', width: 932, height: 430, touch: true, dpr: 3 },
  { name: 'tablet-768x1024', width: 768, height: 1024, touch: true, dpr: 2 },
  { name: 'laptop-1440x900', width: 1440, height: 900 },
  { name: 'desktop-1920x1080', width: 1920, height: 1080 },
];
// Which face-up tiles on the table are hidden under the page's own bars, plates and buttons?
const coveredTiles = page => page.evaluate(() => {
  const g = window.__mj.game, me = g.seat, by = {};
  const zones = [['my discards', g.discards[me]], ['other discards', g.discards.flatMap((d, p) => (p === me ? [] : d))], ['my hand', g.hands[me]], ['my melds and flowers', [...g.melds[me].flatMap(m => m.tiles), ...g.flowers[me]]], ['other melds and flowers', g.melds.flatMap((ms, p) => (p === me ? [] : ms.flatMap(m => m.tiles))).concat(g.flowers.flatMap((f, p) => (p === me ? [] : f)))]];
  const out = {};
  for (const [zone, uids] of zones) {
    let covered = 0, off = 0;
    for (const uid of uids) {
      const el = document.querySelector(`#stage2d .t[data-uid="${uid}"]`);
      if (!el || el.style.display === 'none') continue;
      const r = (el.querySelector('b').style.display !== 'none' ? el.querySelector('b') : el.firstElementChild).getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) { off++; continue; }
      const top = document.elementFromPoint(x, y);
      if (top && !top.closest('#stage2d') && !top.classList.contains('vignette')) { covered++; const k = top.closest('.seat,.bar,.dock,#rack,#actions,dialog')?.className || top.id || top.tagName; by[`${zone} under ${k}`] = (by[`${zone} under ${k}`] || 0) + 1; }
    }
    out[zone] = { tiles: uids.length, covered, offScreen: off };
  }
  // Name plates hidden behind other parts of the page.
  const plates = [];
  for (const el of document.querySelectorAll('.seat')) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    let hidden = 0; const under = new Set();
    for (let i = 0; i < 9; i++) { const x = r.left + r.width * (i + 0.5) / 9, y = r.top + r.height / 2; const top = document.elementFromPoint(x, y); if (top && !el.contains(top)) { hidden++; under.add(top.id || top.className || top.tagName); } }
    if (hidden >= 3) plates.push({ plate: el.textContent.trim().slice(0, 24), hiddenShare: +(hidden / 9).toFixed(2), under: [...under] });
  }
  const box = sel => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { y: Math.round(r.top), h: Math.round(r.height), w: Math.round(r.width) }; };
  return { zones: out, by, platesHidden: plates, bar: box('.bar'), dock: box('.dock'), scrollX: document.documentElement.scrollWidth > innerWidth + 1, toolsRows: Math.round((box('.tools')?.h || 0) / (box('.tools button')?.h || 1)) };
});
def('viewports', async () => {
  const out = {};
  for (const vp of QUICK ? VIEWPORTS.filter(v => /844x390|390x844|1440/.test(v.name)) : VIEWPORTS) {
    const o = out[vp.name] = {};
    const opts = { viewport: { width: vp.width, height: vp.height }, touch: !!vp.touch, dpr: vp.dpr || 1 };
    const portraitPhone = vp.height > vp.width && vp.width <= 700;
    // (a) a table in mid-hand: is anything hidden under the page's own furniture?
    await withPage(opts, async (page, log) => {
      await page.goto(`${srv.url}/play/?view=2d&auto=1&speed=0&seed=5&stopAt=44`);
      await page.waitForFunction(() => window.__audit.stopped || window.__audit.hands > 0, null, { timeout: 60000 });
      await L.sleep(500);
      o.rotatePrompt = await page.locator('#rotate').count() > 0 && await page.locator('#rotate').isVisible();
      o.phoneTable = await page.evaluate(() => document.documentElement.classList.contains('phone'));
      o.midHand = await coveredTiles(page);
      o.midHandShot = await shot(page, `viewport-${vp.name}-2d-midhand`);
      await noErrors(page, log, vp.name);
    });
    if (portraitPhone) {
      // Upright phones get the phone table (tests/e2e/phone-table.mjs plays it), not a rotate prompt.
      assert(o.phoneTable && !o.rotatePrompt, `${vp.name}: an upright phone should get the phone table`);
    } else {
      assert(!o.rotatePrompt, `${vp.name}: the rotate prompt covers the table`);
      // (b) the player's turn: every hand tile on screen and tappable, then really play some tiles by touch.
      await withPage(opts, async (page, log) => {
        await page.goto(`${srv.url}/play/?view=2d&speed=0.1&seed=5`);
        await L.toMyTurn(page, 60000);
        await L.settle(page);
        const st = await L.readState(page);
        const tiles = [];
        for (const uid of st.hand) tiles.push(await L.hitPoint(page, uid));
        const widths = tiles.map(t => t.rect.w).sort((a, b) => a - b);
        o.myTurn = { hand: st.hand.length, usesRack: st.rackVisible, notTappable: tiles.filter(t => !t.point).length, partlyOffScreen: tiles.filter(t => !t.inView).length, coveredBy: [...new Set(tiles.filter(t => t.why && t.why !== 'off-screen').map(t => t.why))], tileWidthPx: +widths[0].toFixed(1), freeWidthPx: +Math.min(...tiles.map(t => t.freeW || 0)).toFixed(1) };
        if (st.rackVisible) { const r = await page.locator('#rack button').first().boundingBox(); o.myTurn.rackButtonPx = { w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; }
        o.myTurnShot = await shot(page, `viewport-${vp.name}-2d-myturn`);
        const actions = await page.evaluate(() => [...document.querySelectorAll('#actions button, .tools button')].filter(b => b.offsetParent).map(b => { const r = b.getBoundingClientRect(); return { label: b.textContent, w: Math.round(r.width), h: Math.round(r.height), off: r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1 }; }));
        o.myTurn.smallestButtonPx = Math.min(...actions.map(a => Math.min(a.w, a.h)));
        o.myTurn.buttonsOffScreen = actions.filter(a => a.off).map(a => a.label);
        const r = await L.playHands(page, { hands: 99, touch: !!vp.touch, seed: 2, onTurn: async t => (t > 6 ? 'stop' : undefined) });
        o.played = { discards: r.discards, missed: r.missedClicks.length, blocked: r.blocked.length, methods: r.methods };
        if (r.missedClicks.length || r.blocked.length) finding('high', `${vp.name}: ${r.missedClicks.length + r.blocked.length} of ${r.discards + r.missedClicks.length} tile taps failed`, { sample: [...r.missedClicks, ...r.blocked].slice(0, 3), shot: o.myTurnShot });
        await noErrors(page, log, vp.name);
      });
    }
    // (c) 3D on phones: upright uses the tile rack; sideways uses the 3D hand.
    if (vp.touch && !QUICK || /844x390|390x844/.test(vp.name)) {
      await withPage(opts, async (page, log) => {
        await page.goto(`${srv.url}/play/?view=3d&speed=0.1&seed=5`);
        await L.toMyTurn(page, 180000);
        await L.settle(page, 8000);
        const st = await L.readState(page);
        const t3 = { rotatePrompt: await page.locator('#rotate').isVisible(), usesRack: st.rackVisible, hand: st.hand.length };
        if (!st.rackVisible) { let bad = 0; const why = new Set(); for (const uid of st.hand) { const h = await L.hitPoint(page, uid); if (!h.point) { bad++; why.add(h.why); } } t3.notTappable = bad; t3.coveredBy = [...why]; }
        else {
          const r = await page.locator('#rack button').first().boundingBox(); t3.rackButtonPx = { w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
          t3.rackCoveredBy = await page.evaluate(() => { const s = new Set(); for (const b of document.querySelectorAll('#rack button')) { const r = b.getBoundingClientRect(); for (const fy of [0.25, 0.5, 0.75]) { const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * fy); if (top && !b.contains(top)) s.add(top.id ? '#' + top.id : top.tagName.toLowerCase()); } } return [...s]; });
        }
        t3.shot = await shot(page, `viewport-${vp.name}-3d-myturn`);
        const r = await L.playHands(page, { hands: 99, touch: true, seed: 2, stallMs: 90000, onTurn: async t => (t > 3 ? 'stop' : undefined) });
        t3.played = { discards: r.discards, missed: r.missedClicks.length, blocked: r.blocked.length, methods: r.methods };
        o.threeD = t3;
        await noErrors(page, log, vp.name + ' 3d');
      });
    }
    // Turn into findings.
    const m = o.midHand, covered = Object.values(m.zones).reduce((n, z) => n + z.covered, 0), off = Object.values(m.zones).reduce((n, z) => n + z.offScreen, 0);
    if (!portraitPhone && (covered || off)) finding(m.zones['my discards'].covered || m.zones['my hand'].covered ? 'medium' : 'low', `${vp.name} 2.5D: ${covered} face-up tiles sit under the page's bars or name plates${off ? `, ${off} are off-screen` : ''}`, { by: m.by, zones: m.zones, shot: o.midHandShot });
    if (o.myTurn && (o.myTurn.notTappable || o.myTurn.partlyOffScreen)) finding('high', `${vp.name} 2.5D: ${o.myTurn.notTappable} hand tiles cannot be tapped, ${o.myTurn.partlyOffScreen} are partly off-screen`, { coveredBy: o.myTurn.coveredBy, shot: o.myTurnShot });
    if (o.myTurn && vp.touch && o.myTurn.freeWidthPx < 24 && !o.myTurn.usesRack) finding('medium', `${vp.name} 2.5D: the strip of a hand tile that is certain to pick that tile is only ${o.myTurn.freeWidthPx} px wide`, { shot: o.myTurnShot });
    if (o.myTurn && o.myTurn.buttonsOffScreen.length) finding('medium', `${vp.name}: buttons off-screen: ${o.myTurn.buttonsOffScreen.join(', ')}`, { shot: o.myTurnShot });
    if (!portraitPhone && m.platesHidden.length) finding('medium', `${vp.name}: ${m.platesHidden.length} player name plate(s) hidden behind other parts of the page (${m.platesHidden.map(p => p.plate).join('; ')})`, { plates: m.platesHidden, shot: o.midHandShot });
    if (o.threeD?.rackCoveredBy?.length) finding('medium', `${vp.name} 3D: the tile rack is partly covered by ${o.threeD.rackCoveredBy.join(', ')}; rack tiles are ${o.threeD.rackButtonPx.w} x ${o.threeD.rackButtonPx.h} px`, { shot: o.threeD.shot });
    if (m.bar && m.bar.h > vp.height * 0.2) finding('medium', `${vp.name}: the top bar takes ${m.bar.h} px of a ${vp.height} px tall screen (${m.toolsRows} rows of buttons)`, { shot: o.midHandShot });
    if (o.threeD?.notTappable) finding('medium', `${vp.name} 3D: ${o.threeD.notTappable} hand tiles cannot be tapped`, { coveredBy: o.threeD.coveredBy, shot: o.threeD.shot });
    if (o.threeD && (o.threeD.played.missed || o.threeD.played.blocked)) finding('medium', `${vp.name} 3D: ${o.threeD.played.missed + o.threeD.played.blocked} tile taps failed`, { shot: o.threeD.shot });
    console.log(`   ${vp.name}: ${JSON.stringify({ rotate: o.rotatePrompt, myTurn: o.myTurn, played: o.played, covered, off, bar: m.bar?.h })}`);
  }
  return out;
});

// ---- 6: time to a ready table, fast and slow ----
async function loadCost(url, { profile = null, cpu = 1, viewport, touch = false, waitTurn = false } = {}) {
  return withPage({ viewport, touch }, async (page, log) => {
    const net = await L.netCounter(page);
    if (profile) await L.throttle(net, profile, cpu);
    const t = await L.timeToReady(page, url, { waitTurn, timeout: 180000 });
    const atReady = { requests: net.n.requests, kB: Math.round(net.n.bytes / 1024) };
    // The page prefetches the other view's files while idle; wait for the network to go quiet and count those apart.
    let last = -1, quiet = 0;
    for (let i = 0; i < 80 && quiet < 6; i++) { await L.sleep(500); if (net.n.bytes === last) quiet++; else { quiet = 0; last = net.n.bytes; } }
    const e = await L.errorsOf(page, log);
    return { readyMs: t.ready, playableMs: t.playable, requests: atReady.requests, kB: atReady.kB, afterIdle: { requests: net.n.requests, kB: Math.round(net.n.bytes / 1024) }, errors: e.length ? e.slice(0, 3) : undefined };
  });
}
def('load', async () => {
  const out = {};
  const D = { width: 1440, height: 900 };
  // Same conditions as the table thread's numbers: no compression, 10 Mbps, 120 ms latency.
  out['2d cable uncompressed'] = await loadCost(`${raw.url}/play/?view=2d&auto=1&seed=3`, { profile: L.NET.cable, viewport: D });
  out['3d cable uncompressed'] = await loadCost(`${raw.url}/play/?view=3d&auto=1&seed=3`, { profile: L.NET.cable, viewport: D });
  // With gzip, as a real host serves it.
  out['2d cable gzip'] = await loadCost(`${srv.url}/play/?view=2d&auto=1&seed=3`, { profile: L.NET.cable, viewport: D });
  out['3d cable gzip'] = await loadCost(`${srv.url}/play/?view=3d&auto=1&seed=3`, { profile: L.NET.cable, viewport: D });
  out['2d unthrottled gzip'] = await loadCost(`${srv.url}/play/?view=2d&seed=3&speed=0`, { viewport: D, waitTurn: true });
  out['3d unthrottled gzip'] = await loadCost(`${srv.url}/play/?view=3d&seed=3&speed=0`, { viewport: D, waitTurn: true });
  // A slow phone: 1.6 Mbps, 150 ms, CPU four times slower.
  const P = { width: 844, height: 390 };
  out['2d slow phone'] = await loadCost(`${srv.url}/play/?view=2d&seed=3&speed=0`, { profile: L.NET.slow, cpu: 4, viewport: P, touch: true, waitTurn: true });
  out['3d slow phone'] = await loadCost(`${srv.url}/play/?view=3d&seed=3&speed=0`, { profile: L.NET.slow, cpu: 4, viewport: P, touch: true, waitTurn: true });
  const idle = out['2d slow phone'].afterIdle.kB - out['2d slow phone'].kB;
  if (idle > 300) finding('low', `Standard table on a slow phone: after the table is ready the page downloads another ${idle} kB of 3D code and art in the background, whether or not the player ever opens 3D`, { note: 'prefetch3d() in play/main.js; consider skipping it on phones, on Save-Data, or on slow connections (navigator.connection)' });
  for (const [k, v] of Object.entries(out)) { console.log(`   ${k}: ${JSON.stringify(v)}`); assert(v.readyMs, `${k}: the loading screen never went away`); assert(!v.errors, `${k}: ${v.errors}`); }
  return out;
});

// Art that arrives late (every picture held back 4 s) must not break the table.
def('late-art', async () => {
  const slow = await startServer({ port: PORT + 2, delay: p => (/\.(webp|png|jpg)$/.test(p) ? L.sleep(4000) : null) });
  try {
    return await withPage({}, async (page, log) => {
      const t = await L.timeToReady(page, `${slow.url}/play/?view=2d&seed=3&speed=0.15`, { timeout: 60000 });
      const early = await shot(page, 'late-art-at-ready');
      const r = await L.playHands(page, { hands: 99, onTurn: async turn => (turn > 4 ? 'stop' : undefined) });
      await L.sleep(4500);
      const late = await shot(page, 'late-art-after');
      await noErrors(page, log, 'late-art');
      if (t.ready < 3500) finding('low', `Standard table: the loading screen goes away after ${t.ready} ms even when the tile pictures take 4 s, so the player briefly sees a table with no art`, { shot: early, note: 'the loading screen does not wait for the pictures in the 2.5D view' });
      return { readyMs: t.ready, discardsWhileArtLoading: r.discards, missed: r.missedClicks.length, waitsForArt: t.ready >= 3500, shots: [early, late] };
    });
  } finally { await slow.close(); }
});

// ---- 7: repeat visits, the service worker, and reloading mid-hand ----
def('repeat', () => withPage({ noStub: true }, async (page, log, context) => {
  const out = {};
  const net = await L.netCounter(page);
  for (const view of ['2d', '3d']) {
    const url = `${srv.url}/play/?view=${view}&seed=3&speed=0`;
    net.reset();
    const first = await L.timeToReady(page, url, { waitTurn: true, timeout: 180000 }); await L.sleep(1500);
    const a = { readyMs: first.ready, playableMs: first.playable, requests: net.n.requests, kB: Math.round(net.n.bytes / 1024) };
    net.reset();
    const second = await L.timeToReady(page, url, { waitTurn: true, timeout: 180000 }); await L.sleep(1500);
    out[`${view} first visit`] = a;
    out[`${view} repeat visit (browser cache)`] = { readyMs: second.ready, playableMs: second.playable, requests: net.n.requests, kB: Math.round(net.n.bytes / 1024), fromCache: net.n.fromCache };
  }
  // The service worker (the page skips it on localhost unless ?sw is given).
  const swUrl = `${srv.url}/play/?view=2d&seed=3&speed=0&sw=1`;
  await page.goto(swUrl);
  const controlled = await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 20000 }).then(() => true, () => false);
  out.serviceWorker = { registered: controlled };
  if (controlled) {
    await page.goto(`${srv.url}/play/?view=3d&seed=3&speed=0&sw=1`); await L.toMyTurn(page, 120000); await L.sleep(1500);
    net.reset();
    const t = await L.timeToReady(page, swUrl, { waitTurn: true }); await L.sleep(1000);
    out.serviceWorker.repeat2d = { readyMs: t.ready, playableMs: t.playable, requests: net.n.requests, kB: Math.round(net.n.bytes / 1024), fromServiceWorker: net.n.fromSW };
    const cached = await page.evaluate(async () => { const c = await caches.open((await caches.keys())[0]); return (await c.keys()).map(r => new URL(r.url).pathname); });
    out.serviceWorker.cachedFiles = cached.length;
    // Offline: the table should still open and play from the device.
    await context.setOffline(true);
    let offline2d = false, offline3d = false, offlineErr = '';
    try { await L.timeToReady(page, swUrl, { waitTurn: true, timeout: 25000 }); offline2d = true; } catch (e) { offlineErr = String(e).slice(0, 200); }
    try { await L.timeToReady(page, `${srv.url}/play/?view=3d&seed=3&speed=0&sw=1`, { waitTurn: true, timeout: 90000 }); offline3d = true; } catch (e) { offlineErr += ' | 3d: ' + String(e).slice(0, 200); }
    await context.setOffline(false);
    out.serviceWorker.offline = { opens2d: offline2d, opens3d: offline3d, error: offlineErr || undefined };
    if (!offline2d) finding('medium', 'With the service worker installed the standard table still does not open offline', { error: offlineErr });
    log.failed.length = 0; log.console.length = 0;        // offline fetches fail by design
  } else finding('medium', 'The service worker at /play/sw.js did not take control of the page', {});
  // Reload in the middle of a solo hand (no seed in the address): what does the player get back?
  await page.goto(`${srv.url}/play/?view=2d&speed=0.1&nosw=1`);
  await page.waitForFunction(() => document.getElementById('start').open, null, { timeout: 30000 });
  await L.playHands(page, { hands: 99, onTurn: async t => (t > 3 ? 'stop' : undefined) });
  const mid = JSON.parse(await L.snapshot(page));
  await page.reload();
  await page.waitForFunction(() => window.__audit && !document.getElementById('loading'), null, { timeout: 30000 });
  await L.sleep(500);
  const st = await L.readState(page);
  out.reloadMidHandSolo = { discardsBefore: mid.discardCount, afterReload: st.start ? 'New game sheet (hand and scores gone)' : `phase ${st.phase}, discards ${st.discardCount}` };
  if (st.start) finding('low', 'Reloading (or an accidental refresh) in the middle of a solo hand loses the hand and the session scores; the page comes back to the New game sheet', { note: 'online rooms resume from the server; solo play keeps nothing' });
  await noErrors(page, log, 'repeat');
  return out;
}));

// ---- 9: frame rate, CPU, memory, DOM size ----
async function perf(view) {
  return withPage({}, async (page, log) => {
    const out = {};
    const m = await L.cdpMetrics(page);
    await page.goto(`${srv.url}/play/?view=${view}&auto=1&seed=3`);
    await page.waitForFunction(() => window.__mj && !document.getElementById('loading'), null, { timeout: 120000 });
    const a = await m.get();
    const frames = await L.measureFrames(page, 15000);
    const b = await m.get();
    out.botPlay15s = { ...frames, cpuSeconds: +(b.TaskDuration - a.TaskDuration).toFixed(2), scriptSeconds: +(b.ScriptDuration - a.ScriptDuration).toFixed(2), layoutSeconds: +((b.LayoutDuration - a.LayoutDuration) + (b.RecalcStyleDuration - a.RecalcStyleDuration)).toFixed(2), domNodes: b.Nodes };
    // An idle table (waiting on the player) should cost next to nothing.
    await page.goto(`${srv.url}/play/?view=${view}&seed=3&speed=0`);
    await L.toMyTurn(page, 120000);
    await L.sleep(2500);
    const c = await m.get();
    const idle = await L.measureFrames(page, 5000);
    const d = await m.get();
    out.idle5s = { cpuSeconds: +(d.TaskDuration - c.TaskDuration).toFixed(2), drawn3d: idle.drawn3d };
    // Memory over many hands at full speed.
    const hands = view === '3d' ? [1, 4, 8] : [1, 8, 16];
    await page.goto(`${srv.url}/play/?view=${view}&auto=1&speed=0&seed=3`);
    out.heapMB = {};
    for (const n of hands) {
      await page.waitForFunction(n => window.__audit.hands >= n, n, { timeout: 300000, polling: 200 });
      await m.gc();
      const x = await m.get();
      out.heapMB[`after ${n} hands`] = +(x.JSHeapUsedSize / 1048576).toFixed(1);
      out.domNodesAfterHands = x.Nodes; out.listeners = x.JSEventListeners;
    }
    const v = Object.values(out.heapMB);
    out.heapGrowthMBPerHand = +((v[2] - v[1]) / (hands[2] - hands[1])).toFixed(3);
    if (out.heapGrowthMBPerHand > 0.5) finding('medium', `${view}: memory grows about ${out.heapGrowthMBPerHand} MB per hand`, { heapMB: out.heapMB });
    if (view === '3d' && out.idle5s.drawn3d > 5) finding('low', `3D draws ${out.idle5s.drawn3d} frames in 5 s while nothing moves`, {});
    await noErrors(page, log, `perf ${view}`);
    console.log(`   ${view}: ${JSON.stringify(out)}`);
    return out;
  });
}
def('perf2d', () => perf('2d'));
def('perf3d', () => perf('3d'));

// ---- 10: online, against the real game server on this machine ----
function devTable(port, humans) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['packages/server/scripts/dev-table.ts'], { cwd: ROOT, env: { ...process.env, PORT: String(port), HUMANS: String(humans), MIN_FAAN: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('game server did not start: ' + err.slice(0, 300))); }, 15000);
    child.stdout.on('data', d => { if (String(d).includes('is waiting on')) { clearTimeout(timer); resolve(child); } });
    child.stderr.on('data', d => { err += d; });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`game server exited (${code}): ${err.slice(0, 300)}`)); });
  });
}
// Round trip as the browser sees it: an action leaves on the WebSocket, the table's next message arrives.
function watchSocket(page) {
  const trips = { discard: [], claim: [], next: [] }, sizes = { sent: [], received: [] };
  page.on('websocket', ws => {
    let pendingAt = 0, kind = '';
    ws.on('framesent', f => {
      const s = String(f.payload); sizes.sent.push(s.length);
      const m = s.match(/"t":"(act|next)"/);
      if (m) { pendingAt = performance.now(); kind = m[1] === 'next' ? 'next' : /"type":"discard"/.test(s) ? 'discard' : 'claim'; }
    });
    ws.on('framereceived', f => { const s = String(f.payload); sizes.received.push(s.length); if (pendingAt && !/"t":"pong"/.test(s)) { trips[kind].push(performance.now() - pendingAt); pendingAt = 0; } });
  });
  const pct = (a, q) => (a.length ? +[...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))].toFixed(1) : null);
  const row = a => ({ n: a.length, p50ms: pct(a, 0.5), p95ms: pct(a, 0.95), maxMs: pct(a, 1) });
  return { trips, sizes, summary: () => ({ discard: row(trips.discard), claimAnswer: row(trips.claim), nextHand: row(trips.next), framesReceived: sizes.received.length, bytesReceived: sizes.received.reduce((a, b) => a + b, 0), biggestFrameBytes: Math.max(0, ...sizes.received), framesSent: sizes.sent.length, note: 'time from the action leaving the browser to the next message from the table; after a claim answer or Next hand the table may wait on bots or other players first' }) };
}
def('online', async () => {
  const out = {};
  let child;
  try { child = await devTable(WS_PORT, 1); } catch (e) { return { skipped: String(e.message) }; }
  try {
    await withPage({}, async (page, log) => {
      const sock = watchSocket(page);
      const url = `${srv.url}/play/?view=2d&room=DEVTBL&server=ws://127.0.0.1:${WS_PORT}/ws&token=dev:you:You&speed=0.2`;
      const t0 = Date.now();
      await page.goto(url);
      await page.waitForFunction(() => !!document.getElementById('discard') || document.querySelectorAll('#actions button').length > 0, null, { timeout: 90000 });
      out.joinToFirstPromptMs = Date.now() - t0;
      // Reload mid-hand: the server gives the same table back.
      await L.playHands(page, { hands: 99, stallMs: 60000, onTurn: async t => (t > 3 ? 'stop' : undefined) });
      const before = JSON.parse(await L.snapshot(page));
      const tr = Date.now();
      await page.reload();
      await L.toMyTurn(page, 60000);
      const after = JSON.parse(await L.snapshot(page));
      out.reloadMidHand = { resumeMs: Date.now() - tr, sameHand: JSON.stringify(before.hand) === JSON.stringify(after.hand), sameDiscards: JSON.stringify(before.discards) === JSON.stringify(after.discards), sameScores: JSON.stringify(before.scores) === JSON.stringify(after.scores) };
      assert(out.reloadMidHand.sameHand && out.reloadMidHand.sameDiscards, 'reloading an online hand did not bring the same table back');
      // A dropped connection: the page reconnects by itself.
      const dropped = await page.evaluate(() => { try { const ws = window.__mj.driver.ws; if (!ws) return false; window.__oldWs = ws; ws.close(); return true; } catch { return false; } });
      if (dropped) {
        const td = Date.now();
        const back = await page.waitForFunction(() => { const ws = window.__mj.driver.ws; return ws && ws !== window.__oldWs && ws.readyState === 1 && !!document.querySelector('#actions button'); }, null, { timeout: 30000, polling: 50 }).then(() => true, () => false);
        out.droppedConnection = { reconnected: back, backInMs: Date.now() - td };
        assert(back, 'the page did not reconnect within 30 s of a dropped connection');
        const again = JSON.parse(await L.snapshot(page));
        assert(JSON.stringify(again.hand) === JSON.stringify(after.hand), 'the hand changed across a reconnect');
      } else out.droppedConnection = { skipped: 'could not reach the socket to close it' };
      const r = await L.playHands(page, { hands: 2, stallMs: 90000, log: m => console.log('   ' + m) });
      assert(r.handsDone === 2, 'online hands did not finish');
      out.hand = { result: r.results[0]?.title, discards: r.discards, missed: r.missedClicks.length, fairDealShown: await page.locator('#resultBody details.fair summary').textContent().catch(() => null) };
      out.roundTrip = sock.summary();
      await noErrors(page, log, 'online');
    });
  } finally { child.kill(); }
  // Two people at one table, each in their own browser.
  let child2;
  try { child2 = await devTable(WS_PORT + 1, 2); } catch (e) { out.twoPlayers = { skipped: String(e.message) }; return out; }
  try {
    const a = await L.newPage(browser, {}), b = await L.newPage(browser, { viewport: { width: 844, height: 390 }, touch: true });
    try {
      const base = `${srv.url}/play/?view=2d&room=DEVTBL&server=ws://127.0.0.1:${WS_PORT + 1}/ws&speed=0.2`;
      await a.page.goto(`${base}&token=dev:you:You`);
      await b.page.goto(`${base}&token=dev:p2:Sam`);
      const stepLobby = async p => { for (const label of ['Start game', 'I am ready']) { const btn = p.locator(`dialog[open] button:text-is("${label}")`); if (await btn.count() && await btn.isVisible().catch(() => false)) await btn.click().catch(() => {}); } };
      const both = Promise.all([a, b].map(async (x, i) => {
        const end = Date.now() + 240000;
        // Walk through the lobby if there is one, then play one hand.
        while (Date.now() < end) { const s = await L.readState(x.page); if (s.turnPrompt || s.claimPrompt || (s.phase && s.phase !== 'idle')) break; await stepLobby(x.page); await L.sleep(400); }
        return L.playHands(x.page, { hands: 1, touch: i === 1, stallMs: 120000, seed: 20 + i });
      }));
      const [ra, rb] = await both;
      const [sa, sb] = [JSON.parse(await L.snapshot(a.page)), JSON.parse(await L.snapshot(b.page))];
      out.twoPlayers = { aResult: ra.results[0]?.title, bResult: rb.results[0]?.title, sameScores: JSON.stringify(sa.scores) === JSON.stringify(sb.scores), sameDiscards: JSON.stringify(sa.discards) === JSON.stringify(sb.discards), missed: ra.missedClicks.length + rb.missedClicks.length };
      assert(out.twoPlayers.sameScores && out.twoPlayers.sameDiscards, 'the two players ended the hand seeing different tables');
      const e = [...await L.errorsOf(a.page, a.log), ...await L.errorsOf(b.page, b.log)];
      assert(!e.length, 'two players: ' + e.slice(0, 3).join(' | '));
    } finally { await a.context.close(); await b.context.close(); }
  } finally { child2.kill(); }
  return out;
});

// ---- The retired flat table ----
def('old-table', () => withPage({}, async (page, log) => {
  const out = {};
  for (const p of ['/table/', '/table', '/table/sounds.html', '/table/?x=1']) {
    const res = await page.goto(srv.url + p);
    await page.waitForLoadState('load');
    const at = new URL(page.url()).pathname;
    out[p] = { status: res.status(), endsAt: at, title: await page.title() };
    assert(res.status() === 200, `${p} answered ${res.status()}`);
    assert(at === '/play/' || at.startsWith('/table'), `${p} ended at ${at}`);
    if (at === '/play/') await page.waitForFunction(() => window.__audit && !document.getElementById('loading'), null, { timeout: 30000 });
  }
  await noErrors(page, log, 'old-table');
  return out;
}));

// ---- Run ----
const names = Object.keys(scenarios).filter(n => !ONLY || ONLY.includes(n));
srv = await startServer({ port: PORT });
raw = await startServer({ port: PORT + 1, gzip: false });
browser = await L.launch();
let failed = 0;
// A partial run (--only) updates the full report in place, so report.json always holds the latest result of every scenario.
const FILE = path.join(OUT, 'report.json');
if (ONLY && fs.existsSync(FILE)) {
  try { const prev = JSON.parse(fs.readFileSync(FILE, 'utf8')); report.scenarios = prev.scenarios || {}; report.findings = (prev.findings || []).filter(f => !names.includes(f.scenario)); report.externalHosts = prev.externalHosts || []; } catch { /* start afresh */ }
}
for (const name of names) {
  const t0 = Date.now();
  current = name;
  console.log(`▶ ${name}`);
  try {
    const metrics = await scenarios[name]();
    report.scenarios[name] = { pass: true, seconds: Math.round((Date.now() - t0) / 1000), metrics };
    console.log(`  PASS ${name} (${Math.round((Date.now() - t0) / 1000)} s)`);
  } catch (e) {
    failed++;
    report.scenarios[name] = { pass: false, seconds: Math.round((Date.now() - t0) / 1000), error: String(e && e.message || e).slice(0, 1500) };
    console.log(`  FAIL ${name}: ${String(e && e.message || e).slice(0, 600)}`);
  }
  // Keep partial results on disk as the run goes.
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(FILE, JSON.stringify(report, null, 1));
}
await browser.close();
await srv.close(); await raw.close();
console.log(`\n${names.length - failed} passed, ${failed} failed, ${report.findings.length} finding(s) on file. Report: tests/e2e-table/results/`);
process.exit(failed ? 1 : 0);
