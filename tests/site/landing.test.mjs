// The front page says one thing and has one button; the old ad page forwards to it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');

test('the first screen: a headline, short points, and Get Started to the sign-up page', () => {
  const html = read('index.html');
  const hero = html.slice(html.indexOf('<section class="hero '), html.indexOf('</section>', html.indexOf('<section class="hero ')));
  assert.match(hero, /<h2 class="hero-headline">Play Real Mahjong Online for Free<\/h2>/);
  assert.match(hero, /<ul class="hero-sub hero-points">(<li>[^<]{5,32}<\/li>){2,3}<\/ul>/);
  assert.match(hero, /wall-long-/);
  assert.doesNotMatch(hero, /storefront-people/);
  const buttons = [...hero.matchAll(/<a class="button[^>]*href="([^"]+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(buttons, [['/join/', 'Get Started']]);
  assert.doesNotMatch(html, /status-line|hero-proof|hero-players|2K players/);
  assert.doesNotMatch(hero, /Nightly 7|prize|cash|money/i);
});

test('old ad links (/go/) forward to the front page on both hosts', () => {
  const vercel = JSON.parse(read('vercel.json')).redirects.filter((r) => r.source.startsWith('/go'));
  assert.deepEqual(vercel.map((r) => [r.source, r.destination, r.permanent]), [['/go', '/', false], ['/go/', '/', false]]);
  assert.match(read('_redirects'), /^\/go\/  \/  302$/m);
});

test('the sign-up page offers email only inside the Facebook and Instagram apps, and never sends people off the site', () => {
  const js = read('join/join.js');
  assert.match(js, /FBAN\|FBAV\|FB_IAB\|Instagram/);
  assert.match(js, /IN_APP \? null : google/);
  assert.match(js, /export function safeNext/);
});
