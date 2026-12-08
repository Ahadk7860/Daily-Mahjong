// Picks the rule set that adds the most skill for the least change (PRD section 8b).
//   node packages/engine/test/skill/analyze.ts docs/research/skill-experiment/results/stage1
// Writes ANALYSIS.md and analysis.json next to the results.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { ARMS, RULES8 } from './sim.ts';
import type { ArmStats } from './stats.ts';

const dir = process.argv[2] ?? 'docs/research/skill-experiment/results/stage1';
const all = new Map<string, ArmStats>();
for (const f of readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('analysis'))) {
  const s = JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as ArmStats;
  if (s.skillShare) all.set(s.arm, s);
}
const base = all.get('normal');
if (!base) throw new Error('normal.json missing');

// Rule cost: how far each single change is from traditional Hong Kong mahjong (PRD 8b, step 3).
// 1 point each for: a new phase or decision, removing a traditional element, changing what
// players can see, needing new interface. Halves for changes most players would not notice.
const RULE_COST: Record<string, number> = {
  charleston: 2, doubleCharleston: 2.5, publicPick: 3, tokens: 3, draft: 4, equalStart: 0.5, noBonus: 1.5, visibleWall: 3,
  seatStreams: 0.5, 'dup-field': 1, 'dup-rotate': 1, flatPay: 1, noFlowers: 1.25, drawTwo: 2, pass3: 1.5, openWallTop: 2, minFaan1: 0.5,
  spicyPay: 1, bigFlowers: 1, luckyHand: 1,
};
const partsOf = (id: string): string[] => {
  if (id.startsWith('all8-')) return RULES8.map(r => r.id).filter(r => r !== (id === 'all8-charleston' ? 'doubleCharleston' : 'charleston'));
  if (id === 'flat+noFlowers') return ['flatPay', 'noFlowers'];
  if (id === 'flat+noFlowers+drawTwo') return ['flatPay', 'noFlowers', 'drawTwo'];
  if (id === 'dup-field+flat+noFlowers') return ['dup-field', 'flatPay', 'noFlowers'];
  if (id === 'dup-field+seatStreams') return ['dup-field', 'seatStreams'];
  return id === 'normal' ? [] : id.split('+');
};

// Measured drift from today's game: hand length, drawn hands, self-draw share, spread of winning faan.
function drift(s: ArmStats): number {
  const len = Math.abs(s.length.discardsPerHand / base!.length.discardsPerHand - 1);
  const draws = Math.abs(s.length.drawRate - base!.length.drawRate);
  const self = Math.abs((s.feel?.selfDrawShare ?? 0) - (base!.feel?.selfDrawShare ?? 0));
  const tv = s.feel && base!.feel ? 0.5 * s.feel.faanHist.reduce((a, v, i) => a + Math.abs(v - base!.feel.faanHist[i]), 0) : 0;
  return len + draws + self + tv;
}

interface Row { id: string; label: string; parts: string[]; gain: number; gainLo: number; gainHi: number; handGain: number; ruleCost: number; drift: number; cost: number;
  mbEdge: number; mmEdge: number; strongBenefit: boolean; lengthChange: number; upsetMatch: number; top3At16: number; handsToTell: number; ladderMonotone: boolean }
const edgeUnits = (s: ArmStats, strong: number, weak: number) => s.ladder.find(l => l.strong === strong && l.weak === weak)?.edgeUnits ?? NaN;
const baseMB = edgeUnits(base, 9, 3), baseMM = edgeUnits(base, 9, 6);
const halfWidth = (s: ArmStats) => (s.skillShareCI.night[1] - s.skillShareCI.night[0]) / 2;

const rows: Row[] = [];
for (const [id, s] of all) {
  if (id === 'normal') continue;
  const parts = partsOf(id);
  const ruleCost = parts.reduce((a, p) => a + (RULE_COST[p] ?? 1), 0);
  const d = drift(s);
  const gain = s.skillShare.night - base.skillShare.night;
  // Independent runs on the same deals: combining the two intervals is conservative.
  const hw = Math.sqrt(halfWidth(s) ** 2 + halfWidth(base) ** 2);
  const mb = edgeUnits(s, 9, 3), mm = edgeUnits(s, 9, 6);
  rows.push({
    id, label: s.label, parts, gain, gainLo: gain - hw, gainHi: gain + hw, handGain: s.skillShare.hand - base.skillShare.hand,
    ruleCost, drift: d, cost: ruleCost + 5 * d,
    mbEdge: mb, mmEdge: mm, strongBenefit: mb >= baseMB * 0.95 && mm >= baseMM * 0.95,
    lengthChange: s.length.discardsPerHand / base.length.discardsPerHand - 1, upsetMatch: s.upsetMatch, top3At16: s.field[3].top3,
    handsToTell: s.handsToTell.find(h => h.pair.includes('L7'))?.n90 ?? NaN,
    ladderMonotone: s.ladder.filter(l => l.strong === l.weak + 1).every(l => l.edge > 0),
  });
}
const isLuck = (r: Row) => ['spicyPay', 'bigFlowers', 'luckyHand'].includes(r.id);
const guard = (r: Row) => Math.abs(r.lengthChange) <= 0.2 && r.strongBenefit && r.gainLo > 0;

