// Builds the comparison table (markdown) from a results folder.
//   node packages/engine/test/skill/summary.ts docs/research/skill-experiment/results/stage1
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { ARMS } from './sim.ts';
import type { ArmStats } from './stats.ts';

const dir = process.argv[2] ?? 'docs/research/skill-experiment/results/stage1';
const files = readdirSync(dir).filter(f => f.endsWith('.json') && !f.includes('-ladder'));
const stats = files.map(f => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as ArmStats)
  .sort((a, b) => ARMS.findIndex(x => x.id === a.arm) - ARMS.findIndex(x => x.id === b.arm));
const base = stats.find(s => s.arm === 'normal');
const pct = (x: number) => `${(100 * x).toFixed(0)}%`;
const n = (x: number) => (Number.isFinite(x) ? x.toLocaleString('en-US') : 'never');
const rel = (x: number, b: number | undefined) => (b ? ` (${x / b >= 1 ? '+' : ''}${(100 * (x / b - 1)).toFixed(0)}%)` : '');

let md = `| Arm | Skill share: 1 hand | 4-hand match | 32-hand night | Hands to tell Master from Medium (90%) | Master top 3 of 10, 16-hand night | Hands for top 3 in 80% of nights | Master beats level below in a match | Lowest level wins the match | Elo L10 - L1 | Discards per hand | Drawn hands |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n`;
for (const s of stats) {
  const tell = s.handsToTell.find(h => h.pair.startsWith('L10') && h.pair.includes('L7'))!;
  md += `| ${s.label} | ${pct(s.skillShare.hand)} | ${pct(s.skillShare.match)} | ${pct(s.skillShare.night)}${s.arm !== 'normal' ? rel(s.skillShare.night, base?.skillShare.night) : ''} | ${n(tell.n90)} | ${pct(s.field[3].top3)} | ${s.firstLengthTop3At80 ?? '>512'} | ${pct(s.matrix[9][8])} | ${pct(s.upsetMatch)} | ${Math.round(s.elo[9] - s.elo[0])} | ${s.length.discardsPerHand.toFixed(1)} | ${pct(s.length.drawRate)} |\n`;
}
md += `\n**Night length curve** (chance the Master finishes top 3 of a 10-player field, one player per level)\n\n| Arm | ${stats[0]?.field.map(f => `${f.hands} hands`).join(' | ')} |\n|---|${stats[0]?.field.map(() => '---').join('|')}|\n`;
for (const s of stats) md += `| ${s.label} | ${s.field.map(f => pct(f.top3)).join(' | ')} |\n`;
md += `\n**Telling players apart** (Spearman correlation of true level with results, 80 players; adjacent levels a single player beats 80% of the time)\n\n| Arm | 1 night | 10 nights | 100 nights | Steps told apart after 1 / 10 / 100 nights (of 9) |\n|---|---|---|---|---|\n`;
for (const s of stats) md += `| ${s.label} | ${s.rankCorr.map(r => r.spearman.toFixed(2)).join(' | ')} | ${s.steps.map(x => x.distinguishable).join(' / ')} |\n`;
md += `\n**Ladder edge** (points per hand, stronger level vs three of the level below, raw points; ±95%)\n\n| Arm | ${stats[0]?.ladder.map(l => `L${l.strong + 1}`).join(' | ')} |\n|---|${stats[0]?.ladder.map(() => '---').join('|')}|\n`;
for (const s of stats) md += `| ${s.label} | ${s.ladder.map(l => `${l.edge.toFixed(1)}±${l.ci95.toFixed(1)}`).join(' | ')} |\n`;
md += `\n**Level vs level** (normal rules): chance the row level finishes ahead of the column level in a 4-hand match\n\n| | ${base?.matrix.map((_, j) => `L${j + 1}`).join(' | ')} |\n|---|${base?.matrix.map(() => '---').join('|')}|\n`;
if (base) base.matrix.forEach((row, i) => { md += `| L${i + 1} | ${row.map(v => (v == null || Number.isNaN(v) ? '–' : pct(v))).join(' | ')} |\n`; });
writeFileSync(`${dir}/SUMMARY.md`, md);
console.log(md);
