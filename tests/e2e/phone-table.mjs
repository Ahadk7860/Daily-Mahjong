// The phone table, played by real taps: Hong Kong and American, upright at 360, 390 and 430px wide
// (with the short screen a phone browser leaves once its bars are showing), and sideways at 844 and 667.
// Checks per size: the phone layout is on, nothing scrolls sideways, the whole page fits the screen,
// every hand tile is at least 40px wide and on screen, a first tap lifts a tile and fills the tray,
// a second tap puts it back, and only the Discard button throws it. Then a hand is played to its end.
//   node tests/e2e/phone-table.mjs            (about 3 minutes)
import { loadPlaywright } from './lib.mjs';
import { startServer } from './server.mjs';

const { chromium } = loadPlaywright();
const SIZES = [[360, 640], [390, 664], [430, 740], [390, 844]];
const GAMES = [['Hong Kong', '/play/'], ['American', '/american/play/']];
const fails = [];
const check = (ok, what) => { if (!ok) { fails.push(what); console.log('  FAIL', what); } };

const srv = await startServer({ port: 0 });
const browser = await chromium.launch();
async function open(w, h, path) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true });
  await ctx.route(u => !u.href.startsWith(srv.origin), r => r.abort());
  await ctx.addInitScript(() => { try { localStorage.setItem('cm:guide-seen', '1'); localStorage.setItem('cm:am-guide-seen', '1'); } catch { /* ignore */ } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.origin + path);
  return { ctx, page, errors };
}
const labels = page => page.locator('#actions button').allTextContents();
const fits = page => page.evaluate(() => {
  const tiles = [...document.querySelectorAll('#rack button')].map(b => b.getBoundingClientRect());
  return {
    phone: document.documentElement.classList.contains('phone'),
    sideways: document.documentElement.scrollWidth > innerWidth + 1,
    tall: document.body.scrollHeight > innerHeight + 1,
    narrowest: Math.min(...tiles.map(r => r.width)),
    off: tiles.filter(r => r.left < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.top < 0).length,
    action: (() => { const b = document.querySelector('#actions button.primary'); return b ? b.getBoundingClientRect().height : 0; })(),
  };
});

