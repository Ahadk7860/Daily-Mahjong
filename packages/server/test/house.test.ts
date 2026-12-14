// House players: how many enter an event and when, who they are, how strong the bots play,
// and a house match played headless. Then a whole arena where house players fill the field.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BEGINNER, MASTER, MEDIUM } from '@daily-mahjong/engine';
import { HOUSE_NAMES, levelOfRating, pickSkill, strengthOfRating } from '../src/house.ts';
import { HOUSE_PLAYERS } from '../src/house-players.ts';
import { mulberry32 } from '@daily-mahjong/engine';
import { houseCount, houseRange, houseRoster, levelFor, playHouseMatch, tableLevel, tournamentCode } from '../src/index.ts';
import type { TournamentSpec } from '../src/index.ts';
import { Player, boot, until } from './helpers.ts';

const HOUR = 3600e3;

test('house count: 5-20 more than three days out, 10-30 in the last three days, never falling, fixed per event', () => {
  const start = Date.UTC(2027, 0, 10, 3);
  const finals = new Set<number>();
  for (let seed = 0; seed < 3000; seed += 7) {
    const early = houseCount(seed, start, start - 5 * 24 * HOUR);
    assert.ok(early >= 5 && early <= 20, `early ${early}`);
    assert.equal(houseCount(seed, start, start - 20 * 24 * HOUR), early);
    let prev = 0;
    for (let h = 72; h >= 0; h -= 1) {
      const c = houseCount(seed, start, start - h * HOUR);
      assert.ok(c >= 10 && c <= 30, `count ${c} at ${h} h`);
      assert.ok(c >= prev, 'never falls');
      prev = c;
    }
    const { final } = houseRange(seed);
    assert.equal(houseCount(seed, start, start + 60000), final);
    finals.add(final);
  }
  assert.ok(finals.size >= 15, 'different nights get different counts');
});

test('house roster: the same named players for the same event, a mix of levels, distinct names', () => {
  const a = houseRoster(42, 30), b = houseRoster(42, 30);
  assert.deepEqual(a, b);
  assert.equal(new Set(a.map(p => p.name)).size, 30);
  assert.deepEqual(houseRoster(42, 12), a.slice(0, 12), 'later entrants join the same list');
  const levels = new Set(houseRoster(7, 30).map(p => p.level));
  assert.ok(levels.size >= 2);
  for (const p of houseRoster(7, 30)) {
    const info = HOUSE_PLAYERS.find(h => h.name === p.name)!;
    assert.equal(p.rating, info.rating, 'each house player keeps their own rating in every event');
    assert.equal(p.level, levelOfRating(info.rating));
  }
});

test('house roster: 100 players, mostly Beginner, a few under 600, 2 in 5 with their own picture', () => {
  assert.equal(HOUSE_PLAYERS.length, 100);
  const by = (l: number) => HOUSE_PLAYERS.filter(p => levelOfRating(p.rating) === l).length;
  assert.ok(by(BEGINNER) > by(MEDIUM) && by(MEDIUM) > by(MASTER));
  assert.ok(HOUSE_PLAYERS.filter(p => p.rating < 600).length >= 2);
  assert.ok(HOUSE_PLAYERS.filter(p => p.picture).length >= 40);
  for (const p of HOUSE_PLAYERS) {
    assert.ok(p.activity >= 1 && p.activity <= 5);
    assert.ok(p.persona && p.line, `${p.name} has a voice`);
    assert.doesNotMatch(p.line, /\bbot\b/i, 'house players never call themselves bots');
  }
});

test('engine strength rises with rating and blends between levels', () => {
  assert.equal(strengthOfRating(380), 0);
  assert.equal(strengthOfRating(1050), 1);
  assert.equal(strengthOfRating(1900), 2);
  assert.ok(strengthOfRating(800) > 0 && strengthOfRating(800) < 1);
  const rand = mulberry32(5);
  let master = 0;
  for (let i = 0; i < 4000; i++) if (pickSkill(1.25, rand) === MASTER) master++;
  assert.ok(master > 850 && master < 1150, `about a quarter Master: ${master}`);
  assert.equal(pickSkill(2, rand), MASTER);
});

test('bot level follows experience; a shared table plays to the least experienced', () => {
  assert.equal(levelFor(0), BEGINNER);
  assert.equal(levelFor(39), BEGINNER);
  assert.equal(levelFor(40), MEDIUM);
  assert.equal(levelFor(400), MEDIUM);
  assert.equal(levelFor(401), MASTER);
  assert.equal(levelFor(5, 3), MASTER, 'a top-3 finish counts as experienced');
  assert.equal(tableLevel([MASTER, MEDIUM]), MEDIUM);
  assert.equal(tableLevel([undefined]), BEGINNER, 'unknown counts as new');
});

test('a house match is a real game: scores sum to zero and repeat for the same seed', () => {
  const a = playHouseMatch([0, 1, 2, 1], 4, 3, 99);
  assert.equal(a.scores.reduce((x, y) => x + y, 0), 0);
  assert.deepEqual(playHouseMatch([0, 1, 2, 1], 4, 3, 99), a);
  assert.ok(a.lost.every(n => n >= 0));
});

const spec = (id: string, format: TournamentSpec['format'], house: TournamentSpec['house']): TournamentSpec =>
  ({ id, name: 'Nightly 7', minPlayers: 4, maxPlayers: 64, format, house });

