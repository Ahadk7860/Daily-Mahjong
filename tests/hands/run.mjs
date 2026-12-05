// Runs the 100 fixed test hands in hands.json against the rules engine.
// Usage: node tests/hands/run.mjs [path/to/engine.js] [--only ID,ID] [--verbose]
// Exit code 1 if any hand fails. Hands marked `pending` are listed but do not fail the run.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const enginePath = resolve(args.find(a => !a.startsWith('--') && !/^[A-Z]\d+(,|$)/.test(a)) || resolve(here, '../../rules/engine.js'));
const onlyArg = args.indexOf('--only');
const only = onlyArg >= 0 ? new Set(args[onlyArg + 1].split(',')) : null;
const verbose = args.includes('--verbose');
if (!existsSync(enginePath)) { console.error(`Engine not found at ${enginePath}. Pass its path: node tests/hands/run.mjs path/to/engine.js`); process.exit(2); }
const E = await import(pathToFileURL(enginePath).href);
const { hands } = JSON.parse(readFileSync(resolve(here, 'hands.json'), 'utf8'));

// ---- Tile codes: 1d-9d dots, 1b-9b bamboo, 1c-9c characters, ew sw ww nw winds,
// rd gd wd dragons, f1-f4 flowers (plum, orchid, bamboo, chrysanthemum), s1-s4 seasons.
const HONORS = { ew: 27, sw: 28, ww: 29, nw: 30, rd: 31, gd: 32, wd: 33 };
const SUIT = { d: 0, b: 1, c: 2 };
export function kindOfCode(code) {
  if (code in HONORS) return HONORS[code];
  let m = /^([1-9])([dbc])$/.exec(code);
  if (m) return SUIT[m[2]] * 9 + Number(m[1]) - 1;
  m = /^([fs])([1-4])$/.exec(code);
  if (m) return 34 + (m[1] === 's' ? 4 : 0) + Number(m[2]) - 1;
  throw new Error(`bad tile code "${code}"`);
}
const codes = s => (s || '').split(/\s+/).filter(Boolean);
const kinds = s => codes(s).map(kindOfCode);
const SEATS = { E: 0, S: 1, W: 2, N: 3 };

function parseMeld(str, take) {
  const [type, code] = str.split(' ');
  const k = kindOfCode(code);
  if (type === 'chow') return { type: 'chow', kind: k, tiles: [take(k), take(k + 1), take(k + 2)], concealed: false, from: null };
  const n = type === 'pung' ? 3 : 4;
  const tiles = Array.from({ length: n }, () => take(k));
  return { type: type === 'pung' ? 'pung' : 'kong', kind: k, tiles, concealed: type === 'ckong', from: null };
}

// ---- Score hands
function runScore(h) {
  const counts = new Array(34).fill(0);
  for (const k of kinds(h.hand)) counts[k]++;
  const melds = h.melds.map(m => parseMeld(m, k => k));
  const s = E.scoreHand({
    concealedCounts: counts, melds, flowers: kinds(h.flowers),
    seatWind: SEATS[h.seat], roundWind: SEATS[h.round], selfDraw: h.win === 'self', winKind: kindOfCode(h.winTile),
    lastTile: !!h.lastTile, kongDraw: !!h.kongDraw, robKong: !!h.robKong, heavenly: !!h.heavenly,
  });
  const got = { complete: !!s.complete, faan: s.complete ? s.faan : 0, parts: s.parts.map(p => p[0]), legal: !!s.complete && s.faan >= h.minFaan };
  const errs = [];
  if (got.complete !== h.expect.complete) errs.push(`complete ${got.complete}, want ${h.expect.complete}`);
  if (got.faan !== h.expect.faan) errs.push(`faan ${got.faan}, want ${h.expect.faan}`);
  diffParts(got.parts, h.expect.parts, errs);
  if (got.legal !== h.expect.legal) errs.push(`legal win ${got.legal}, want ${h.expect.legal}`);
  if (h.expect.deltas) {
    const winner = SEATS[h.seat];
    const d = payDeltas(got.faan, winner, h.win === 'self' ? null : h.from);
    if (!same(d, h.expect.deltas)) errs.push(`payments ${fmt(d)}, want ${fmt(h.expect.deltas)}`);
  }
  return errs;
}

