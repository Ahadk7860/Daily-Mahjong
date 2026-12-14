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
import { HOUSE_PLAYERS } from './house-players.ts';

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

// Names for house players, from the roster in house-players.ts. Picked per event from the seed, so the same
// event always shows the same people. lib/tournaments/house-names.js (the weekly leaderboard) keeps the same
// names and ratings; test/house.test.ts checks it.
export const HOUSE_NAMES = HOUSE_PLAYERS.map(p => p.name);
const RATING = new Map(HOUSE_PLAYERS.map(p => [p.name, p.rating]));

// Level by rating: under 1,050 Beginner, 1,050 to 1,499 Medium, 1,500 and up Master.
export function levelOfRating(rating: number): number {
  return rating >= 1500 ? MASTER : rating >= 1050 ? MEDIUM : BEGINNER;
}

// Engine strength on a finer scale than the three levels: 0 (Beginner) to 2 (Master), straight lines between
// 600, 1,050 and 1,500. A fractional strength plays each decision at one of the two levels either side,
// so a 1,300 player plays Master a little over half the time.
export function strengthOfRating(rating: number): number {
  if (rating <= 600) return 0;
  if (rating < 1050) return (rating - 600) / 450;
  if (rating < 1500) return 1 + (rating - 1050) / 450;
  return 2;
}
export function houseRating(name: string): number | undefined { return RATING.get(name); }

// Fills the empty names at a tournament table with house usernames not already there, fixed per table code.
export function fillerNames(code: string, names: (string | null)[]): string[] {
  let h = 2166136261;
  for (let i = 0; i < code.length; i++) { h ^= code.charCodeAt(i); h = Math.imul(h, 16777619); }
  const rand = mulberry32(h >>> 0);
  const taken = new Set(names.filter((n): n is string => !!n));
  const pool = HOUSE_NAMES.filter(n => !taken.has(n));
  return names.map(n => n ?? pool.splice(Math.floor(rand() * pool.length), 1)[0] ?? 'player');
}

export interface HousePlayer { id: string; name: string; level: number; rating: number; strength: number }