test('an arena with house players: they join the field, sit with the real player by name, play each other, and never place', async () => {
  const { server, backend, url } = await boot({ tournamentPollMs: 25, tournamentStartMs: 300 });
  const user = { id: 'cdcd0000-0000-4000-8000-000000000001', name: 'Ana', guest: false };
  const s = spec('cdcd1111-0000-4000-8000-00000000000a',
    { kind: 'arena', arenaMs: 4000, joinMs: 2500, matchHands: 1, botFillMs: 3000, houseFillMs: 200, restMs: 30, minMatches: 1, tickMs: 40, entrantPollMs: 100 },
    { seed: 1234, startAt: Date.now() });
  backend.tournaments.set(s.id, { spec: s, startAt: Date.now(), status: 'registration',
    entrants: [{ userId: user.id, entryId: 'e-ana', name: 'Ana', registeredAt: 0, level: BEGINNER }], results: [] });
  const code = tournamentCode(s.id);
  await until('the arena to start', () => server.tournaments.has(code));
  const tour = server.tournaments.get(code)!;
  const house = tour.players.filter(p => p.house);
  assert.equal(house.length, houseRange(1234).final, 'every house player is in from the start');
  const p = new Player(url, code, user).connect();
  // House players free to sit cut the wait well under the 3 s bot fill.
  const t0 = Date.now();
  await until('a table with house players', () => p.seat >= 0, 2500);
  assert.ok(Date.now() - t0 < 2500);
  const table = tour.tables[0];
  assert.ok(table.players.filter(id => id.startsWith('house:')).length === 3, 'three named house players take the seats');
  await until('house-only matches to start', () => tour.houseMatches.length > 0, 2000);
  await until('the arena to finish', () => tour.state === 'done', 60000);
  await server.flushOutbox();
  const saved = backend.tournaments.get(s.id)!;
  assert.deepEqual(saved.results.map(r => r.userId), [user.id], 'only the real player has a result');
  const rows = tour.standings();
  assert.ok(rows.length > 1, 'house players are in the standings');
  assert.ok(rows.filter(r => r.house).every(r => r.place === 0), 'house players never place');
  assert.equal(rows.find(r => r.id === user.id)!.place, 1);
  assert.ok(house.every(h => (h.matches ?? 0) >= 1), 'every house player played');
  // Rated: Ana's matches moved her rating from the 1,000 start, and everyone shows a rating.
  const saved2 = backend.ratings.get(`hk:${user.id}`);
  assert.ok(saved2 && saved2.rating !== 1000 && saved2.rd < 350, 'her rating was saved');
  assert.ok(rows.every(r => typeof r.rating === 'string' && /^\d{1,3}(,\d{3})*\??$/.test(r.rating)), 'every row shows a rating');
  assert.equal(rows.find(r => r.id === user.id)!.rating!.replace(',', ''), String(saved2.rating) + (saved2.rd >= 110 ? '?' : ''));
  assert.ok(tour.view({ id: user.id, name: 'Ana', guest: false }).myRating, 'she sees her own rating and change');
  await server.drain();
});

test('house names and ratings match the site copy, look like usernames, and docs/BOTS.md is current', async () => {
  const site = await import(new URL('../../../lib/tournaments/house-names.js', import.meta.url).href);
  assert.deepEqual(HOUSE_NAMES, site.HOUSE_NAMES);
  assert.deepEqual(HOUSE_PLAYERS.map(p => [p.name, p.rating]), [...site.HOUSE_RATINGS]);
  const { botsMarkdown } = await import(new URL('../../../scripts/bots-md.mjs', import.meta.url).href);
  const { readFileSync } = await import('node:fs');
  assert.equal(readFileSync(new URL('../../../docs/BOTS.md', import.meta.url), 'utf8'), botsMarkdown(), 'run npm run bots:doc');
  assert.equal(new Set(HOUSE_NAMES).size, HOUSE_NAMES.length);
  for (const n of HOUSE_NAMES) assert.match(n, /^[a-z0-9._]{4,16}$/);
});

test('back history: real matches a few a night, the same every time, figures that add up', async () => {
  const { backHistory } = await import('../src/house.ts');
  const t0 = Date.now();
  const a = await backHistory(7, Date.UTC(2026, 11, 14));
  const ms = Date.now() - t0;
  const b = await backHistory(7, Date.UTC(2026, 11, 14));
  assert.deepEqual(a, b, 'deterministic');
  assert.ok(a.length >= 7 * 4 * 4, `enough matches (${a.length} rows)`);
  assert.ok(ms < 20000, `quick enough (${ms} ms for a week)`);
  for (const r of a) {
    assert.ok(r.place >= 1 && r.place <= 4 && r.hands === 4 && r.opponents.length === 3);
    assert.ok(r.wins >= r.self_draws && r.total_faan >= r.best_faan);
    assert.ok(Date.parse(r.played_at!) < Date.UTC(2026, 11, 14));
  }
  const keys = new Set(a.map(r => `${r.name}:${r.match_key}`));
  assert.equal(keys.size, a.length, 'one row per player per match');
});

test('every house name is reserved in the database, so no real player can take one', async () => {
  const { readFileSync } = await import('node:fs');
  const sql = readFileSync(new URL('../../../supabase/migrations/20261214000300_house_profiles.sql', import.meta.url), 'utf8');
  for (const name of HOUSE_NAMES) assert.ok(sql.includes(`('${name.toLowerCase()}')`), `${name} reserved`);
});
