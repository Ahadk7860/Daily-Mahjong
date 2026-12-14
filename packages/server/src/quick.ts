// Quick match: "Play online" puts a player in one queue. Real players close to each other's rating are seated
// together first; anyone still waiting after 20 seconds gets a table now, with house players near their rating in
// the empty seats. Quick matches are rated (Hong Kong only for now); a guest can play but is not rated.
//
// The queue lives in this process's memory: a player who loses the connection while waiting simply joins again.
// Once seated, the table is an ordinary saved room (kind 'quick') and survives a restart like any other.
import { HOUSE_PLAYERS } from './house-players.ts';
import { levelOfRating } from './house.ts';

export const QUICK_ROOM = 'QUICK';                 // the "room" a client says hello to, to join the queue
export const QUICK_HANDS = 4;                      // one round: about 10 minutes
export const FILL_MS = 20000;                      // after this long, house players fill the empty seats
// How far apart two ratings may be: 150 at first, widening by 15 for every second waited.
export const windowAfter = (waitedMs: number) => 150 + 15 * Math.max(0, waitedMs) / 1000;

export interface Waiting<T = unknown> {
  id: string;                                      // user id
  rating: number;
  since: number;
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
    if (fits.length < 3 && now - a.since < fillMs) continue;
    const table = [a, ...fits.slice(0, 3)];
    tables.push(table);
    for (const p of table) left.splice(left.indexOf(p), 1);
    i = -1;                                        // the list changed: start again from the oldest still waiting
  }
  return tables;
}

// House players for the empty seats: each picked at random from the eight whose ratings are closest to the
// table's average, never one already seated. Their engine level follows their own rating.
export function houseFor(avg: number, count: number, rand: () => number, taken: Set<string> = new Set()): { name: string; rating: number; skill: number }[] {
  const out: { name: string; rating: number; skill: number }[] = [];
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