for (const [game, path] of GAMES) {
  for (const [w, h] of SIZES) {
    const tag = `${game} ${w}x${h}`;
    console.log(tag);
    const { ctx, page, errors } = await open(w, h, `${path}?seed=7&speed=0.05`);
    let checked = false, over = false, sawCharleston = false;
    for (let i = 0; i < 1500 && !over; i++) {
      await page.waitForTimeout(60);
      if (await page.locator('#result[open]').count()) { over = true; break; }
      const l = await labels(page);
      if (!l.length) continue;
      const has = t => l.some(x => x.startsWith(t));
      if (l.some(x => /^Pass \d|blind|^Offer/.test(x))) {
        const tiles = page.locator('#rack button:not(.dim)');
        for (let k = 0; k < 3; k++) await tiles.nth(k * 2).tap();
        if (!sawCharleston) {
          sawCharleston = true;
          check(await page.locator('#tray .t').count() === 3, `${tag}: the tray shows the three tiles to pass`);
          const f = await fits(page);
          check(f.phone && !f.sideways && !f.tall && f.off === 0, `${tag}: the Charleston fits the screen ${JSON.stringify(f)}`);
        }
        await page.locator('#actions button.primary').tap();
      } else if (has('Stop here')) await page.locator('#actions button', { hasText: 'Stop here' }).tap();
      else if (has('Win') || has('Mahjong')) await page.locator('#actions button.primary').first().tap();
      else if (has('Pass')) await page.locator('#actions button', { hasText: 'Pass' }).last().tap();
      else if (l.some(x => x.includes('Discard'))) {
        const n = await page.locator('#rack button').count();
        const tile = page.locator('#rack button').nth(Math.floor(n / 2));
        const discard = page.locator('#actions button', { hasText: 'Discard' });
        if (!checked) {
          checked = true;
          const f = await fits(page);
          check(f.phone, `${tag}: the phone layout is on`);
          check(!f.sideways && !f.tall, `${tag}: the table fits the screen without scrolling ${JSON.stringify(f)}`);
          check(f.narrowest >= 40, `${tag}: hand tiles are at least 40px wide (${Math.round(f.narrowest)})`);
          check(f.off === 0, `${tag}: every hand tile is on screen`);
          check(f.action >= 48, `${tag}: the action button is at least 48px tall (${f.action})`);
          check(await discard.isDisabled(), `${tag}: Discard waits for a tile`);
          await tile.tap();
          check(await page.locator('#tray > :not(.slot)').count() === 1, `${tag}: the picked tile shows in the tray`);
          await tile.tap();
          check(await page.locator('#rack button').count() === n && await discard.isDisabled(), `${tag}: a second tap puts the tile back`);
          await page.locator('#pmenuBtn').tap();
          check(await page.locator('#pmenu .sheet button').count() >= 3, `${tag}: the menu opens`);
          await page.locator('#pmenu .close').tap();
        }
        await tile.tap();
        if (await discard.isEnabled()) await discard.tap();
      }
    }
    check(checked, `${tag}: reached a turn`);
    check(over, `${tag}: the hand was played to its end`);
    if (over) {
      const box = await page.locator('#result').boundingBox();
      check(box && box.width <= w + 1 && box.y >= 0, `${tag}: the result sheet fits`);
    }
    check(!errors.length, `${tag}: page errors ${errors.join(' | ')}`);
    await ctx.close();
  }
  // Sideways: the same flat phone table, the hand in one row along the bottom.
  for (const [w, h] of [[844, 390], [667, 375]]) {
    const { ctx, page, errors } = await open(w, h, `${path}?seed=7&speed=0.05&charleston=0`);
    await page.waitForFunction(() => [...document.querySelectorAll('#actions button')].some(b => b.textContent.includes('Discard')), null, { timeout: 60000 });
    const f = await fits(page);
    const land = await page.evaluate(() => document.documentElement.classList.contains('land'));
    const rows = await page.evaluate(() => new Set([...document.querySelectorAll('#rack button')].map(b => Math.round(b.getBoundingClientRect().top))).size);
    check(f.phone && land, `${game} sideways ${w}x${h}: the phone layout is on, sideways`);
    check(!f.sideways && !f.tall && f.off === 0, `${game} sideways ${w}x${h}: fits the screen ${JSON.stringify(f)}`);
    check(f.narrowest >= 40, `${game} sideways ${w}x${h}: hand tiles at least 40px (${Math.round(f.narrowest)})`);
    check(rows === 1, `${game} sideways ${w}x${h}: the hand is one row (${rows})`);
    check(f.action >= 44, `${game} sideways ${w}x${h}: the action button is big enough (${f.action})`);
    check(!errors.length, `${game} sideways: page errors ${errors.join(' | ')}`);
    await ctx.close();
  }
  // Panels: hide the discards and the players' sets, open the discards full screen; the choice is kept.
  {
    const { ctx, page, errors } = await open(390, 664, `${path}?seed=7&speed=0.05&charleston=0`);
    await page.evaluate(() => { window.__ev = []; window.cmTrack = (n, p) => window.__ev.push([n, p]); });
    await page.waitForFunction(() => [...document.querySelectorAll('#actions button')].some(b => b.textContent.includes('Discard')), null, { timeout: 60000 });
    await page.locator('#floorNote .pnl').tap();
    check(await page.evaluate(() => document.documentElement.classList.contains('hide-discards')), `${game} panels: the discards hide`);
    const sets = page.locator('#ptools button', { hasText: /sets/i });
    await sets.tap();
    check(await page.evaluate(() => document.documentElement.classList.contains('hide-players')), `${game} panels: the players' sets hide`);
    await page.locator('#floorNote .pbig').tap();
    check(await page.locator('#pfull:not([hidden])').count() === 1, `${game} panels: the discards open full screen`);
    await page.locator('#pfull header button').tap();
    const ev = await page.evaluate(() => window.__ev.filter(e => e[0] === 'table_panel').map(e => `${e[1].panel}:${e[1].open}`));
    check(ev.join() === 'discards:false,players:false,discards_full:true,discards_full:false', `${game} panels: each tap is recorded (${ev})`);
    await page.reload();
    await page.waitForSelector('#rack button');
    check(await page.evaluate(() => document.documentElement.classList.contains('hide-discards')), `${game} panels: the choice is kept after a reload`);
    await page.evaluate(() => localStorage.removeItem('cm:phone-panels'));
    // Leaving the page mid-hand records where the player left.
    await page.evaluate(() => { window.__ev = []; window.cmTrack = (n, p) => window.__ev.push([n, p]); });
    await page.waitForFunction(() => [...document.querySelectorAll('#actions button')].some(b => b.textContent.includes('Discard')), null, { timeout: 60000 });
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide')));
    const exit = await page.evaluate(() => window.__ev.find(e => e[0] === 'table_exit')?.[1]);
    check(exit && exit.stage === 'before_first_discard' && exit.layout === 'phone_upright', `${game} drop-off: leaving is recorded ${JSON.stringify(exit)}`);
    check(!errors.length, `${game} panels: page errors ${errors.join(' | ')}`);
    await ctx.close();
  }
}
await browser.close();
await srv.close();
console.log(fails.length ? `\n${fails.length} failed` : '\nAll phone table checks passed');
process.exit(fails.length ? 1 : 0);
