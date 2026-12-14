// Player ratings: Glicko-1 (the system chess.com uses), applied to four-player mahjong matches by
// scoring each match as head-to-heads. Finishing above an opponent is a win against them, below a loss,
// level a draw; the three head-to-heads count at weight W each, because one match is less telling than
// three separate games would be (W was picked by simulation: scripts/ratings-sim.mjs).
//
// rating: the number shown. rd: how unsure we are (350 for a new player, never below 60). A rating is
// provisional, shown with "?", until rd drops under 110, which takes about 5 matches.
// Ratings are kept per game type (Hong Kong and American apart). Tournaments and quick match are rated;
// friend rooms, practice with bots and guests are not. Ratings only move between real players: house
// players and bots at the table are left out of the head-to-heads (rateRealPlayers), so a table with one
// real player and three house players changes nobody's rating.
const Q = Math.LN10 / 400;
export const START_RD = 350, MIN_RD = 60, PROVISIONAL_RD = 110, FLOOR = 100;
export const W = 0.5;
// Time away makes a rating less certain again: a settled player (rd 60) is back to 350 after about a year.
export const C2 = (START_RD ** 2 - MIN_RD ** 2) / 365; // per day

// Where a new player starts, from the one question at sign-up ("How much mahjong have you played?").
export const START_RATINGS = { new: 800, casual: 1000, experienced: 1200, expert: 1500 } as const;
export type Experience = keyof typeof START_RATINGS;
export function startRating(answer?: string | null): number {
  return START_RATINGS[answer as Experience] ?? 1000;
}

export interface Rating { rating: number; rd: number; lastAt?: number | null }

export const isProvisional = (r: Rating) => r.rd >= PROVISIONAL_RD;

// rd grown for the days since the player last played a rated match.
export function rdNow(r: Rating, now: number): number {
  if (r.lastAt == null) return r.rd;
  const days = Math.max(0, (now - r.lastAt) / 86400e3);
  return Math.min(START_RD, Math.sqrt(r.rd ** 2 + C2 * days));
}

const g = (rd: number) => 1 / Math.sqrt(1 + (3 * Q * Q * rd * rd) / (Math.PI * Math.PI));
export const expected = (r: number, rj: number, rdj: number) => 1 / (1 + 10 ** (-g(rdj) * (r - rj) / 400));

// New ratings after one match. points: each player's match result (higher is better), in the same order.
export function rateMatch(players: Rating[], points: number[], now = Date.now(), w = W): Rating[] {
  const cur = players.map(p => ({ rating: p.rating, rd: rdNow(p, now) }));
  return cur.map((me, i) => {
    let d2inv = 0, sum = 0;
    cur.forEach((op, j) => {
      if (j === i) return;
      const s = points[i] > points[j] ? 1 : points[i] < points[j] ? 0 : 0.5;
      const gj = g(op.rd), e = expected(me.rating, op.rating, op.rd);
      d2inv += w * Q * Q * gj * gj * e * (1 - e);
      sum += w * gj * (s - e);
    });
    const denom = 1 / (me.rd * me.rd) + d2inv;
    const rating = Math.max(FLOOR, me.rating + (Q / denom) * sum);
    const rd = Math.max(MIN_RD, Math.sqrt(1 / denom));
    return { rating: Math.round(rating), rd: Math.round(rd * 10) / 10, lastAt: now };
  });
}

// New ratings for the real, rated players at a table, rated only against each other. players: null for a
// seat that is not a rated real player (a house player, a bot or a guest). Returns null for those seats,
// and null for everyone when fewer than two real players sat down.
export function rateRealPlayers(players: (Rating | null)[], points: number[], now = Date.now(), w = W): (Rating | null)[] {
  const seats = players.flatMap((p, i) => (p ? [i] : []));
  if (seats.length < 2) return players.map(() => null);
  const next = rateMatch(seats.map(i => players[i]!), seats.map(i => points[i]), now, w);
  return players.map((_, i) => { const k = seats.indexOf(i); return k < 0 ? null : next[k]; });
}

// What a player sees: "1,234", or "1,234?" while provisional.
export function ratingLabel(r: Rating): string {
  return `${Math.round(r.rating).toLocaleString('en-US')}${isProvisional(r) ? '?' : ''}`;
}
