// The front page and the sign-up page (/join/) in a real browser.
//
//   node tests/e2e/join.mjs [folder for screenshots]
//
// Front page: the headline, the one line and Get Started are on the first screen of a phone and a
// laptop, phones have Sign up and Log in in the header, and Get Started opens /join/. Sign-up
// page: inside the Facebook app only email is offered; an address leads to the six code boxes.
import { loadPlaywright, stubExternal, watchPage, settle } from './lib.mjs';
import { startServer } from './server.mjs';
import { mkdirSync } from 'node:fs';

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const { chromium } = loadPlaywright();
const server = await startServer();
const origin = server.origin;
const browser = await chromium.launch();
const failures = [];
const check = (ok, what) => { if (!ok) failures.push(what); };
const shot = (page, name) => (shots ? page.screenshot({ path: `${shots}/${name}.png` }) : null);
const IN_APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/480.0.0;FBDV/iPhone15,2]';
const SIZES = [
  { name: 'short-phone', viewport: { width: 360, height: 640 }, phone: true },
  { name: 'phone', viewport: { width: 390, height: 760 }, phone: true },
  { name: 'laptop', viewport: { width: 1440, height: 800 }, phone: false },
];

for (const size of SIZES) {
  const context = await browser.newContext({ viewport: size.viewport, isMobile: size.phone, hasTouch: size.phone, deviceScaleFactor: shots ? 2 : 1, ...(size.phone ? { userAgent: IN_APP } : {}) });
  await stubExternal(context, origin);
  const page = await context.newPage();
  const problems = watchPage(page, origin);
  await settle(page, `${origin}/?ad=a4&utm_source=meta&utm_medium=paid&utm_campaign=c1&utm_content=777`, { quiet: 500 });
  const seen = await page.evaluate(() => {
    const box = (sel) => { const n = document.querySelector(sel); if (!n) return null; const r = n.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, shown: r.width > 0 && getComputedStyle(n).display !== 'none' }; };
    return { wide: document.documentElement.scrollWidth, headline: box('.hero-headline'), sub: box('.hero-sub'), button: box('.hero-actions .button'),
      auth: [...document.querySelectorAll('.header-auth .button')].map((b) => { const r = b.getBoundingClientRect(); return { text: b.textContent, right: r.right, top: r.top, shown: r.width > 0 }; }),
      status: box('.status-line')?.shown ?? false, tonight: !!document.querySelector('.rail-tonight'), buttons: document.querySelectorAll('.hero-actions .button').length };
  });
  const h = size.viewport.height;
  check(seen.wide <= size.viewport.width, `${size.name}: page is ${seen.wide}px wide`);
  check(seen.headline?.shown && seen.headline.top >= 0, `${size.name}: headline missing`);
  check(seen.buttons === 1 && seen.button.bottom <= h, `${size.name}: Get Started ends at ${Math.round(seen.button?.bottom)} of ${h}`);
  check(!seen.status && !seen.tonight, `${size.name}: a Nightly 7 banner is still shown`);
  if (size.phone) check(seen.auth.length === 2 && seen.auth.every((b) => b.shown && b.top < 70 && b.right <= size.viewport.width), `${size.name}: header Sign up / Log in: ${JSON.stringify(seen.auth)}`);
  await shot(page, `home-${size.name}`);
  if (size.phone) {
    await page.click('.site-header .menu-toggle');
    await page.waitForTimeout(450);
    const menu = await page.evaluate(() => { const r = document.querySelector('.site-menu-panel').getBoundingClientRect(); return { width: r.width, event: !!document.querySelector('.site-menu-event'), foot: [...document.querySelectorAll('.site-menu-foot .button')].map((b) => b.textContent) }; });
    check(menu.width <= size.viewport.width * 0.75 && !menu.event && menu.foot.join() === 'Sign up,Log in', `${size.name}: menu ${JSON.stringify(menu)}`);
    await shot(page, `menu-${size.name}`);
    await page.click('.site-menu .menu-close');
    await page.waitForTimeout(400);
  }
  await Promise.all([page.waitForURL(/\/join\//), page.click('.hero-actions .button')]);
  await page.waitForSelector('.join-title');
  await page.waitForTimeout(400);
  const join = await page.evaluate(() => ({ title: document.querySelector('.join-title').textContent, text: document.querySelector('#join').textContent, email: !!document.querySelector('#join input[type=email]') }));
  check(/Create your Cloud Mahjong account/.test(join.title), `${size.name}: sign-up title is "${join.title}"`);
  if (size.phone) check(join.email && !/Google|Apple/.test(join.text), `${size.name}: in-app sign-up should be email only: ${join.text.slice(0, 120)}`);
  else check(/Continue with Google/.test(join.text), `${size.name}: Google missing on desktop`);
  await shot(page, `join-${size.name}`);
  if (!join.email) await page.click('text=Continue with Email');
  await page.fill('#join input[type=email]', 'player@example.com');
  await page.click('#join button[type=submit]');
  await page.waitForSelector('.join-digit', { timeout: 8000 }).catch(() => {});
  const code = await page.evaluate(() => ({ boxes: document.querySelectorAll('.join-digit').length, text: document.querySelector('#join').textContent, wide: document.documentElement.scrollWidth }));
  check(code.boxes === 6 && /player@example\.com/.test(code.text), `${size.name}: code screen: ${code.text.slice(0, 160)}`);
  check(code.wide <= size.viewport.width, `${size.name}: code screen is ${code.wide}px wide`);
  await shot(page, `code-${size.name}`);
  // Leaving a page that animates its page changes for one that does not is reported by Chrome; harmless.
  const errors = problems.pageErrors.filter((e) => !/ViewTransition|Transition was aborted/.test(e));
  check(errors.length === 0, `${size.name}: page errors ${JSON.stringify(errors)}`);
  await context.close();
}

await browser.close();
await server.close();
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('join: front page and sign-up page checks passed');