function payDeltas(faan, winner, from) {
  const g = new E.Game({ rng: E.mulberry32(1) });
  g.startHand();
  g._finishWin(winner, { faan, parts: [] }, from, 0);
  return g.result.deltas;
}

// ---- Played scenarios on a rigged wall
function applyRig(g, r, fresh) {
  if (r.dealer != null) g.dealer = r.dealer;
  if (r.roundWind != null) g.roundWind = r.roundWind;
  if (r.dealerPasses != null) g.dealerPasses = r.dealerPasses;
  g.minFaan = r.minFaan ?? 3;
  if (fresh) g.startHand();
  const used = new Array(42).fill(0);
  const take = k => {
    if (k >= 34) { if (used[k]++) throw new Error(`bonus tile ${k} used twice`); return 136 + (k - 34); }
    if (used[k] >= 4) throw new Error(`more than four of tile kind ${k}`);
    return k * 4 + used[k]++;
  };
  g.hands = [0, 1, 2, 3].map(p => kinds(r.hands[p]).map(take));
  g.melds = [0, 1, 2, 3].map(p => ((r.melds || [])[p] || []).map(m => parseMeld(m, take)));
  g.flowers = [0, 1, 2, 3].map(p => kinds((r.flowers || [])[p]).map(take));
  g.discards = [[], [], [], []];
  const head = kinds(r.wall).map(take), tail = kinds(r.tail).map(take);
  g.wall = [...head, ...tail.reverse()];
  g.wallIndex = new Array(144);
  g.wall.forEach((u, i) => { g.wallIndex[u] = 2 * i; }); // one tile per stack: tail order is exact
  g.phase = r.phase;
  g.turn = r.turn ?? g.dealer;
  g.firstTurn = !!r.firstTurn;
  g.canSelfWin = g.canKong = r.phase === 'discard';
  g.justDrew = null; g.lastDiscard = null; g.claim = null; g.result = null;
  g.fromTail = false; g.afterKong = false; g.dealQueue = [];
  g.disconnected = r.disconnected || [];
}

const uidOfKind = (arr, k) => { const u = arr.find(x => E.kindOf(x) === k); if (u == null) throw new Error(`tile ${k} not in hand`); return u; };

