// The ad landing page (/go/) in a real browser, at phone sizes.
//
//   node tests/e2e/go.mjs [folder for screenshots]
//
// For every ad: the headline is the ad's own, the page is no wider than the screen, and the email
// box and its button are on the first screen of a short phone (the Facebook and Instagram in-app
// browsers lose about 150 px to their own bars). Then it signs up with an email address and checks
// that the emailed link will return to the welcome with the ad's tags.
import { loadPlaywright, stubExternal, watchPage, settle, kb } from './lib.mjs';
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

const ADS = { '': /Hong Kong and American Mahjong/, h1: /^Hong Kong Mahjong/, h2: /real mahjong rating/, h3: /beat your auntie/, a1: /^American Mahjong/, a2: /leaderboard/, a3: /Missing a fourth/, a4: /at your own pace/, a5: /Any night/ };
const SIZES = [{ name: 'short-phone', width: 360, height: 560 }, { name: 'phone', width: 390, height: 700 }, { name: 'big-phone', width: 430, height: 780 }];
const IN_APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/480.0.0;FBDV/iPhone15,2]';

for (const size of SIZES) {
  const context = await browser.newContext({ viewport: size, isMobile: true, hasTouch: true, deviceScaleFactor: shots ? 2 : 1, userAgent: IN_APP });
  await stubExternal(context, origin);
  for (const [ad, headline] of Object.entries(ADS)) {
    const page = await context.newPage();
    const problems = watchPage(page, origin);
    await settle(page, `${origin}/go/?${ad ? `ad=${ad}&` : ''}utm_source=meta&utm_medium=paid&utm_campaign=c1&utm_content=777`, { quiet: 400 });
    const label = `${size.name} ${ad || 'both'}`;
    const seen = await page.evaluate(() => {
      const box = (id) => document.getElementById(id).getBoundingClientRect();
      return { h: document.getElementById('headline').textContent, wide: document.documentElement.scrollWidth, email: box('email'), button: box('submit'), headline: box('headline'),
        google: getComputedStyle(document.getElementById('google')).display, font: getComputedStyle(document.getElementById('email')).fontSize };
    });
    check(headline.test(seen.h), `${label}: headline is "${seen.h}"`);
    check(seen.wide <= size.width, `${label}: page is ${seen.wide}px wide`);
    check(seen.button.bottom <= size.height, `${label}: the button ends at ${Math.round(seen.button.bottom)}px, below the first screen (${size.height}px)`);
    check(seen.headline.bottom <= seen.email.top, `${label}: the headline runs into the form`);
    check(seen.button.height >= 56 && seen.email.height >= 56, `${label}: the tap targets are too small`);
    check(parseFloat(seen.font) >= 16, `${label}: the email box would zoom on iPhone (${seen.font})`);
    check(seen.google === 'none', `${label}: Google button shown inside the in-app browser`);
    for (const list of Object.values(problems)) for (const p of list) failures.push(`${label}: ${p}`);
    if (shots && size.name === 'phone') await page.screenshot({ path: `${shots}/go-${ad || 'both'}.png` });
    if (shots && size.name === 'phone' && ad === 'a3') await page.screenshot({ path: `${shots}/go-a3-full.png`, fullPage: true });
    await page.close();
  }
  await context.close();
}

// Sign up with an email address, in an ordinary phone browser (Google is offered there).
{
  const context = await browser.newContext({ viewport: { width: 390, height: 700 }, isMobile: true, hasTouch: true, deviceScaleFactor: shots ? 2 : 1 });
  await stubExternal(context, origin);
  const page = await context.newPage();
  const problems = watchPage(page, origin);
  const asked = [];
  page.on('request', (r) => { if (/\/auth\/v1\/otp/.test(r.url())) asked.push({ url: r.url(), body: r.postDataJSON() }); });
  await page.addInitScript(() => { window.__events = []; const q = function () { window.__events.push([].slice.call(arguments)); }; Object.defineProperty(window, 'cmTrack', { get: () => q, set() {} }); });
  await settle(page, `${origin}/go/?ad=a2&utm_source=meta&utm_medium=paid&utm_campaign=c1&utm_content=777&fbclid=XYZ`, { quiet: 400 });
  check(await page.locator('#google').isVisible(), 'sign-up: Google button missing in an ordinary browser');
  await page.fill('#email', 'not-an-email');
  await page.click('#submit');
  check(/enter your email/i.test(await page.textContent('#msg')), 'sign-up: no message for a bad address');
  await page.fill('#email', 'player@example.com');
  await page.click('#submit');
  await page.waitForSelector('.sent', { timeout: 15000 }).catch(() => failures.push('sign-up: the "check your email" screen never came'));
  const text = await page.textContent('#card');
  check(/player@example\.com/.test(text) && /on your computer/.test(text), 'sign-up: the sent screen does not name the address and the computer');
  const back = asked[0] && new URL(new URL(asked[0].url).searchParams.get('redirect_to'));
  check(asked.length === 1 && asked[0].body.email === 'player@example.com' && asked[0].body.create_user === true, 'sign-up: the email link request is wrong');
  check(back && back.pathname === '/welcome/' && back.searchParams.get('next') === '/american/' && back.searchParams.get('utm_content') === '777'
    && back.searchParams.get('utm_source') === 'meta' && back.searchParams.get('fbclid') === '1', `sign-up: the link returns to ${back}`);
  const events = await page.evaluate(() => window.__events.map((e) => e[0]));
  check(events.includes('signup_started'), 'sign-up: signup_started was not recorded');
  for (const list of Object.values(problems)) for (const p of list) failures.push(`sign-up: ${p}`);
  if (shots) await page.screenshot({ path: `${shots}/go-sent.png` });

  // The button at the bottom appears once the form has scrolled away, and brings it back.
  await page.goto(`${origin}/go/?ad=h2`);
  await page.evaluate(() => window.scrollTo(0, 1400));
  await page.waitForTimeout(500);
  check(await page.evaluate(() => document.getElementById('stick').classList.contains('on')), 'sticky button did not appear after scrolling');
  if (shots) await page.screenshot({ path: `${shots}/go-scrolled.png` });
  await context.close();
}

// What a first visit costs, and the wider layout.
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await stubExternal(context, origin);
  const page = await context.newPage();
  let bytes = 0, early = 0, loaded = false;
  page.on('load', () => { loaded = true; });
  page.on('response', async (r) => { if (!r.url().startsWith(origin)) return; const n = (await r.body().catch(() => Buffer.alloc(0))).length; bytes += n; if (!loaded) early += n; });
  await settle(page, `${origin}/go/?ad=a4`, { quiet: 2500 });
  console.log(`first visit: ${kb(early)} KB before the page has loaded, ${kb(bytes)} KB in all once sign-in has arrived (uncompressed)`);
  check(early < 200 * 1024, `the page needs ${kb(early)} KB before it has loaded`);
  if (shots) await page.screenshot({ path: `${shots}/go-desktop.png` });
  await context.close();
}

await browser.close();
await server.close();
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('go: all checks passed');
