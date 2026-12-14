// Advice for one seat of an American table, from only what that seat can see: its own tiles and
// exposures, the discards, and everyone's exposures. The same reading drives the table's hints and
// the coach's review, and it is the reading the Master-level house player uses (bot.ts), with the
// small random nudges taken out so the same position always gets the same answer.
//
// Everything is counted by face (0-33 suit, wind and dragon tiles, FLOWER, JOKER): the card does
// not care which copy of a tile you hold.
import { FLOWER, JOKER } from './tiles.ts';
import { CARD, tilesAway, variants } from './card.ts';
import type { CardHand, Exposure } from './card.ts';
import { keepValues, targets } from './bot.ts';
import type { Target } from './bot.ts';

export const ADVICE_SKILL = 2;                    // read the table as a Master does

/** What one seat can see. */
export interface Sight {
  counts: number[];                               // concealed tiles by face (36 long, jokers under JOKER)
  exposures: Exposure[];                          // this seat's own exposed groups
  seen: number[];                                 // every tile this seat can see, by face: own hand, all discards, all exposures
  others: Exposure[][];                           // the other three seats' exposures
}

const copies = (face: number): number => (face === FLOWER || face === JOKER ? 8 : 4);

export interface HandRead { hand: CardHand; away: number }

/** The hands on the card these tiles are nearest to, nearest first then dearest. */
export function nearestHands(counts: number[], exposures: Exposure[], limit = 3): HandRead[] {
  const best = new Map<number, number>();
  for (const v of variants()) {
    const away = tilesAway(v, counts, exposures);
    if (away !== Infinity && (!best.has(v.hand) || away < best.get(v.hand)!)) best.set(v.hand, away);
  }
  return [...best.entries()].sort((a, b) => a[1] - b[1] || CARD[b[0]].value - CARD[a[0]].value).slice(0, limit)
    .map(([i, away]) => ({ hand: CARD[i], away }));
}

/** Faces the players with two or more exposures still need: the tiles most likely to give a hand away. */
export function hotFacesOf(others: Exposure[][]): Set<number> {
  const hot = new Set<number>();
  const empty = new Array<number>(36).fill(0);
  for (const ex of others) {
    if (ex.length < 2) continue;
    for (const v of variants()) {
      if (tilesAway(v, empty, ex) === Infinity) continue;
      const need = v.need.slice();
      for (const e of ex) need[e.face] -= e.n;
      need.forEach((n, f) => { if (n > 0) hot.add(f); });
    }
  }
  return hot;
}

interface Reading { ts: Target[]; value: number[]; away: number; hand: CardHand | null }

function read(counts: number[], exposures: Exposure[], seen: number[] | null): Reading {
  const ts = targets(counts, exposures, seen, ADVICE_SKILL);
  return { ts, value: keepValues(counts, ts), away: ts.length ? ts[0].away : 99, hand: ts.length ? CARD[ts[0].v.hand] : null };
}

/** One tile the player could throw, and how the hand stands after it. */
export interface DiscardRead {
  face: number;
  keep: number;                  // how much the near hands want this tile (0 = nothing wants it)
  away: number;                  // tiles from Mahjong after throwing it
  hand: string | null;           // the nearest hand then (card id)
  hot: boolean;                  // a player showing two or more groups may need it
  left: number;                  // copies not yet seen, the thrown one aside
  score: number;                 // lower = better to throw
}

/**
 * Every different tile in the hand, best to throw first. The hand holds 14 tiles counting exposures.
 * A joker is listed last unless no near hand can use one.
 */
export function readDiscards(s: Sight): DiscardRead[] {
  const now = read(s.counts, s.exposures, s.seen);
  const hot = now.away > 2 ? hotFacesOf(s.others) : new Set<number>();
  const out: DiscardRead[] = [];
  for (let f = 0; f < 36; f++) {
    if (!s.counts[f]) continue;
    const after = s.counts.slice();
    after[f]--;
    const then = read(after, s.exposures, s.seen);
    const isHot = hot.has(f) && f !== JOKER;
    const left = Math.max(0, copies(f) - s.seen[f]);
    out.push({ face: f, keep: now.value[f], away: then.away, hand: then.hand?.id ?? null, hot: isHot, left,
      score: now.value[f] + (isHot ? 0.35 : 0) + (f < 35 ? 0.002 * left : 0) });
  }
  return out.sort((a, b) => a.score - b.score || a.face - b.face);
}