// The first `count` house players of an event, in the order they entered. Each plays at their own fixed rating.
export function houseRoster(seed: number, count: number): HousePlayer[] {
  const rand = mulberry32((Math.abs(Math.trunc(seed)) ^ 0x5bd1e995) >>> 0);
  const names = HOUSE_NAMES.slice();
  for (let i = names.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [names[i], names[j]] = [names[j], names[i]]; }
  return names.slice(0, Math.min(count, names.length)).map((name, i) => {
    const rating = RATING.get(name)!;
    return { id: `house:${i + 1}`, name, level: levelOfRating(rating), rating, strength: strengthOfRating(rating) };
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

export interface HouseMatch { scores: number[]; lost: number[]; bestFaan: number[]; wins: number[]; selfDraws: number[]; dealIns: number[]; totalFaan: number[] }

// A real match between four bots, played to the end at once. skills may be fractional (see strengthOfRating).
export function playHouseMatch(skills: number[], hands: number, minFaan: number, seed: number): HouseMatch {
  const g = new Game({ seed, minFaan });
  const rand = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const lost = [0, 0, 0, 0], bestFaan = [0, 0, 0, 0], wins = [0, 0, 0, 0], selfDraws = [0, 0, 0, 0], dealIns = [0, 0, 0, 0], totalFaan = [0, 0, 0, 0];
  g.startHand();
  for (let h = 0; h < hands; h++) {
    if (h) g.nextHand();
    const before = g.scores.slice();
    g.advance();
    for (let guard = 0; g.phase !== 'over' && guard < 3000; guard++) {
      for (const p of g.waitingOn()) { const a = botAction(g, p, pickSkill(skills[p], rand), rand); if (a) g.apply(p, a); }
      g.advance();
    }
    const r = g.result;
    for (let p = 0; p < 4; p++) { const d = g.scores[p] - before[p]; if (d < 0) lost[p] -= d; }
    if (r?.type === 'win' && r.winner !== undefined) {
      bestFaan[r.winner] = Math.max(bestFaan[r.winner], r.faan ?? 0);
      wins[r.winner]++; totalFaan[r.winner] += r.faan ?? 0;
      if (r.selfDraw) selfDraws[r.winner]++;
      else if (typeof r.from === 'number') dealIns[r.from]++;
    }
  }
  return { scores: g.scores.slice(), lost, bestFaan, wins, selfDraws, dealIns, totalFaan };
}

// A whole engine level for one decision: 1.3 is Master 30% of the time and Medium otherwise.
export function pickSkill(skill: number, rand: () => number): number {
  const lo = Math.floor(skill);
  return skill === lo ? lo : lo + (rand() < skill - lo ? 1 : 0);
}

// The rating a house player shows ("1,795"); null for a name that is not a house player.
export function houseRatingLabel(name: string): string | null {
  const r = RATING.get(name);
  return r === undefined ? null : r.toLocaleString('en-US');
}

// ---- Recording house players' matches (their profiles show real figures; see save_house_results) ----

export interface HouseResult {
  name: string; match_key: string; kind: 'quick' | 'tournament'; played_at?: string; place: number; points: number; hands: number;
  wins: number; self_draws: number; deal_ins: number; best_faan: number; total_faan: number; opponents: string[];
}

// What happened at each seat over a match, hand by hand.
export interface SeatTally { hands: number; wins: number[]; selfDraws: number[]; dealIns: number[]; bestFaan: number[]; totalFaan: number[] }
export const newTally = (): SeatTally => ({ hands: 0, wins: [0, 0, 0, 0], selfDraws: [0, 0, 0, 0], dealIns: [0, 0, 0, 0], bestFaan: [0, 0, 0, 0], totalFaan: [0, 0, 0, 0] });
export function tallyHand(t: SeatTally, r: { type: string; winner?: number; from?: number | null; selfDraw?: boolean; faan?: number } | null | undefined): void {
  t.hands++;
  if (r?.type !== 'win' || r.winner === undefined) return;
  t.wins[r.winner]++; t.totalFaan[r.winner] += r.faan ?? 0; t.bestFaan[r.winner] = Math.max(t.bestFaan[r.winner], r.faan ?? 0);
  if (r.selfDraw) t.selfDraws[r.winner]++;
  else if (typeof r.from === 'number') t.dealIns[r.from]++;
}

// One row per house player at a table. names: everyone's name by seat; points: final points by seat.
export function houseResults(names: string[], points: number[], t: SeatTally, kind: HouseResult['kind'], key: string, at?: number): HouseResult[] {
  const rows: HouseResult[] = [];
  names.forEach((name, seat) => {
    if (!RATING.has(name)) return;
    rows.push({
      name, match_key: key, kind, ...(at ? { played_at: new Date(at).toISOString() } : {}),
      place: 1 + points.filter(p => p > points[seat]).length, points: points[seat], hands: t.hands,
      wins: t.wins[seat], self_draws: t.selfDraws[seat], deal_ins: t.dealIns[seat], best_faan: t.bestFaan[seat], total_faan: t.totalFaan[seat],
      opponents: names.filter((_, i) => i !== seat),
    });
  });
  return rows;
}
const tallyOf = (m: HouseMatch, hands: number): SeatTally => ({ hands, wins: m.wins, selfDraws: m.selfDraws, dealIns: m.dealIns, bestFaan: m.bestFaan, totalFaan: m.totalFaan });
export const houseMatchResults = (names: string[], m: HouseMatch, hands: number, kind: HouseResult['kind'], key: string, at: number) =>
  houseResults(names, m.scores, tallyOf(m, hands), kind, key, at);

// The weeks before house players had profiles: real headless matches between them, a few a night, so a
// profile opens with a history. Each night every house player plays with a chance that follows how active
// they are; those playing are seated in fours by rating. Deterministic for a seed. About 12 ms a match:
// pause() runs after each one, so a live server can let its tables move in between.
export async function backHistory(nights: number, endAt: number, seed = 20261214, pause: () => Promise<void> = async () => {}): Promise<HouseResult[]> {
  const rand = mulberry32(seed);
  const rows: HouseResult[] = [];
  for (let n = nights; n >= 1; n--) {
    const night = endAt - n * 86400000;
    const playing = HOUSE_PLAYERS.filter(p => rand() < 0.15 + p.activity * 0.1).sort((a, b) => a.rating - b.rating);
    for (let i = 0; i + 4 <= playing.length; i += 4) {
      const four = playing.slice(i, i + 4);
      const matchSeed = Math.floor(rand() * 2 ** 31);
      const m = playHouseMatch(four.map(p => strengthOfRating(p.rating)), 4, 3, matchSeed);
      const at = night + Math.floor(rand() * 3 * 3600000);
      rows.push(...houseMatchResults(four.map(p => p.name), m, 4, 'tournament', `history:${n}:${i / 4}`, at));
      await pause();
    }
  }
  return rows;
}
