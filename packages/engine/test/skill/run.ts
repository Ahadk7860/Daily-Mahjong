// Skill experiment runner. Spreads jobs over worker threads, then writes one JSON file
// per arm and a markdown summary table.
//
//   node packages/engine/test/skill/run.ts --arms all --matches 25000 --ladder 1500
//   node packages/engine/test/skill/run.ts --arms normal --matches 0 --ladder 1500 --pairs adjacent   (calibration)
//
// Options: --arms a,b|all  --matches N (mixed-table 4-hand matches per arm)  --ladder N (deals per
// ladder pair)  --pairs adjacent|none  --workers N  --out DIR  --mistakes 1,0.5,... (per level)
import { Worker } from 'node:worker_threads';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { gzipSync } from 'node:zlib';
import { ARMS, LEVELS, RULE_ARMS, armById, setMistakes } from './sim.ts';
import { FIELD_TABLES } from './jobs.ts';
import type { Job, LadderOut, MatchOut } from './jobs.ts';
import { armStats, ladderStats } from './stats.ts';
import type { ArmStats } from './stats.ts';

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);
// --arms all | rules (the 8 rules, luck checks, pairs, all-together) | a,b,c
const armArg = args.get('arms') ?? 'all';
const armIds = armArg === 'all' ? ARMS.map(a => a.id) : armArg === 'rules' ? RULE_ARMS : armArg.split(',');
const MATCHES = Number(args.get('matches') ?? 25000);
const LADDER = Number(args.get('ladder') ?? 1500);
const PAIRS = args.get('pairs') ?? 'adjacent';
const WORKERS = Number(args.get('workers') ?? availableParallelism());
const OUT = args.get('out') ?? 'docs/research/skill-experiment/results/stage1';
const RAW = args.get('raw') ?? '/mnt/project-files/skill-experiment/raw';
const mistakes = args.get('mistakes')?.split(',').map(Number);
if (mistakes) setMistakes(mistakes);

class Pool {
  private queue: { job: Job; resolve: (v: LadderOut | MatchOut) => void; reject: (e: Error) => void }[] = [];
  private idle: Worker[] = [];
  private all: Worker[] = [];
  constructor(n: number) {
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./worker.ts', import.meta.url));
      this.all.push(w); this.idle.push(w);
    }
  }
  run(job: Job): Promise<LadderOut | MatchOut> {
    return new Promise((resolve, reject) => { this.queue.push({ job, resolve, reject }); this.pump(); });
  }
  private pump(): void {
    while (this.idle.length && this.queue.length) {
      const w = this.idle.pop()!; const t = this.queue.shift()!;
      w.once('message', (m: { ok: boolean; out?: LadderOut | MatchOut; error?: string }) => {
        this.idle.push(w);
        if (m.ok) t.resolve(m.out!); else t.reject(new Error(m.error));
        this.pump();
      });
      w.postMessage(t.job);
    }
  }
  close(): Promise<number[]> { return Promise.all(this.all.map(w => w.terminate())); }
}

if (MATCHES % 60) throw new Error('--matches must be a multiple of 60');
void FIELD_TABLES;
const pool = new Pool(WORKERS);
mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
const done: ArmStats[] = [];
let normalLadder: ReturnType<typeof ladderStats> | null = null;
const normalFile = `${OUT}/normal.json`;
if (existsSync(normalFile)) normalLadder = (JSON.parse(readFileSync(normalFile, 'utf8')) as ArmStats).ladder;

// Normal first, so duplicate arms can reuse its ladder (rotating seats already cancels deal luck there).
const order = ['normal', ...armIds.filter(a => a !== 'normal')].filter(a => armIds.includes(a));
for (const id of order) {
  const arm = armById(id);
  // Restart-safe: an arm whose results are already written is skipped (pass --force 1 to redo).
  if (MATCHES > 0 && existsSync(`${OUT}/${id}.json`) && !args.get('force')) { console.log(`${arm.label}: already done, skipped`); continue; }
  const ta = Date.now();
  const jobs: Promise<LadderOut | MatchOut>[] = [];
  const CH = 60;                                     // a multiple of FIELD_TABLES
  for (let m = 0; m < MATCHES; m += CH) jobs.push(pool.run({ kind: 'matches', arm: id, from: m, to: Math.min(MATCHES, m + CH), mistakes }));
  const dup = arm.scoring === 'rotate' || arm.scoring === 'field';
  const reuse = dup && normalLadder && !arm.variant;
  if (PAIRS === 'adjacent' && LADDER > 0 && !reuse) {
    // Every neighbouring pair, plus Master vs Beginner and Master vs Medium.
    const pairs: [number, number][] = [...Array.from({ length: LEVELS.length - 1 }, (_, i) => [i + 1, i] as [number, number]), [9, 3], [9, 6]];
    for (const [st, wk] of pairs) for (let d = 0; d < LADDER; d += 100) jobs.push(pool.run({ kind: 'ladder', arm: id, strong: st, weak: wk, from: d, to: Math.min(LADDER, d + 100), mistakes }));
  }
  const outs = await Promise.all(jobs);
  const matchOuts = outs.filter((o): o is MatchOut => o.kind === 'matches');
  const ladderOuts = outs.filter((o): o is LadderOut => o.kind === 'ladder');
  const hands = matchOuts.reduce((a, o) => a + o.hands, 0), wins = matchOuts.reduce((a, o) => a + o.wins, 0);
  const unit = wins ? matchOuts.reduce((a, o) => a + o.winGain, 0) / wins : 1;
  const ladder = reuse ? normalLadder! : ladderStats(ladderOuts, unit);
  if (id === 'normal') normalLadder = ladder;
  if (MATCHES > 0) {
    const st = armStats(arm, matchOuts, ladder);
    done.push(st);
    writeFileSync(`${OUT}/${id}.json`, JSON.stringify(st, null, 1));
    // Raw matches, kept outside the repo so metrics can be recomputed later.
    mkdirSync(RAW, { recursive: true });
    writeFileSync(`${RAW}/${id}.json.gz`, gzipSync(JSON.stringify({ arm: id, recs: matchOuts.flatMap(o => o.recs) })));
    console.log(`${arm.label}: ${hands} match hands, skill share hand ${(100 * st.skillShare.hand).toFixed(1)}% night ${(100 * st.skillShare.night).toFixed(1)}%, ` +
      `Master top-3 of 10 @16 hands ${(100 * st.field[3].top3).toFixed(0)}%, ${((Date.now() - ta) / 1000).toFixed(0)} s`);
  } else {
    writeFileSync(`${OUT}/${id}-ladder.json`, JSON.stringify({ arm: id, mistakes: LEVELS.map(l => l.mistake), ladder }, null, 1));
  }
  for (const l of ladder) console.log(`  ${l.pair}: ${l.edge >= 0 ? '+' : ''}${l.edge.toFixed(2)} pts/hand ±${l.ci95.toFixed(2)} (z ${l.z.toFixed(1)}), win share ${(100 * l.winShare).toFixed(1)}%`);
}
await pool.close();
console.log(`done in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