/** How far short of the best throw this one falls: tiles lost, and how much more the near hands wanted it (0-1). */
export function discardLoss(options: DiscardRead[], face: number): { tiles: number; rel: number } {
  const best = options[0], mine = options.find(o => o.face === face) ?? best;
  const top = Math.max(...options.filter(o => o.face !== JOKER).map(o => o.score), 1e-9);
  return { tiles: Math.max(0, mine.away - best.away), rel: Math.max(0, Math.min(1, (mine.score - best.score) / top)) };
}

/** One call of the discard on offer. */
export interface CallRead { size: number; jokers: number; away: number; hand: string | null; closer: boolean }

/**
 * Should the discard `face` be called? `calls` are the sizes the table offers. Returns the standing
 * before, each call's standing after (using as few jokers as it can), and the one to make, if any.
 */
export function readCalls(s: Sight, face: number, calls: { size: number; minJokers: number }[]): { away: number; calls: CallRead[]; best: CallRead | null } {
  const before = read(s.counts, s.exposures, s.seen);
  const list: CallRead[] = [];
  let best: CallRead | null = null;
  for (const c of calls) {
    const after = s.counts.slice();
    after[face] -= c.size - 1 - c.minJokers;
    after[JOKER] -= c.minJokers;
    const then = read(after, [...s.exposures, { face, n: c.size }], s.seen);
    const r: CallRead = { size: c.size, jokers: c.minJokers, away: then.away, hand: then.hand?.id ?? null, closer: then.away < before.away };
    list.push(r);
    if (r.closer && (!best || r.away < best.away)) best = r;
  }
  return { away: before.away, calls: list, best };
}

/** A Charleston pass: which faces to give up, fewest wanted first, and what each choice costs. */
export interface PassRead {
  order: { face: number; keep: number }[];        // passable tiles (one entry per tile held), least wanted first
  best: number[];                                 // the faces to pass
  away: number;                                   // tiles from the nearest hand before passing
  hand: string | null;
}

/**
 * `min` and `blind` come from the table's prompt. On a blind or courtesy pass only tiles no near
 * hand wants are given up; otherwise the three least wanted go.
 */
export function readPass(s: Sight, min: number, blind: boolean): PassRead {
  const now = read(s.counts, s.exposures, null);
  const order: { face: number; keep: number }[] = [];
  for (let f = 0; f < 35; f++) for (let i = 0; i < s.counts[f]; i++) order.push({ face: f, keep: now.value[f] });
  order.sort((a, b) => a.keep - b.keep || a.face - b.face);
  const courtesy = min === 0 && !blind;
  let best: number[] = [];
  for (const t of order) {
    if (best.length === 3) break;
    if (courtesy && t.keep > 0.2) break;
    best.push(t.face);
  }
  // A blind pass keeps a strong hand whole: tiles handed over are passed on unseen instead.
  if (blind && now.away <= 3) best = order.slice(0, 3).filter(t => t.keep < 0.2).map(t => t.face);
  return { order, best, away: now.away, hand: now.hand?.id ?? null };
}

/** How many tiles the nearest hand loses when these faces leave the hand (0 = none it needed). */
export function passCost(s: Sight, faces: number[]): number {
  const before = read(s.counts, s.exposures, null).away;
  const after = s.counts.slice();
  for (const f of faces) after[f]--;
  return Math.max(0, read(after, s.exposures, null).away - before);
}

/** Is trading the tile `face` for a joker in an exposure worth it? It is unless a near hand needs that tile in a pair or single. */
export function readSwap(s: Sight, face: number): { take: boolean; away: number; before: number } {
  const before = read(s.counts, s.exposures, s.seen).away;
  const after = s.counts.slice();
  after[face]--; after[JOKER]++;
  const away = read(after, s.exposures, s.seen).away;
  return { take: away <= before, away, before };
}

/** A second Charleston helps a hand that is still far from anything. */
export function readVote(s: Sight): { go: boolean; away: number } {
  const away = read(s.counts, s.exposures, null).away;
  return { go: away >= 5, away };
}
