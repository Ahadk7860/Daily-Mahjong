// Units of work for the skill experiment. Each job is pure: same input, same output,
// so jobs can run on any worker in any order.
import { mulberry32 } from '../../src/index.ts';
import { LEVELS, armById, dealSeed, playHand, setMistakes } from './sim.ts';

export interface LadderJob { kind: 'ladder'; arm: string; strong: number; weak: number; from: number; to: number; mistakes?: number[] }
export interface MatchJob { kind: 'matches'; arm: string; from: number; to: number; mistakes?: number[] }
// Solo duplicate: every level plays the same deal, in the same seat, against the same three Master bots.
export interface SoloJob { kind: 'solo'; arm: string; from: number; to: number; mistakes?: number[] }
export type Job = LadderJob | MatchJob | SoloJob;
export interface SoloOut { kind: 'solo'; arm: string; scores: number[][]; won: number[][] }   // [deal][level]

export interface LadderOut { kind: 'ladder'; arm: string; strong: number; weak: number; perDeal: number[]; wins: [number, number]; ms: number }
// One match: 4 players (by lineup index), 4 hand plays. raw/rel are [player][play].
export interface MatchRec { levels: number[]; raw: number[][]; rel: number[][] }
export interface MatchOut {
  kind: 'matches'; arm: string; from: number; recs: MatchRec[];
  hands: number; discards: number; draws: number; ms: number; winGain: number; wins: number; faan: number[]; selfDraws: number;
}

// The 4 levels at match m: 4 different levels, the same for every arm.
export function lineup(m: number): number[] {
  const r = mulberry32(dealSeed(99, m));
  const pool = LEVELS.map((_, i) => i);
  const out: number[] = [];
  for (let i = 0; i < 4; i++) out.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
  return out;
}

export const FIELD_TABLES = 6;

export function runJob(job: Job): LadderOut | MatchOut | SoloOut {
  if (job.mistakes) setMistakes(job.mistakes);
  const arm = armById(job.arm);
  if (job.kind === 'solo') {
    const scores: number[][] = [], won: number[][] = [];
    for (let d = job.from; d < job.to; d++) {
      const seat = d % 4;
      const row: number[] = [], w: number[] = [];
      for (let l = 0; l < LEVELS.length; l++) {
        const lv = [0, 1, 2, 3].map(s => LEVELS[s === seat ? l : LEVELS.length - 1]);
        // Same bot seed for every level: the Master bots decide the same way in the same position.
        const h = playHand(arm, dealSeed(7, d), 0, lv, dealSeed(8, d));
        row.push(h.deltas[seat]); w.push(h.winner === seat ? 1 : 0);
      }
      scores.push(row); won.push(w);
    }
    return { kind: 'solo', arm: job.arm, scores, won };
  }
  if (job.kind === 'ladder') {
    const perDeal: number[] = [];
    const wins: [number, number] = [0, 0];
    let ms = 0;
    for (let d = job.from; d < job.to; d++) {
      let sum = 0;
      for (let seat = 0; seat < 4; seat++) {
        const lv = [0, 1, 2, 3].map(s => LEVELS[s === seat ? job.strong : job.weak]);
        const h = playHand(arm, dealSeed(3, d), 0, lv, dealSeed(4, d * 4 + seat));
        ms += h.ms;
        sum += h.deltas[seat];
        if (h.winner !== null) wins[h.winner === seat ? 0 : 1]++;
      }
      perDeal.push(sum / 4);
    }
    return { kind: 'ladder', arm: job.arm, strong: job.strong, weak: job.weak, perDeal, wins, ms };
  }

  const out: MatchOut = { kind: 'matches', arm: job.arm, from: job.from, recs: [], hands: 0, discards: 0, draws: 0, ms: 0, winGain: 0, wins: 0, faan: [], selfDraws: 0 };
  const note = (h: ReturnType<typeof playHand>) => {
    out.hands++; out.discards += h.discards; out.ms += h.ms;
    if (h.winner === null) out.draws++;
    else { out.wins++; out.winGain += h.deltas[h.winner]; out.faan.push(h.faan); if (h.selfDraw) out.selfDraws++; }
  };
  const scoring = arm.scoring ?? 'raw';
  if (scoring === 'field') {
    // Blocks of FIELD_TABLES matches play the same 4 deals; score = points minus the
    // average of the other tables' players who held the same seat on the same deal.
    if (job.from % FIELD_TABLES || job.to % FIELD_TABLES) throw new Error('field jobs must cover whole blocks');
    for (let b = job.from / FIELD_TABLES; b < job.to / FIELD_TABLES; b++) {
      const tables = Array.from({ length: FIELD_TABLES }, (_, t) => b * FIELD_TABLES + t);
      const raw = tables.map(() => [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]);
      for (let h = 0; h < 4; h++) {
        tables.forEach((m, t) => {
          const lu = lineup(m);
          const res = playHand(arm, dealSeed(2, b * 4 + h), h, lu.map(i => LEVELS[i]), dealSeed(5, m * 4 + h));
          note(res);
          for (let s = 0; s < 4; s++) raw[t][s][h] = res.deltas[s];
        });
      }
      tables.forEach((m, t) => {
        const rel = raw[t].map((row, s) => row.map((v, h) => {
          let sum = 0;
          for (let o = 0; o < FIELD_TABLES; o++) if (o !== t) sum += raw[o][s][h];
          return v - sum / (FIELD_TABLES - 1);
        }));
        out.recs.push({ levels: lineup(m), raw: raw[t], rel });
      });
    }
    return out;
  }
  for (let m = job.from; m < job.to; m++) {
    const lu = lineup(m);
    const raw = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    let rel = raw;
    if (scoring === 'rotate') {
      // One deal, played 4 times; player i sits in seat (i + r) % 4 on play r.
      const seatOf = (i: number, r: number) => (i + r) % 4;
      const bySeat = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];   // [seat][play]
      for (let r = 0; r < 4; r++) {
        const seatLv = [0, 0, 0, 0].map((_, s) => LEVELS[lu[(s - r + 4) % 4]]);
        const res = playHand(arm, dealSeed(1, m * 4), 0, seatLv, dealSeed(6, m * 4 + r));
        note(res);
        for (let i = 0; i < 4; i++) { raw[i][r] = res.deltas[seatOf(i, r)]; bySeat[seatOf(i, r)][r] = res.deltas[seatOf(i, r)]; }
      }
      const seatMean = bySeat.map(row => row.reduce((a, b) => a + b, 0) / 4);
      rel = raw.map((row, i) => row.map((v, r) => v - seatMean[seatOf(i, r)]));
    } else {
      for (let h = 0; h < 4; h++) {
        const res = playHand(arm, dealSeed(1, m * 4 + h), h, lu.map(i => LEVELS[i]), dealSeed(6, m * 4 + h));
        note(res);
        for (let s = 0; s < 4; s++) raw[s][h] = res.deltas[s];
      }
    }
    out.recs.push({ levels: lu, raw, rel });
  }
  return out;
}
