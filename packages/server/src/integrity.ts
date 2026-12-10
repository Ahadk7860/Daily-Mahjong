// Integrity flags: patterns in an event that a person should look at.
//
// Nothing here bans, blocks or changes a result. Each flag is a line in the
// organizer's review queue with the numbers behind it. Honest play sets these
// off now and then (a pass on a small win, two friends on one wifi), which is
// why a person decides.
//
//   deal_in_pattern   one player keeps discarding the tile a particular opponent wins on
//   passed_win        a player keeps declining wins off a particular opponent's discards
//   shared_ip         two or more entrants connected from the same address
//   timing_pattern    response times too regular, or too fast, to be a person
//   seating_pattern   two players seated together across events more often than chance
import { createHash } from 'node:crypto';
import { Game } from '@daily-mahjong/engine';
import type { HandSummary } from '@daily-mahjong/engine';

export interface Flag {
  kind: 'deal_in_pattern' | 'passed_win' | 'shared_ip' | 'timing_pattern' | 'seating_pattern';
  userIds: string[];
  tournamentId: string | null;
  evidence: Record<string, unknown>;
  key: string;                           // the same finding is stored once, however often it is reported
}

interface Timing { n: number; sum: number; sumSq: number; fast: number }

// What is kept while an event runs. Plain data: it is saved with the tournament and survives a restart.
export interface EventWatch {
  together: Record<string, number>;      // "a|b" (sorted) -> hands at the same table
  dealIns: Record<string, number>;       // "a>b" -> hands b won on a's discard
  passed: Record<string, number>;        // "a>b" -> wins a declined on b's discard
  timing: Record<string, Timing>;        // user -> response times on their own turn
  addresses: Record<string, string[]>;   // address fingerprint -> users seen on it
}

export const newWatch = (): EventWatch => ({ together: {}, dealIns: {}, passed: {}, timing: {}, addresses: {} });

const isBot = (id: string) => id.startsWith('bot:');
const pair = (a: string, b: string) => a < b ? `${a}|${b}` : `${b}|${a}`;
const bump = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1; };