// Pareto frontier on (cost low, gain high) among configurations that pass the guardrails.
const cands = rows.filter(r => !isLuck(r) && guard(r));
const frontier = cands.filter(r => !cands.some(o => o !== r && o.cost <= r.cost && o.gain >= r.gain && (o.cost < r.cost || o.gain > r.gain)))
  .sort((a, b) => a.cost - b.cost);
const target = (1 - base.skillShare.night) / 2;   // half the gap to 100%

// Interactions from the pairs: gain(a+b) - gain(a) - gain(b).
const g = (id: string) => rows.find(r => r.id === id)?.gain;
const inter: { a: string; b: string; i: number }[] = [];
for (let i = 0; i < RULES8.length; i++) for (let j = i + 1; j < RULES8.length; j++) {
  const a = RULES8[i].id, b = RULES8[j].id, ab = g(`${a}+${b}`), ga = g(a), gb = g(b);
  if (ab !== undefined && ga !== undefined && gb !== undefined) inter.push({ a, b, i: ab - ga - gb });
}
// Predict every subset of the 8 rules from single effects plus pair interactions.
const preds: { set: string[]; gain: number; cost: number }[] = [];
for (let mask = 1; mask < 256; mask++) {
  const set = RULES8.filter((_, k) => mask & (1 << k)).map(r => r.id);
  if (set.includes('charleston') && set.includes('doubleCharleston')) continue;
  if (set.some(x => g(x) === undefined)) continue;
  let gain = set.reduce((a, x) => a + g(x)!, 0);
  for (const x of inter) if (set.includes(x.a) && set.includes(x.b)) gain += x.i;
  preds.push({ set, gain, cost: set.reduce((a, x) => a + RULE_COST[x], 0) });
}
const predFrontier = preds.filter(p => !preds.some(o => o !== p && o.cost <= p.cost && o.gain >= p.gain && (o.cost < p.cost || o.gain > p.gain))).sort((a, b) => a.cost - b.cost);

const pct = (x: number) => `${x >= 0 ? '+' : ''}${(100 * x).toFixed(1)}`;
let md = `# Skill experiment analysis\n\nBaseline (today's rules): skill share ${(100 * base.skillShare.hand).toFixed(1)}% per hand, ${(100 * base.skillShare.night).toFixed(1)}% per 32-hand night ` +
  `(95% ${(100 * base.skillShareCI.night[0]).toFixed(1)}-${(100 * base.skillShareCI.night[1]).toFixed(1)}). Target gain: +${(100 * target).toFixed(1)} points per night (half the gap to 100%).\n\n`;
md += `## Every configuration, ranked by skill gain per night\n\n| Configuration | Gain per night (pts, 95%) | Gain per hand | Master vs Beginner edge | Master vs Medium edge | Rule cost | Drift | Hand length | Upset (match) | Passes guardrails |\n|---|---|---|---|---|---|---|---|---|---|\n`;
for (const r of [...rows].sort((a, b) => b.gain - a.gain)) {
  md += `| ${r.label} | ${pct(r.gain)} (${pct(r.gainLo)} to ${pct(r.gainHi)}) | ${pct(r.handGain)} | ${r.mbEdge.toFixed(2)} (base ${baseMB.toFixed(2)}) | ${r.mmEdge.toFixed(2)} (base ${baseMM.toFixed(2)}) | ${r.ruleCost} | ${r.drift.toFixed(2)} | ${pct(r.lengthChange)}% | ${(100 * r.upsetMatch).toFixed(1)}% | ${isLuck(r) ? 'luck check' : guard(r) ? 'yes' : 'no'} |\n`;
}
md += `\n## Pareto frontier (simulated configurations that pass the guardrails)\n\n| Configuration | Gain per night | Change cost | Reaches target |\n|---|---|---|---|\n`;
for (const r of frontier) md += `| ${r.label} | ${pct(r.gain)} | ${r.cost.toFixed(2)} | ${r.gain >= target ? 'yes' : 'no'} |\n`;
md += `\n## Pair interactions (gain of the pair minus the two singles; positive = they reinforce)\n\n| Pair | Interaction (pts) |\n|---|---|\n`;
for (const x of [...inter].sort((a, b) => b.i - a.i)) md += `| ${x.a} + ${x.b} | ${pct(x.i)} |\n`;
md += `\n## Predicted frontier over all 8-rule subsets (estimate: singles + pair interactions, not simulated)\n\n| Rules | Predicted gain | Rule cost |\n|---|---|---|\n`;
for (const p of predFrontier) md += `| ${p.set.join(' + ')} | ${pct(p.gain)} | ${p.cost} |\n`;
md += `\n## Sanity checks\n\n- Every level beats the one below in today's rules: ${base.ladder.filter(l => l.strong === l.weak + 1).every(l => l.z >= 2) ? 'yes' : 'NO'}\n`;
for (const id of ['spicyPay', 'bigFlowers', 'luckyHand']) { const r = rows.find(x => x.id === id); if (r) md += `- ${r.label} lowers skill: ${r.gain < 0 ? 'yes' : 'NO'} (${pct(r.gain)})\n`; }
writeFileSync(`${dir}/ANALYSIS.md`, md);
writeFileSync(`${dir}/analysis.json`, JSON.stringify({ base: base.arm, target, rows, frontier: frontier.map(r => r.id), inter, predFrontier }, null, 1));
console.log(md);
