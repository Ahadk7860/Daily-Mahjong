// House players: Cloud Mahjong's own bots that enter official events so a field is never empty.
//
// How many have entered depends only on the event's saved seed and the time, so the database
// (app.house_count, for the tournaments page) and the game server (for the arena) always agree:
//   more than 72 hours before the start   E, between 5 and 20
//   the last 72 hours                     at least 10, climbing from max(E, 10) to F
//   from the start                        F, between 10 and 30 (and never below E)
// House players play real games. When no real player is free to sit with them they play each
// other here, headless, with the same engine; the result is released after a normal match length.
import { BEGINNER, MASTER, MEDIUM, Game, botAction, mulberry32 } from '@daily-mahjong/engine';

const HOUR = 3600e3;
export const RAMP_HOURS = 72;

export function houseRange(seed: number): { early: number; final: number } {
  const s = Math.abs(Math.trunc(seed)) || 0;
  const early = 5 + (s % 16);
  const final = Math.max(10 + (Math.floor(s / 16) % 21), early);
  return { early, final };
}

// House players entered by `at` for an event starting at `startAt` (both ms since the epoch).
export function houseCount(seed: number, startAt: number, at: number): number {
  const { early, final } = houseRange(seed);
  const hours = (startAt - at) / HOUR;
  if (hours > RAMP_HOURS) return early;
  if (hours <= 0) return final;
  const from = Math.max(early, 10);
  return from + Math.floor((final - from) * Math.pow(1 - hours / RAMP_HOURS, 1.5));
}

// Names for house players. Picked per event from the seed, so the same event always shows the same people.
// Keep identical to lib/tournaments/house-names.js (the weekly leaderboard); test/house.test.ts checks it.
export const HOUSE_NAMES = [
  'jadetiger88', 'meimei_hk', 'kowloonkit', 'luckybamboo', 'dimsumdev', 'ahlam.wins', 'redpeony_rosa', 'tomas_tiles',
  'priyapung', 'hana.kong', 'felix_east', 'joyofjade', 'marcus8faan', 'sukisuki', 'ines_draws', 'northwindho',
  'lilypad_lily', 'oscar.ow', 'yanyan_tsui', 'noraplays', 'kitmongkok', 'beabamboo', 'theo_tenpai', 'ming_mingle',
  'adalovestiles', 'raj_rolls', 'coco_chow', 'leo.lucky', 'faiflowers', 'junebug_mj', 'samiseven', 'iris.wan',
  'baobun_bao', 'eli_endgame', 'piapung', 'chunwind', 'gus_gotit', 'wren.writes', 'kai_kong', 'vera_v8',
  'hugohands', 'tali_tsumo', 'jadesleeve', 'otto_ottawa', 'linlin.hk', 'mara_mahj', 'rennoodles', 'solsticesol',
  'ivy_ivory', 'bo_bobo', 'dani_draws', 'fern.fan', 'yukiyuki', 'cass_cascade', 'ho_harbour', 'noa.noa',
  'rubyredtile', 'zed_zen', 'laukaming', 'gwen.green',
];

// Fills the empty names at a tournament table with house usernames not already there, fixed per table code.
export function fillerNames(code: string, names: (string | null)[]): string[] {
  let h = 2166136261;
  for (let i = 0; i < code.length; i++) { h ^= code.charCodeAt(i); h = Math.imul(h, 16777619); }
  const rand = mulberry32(h >>> 0);
  const taken = new Set(names.filter((n): n is string => !!n));
  const pool = HOUSE_NAMES.filter(n => !taken.has(n));
  return names.map(n => n ?? pool.splice(Math.floor(rand() * pool.length), 1)[0] ?? 'player');
}

export interface HousePlayer { id: string; name: string; level: number }

// The first `count` house players of an event, in the order they entered. Levels: 30% Beginner, 45% Medium, 25% Master.
export function houseRoster(seed: number, count: number): HousePlayer[] {
  const rand = mulberry32((Math.abs(Math.trunc(seed)) ^ 0x5bd1e995) >>> 0);
  const names = HOUSE_NAMES.slice();
  for (let i = names.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [names[i], names[j]] = [names[j], names[i]]; }
  return names.slice(0, Math.min(count, names.length)).map((name, i) => {
    const r = rand();
    return { id: `house:${i + 1}`, name, level: r < 0.3 ? BEGINNER : r < 0.75 ? MEDIUM : MASTER };
  });
}

// Bot strength for a player's experience: finished hands, and whether they have ever finished top 3 in an event.
export const NEW_HANDS = 40, REGULAR_HANDS = 400;
export function levelFor(hands: number, bestPlace: number | null = null): number {
  if (hands > REGULAR_HANDS || (bestPlace !== null && bestPlace <= 3)) return MASTER;
  if (hands >= NEW_HANDS) return MEDIUM;
  return BEGINNER;
}

// At a table with real players the bots play at the level of the least experienced one.
export function tableLevel(levels: (number | undefined)[]): number {
  const known = levels.filter((l): l is number => typeof l === 'number');
  return known.length ? Math.min(...known) : BEGINNER;
}

export interface HouseMatch { scores: number[]; lost: number[]; bestFaan: number[] }

// A real match between four bots, played to the end at once.
export function playHouseMatch(skills: number[], hands: number, minFaan: number, seed: number): HouseMatch {
  const g = new Game({ seed, minFaan });
  const rand = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const lost = [0, 0, 0, 0], bestFaan = [0, 0, 0, 0];
  g.startHand();
  for (let h = 0; h < hands; h++) {
    if (h) g.nextHand();
    const before = g.scores.slice();
    g.advance();
    for (let guard = 0; g.phase !== 'over' && guard < 3000; guard++) {
      for (const p of g.waitingOn()) { const a = botAction(g, p, skills[p], rand); if (a) g.apply(p, a); }
      g.advance();
    }
    const r = g.result;
    for (let p = 0; p < 4; p++) { const d = g.scores[p] - before[p]; if (d < 0) lost[p] -= d; }
    if (r?.type === 'win' && r.winner !== undefined) bestFaan[r.winner] = Math.max(bestFaan[r.winner], r.faan ?? 0);
  }
  return { scores: g.scores.slice(), lost, bestFaan };
}
