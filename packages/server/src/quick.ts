// Quick match: "Play online" puts a player in one queue. Real players close to each other's rating are seated
// together first; anyone still waiting after 20 seconds gets a table now, with house players near their rating in
// the empty seats. Quick matches are rated (Hong Kong only for now); a guest can play but is not rated.
//
// The queue lives in this process's memory: a player who loses the connection while waiting simply joins again.
// Once seated, the table is an ordinary saved room (kind 'quick') and survives a restart like any other.
import { HOUSE_PLAYERS } from './house-players.ts';
import { levelOfRating } from './house.ts';

export const QUICK_ROOM = 'QUICK';                 // the "room" a client says hello to, to join the queue
export const QUICK_ROOM_AMERICAN = 'QUICKAM';      // the same for American Mahjong: its own queue, tables and rating
export const QUICK_HANDS = 4;                      // one round: about 10 minutes
export const FILL_MS = 26000;                      // the longest anyone waits: by now house players have filled the table
// How far apart two ratings may be: 150 at first, widening by 15 for every second waited.
export const windowAfter = (waitedMs: number) => 150 + 15 * Math.max(0, waitedMs) / 1000;

export interface Waiting<T = unknown> {
  id: string;                                      // user id
  rating: number;
  since: number;
  fill?: number[];                                 // fillPlan(): when house players join this player's table
  house?: HouseSeat[];                             // houseFor(): who those house players are, picked when the player joined
  ref: T;                                          // the caller's handle on the player (their socket)
}

// Who to seat now. Oldest first: each player takes the three nearest others whose windows both allow it;
// short of three, a player who has waited FILL_MS takes whoever fits and house players make up the rest.
export function planTables<T, W extends Waiting<T> = Waiting<T>>(queue: W[], now: number, fillMs = FILL_MS): W[][] {
  const left = queue.slice().sort((a, b) => a.since - b.since);
  const tables: W[][] = [];
  for (let i = 0; i < left.length; i++) {
    const a = left[i];
    const fits = left.filter(b => b !== a && Math.abs(a.rating - b.rating) <= Math.min(windowAfter(now - a.since), windowAfter(now - b.since)))
      .sort((x, y) => Math.abs(x.rating - a.rating) - Math.abs(y.rating - a.rating) || x.since - y.since);
    if (fits.length < 3 && now - a.since < (a.fill?.[2] ?? fillMs)) continue;
    const table = [a, ...fits.slice(0, 3)];
    tables.push(table);
    for (const p of table) left.splice(left.indexOf(p), 1);
    i = -1;                                        // the list changed: start again from the oldest still waiting
  }
  return tables;
}

// A lone player sees the table fill a seat at a time, like a real search: the second player at 5-10 s, the third
// 4-7 s after that, and the table is full (and dealt) 4-7 s later: never past 26 s. Each player gets their own
// timing, so it never looks scripted. With a fixed fillMs (tests), the same steps at a half, three quarters and all of it.
export function fillPlan(rand: () => number, fillMs = FILL_MS): number[] {
  if (fillMs !== FILL_MS) return [fillMs / 2, fillMs * 3 / 4, fillMs];
  const second = 5000 + rand() * 5000;
  const third = second + 4000 + rand() * 3000;
  return [second, third, Math.min(FILL_MS, third + 4000 + rand() * 3000)];
}

// Real players who could sit with this one right now (their ratings are close enough for both).
const nearOf = <W extends Waiting>(w: W, queue: W[], now: number) =>
  queue.filter(b => b !== w && Math.abs(w.rating - b.rating) <= Math.min(windowAfter(now - w.since), windowAfter(now - b.since)));

// The "X/4" a waiting player sees: themselves, plus real players who could sit with them, plus house players
// who have "joined" by now. Never 4 until the table is really made.
export function seatsShown<W extends Waiting>(w: W, queue: W[], now: number): number {
  const joined = (w.fill ?? []).slice(0, 2).filter(t => now - w.since >= t).length;
  return Math.min(3, 1 + Math.max(nearOf(w, queue, now).length, joined));
}

// Who a waiting player sees at their table so far (besides themselves): real players near them first, then the
// house players picked for them when they joined, in the order they "arrived". These are the players they are
// then seated with (see GameServer.seatQuick), so the names never change between the search and the table.
export function shownPlayers<W extends Waiting>(w: W, queue: W[], now: number): { real: W[]; house: HouseSeat[] } {
  const count = seatsShown(w, queue, now) - 1;
  const real = nearOf(w, queue, now).sort((x, y) => x.since - y.since).slice(0, count);
  return { real, house: (w.house ?? []).slice(0, count - real.length) };
}

// House players for the empty seats: each picked at random from the eight whose ratings are closest to the
// table's average, never one already seated. Their engine level follows their own rating.
export interface HouseSeat { name: string; rating: number; skill: number }
export function houseFor(avg: number, count: number, rand: () => number, taken: Set<string> = new Set()): HouseSeat[] {
  const out: HouseSeat[] = [];
  const used = new Set(taken);
  for (let n = 0; n < count; n++) {
    const near = HOUSE_PLAYERS.filter(p => !used.has(p.name)).sort((x, y) => Math.abs(x.rating - avg) - Math.abs(y.rating - avg)).slice(0, 8);
    const pick = near[Math.floor(rand() * near.length)];
    if (!pick) break;
    used.add(pick.name);
    out.push({ name: pick.name, rating: pick.rating, skill: levelOfRating(pick.rating) });
  }
  return out;
}