// Addresses are never stored: only a short fingerprint that lets two connections be compared.
export function addressFingerprint(address: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${address}`).digest('hex').slice(0, 16);
}

// The wins each seat declined in a finished hand, found by running the hand again.
export function passedWins(summary: HandSummary): { seat: number; from: number }[] {
  const out: { seat: number; from: number }[] = [];
  const log = summary.log;
  if ((log as { variant?: string }).variant) return out;      // another game's log: this check reads Hong Kong hands only
  const g = new Game({ minFaan: log.setup.minFaan, dealer: log.setup.dealer });
  g.roundWind = log.setup.roundWind;
  g.dealerPasses = log.setup.dealerPasses;
  g.streak = log.setup.streak;
  g.scores = log.setup.scores.slice();
  g.handCount = log.setup.handCount;
  g.startHand(log.seed);
  g.advance();
  for (const [p, a] of log.actions) {
    if (g.phase === 'claim' && g.claim && a.type !== 'win' && g.legalActions(p)?.win !== undefined) out.push({ seat: p, from: g.claim.from });
    g.apply(p, a);
    g.advance();
  }
  return out;
}

// One finished hand at a table. `players` are user ids by seat; house bots are ignored.
export function watchHand(w: EventWatch, players: string[], summary: HandSummary): void {
  for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) {
    if (!isBot(players[a]) && !isBot(players[b])) bump(w.together, pair(players[a], players[b]));
  }
  const r = summary.result;
  if (r.type === 'win' && !r.selfDraw && r.from != null && r.winner != null && !isBot(players[r.from]) && !isBot(players[r.winner])) {
    bump(w.dealIns, `${players[r.from]}>${players[r.winner]}`);
  }
  let passes: { seat: number; from: number }[] = [];
  try { passes = passedWins(summary); } catch { /* a hand that will not replay is the outbox's problem, not this one's */ }
  for (const { seat, from } of passes) {
    if (!isBot(players[seat]) && !isBot(players[from])) bump(w.passed, `${players[seat]}>${players[from]}`);
  }
}

// How long a player took over one of their own decisions.
export function watchResponse(w: EventWatch, userId: string, ms: number): void {
  if (isBot(userId) || !(ms >= 0)) return;
  const t = w.timing[userId] ??= { n: 0, sum: 0, sumSq: 0, fast: 0 };
  t.n++; t.sum += ms; t.sumSq += ms * ms;
  if (ms < 250) t.fast++;
}

export function watchAddress(w: EventWatch, userId: string, fingerprint: string): void {
  const users = w.addresses[fingerprint] ??= [];
  if (!users.includes(userId) && users.length < 16) users.push(userId);
}

// ---- The arithmetic ----

// P(X >= k) for X ~ Binomial(n, p).
export function binomialTail(k: number, n: number, p: number): number {
  if (k <= 0) return 1;
  if (k > n) return 0;
  let term = Math.pow(1 - p, n), below = 0;            // P(X = 0)
  for (let i = 0; i < k; i++) { below += term; term *= (n - i) / (i + 1) * p / (1 - p); }
  return Math.max(0, 1 - below);
}

// P(X >= k) for X ~ Poisson(mean).
export function poissonTail(k: number, mean: number): number {
  if (k <= 0) return 1;
  let term = Math.exp(-mean), below = 0;
  for (let i = 0; i < k; i++) { below += term; term *= mean / (i + 1); }
  return Math.max(0, 1 - below);
}

export interface FlagRules {
  dealInRate: number;        // how often an ordinary player deals in to one given opponent, per hand together
  dealInMin: number;
  passedMin: number;
  timingMin: number;         // decisions needed before timing is judged
  timingCv: number;          // spread (standard deviation / mean) below this is too regular
  fastShare: number;         // share of decisions under a quarter of a second
  chance: number;            // a pattern is flagged when chance alone explains it less often than this
}

export const FLAG_RULES: FlagRules = { dealInRate: 0.06, dealInMin: 3, passedMin: 2, timingMin: 30, timingCv: 0.12, fastShare: 0.8, chance: 0.01 };

// The flags an event's own play gives rise to.
export function eventFlags(tournamentId: string, w: EventWatch, rules: FlagRules = FLAG_RULES): Flag[] {
  const flags: Flag[] = [];
  for (const [k, n] of Object.entries(w.dealIns)) {
    const [from, to] = k.split('>');
    const hands = w.together[pair(from, to)] ?? n;
    const chance = binomialTail(n, hands, rules.dealInRate);
    if (n >= rules.dealInMin && chance < rules.chance) {
      flags.push({ kind: 'deal_in_pattern', userIds: [from, to], tournamentId, key: `deal_in:${tournamentId}:${k}`,
        evidence: { discarder: from, winner: to, dealIns: n, handsTogether: hands, chance: Number(chance.toPrecision(2)),
          note: `Dealt in ${n} times in ${hands} hands at the same table. An ordinary player does that about ${Math.round(rules.dealInRate * 100)}% of hands.` } });
    }
  }
  for (const [k, n] of Object.entries(w.passed)) {
    const [by, from] = k.split('>');
    if (n >= rules.passedMin) {
      flags.push({ kind: 'passed_win', userIds: [by, from], tournamentId, key: `passed_win:${tournamentId}:${k}`,
        evidence: { passedBy: by, discarder: from, times: n, handsTogether: w.together[pair(by, from)] ?? null,
          note: `Declined a win on this opponent's discard ${n} times. A timed-out claim counts as declined, so check the hands.` } });
    }
  }
  for (const [fingerprint, users] of Object.entries(w.addresses)) {
    if (users.length >= 2) {
      const ids = users.slice().sort();
      flags.push({ kind: 'shared_ip', userIds: ids, tournamentId, key: `shared_ip:${tournamentId}:${ids.join(',')}`,
        evidence: { fingerprint, players: ids.length, seatedTogetherHands: ids.flatMap((a, i) => ids.slice(i + 1).map(b => w.together[pair(a, b)] ?? 0)).reduce((x, y) => x + y, 0),
          note: 'These entrants connected from the same network address. Housemates and shared offices do this too.' } });
    }
  }
  for (const [user, t] of Object.entries(w.timing)) {
    if (t.n < rules.timingMin) continue;
    const mean = t.sum / t.n;
    const sd = Math.sqrt(Math.max(0, t.sumSq / t.n - mean * mean));
    const cv = mean > 0 ? sd / mean : 0;
    const fast = t.fast / t.n;
    if (cv < rules.timingCv || fast >= rules.fastShare) {
      flags.push({ kind: 'timing_pattern', userIds: [user], tournamentId, key: `timing:${tournamentId}:${user}`,
        evidence: { decisions: t.n, meanMs: Math.round(mean), spread: Number(cv.toFixed(3)), under250msShare: Number(fast.toFixed(2)),
          note: cv < rules.timingCv ? 'Response times are almost identical from move to move. People vary far more.' : 'Nearly every move came in under a quarter of a second.' } });
    }
  }
  return flags;
}

// One earlier event's first round, where seats are drawn at random.
export interface PastSeating { tournamentId: string; tables: string[][] }

// Pairs among `players` who have sat together in random first rounds more often than chance allows.
// Each event's chance of sharing a table is 3 / (field - 1).
export function seatingFlags(tournamentId: string, players: readonly string[], history: readonly PastSeating[], rules: FlagRules = FLAG_RULES): Flag[] {
  const here = new Set(players);
  const stats = new Map<string, { events: number; together: number; expected: number }>();
  for (const ev of history) {
    const field = ev.tables.flat().filter(id => id && !isBot(id));
    if (field.length < 8) continue;                       // one or two tables: sharing is no surprise
    const tableOf = new Map<string, number>();
    ev.tables.forEach((t, i) => { for (const id of t) if (id && !isBot(id)) tableOf.set(id, i); });
    const present = field.filter(id => here.has(id));
    for (let i = 0; i < present.length; i++) for (let j = i + 1; j < present.length; j++) {
      const k = pair(present[i], present[j]);
      const s = stats.get(k) ?? { events: 0, together: 0, expected: 0 };
      s.events++;
      s.expected += 3 / (field.length - 1);
      if (tableOf.get(present[i]) === tableOf.get(present[j])) s.together++;
      stats.set(k, s);
    }
  }
  const flags: Flag[] = [];
  for (const [k, s] of stats) {
    const chance = poissonTail(s.together, s.expected);
    if (s.together >= 3 && chance < rules.chance) {
      const ids = k.split('|');
      flags.push({ kind: 'seating_pattern', userIds: ids, tournamentId, key: `seating:${k}:${s.together}`,
        evidence: { eventsBoth: s.events, seatedTogether: s.together, expected: Number(s.expected.toFixed(2)), chance: Number(chance.toPrecision(2)),
          note: `Drawn to the same first-round table in ${s.together} of ${s.events} events; chance alone gives about ${s.expected.toFixed(1)}.` } });
    }
  }
  return flags;
}