function runPlay(h) {
  const g = new E.Game({ rng: E.mulberry32(7) });
  applyRig(g, h.rig, true);
  const errs = [];
  for (const [i, st] of h.steps.entries()) {
    const at = `step ${i + 1} (${st.do || st.check})`;
    let ret;
    if (st.do === 'draw') ret = g.drawStep();
    else if (st.do === 'flowers') { while (g.flowerStep()); }
    else if (st.do === 'discard') ret = g.discard(st.p, uidOfKind(g.hands[st.p], kindOfCode(st.tile)));
    else if (st.do === 'kong') ret = g.declareKong(st.p, kindOfCode(st.tile));
    else if (st.do === 'selfWin') ret = g.declareSelfWin(st.p);
    else if (st.do === 'nextHand') { g.nextHand(); applyRig(g, st.rig, false); }
    else if (st.do === 'claims') {
      const dec = [];
      for (const [q, d] of Object.entries(st.decisions)) dec[q] = typeof d === 'string' ? { type: d } : { type: d.type, kinds: kinds(d.kinds) };
      ret = g.resolveClaims(dec);
    } else if (st.do === 'auto') {
      if (typeof g.autoPlay !== 'function') throw new Error('engine has no autoPlay for disconnected seats');
      ret = g.autoPlay();
    } else if (st.check === 'claimOptions') {
      const opts = g.claim ? g.claim.options : [];
      for (const [q, want] of Object.entries(st.expect)) {
        const o = opts[q];
        if (want === null) { if (o) errs.push(`${at}: seat ${q} has options ${JSON.stringify(Object.keys(o))}, want none`); continue; }
        const have = { win: !!(o && o.win), pung: !!(o && o.pung), kong: !!(o && o.kong), chow: !!(o && o.chows) };
        for (const [k, v] of Object.entries(want)) if (have[k] !== v) errs.push(`${at}: seat ${q} ${k} ${have[k]}, want ${v}`);
      }
    } else if (st.check === 'state') {
      const x = st.expect;
      if (x.phase && g.phase !== x.phase) errs.push(`${at}: phase ${g.phase}, want ${x.phase}`);
      if (x.turn != null && g.turn !== x.turn) errs.push(`${at}: turn ${g.turn}, want ${x.turn}`);
      for (const [p, t] of Object.entries(x.meldTypes || {})) if (!same(g.melds[p].map(m => m.type), t)) errs.push(`${at}: seat ${p} melds ${fmt(g.melds[p].map(m => m.type))}, want ${fmt(t)}`);
      for (const [p, n] of Object.entries(x.handSize || {})) if (g.hands[p].length !== n) errs.push(`${at}: seat ${p} holds ${g.hands[p].length}, want ${n}`);
      for (const [p, n] of Object.entries(x.flowerCount || {})) if (g.flowers[p].length !== n) errs.push(`${at}: seat ${p} has ${g.flowers[p].length} flowers, want ${n}`);
    } else if (st.check === 'lastDiscard') {
      const d = g.lastDiscard;
      if (!d || d.p !== st.expect.p || E.kindOf(d.uid) !== kindOfCode(st.expect.tile)) errs.push(`${at}: last discard ${JSON.stringify(d)}, want ${JSON.stringify(st.expect)}`);
    } else throw new Error(`unknown step ${JSON.stringify(st)}`);
    if (st.expect && st.do) for (const [k, v] of Object.entries(st.expect)) if (!ret || ret[k] !== v) errs.push(`${at}: returned ${JSON.stringify(ret)}, want ${k}=${v}`);
  }
  const x = h.expect;
  if (x && x.result) {
    const r = g.result;
    if (!r) errs.push('hand did not end');
    else {
      for (const k of ['type', 'winner', 'from', 'faan']) if (k in x.result && r[k] !== x.result[k]) errs.push(`result ${k} ${r[k]}, want ${x.result[k]}`);
      if (x.result.parts) diffParts(r.parts.map(p => p[0]), x.result.parts, errs);
      if (!same(r.deltas, x.result.deltas)) errs.push(`payments ${fmt(r.deltas)}, want ${fmt(x.result.deltas)}`);
    }
  }
  if (x && x.next) {
    for (const [k, v] of Object.entries(x.next)) { const got = g.next ? g.next[k] : undefined; if (got !== v) errs.push(`next ${k} ${got}, want ${v}`); }
  }
  return errs;
}

function diffParts(got, want, errs) {
  const extra = got.filter(p => !want.includes(p)), missing = want.filter(p => !got.includes(p));
  if (extra.length) errs.push(`unexpected ${extra.map(p => `"${p}"`).join(', ')}`);
  if (missing.length) errs.push(`missing ${missing.map(p => `"${p}"`).join(', ')}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fmt = a => JSON.stringify(a);

let pass = 0, fail = 0, pending = 0;
for (const h of hands) {
  if (only && !only.has(h.id)) continue;
  let errs;
  try {
    errs = h.kind === 'score' ? runScore(h) : h.kind === 'payment'
      ? (d => (same(d, h.expect.deltas) ? [] : [`payments ${fmt(d)}, want ${fmt(h.expect.deltas)}`]))(payDeltas(h.faan, h.winner, h.win === 'self' ? null : h.from))
      : runPlay(h);
  } catch (e) { errs = [`threw: ${e.message}`]; }
  if (h.pending) {
    pending++;
    console.log(`PEND ${h.id} ${h.title} (${h.pending})${verbose && errs.length ? `\n       ${errs.join('\n       ')}` : ''}`);
  } else if (errs.length) {
    fail++;
    console.log(`FAIL ${h.id} ${h.title}\n       ${errs.join('\n       ')}`);
  } else {
    pass++;
    if (verbose) console.log(`ok   ${h.id} ${h.title}`);
  }
}
console.log(`\n${pass} passed, ${fail} failed, ${pending} pending  (engine: ${enginePath})`);
process.exit(fail ? 1 : 0);
