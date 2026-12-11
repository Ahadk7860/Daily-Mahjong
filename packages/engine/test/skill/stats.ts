// Metrics for the skill experiment (PRD metrics 1-15). All scores are first divided by the
// arm's average win payout, so arms with different payout tables compare fairly.
import { mulberry32 } from '../../src/index.ts';
import { LEVELS } from './sim.ts';
import type { LadderOut, MatchOut } from './jobs.ts';

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const variance = (xs: number[]) => { const m = mean(xs); return xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1); };
// Standard normal CDF (Abramowitz-Stegun 7.1.26 via erf).
function phi(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}
function spearman(x: number[], y: number[]): number {
  const rank = (v: number[]) => { const idx = v.map((_, i) => i).sort((a, b) => v[a] - v[b]); const r = new Array(v.length); idx.forEach((i, k) => { r[i] = k; }); return r as number[]; };
  const rx = rank(x), ry = rank(y), mx = mean(rx), my = mean(ry);
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < x.length; i++) { num += (rx[i] - mx) * (ry[i] - my); dx += (rx[i] - mx) ** 2; dy += (ry[i] - my) ** 2; }
  return num / Math.sqrt(dx * dy);
}
function gauss(r: () => number): number { return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); }

export const NIGHT_HANDS = 32;            // Nightly 7: 8 four-hand matches
export const NIGHT_LENGTHS = [1, 3, 8, 16, 32, 64];

export interface LadderStat { pair: string; strong: number; weak: number; hands: number; edge: number; edgeUnits: number; ci95: number; z: number; winShare: number }
export interface ArmStats {
  arm: string; label: string; hands: number; unit: number;
  length: { discardsPerHand: number; drawRate: number; msPerHand: number; minutesPerHand: number; avgWinFaan: number };
  feel: { faanHist: number[]; selfDrawShare: number; limitShare: number };   // how the game looks: winning faan 0-13, self-draw share of wins, 10+ faan wins
  ladder: LadderStat[];
  perLevel: { level: string; meanPerHand: number; sdPerHand: number; plays: number }[];
  skillShare: { hand: number; match: number; night: number };
  skillShareCI: { hand: [number, number]; match: [number, number]; night: [number, number] };   // 95% bootstrap over matches
  handWinShare: number[];                 // share of a level's hands that it won
  singleHand: { pair: string; ahead: number; tie: number; behind: number }[];   // same table, same hand
  matrix: number[][];                     // [i][j] = chance level i finishes ahead of level j in a 4-hand match
  adjacentMatchWin: number; topVsMediumMatchWin: number; topVsBottomMatchWin: number;
  upsetMatch: number;                     // lowest level at the table finishes 1st in the match
  elo: number[];                          // Bradley-Terry ratings on the Elo scale, L1 = 0
  handsToTell: { pair: string; n90: number; n95: number }[];
  field: { hands: number; top3: number; first: number; bottomHalfWins: number }[];
  firstLengthTop3At80: number | null;
  rankCorr: { nights: number; spearman: number }[];
  steps: { nights: number; distinguishable: number }[];
}

export function ladderStats(outs: LadderOut[], unit: number): LadderStat[] {
  const byPair = new Map<string, LadderOut[]>();
  for (const o of outs) { const k = `${o.strong}:${o.weak}`; byPair.set(k, [...(byPair.get(k) ?? []), o]); }
  const res: LadderStat[] = [];
  for (const [k, list] of byPair) {
    const [strong, weak] = k.split(':').map(Number);
    const per = list.flatMap(o => o.perDeal);
    const m = mean(per), se = Math.sqrt(variance(per) / per.length);
    const wins = list.reduce((a, o) => [a[0] + o.wins[0], a[1] + o.wins[1]], [0, 0]);
    res.push({ pair: `${LEVELS[strong].name} vs 3x ${LEVELS[weak].name}`, strong, weak, hands: per.length * 4, edge: m, edgeUnits: m / unit, ci95: 1.96 * se, z: se > 0 ? m / se : 0, winShare: wins[0] / Math.max(1, wins[0] + wins[1]) });
  }
  return res.sort((a, b) => a.strong - b.strong);
}

