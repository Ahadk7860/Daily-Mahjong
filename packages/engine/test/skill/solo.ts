// Solo duplicate test: each of the 10 levels plays the identical deal, in the same seat, against the
// same three Master bots. Any difference between two levels on a deal comes from their own decisions.
//   node packages/engine/test/skill/solo.ts --arms normal,seatStreams --deals 4000 --workers 2
import { Worker } from 'node:worker_threads';
import { mkdirSync, writeFileSync } from 'node:fs';
import { LEVELS } from './sim.ts';
import type { SoloOut } from './jobs.ts';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);
const arms = (args.get('arms') ?? 'normal,seatStreams').split(',');
const DEALS = Number(args.get('deals') ?? 4000), W = Number(args.get('workers') ?? 2);
const OUT = args.get('out') ?? 'docs/research/skill-experiment/results/solo';
mkdirSync(OUT, { recursive: true });

const workers = Array.from({ length: W }, () => new Worker(new URL('./worker.ts', import.meta.url)));
const run = (w: Worker, job: object) => new Promise<SoloOut>((res, rej) => { w.once('message', m => (m.ok ? res(m.out) : rej(new Error(m.error)))); w.postMessage(job); });
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
const vari = (x: number[]) => { const m = mean(x); return x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1); };

for (const arm of arms) {
  const t0 = Date.now();
  const chunks: [number, number][] = [];
  for (let d = 0; d < DEALS; d += 100) chunks.push([d, Math.min(DEALS, d + 100)]);
  const outs: SoloOut[] = [];
  let next = 0;
  await Promise.all(workers.map(async w => { while (next < chunks.length) { const [from, to] = chunks[next++]; outs.push(await run(w, { kind: 'solo', arm, from, to })); } }));
  const scores = outs.flatMap(o => o.scores), won = outs.flatMap(o => o.won);
  const L = LEVELS.length;
  // Deal luck removed: each score relative to the average of all levels on that deal.
  const rel = scores.map(r => { const m = mean(r); return r.map(v => v - m); });
  const unit = mean(scores.flat().filter(v => v > 0));
  const byLevel = Array.from({ length: L }, (_, l) => rel.map(r => r[l] / unit));
  const raw = Array.from({ length: L }, (_, l) => scores.map(r => r[l] / unit));
  const mu = byLevel.map(mean);
  const between = vari(mu) * (L - 1) / L;
  const shareRel = between / (between + mean(byLevel.map(vari)));
  const shareRaw = vari(raw.map(mean)) * (L - 1) / L / (vari(raw.map(mean)) * (L - 1) / L + mean(raw.map(vari)));
  const pair = (a: number, b: number) => {
    let ahead = 0, tie = 0;
    for (const r of scores) { if (r[a] > r[b]) ahead++; else if (r[a] === r[b]) tie++; }
    const decided = scores.length - tie;
    // Over n hands (sum of score differences), chance the stronger is ahead: normal approximation.
    const diffs = scores.map(r => r[a] - r[b]); const dm = mean(diffs), ds = Math.sqrt(vari(diffs));
    const over = (n: number) => { const z = dm * Math.sqrt(n) / ds; return 0.5 * (1 + Math.tanh(z * 0.7978845608 * (1 + 0.044715 * z * z))); };
    return { pair: `${LEVELS[a].name} vs ${LEVELS[b].name}`, aheadOneHand: ahead / scores.length, tieOneHand: tie / scores.length, aheadWhenDecided: ahead / Math.max(1, decided),
      aheadOver: { 4: over(4), 8: over(8), 16: over(16), 32: over(32) } };
  };
  const res = {
    arm, deals: scores.length, unit,
    winRate: Array.from({ length: L }, (_, l) => mean(won.map(r => r[l]))),
    meanPerHand: mu,
    skillShareHand: { relativeToDeal: shareRel, raw: shareRaw },
    pairs: [pair(9, 3), pair(9, 6), pair(6, 3), pair(9, 8), pair(9, 0)],
  };
  writeFileSync(`${OUT}/${arm}.json`, JSON.stringify(res, null, 1));
  console.log(arm, `${scores.length} deals x ${L} levels, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  console.log(' skill share of one hand: raw', (100 * shareRaw).toFixed(1) + '%', 'vs same-deal field', (100 * shareRel).toFixed(1) + '%');
  for (const p of res.pairs) console.log(' ', p.pair, 'ahead in 1 hand', (100 * p.aheadOneHand).toFixed(1) + '%', 'tie', (100 * p.tieOneHand).toFixed(1) + '%', 'ahead when decided', (100 * p.aheadWhenDecided).toFixed(1) + '%', 'over 8 hands', (100 * p.aheadOver[8]).toFixed(1) + '%');
}
await Promise.all(workers.map(w => w.terminate()));