export function armStats(arm: { id: string; label: string }, outs: MatchOut[], ladder: LadderStat[]): ArmStats {
  const L = LEVELS.length;
  const hands = outs.reduce((a, o) => a + o.hands, 0);
  const wins = outs.reduce((a, o) => a + o.wins, 0);
  const unit = outs.reduce((a, o) => a + o.winGain, 0) / Math.max(1, wins);
  const recs = outs.flatMap(o => o.recs);
  const plays: number[][] = Array.from({ length: L }, () => []);
  const matchTot: number[][] = Array.from({ length: L }, () => []);
  const ahead = Array.from({ length: L }, () => new Array(L).fill(0));
  const met = Array.from({ length: L }, () => new Array(L).fill(0));
  let upset = 0;
  for (const r of recs) {
    const tot = r.rel.map(row => row.reduce((a, b) => a + b, 0) / unit);
    r.levels.forEach((lv, i) => { for (const v of r.rel[i]) plays[lv].push(v / unit); matchTot[lv].push(tot[i]); });
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (i !== j) {
      const a = r.levels[i], b = r.levels[j];
      met[a][b]++;
      ahead[a][b] += tot[i] > tot[j] + 1e-9 ? 1 : Math.abs(tot[i] - tot[j]) <= 1e-9 ? 0.5 : 0;
    }
    // Upset: the lowest level at the table finishes first (ties share first place).
    const low = r.levels.indexOf(Math.min(...r.levels));
    const best = Math.max(...tot);
    if (tot[low] >= best - 1e-9) upset += 1 / tot.filter(t => t >= best - 1e-9).length;
  }
  const matrix = ahead.map((row, i) => row.map((v, j) => (met[i][j] ? v / met[i][j] : NaN)));
  const adjacent = mean(Array.from({ length: L - 1 }, (_, i) => matrix[i + 1][i]).filter(x => !Number.isNaN(x)));

  // Single hands at the same table: how often the stronger player scores more than the weaker one.
  const hp: [number, number][] = [[9, 3], [9, 6], [6, 3], [9, 0]];
  const hc = hp.map(() => [0, 0, 0]);
  const won = new Array(L).fill(0), playsN = new Array(L).fill(0);
  for (const r of recs) {
    r.levels.forEach((lv, i) => { for (const v of r.raw[i]) { playsN[lv]++; if (v > 0) won[lv]++; } });
    hp.forEach(([a, b], k) => {
      const ia = r.levels.indexOf(a), ib = r.levels.indexOf(b);
      if (ia < 0 || ib < 0) return;
      for (let h = 0; h < 4; h++) { const d = r.rel[ia][h] - r.rel[ib][h]; hc[k][d > 1e-9 ? 0 : d < -1e-9 ? 2 : 1]++; }
    });
  }
  const singleHand = hp.map(([a, b], k) => { const t = hc[k][0] + hc[k][1] + hc[k][2] || 1; return { pair: `${LEVELS[a].name} vs ${LEVELS[b].name}`, ahead: hc[k][0] / t, tie: hc[k][1] / t, behind: hc[k][2] / t }; });
  const handWinShare = won.map((w, i) => w / Math.max(1, playsN[i]));

  // Bootstrap (resampling whole matches) for the skill-share intervals.
  const shareFrom = (idx: number[]) => {
    const s1 = new Array(L).fill(0), s2 = new Array(L).fill(0), n = new Array(L).fill(0);
    const m1 = new Array(L).fill(0), m2 = new Array(L).fill(0), mn = new Array(L).fill(0);
    for (const ri of idx) {
      const r = recs[ri];
      r.levels.forEach((lv, i) => {
        let t = 0;
        for (const v of r.rel[i]) { const x = v / unit; s1[lv] += x; s2[lv] += x * x; n[lv]++; t += x; }
        m1[lv] += t; m2[lv] += t * t; mn[lv]++;
      });
    }
    const split = (a: number[], b: number[], c: number[]) => {
      const mus = a.map((x, i) => x / c[i]);
      const vars = b.map((x, i) => (x - a[i] * a[i] / c[i]) / (c[i] - 1));
      return [variance(mus) * (L - 1) / L, mean(vars)];
    };
    const [bh, wh] = split(s1, s2, n), [bm, wm] = split(m1, m2, mn);
    const nm = NIGHT_HANDS / 4;
    return [bh / (bh + wh), bm / (bm + wm), bm * nm / (bm * nm + wm)];
  };
  const brand = mulberry32(777);
  const boots: number[][] = [];
  for (let b = 0; b < 200; b++) boots.push(shareFrom(Array.from({ length: recs.length }, () => Math.floor(brand() * recs.length))));
  const ci = (k: number): [number, number] => { const v = boots.map(x => x[k]).sort((a, b) => a - b); return [v[4], v[194]]; };
  const skillShareCI = { hand: ci(0), match: ci(1), night: ci(2) };

  // Variance split: between-level variance over total, levels weighted equally.
  const mu = plays.map(mean), s2 = plays.map(variance);
  const B = variance(mu) * (L - 1) / L, W = mean(s2);
  const muM = matchTot.map(mean), s2M = matchTot.map(variance);
  const BM = variance(muM) * (L - 1) / L, WM = mean(s2M);
  const nightMatches = NIGHT_HANDS / 4;
  const skillShare = { hand: B / (B + W), match: BM / (BM + WM), night: (BM * nightMatches) / (BM * nightMatches + WM) };

  // Bradley-Terry by minorisation-maximisation on the match-ahead counts.
  let s = new Array(L).fill(1);
  for (let it = 0; it < 500; it++) {
    const ns = s.map((_, i) => {
      let w = 0, d = 0;
      for (let j = 0; j < L; j++) if (j !== i && met[i][j]) { w += ahead[i][j]; d += met[i][j] / (s[i] + s[j]); }
      return d > 0 ? Math.max(1e-9, w / d) : s[i];
    });
    const g = Math.exp(mean(ns.map(Math.log)));
    s = ns.map(x => x / g);
  }
  const elo = s.map(x => 400 * Math.log10(x / s[0]));

  const pairs: [number, number][] = [[9, 6], [9, 3], [6, 3], [9, 8], [9, 0]];
  const handsToTell = pairs.map(([a, b]) => {
    const d = mu[a] - mu[b], sd = Math.sqrt(s2[a] + s2[b]);
    const n = (z: number) => (d > 0 ? Math.ceil((z * sd / d) ** 2) : Infinity);
    return { pair: `${LEVELS[a].name} vs ${LEVELS[b].name}`, n90: n(1.2816), n95: n(1.6449) };
  });

  // Field of 10 (one player per level): resample hand plays for each night length.
  const rand = mulberry32(12345);
  const field = NIGHT_LENGTHS.map(H => {
    let top3 = 0, first = 0, bottom = 0;
    const N = 4000;
    for (let n = 0; n < N; n++) {
      const sc = plays.map(p => { let t = 0; for (let h = 0; h < H; h++) t += p[Math.floor(rand() * p.length)]; return t + rand() * 1e-6; });
      const order = sc.map((_, i) => i).sort((a, b) => sc[b] - sc[a]);
      const pos = order.indexOf(L - 1);
      if (pos < 3) top3++;
      if (pos === 0) first++;
      if (order[0] < L / 2) bottom++;
    }
    return { hands: H, top3: top3 / N, first: first / N, bottomHalfWins: bottom / N };
  });
  // First night length (searched hand by hand with the normal approximation, checked against the resampled curve) where top 3 reaches 80%.
  let firstLengthTop3At80: number | null = null;
  for (const H of [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512]) {
    let top3 = 0; const N = 1500;
    for (let n = 0; n < N; n++) {
      const sc = mu.map((m, i) => H * m + Math.sqrt(H * s2[i]) * gauss(rand));
      if (sc.filter((v, i) => i !== L - 1 && v > sc[L - 1]).length < 3) top3++;
    }
    if (top3 / N >= 0.8) { firstLengthTop3At80 = H; break; }
  }

  // 8 players per level over N nights (normal approximation of 32 hand plays a night).
  const rankCorr = [1, 10, 100].map(nights => {
    const H = nights * NIGHT_HANDS; const rs: number[] = [];
    for (let rep = 0; rep < 100; rep++) {
      const lv: number[] = [], sc: number[] = [];
      for (let l = 0; l < L; l++) for (let k = 0; k < 8; k++) { lv.push(l + rand() * 1e-3); sc.push(H * mu[l] + Math.sqrt(H * s2[l]) * gauss(rand)); }
      rs.push(spearman(lv, sc));
    }
    return { nights, spearman: mean(rs) };
  });
  const steps = [1, 10, 100].map(nights => {
    const H = nights * NIGHT_HANDS;
    let n = 0;
    for (let l = 1; l < L; l++) if (phi((mu[l] - mu[l - 1]) * Math.sqrt(H) / Math.sqrt(s2[l] + s2[l - 1])) >= 0.8) n++;
    return { nights, distinguishable: n };
  });

  const discards = outs.reduce((a, o) => a + o.discards, 0), draws = outs.reduce((a, o) => a + o.draws, 0);
  const ms = outs.reduce((a, o) => a + o.ms, 0);
  const faan = outs.flatMap(o => o.faan);
  return {
    arm: arm.id, label: arm.label, hands, unit,
    length: { discardsPerHand: discards / hands, drawRate: draws / hands, msPerHand: ms / hands, minutesPerHand: discards / hands * 5 / 60, avgWinFaan: mean(faan) },
    ladder,
    feel: {
      faanHist: Array.from({ length: 14 }, (_, f) => faan.filter(x => x === f).length / Math.max(1, faan.length)),
      selfDrawShare: outs.reduce((a, o) => a + o.selfDraws, 0) / Math.max(1, wins),
      limitShare: faan.filter(x => x >= 10).length / Math.max(1, faan.length),
    },
    perLevel: LEVELS.map((lv, i) => ({ level: lv.name, meanPerHand: mu[i], sdPerHand: Math.sqrt(s2[i]), plays: plays[i].length })),
    skillShare, skillShareCI, handWinShare, singleHand, matrix, adjacentMatchWin: adjacent, topVsMediumMatchWin: matrix[9][6], topVsBottomMatchWin: matrix[9][0],
    upsetMatch: upset / recs.length, elo, handsToTell, field, firstLengthTop3At80, rankCorr, steps,
  };
}
