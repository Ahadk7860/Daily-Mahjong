// The coach's reading of a finished American hand: every decision one seat made (each Charleston
// pass, the vote, every discard, call and joker trade), graded against what a Master-level player
// would have done from the same chair.
//
// Like the Hong Kong review (../review.ts), the hand is rebuilt from its log and stopped before
// each of the player's moves. The grade uses only what that seat could see (advice.ts); `hidden`
// holds what turned out to matter once all hands are open, and never changes a grade.
//
// What this reading is, and is not: it measures a move by how far it leaves the hand from the
// nearest hands on the card, how many near hands still want each tile, and which tiles players
// with two or more exposures need. It does not simulate future draws, it cannot know what the
// neighbours collect during the Charleston, and a concealed opponent gives it nothing to read.
// The sentences say so where it matters.
//
// Built into american/rules/review.js and loaded only when a player opens a review.
import { AmericanGame, CARD, FLOWER, JOKER, amKindOf, faceName, faceOf, findWin,
  discardLoss, nearestHands, passCost, readCalls, readDiscards, readPass, readSwap, readVote } from '@daily-mahjong/engine/american';
import type { AmAction, AmEvent, AmHandLog, AmView, DiscardRead, Sight } from '@daily-mahjong/engine/american';

export const AM_REVIEW_VERSION = 1;

export type Grade = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';
export const GRADES: readonly Grade[] = ['best', 'good', 'inaccuracy', 'mistake', 'blunder'];
const GRADE_WORTH: Record<Grade, number> = { best: 1, good: 0.9, inaccuracy: 0.6, mistake: 0.25, blunder: 0 };

export type AmReviewTag =
  | 'passed-win'        // Mahjong was on offer and not taken
  | 'am-slower'         // the discard left the hand further from Mahjong than it had to be
  | 'am-fewer-hands'    // same distance, but the tile was one several near hands wanted
  | 'am-threw-joker'    // a joker thrown while a near hand could use it
  | 'am-danger'         // a tile a player with two or more exposures may need, thrown from a far hand
  | 'am-missed-call'    // let a tile go that would have brought the hand close
  | 'am-empty-call'     // called without getting closer, and locked the hand to the exposure
  | 'am-joker-waste'    // used more jokers in an exposure than it needed
  | 'am-missed-joker'   // a free joker trade was on offer and not made
  | 'am-bad-trade'      // traded away a tile the hand needs in a pair or single
  | 'am-passed-needed'  // Charleston: passed a tile the nearest hand uses
  | 'am-passed-useful'  // Charleston: passed tiles near hands wanted while keeping ones they did not
  | 'am-broke-pair'     // Charleston: split a pair a near hand needs (jokers cannot remake it)
  | 'am-second'         // the vote: asked for more passing with a strong hand, or stopped with a weak one
  | 'dealt-in';         // outcome, not a judgement

export type AmMove =
  | { type: 'discard'; face: number }
  | { type: 'pass3'; faces: number[] }
  | { type: 'vote'; go: boolean }
  | { type: 'call'; size: number; jokers: number }
  | { type: 'swap'; face: number }
  | { type: 'win' | 'pass' };

export interface AmOptionFacts { face: number; away: number; hand: string | null; wanted: 'none' | 'some' | 'much'; hot: boolean; left: number }
export interface NearHand { id: string; section: string; value: number; concealed: boolean; away: number }

export interface AmDecisionReview {
  step: number;                  // index into log.actions
  n: number;                     // the player's nth decision this hand, from 1
  when: 'charleston' | 'vote' | 'turn' | 'claim';
  wallLeft: number;
  hand: number[];                // concealed tile kinds, sorted
  melds: { face: number; kinds: number[] }[];
  drawn: number | null;          // kind just picked, on a turn
  offered: { kind: number; from: number } | null;
  pass: { step: number; dir: string; blind: boolean; courtesy: boolean } | null;
  near: NearHand[];              // the hands these tiles were nearest to at this moment
  played: AmMove;
  best: AmMove;
  grade: Grade;
  loss: number;                  // how far short of the best move, in tiles (0 = none)
  tags: AmReviewTag[];
  options: AmOptionFacts[];      // discards only
  hidden: { seat: number; waits: number[] }[];
  text: string;
}

export interface AmHandReview {
  v: number;
  variant: 'american';
  seat: number;
  minFaan: 0;
  decisions: AmDecisionReview[];
  counts: Record<Grade, number>;
  accuracy: number;
  keys: number[];
  result: { type: 'win' | 'draw'; won: boolean; dealtIn: boolean; winner: number | null; selfDraw: boolean; faan: number; delta: number; hand: string | null; value: number; jokerless: boolean };
  tilesFromWin: number;
  plan: { start: NearHand[]; end: NearHand | null };   // nearest hands when play began, and at the end
  summary: string;
  limits: string;                // what this reading cannot see, in one sentence for the page
}

export const AM_REVIEW_LIMITS = 'Your coach measures each move by how close it leaves you to the hands on the card and by the tiles in view. It does not look ahead at future picks, cannot know what other players collect during the Charleston, and can only read an opponent from the groups they have exposed.';

const SIZE: Record<number, string> = { 3: 'pung', 4: 'kong', 5: 'quint', 6: 'sextet' };
const DIR: Record<string, string> = { right: 'to the right', across: 'across', left: 'to the left' };
const awayText = (n: number): string => n <= 0 ? 'Mahjong' : n === 1 ? '1 tile from Mahjong' : `${n} tiles from Mahjong`;
const the = (f: number): string => `the ${faceName(f)}`;
const The = (f: number): string => `The ${faceName(f)}`;
const list = (faces: number[]): string => {
  const names = faces.map(faceName);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};
const handName = (id: string | null): string => { const h = CARD.find(x => x.id === id); return h ? `${h.section} ${h.id}` : 'your nearest hand'; };
const near = (counts: number[], exposures: { face: number; n: number }[], limit = 3): NearHand[] =>
  nearestHands(counts, exposures, limit).map(r => ({ id: r.hand.id, section: r.hand.section, value: r.hand.value, concealed: r.hand.concealed, away: r.away }));

function sightOf(g: AmericanGame, p: number): Sight {
  return { counts: g.counts(p), exposures: g.exposures(p), seen: g.seenCounts(p), others: [1, 2, 3].map(d => g.exposures((p + d) % 4)) };
}

function gradeFor(loss: number): Grade {
  return loss <= 0.02 ? 'best' : loss <= 0.14 ? 'good' : loss <= 0.5 ? 'inaccuracy' : loss <= 1.3 ? 'mistake' : 'blunder';
}

const facts = (o: DiscardRead, top: number): AmOptionFacts =>
  ({ face: o.face, away: o.away, hand: o.hand, wanted: o.keep < 0.05 ? 'none' : o.keep < 0.5 * top ? 'some' : 'much', hot: o.hot, left: o.left });

// The faces that would give seat o Mahjong right now.
function waitsOf(g: AmericanGame, o: number): number[] {
  const counts = g.counts(o), ex = g.exposures(o), out: number[] = [];
  if (nearestHands(counts, ex, 1)[0]?.away !== 1) return out;
  for (let f = 0; f < 35; f++) {
    counts[f]++;
    if (findWin(counts, ex)) out.push(f);
    counts[f]--;
  }
  return out;
}

type Draft = Pick<AmDecisionReview, 'when' | 'drawn' | 'offered' | 'pass' | 'played' | 'best' | 'grade' | 'loss' | 'tags' | 'options' | 'hidden' | 'text'>;
const blank = { drawn: null, offered: null, pass: null, options: [] as AmOptionFacts[], hidden: [] as AmDecisionReview['hidden'] };

function reviewPass(g: AmericanGame, p: number, a: Extract<AmAction, { type: 'pass3' }>): Draft {
  const c = g.legalActions(p)!.charleston!;
  const s = sightOf(g, p);
  const faces = a.tiles.map(pid => faceOf(amKindOf(g.uidOf[pid]))).sort((x, y) => x - y);
  const r = readPass(s, c.min, c.blind);
  const courtesy = c.step === 6;
  const pass = { step: c.step, dir: c.dir, blind: c.blind, courtesy };
  const played: AmMove = { type: 'pass3', faces }, best: AmMove = { type: 'pass3', faces: r.best.slice().sort((x, y) => x - y) };
  const base = { ...blank, when: 'charleston' as const, pass, played, best };
  const what = courtesy ? 'courtesy pass' : `pass ${DIR[c.dir]}`;
  const same = faces.join() === (best as { faces: number[] }).faces.join();
  if (same) {
    return { ...base, grade: 'best', loss: 0, tags: [], text: faces.length
      ? `Best ${what}. None of your near hands use ${list(faces)}.`
      : courtesy ? 'Right to offer nothing: your near hands use every tile you hold.' : 'Right to pass blind: your near hands use every tile you hold, so you sent on tiles you were handed instead.' };
  }
  const keepOf = (f: number): number => r.order.find(t => t.face === f)?.keep ?? 0;
  const mine = passCost(s, faces), theirs = passCost(s, r.best);
  const extra = mine - theirs;
  const tags: AmReviewTag[] = [];
  // A pair a near hand needs cannot be rebuilt with jokers.
  const broke = [...new Set(faces)].filter(f => s.counts[f] >= 2 && s.counts[f] - faces.filter(x => x === f).length < 2 && keepOf(f) > 0.2);
  if (broke.length) tags.push('am-broke-pair');
  const hint = r.best.length ? `The coach would pass ${list(r.best)}` : courtesy ? 'The coach would offer nothing' : 'The coach would pass blind and keep the hand whole';
  if (extra >= 1) {
    tags.unshift('am-passed-needed');
    const far = r.away >= 6;
    const grade: Grade = extra >= 2 && !far ? 'blunder' : far && extra === 1 ? 'inaccuracy' : 'mistake';
    const needed = faces.filter(f => keepOf(f) > 0.2);
    return { ...base, grade, loss: grade === 'blunder' ? extra : grade === 'mistake' ? 1 : 0.4, tags,
      text: `${needed.length ? `${list([...new Set(needed)])} ${needed.length === 1 ? 'was a tile' : 'were tiles'}` : 'You passed tiles'} ${handName(r.hand)} uses: this pass left you ${extra} tile${extra === 1 ? '' : 's'} further from it.`
        + `${broke.length ? ` Splitting the pair of ${list(broke)} hurts most, because a joker can never stand in a pair.` : ''} ${hint}.`
        + `${far ? ' This early the hand is still open, so it is a small slip.' : ''}` };
  }
  // Nothing the nearest hand needed left: compare how much the other near hands wanted what went.
  const n = Math.min(faces.length, r.best.length);
  const top = Math.max(...r.order.map(t => t.keep), 1e-9);
  const sum = (fs: number[]): number => fs.slice().sort((x, y) => keepOf(x) - keepOf(y)).slice(0, n).reduce((t, f) => t + keepOf(f), 0);
  const rel = n ? Math.max(0, (sum(faces) - sum(r.best)) / (top * n)) : 0;
  if (rel > 0.15) {
    tags.push('am-passed-useful');
    const kept = r.best.filter(f => !faces.includes(f));
    return { ...base, grade: 'inaccuracy', loss: 0.35, tags,
      text: `This ${what} cost your nearest hand nothing, but other hands you are close to wanted ${list(faces.filter(f => keepOf(f) > 0.2).slice(0, 3)) || 'those tiles'}. ${hint}${kept.length ? `, which nothing near you uses` : ''}. Keeping a second hand alive matters this early.` };
  }
  return { ...base, grade: faces.length === r.best.length ? 'good' : 'good', loss: 0.05, tags: [],
    text: faces.length < r.best.length ? `Fine. ${hint}, but holding on costs little.` : `Good. ${hint}, but there is little in it.` };
}

function reviewVote(g: AmericanGame, p: number, a: Extract<AmAction, { type: 'vote' }>): Draft {
  const v = readVote(sightOf(g, p));
  const base = { ...blank, when: 'vote' as const, played: { type: 'vote', go: a.go } as AmMove, best: { type: 'vote', go: v.go } as AmMove };
  if (a.go === v.go) {
    return { ...base, grade: 'best', loss: 0, tags: [], text: a.go
      ? `Right to ask for a second Charleston: at ${awayText(v.away)} your hand had the most to gain from three more passes.`
      : `Right to stop: at ${awayText(v.away)} more passing could have cost you tiles you need.` };
  }
  if (a.go && v.away <= 3) {
    return { ...base, grade: 'inaccuracy', loss: 0.3, tags: ['am-second'],
      text: `You were already ${awayText(v.away)}. A second Charleston makes you pass up to nine more tiles, and a hand this close has few to spare. The coach would stop. (It only happens if all four players say yes.)` };
  }
  if (!a.go && v.away >= 6) {
    return { ...base, grade: 'inaccuracy', loss: 0.3, tags: ['am-second'],
      text: `Your hand was still ${awayText(v.away)}. Three more passes could only have helped it, so the coach would say yes.` };
  }
  return { ...base, grade: 'good', loss: 0.05, tags: [], text: `A judgment call at ${awayText(v.away)}. The coach would ${v.go ? 'say yes' : 'stop'}, but it is close.` };
}

function reviewDiscard(g: AmericanGame, p: number, a: Extract<AmAction, { type: 'discard' }>, names: string[]): Draft {
  const o = g.legalActions(p)!;
  const face = faceOf(amKindOf(g.uidOf[a.tile]));
  const drawn = g.justDrew && g.justDrew.p === p ? amKindOf(g.justDrew.uid) : null;
  const played: AmMove = { type: 'discard', face };
  const base = { ...blank, when: 'turn' as const, drawn, played };
  if (o.win !== undefined) {
    return { ...base, best: { type: 'win' }, grade: 'blunder', loss: 3, tags: ['passed-win'],
      text: `You had Mahjong here: ${handName(o.hand ?? null)}, worth ${o.win}, self-picked so everyone pays double. Throwing ${the(face)} gave it up. When the Mahjong button lights, press it.` };
  }
  const s = sightOf(g, p);
  for (const sw of o.swaps ?? []) {
    const f = faceOf(amKindOf(g.uidOf[sw.tile]));
    if (!readSwap(s, f).take) continue;
    return { ...base, best: { type: 'swap', face: f }, grade: 'mistake', loss: 1, tags: ['am-missed-joker'],
      text: `A free joker was on offer. ${sw.seat === p ? 'Your own' : `${names[sw.seat]}'s`} exposure of ${faceName(f)} holds a joker, and you held the real ${faceName(f)}: trading them before you throw costs nothing and a joker fits any group of three or more.` };
  }
  const options = readDiscards(s);
  const top = options[0], mine = options.find(x => x.face === face)!;
  const scale = Math.max(...options.filter(x => x.face !== JOKER).map(x => x.keep), 1e-9);
  const { tiles, rel } = discardLoss(options, face);
  const tags: AmReviewTag[] = [];
  let grade: Grade, loss: number, text: string;
  const stay = (x: DiscardRead): string => `${awayText(x.away)}${x.hand ? ` on ${handName(x.hand)}` : ''}`;
  if (face === top.face || (tiles === 0 && rel <= 0.02 && !(mine.hot && !top.hot))) {
    grade = face === top.face ? 'best' : 'good'; loss = face === top.face ? 0 : 0.05;
    text = face === top.face ? `Best move. ${mine.keep < 0.05 ? `None of your near hands use ${the(face)}` : `${The(face)} helps your hand the least`}, and you stay ${stay(mine)}.`
      : `Good. The coach slightly prefers throwing ${the(top.face)}, but it is close.`;
  } else if (face === JOKER) {
    grade = 'blunder'; loss = Math.max(2, tiles); tags.push('am-threw-joker');
    text = `You threw a joker while your near hands still had groups it could fill. A thrown joker is dead: nobody may call it, and it is the one tile that fits almost anywhere. Throwing ${the(top.face)} kept you ${stay(top)}.`;
  } else if (tiles >= 1) {
    grade = tiles >= 2 ? 'blunder' : 'mistake'; loss = tiles; tags.push('am-slower');
    text = `Throwing ${the(face)} leaves you ${stay(mine)}. Throwing ${the(top.face)} keeps you ${stay(top)}${top.keep < 0.05 ? ', and none of your near hands use it' : ''}.`;
  } else if (mine.hot && !top.hot) {
    grade = 'inaccuracy'; loss = 0.4; tags.push('am-danger');
    const who = [1, 2, 3].map(d => (p + d) % 4).filter(q => g.melds[q].length >= 2).sort((x, y) => g.melds[y].length - g.melds[x].length)[0];
    text = `${names[who]} is showing ${g.melds[who].length} groups, and ${the(face)} is a tile the hands that fit them still need. You were still ${awayText(mine.away)}, so ${the(top.face)} was the safer throw and cost your hand nothing.`;
  } else {
    grade = rel <= 0.12 ? 'good' : rel <= 0.45 ? 'inaccuracy' : 'mistake';
    loss = grade === 'good' ? 0.08 : grade === 'inaccuracy' ? 0.35 : 0.8;
    if (grade !== 'good') tags.push('am-fewer-hands');
    text = grade === 'good' ? `Good. The coach slightly prefers throwing ${the(top.face)}, but it is close.`
      : `You stay ${awayText(mine.away)} either way, but ${the(face)} is a tile more of your near hands use. Throwing ${the(top.face)} keeps those hands open${top.keep < 0.05 ? ': nothing near you uses it' : ''}.`;
  }
  const order = [top, ...(mine === top ? [] : [mine]), ...options.filter(x => x !== top && x !== mine)].slice(0, 4);
  const hidden: AmDecisionReview['hidden'] = [];
  if (grade !== 'best' && grade !== 'good') {
    for (let q = 0; q < 4; q++) { if (q === p) continue; const waits = waitsOf(g, q); if (waits.length) hidden.push({ seat: q, waits }); }
  }
  return { ...base, best: { type: 'discard', face: top.face }, grade, loss: Math.round(loss * 100) / 100, tags, options: order.map(x => facts(x, scale)), hidden, text };
}

function reviewSwap(g: AmericanGame, p: number, a: Extract<AmAction, { type: 'swap' }>): Draft {
  const face = faceOf(amKindOf(g.uidOf[a.tile]));
  const r = readSwap(sightOf(g, p), face);
  const drawn = g.justDrew && g.justDrew.p === p ? amKindOf(g.justDrew.uid) : null;
  const base = { ...blank, when: 'turn' as const, drawn, played: { type: 'swap', face } as AmMove };
  if (r.take) return { ...base, best: { type: 'swap', face }, grade: 'best', loss: 0, tags: [], text: `Good trade. Your ${faceName(face)} for a joker: the joker fits any group of three or more, and you are ${awayText(r.away)}.` };
  return { ...base, best: { type: 'pass' }, grade: 'inaccuracy', loss: 0.4, tags: ['am-bad-trade'],
    text: `This trade set you back: your nearest hand needs ${the(face)} in a pair or as a single, where a joker cannot stand. You went from ${awayText(r.before)} to ${awayText(r.away)}.` };
}

function reviewClaim(g: AmericanGame, p: number, a: AmAction, names: string[]): Draft {
  const claim = g.claim!;
  const kind = amKindOf(claim.uid), face = faceOf(kind);
  const o = g.legalActions(p)!;
  const who = names[claim.from];
  const moveOf = (x: AmAction): AmMove => x.type === 'call' ? { type: 'call', size: x.size, jokers: x.jokers } : { type: x.type as 'win' | 'pass' };
  const base = { ...blank, when: 'claim' as const, offered: { kind, from: claim.from }, played: moveOf(a) };
  if (o.win !== undefined) {
    if (a.type === 'win') return { ...base, best: { type: 'win' }, grade: 'best', loss: 0, tags: [], text: `You called Mahjong on ${who}'s ${faceName(face)}. Always right.` };
    return { ...base, best: { type: 'win' }, grade: 'blunder', loss: 3, tags: ['passed-win'],
      text: `${who}'s ${faceName(face)} gave you Mahjong: ${handName(o.hand ?? null)}, worth ${o.win}. Letting Mahjong go is the costliest move there is.` };
  }
  const s = sightOf(g, p);
  const r = readCalls(s, face, o.calls ?? []);
  const want: AmMove = r.best ? { type: 'call', size: r.best.size, jokers: r.best.jokers } : { type: 'pass' };
  if (a.type === 'call') {
    const mine = r.calls.find(c => c.size === a.size)!;
    if (!mine.closer) {
      return { ...base, best: want, grade: 'mistake', loss: 0.8, tags: ['am-empty-call'],
        text: `Calling ${the(face)} for a ${SIZE[a.size]} did not bring you closer: you were ${awayText(r.away)} before and ${awayText(mine.away)} after. It also showed the table part of your hand and ruled out every hand that does not hold that ${SIZE[a.size]}, concealed hands included.${r.best ? ` A ${SIZE[r.best.size]} was the call to make.` : ' Passing was better.'}` };
    }
    if (a.jokers > mine.jokers) {
      return { ...base, best: want, grade: 'inaccuracy', loss: 0.4, tags: ['am-joker-waste'],
        text: `The call was right, but you put ${a.jokers} joker${a.jokers === 1 ? '' : 's'} into the ${SIZE[a.size]} when ${mine.jokers ? `${mine.jokers} was enough` : 'you held the real tiles'}. Keep jokers in your hand: they can finish any other group, and an exposed joker can be traded away by another player.` };
    }
    const same = r.best!.size === a.size;
    return { ...base, best: want, grade: same ? 'best' : 'good', loss: same ? 0 : 0.1, tags: [],
      text: same ? `Good call. The ${SIZE[a.size]} of ${faceName(face)} puts you ${awayText(mine.away)}${mine.hand ? ` on ${handName(mine.hand)}` : ''}.`
        : `Fine. The coach would call it for a ${SIZE[r.best!.size]} instead, but both bring you closer.` };
  }
  // The player passed.
  if (!r.best) return { ...base, best: want, grade: 'best', loss: 0, tags: [], text: `Right to let ${the(face)} go: calling would not have brought you closer, and it would have shown your tiles.` };
  if (r.best.away > 3) {
    return { ...base, best: want, grade: 'good', loss: 0.1, tags: [],
      text: `A judgment call. Taking ${who}'s ${faceName(face)} for a ${SIZE[r.best.size]} would have left you ${awayText(r.best.away)}, but this far out many players stay concealed and keep their choice of hands. The coach would call.` };
  }
  const close = r.best.away <= 2;
  return { ...base, best: want, grade: close ? 'mistake' : 'inaccuracy', loss: close ? 0.9 : 0.4, tags: ['am-missed-call'],
    text: `Taking ${who}'s ${faceName(face)} for a ${SIZE[r.best.size]} would have put you ${awayText(r.best.away)}${r.best.hand ? ` on ${handName(r.best.hand)}` : ''}. Passing left you ${awayText(r.away)}. This close, the tile is worth more than keeping your hand hidden.` };
}

function setUp(log: AmHandLog): AmericanGame {
  const g = new AmericanGame({ seed: log.seed, dealer: log.setup.dealer, charleston: log.setup.charleston !== false });
  g.scores = log.setup.scores.slice();
  g.handCount = log.setup.handCount;
  return g;
}

/**
 * Grade every decision `seat` made in a finished American hand.
 * Throws if the log does not replay on this engine version.
 */
export function reviewAmHand(log: AmHandLog, seat: number, names: string[] = ['East', 'South', 'West', 'North']): AmHandReview {
  const g = setUp(log);
  g.startHand(log.seed);
  g.advance();
  const decisions: AmDecisionReview[] = [];
  let start: NearHand[] | null = null;
  log.actions.forEach(([p, a], step) => {
    if (p === seat) {
      const kinds = g.hands[seat].map(amKindOf).sort((x, y) => x - y);
      const where = { step, n: decisions.length + 1, wallLeft: g.wall.length, hand: kinds,
        melds: g.melds[seat].map(m => ({ face: m.face, kinds: m.tiles.map(amKindOf) })), near: near(g.counts(seat), g.exposures(seat)) };
      let d: Draft | null = null;
      if (g.phase === 'charleston') d = a.type === 'vote' ? reviewVote(g, seat, a) : a.type === 'pass3' ? reviewPass(g, seat, a) : null;
      else if (g.phase === 'discard' && g.turn === seat) {
        if (!start) start = where.near;
        if (a.type === 'discard') d = reviewDiscard(g, seat, a, names);
        else if (a.type === 'swap') d = reviewSwap(g, seat, a);
        else if (a.type === 'win') d = { ...blank, when: 'turn', drawn: g.justDrew ? amKindOf(g.justDrew.uid) : null, played: { type: 'win' }, best: { type: 'win' }, grade: 'best', loss: 0, tags: [], text: 'You declared Mahjong on your own pick. Always right.' };
      } else if (g.phase === 'claim' && g.legalActions(seat)) d = reviewClaim(g, seat, a, names);
      if (d) decisions.push({ ...where, ...d });
    }
    g.apply(p, a);
    g.advance();
  });

  const r = g.result;
  const dealtIn = !!r && r.type === 'win' && r.from === seat && !r.selfDraw;
  if (dealtIn) {
    const last = [...decisions].reverse().find(d => d.played.type === 'discard');
    if (last) {
      last.tags.push('dealt-in');
      const sound = last.grade === 'best' || last.grade === 'good';
      last.text += ` ${names[r!.winner!]} called Mahjong on this tile.${sound ? ' Nothing you could see said to hold it: this one was bad luck, not a mistake.' : ''}`;
    }
  }
  for (const d of decisions) {
    if (!d.hidden.length) continue;
    d.text += ` What you could not see: ${d.hidden.map(h => `${names[h.seat]} was already waiting on ${h.waits.map(faceName).join(' or ')}`).join('; ')}.`;
  }

  const counts = { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 } as Record<Grade, number>;
  for (const d of decisions) counts[d.grade]++;
  const accuracy = decisions.length ? Math.round(100 * decisions.reduce((n, d) => n + GRADE_WORTH[d.grade], 0) / decisions.length) : 100;
  const keys = decisions.map((_, i) => i).filter(i => decisions[i].loss > 0.14).sort((x, y) => decisions[y].loss - decisions[x].loss || x - y).slice(0, 3);
  const won = !!r && r.type === 'win' && r.winner === seat;
  const result = { type: (r?.type ?? 'draw') as 'win' | 'draw', won, dealtIn, winner: r?.type === 'win' ? r.winner! : null, selfDraw: !!r?.selfDraw,
    faan: r?.unit ?? 0, delta: r?.deltas[seat] ?? 0, hand: r?.hand ?? null, value: r?.value ?? 0, jokerless: !!r?.jokerless };
  const endNear = near(g.counts(seat), g.exposures(seat), 1)[0] ?? null;
  const tilesFromWin = won ? 0 : endNear ? endNear.away : 14;
  const slips = counts.inaccuracy + counts.mistake + counts.blunder;
  const outcome = won ? `You made Mahjong with ${handName(result.hand)}, worth ${result.value}${result.jokerless ? ', doubled for no jokers' : ''}.`
    : result.type === 'draw' ? 'Wall game: nobody made Mahjong.'
    : dealtIn ? `${names[result.winner!]} called Mahjong on your discard.` : `${names[result.winner!]} made Mahjong${result.selfDraw ? ', self-picked' : ''}.`;
  const verdict = !decisions.length ? 'You had no decisions to make.'
    : !slips ? `All ${decisions.length} of your decisions were sound.`
    : `${decisions.length - slips} of your ${decisions.length} decisions were sound; ${slips} could have been better.`;
  void gradeFor; void FLOWER;
  return { v: AM_REVIEW_VERSION, variant: 'american', seat, minFaan: 0, decisions, counts, accuracy, keys, result, tilesFromWin,
    plan: { start: start ?? near(g.counts(seat), g.exposures(seat)), end: endNear }, summary: `${outcome} ${verdict}`, limits: AM_REVIEW_LIMITS };
}

export function amMoveText(m: AmMove): string {
  return m.type === 'discard' ? `throw ${faceName(m.face)}` : m.type === 'pass3' ? (m.faces.length ? `pass ${m.faces.map(faceName).join(', ')}` : 'pass none of your own tiles')
    : m.type === 'vote' ? (m.go ? 'vote for a second Charleston' : 'vote to stop') : m.type === 'call' ? `call a ${SIZE[m.size]}${m.jokers ? ` with ${m.jokers} joker${m.jokers === 1 ? '' : 's'}` : ''}`
    : m.type === 'swap' ? `trade ${faceName(m.face)} for a joker` : m.type === 'win' ? 'call Mahjong' : 'pass';
}

/** The review as a fact sheet in words for the coach's language model. Every tile is already named. */
export function amReviewFacts(review: AmHandReview, names: string[] = ['East', 'South', 'West', 'North']): Record<string, unknown> {
  const nh = (h: NearHand) => `${h.section} ${h.id} (worth ${h.value}${h.concealed ? ', concealed' : ''}), ${awayText(h.away)}`;
  return {
    game: 'American Mahjong, played from the Cloud Mahjong Card (our own card of 43 hands)',
    houseRules: 'A hand wins only if it is on the card. Charleston before play (jokers are never passed). No chows. Calls for a pung, kong, quint or sextet, or for Mahjong; concealed (C) hands call only for Mahjong. Jokers fill groups of three or more, never a pair or single; a thrown joker is dead; a joker in any exposure can be traded for the real tile on your turn. On a thrown tile the thrower pays double the hand value and the others single; self-picked, everyone pays double; a jokerless hand doubles again.',
    whatTheCoachCannotSee: review.limits,
    result: review.summary,
    points: review.result.delta,
    tilesFromMahjongAtTheEnd: review.tilesFromWin,
    nearestHandsWhenPlayBegan: review.plan.start.map(nh),
    nearestHandAtTheEnd: review.plan.end ? nh(review.plan.end) : null,
    accuracy: review.accuracy,
    decisions: review.decisions.length,
    grades: review.counts,
    opponents: names.filter((_, p) => p !== review.seat),
    notSound: review.decisions.filter(d => d.grade !== 'best' && d.grade !== 'good').map(d => ({
      decision: d.n,
      moment: d.when === 'charleston' ? (d.pass?.courtesy ? 'courtesy pass' : `Charleston pass ${DIR[d.pass?.dir ?? 'across']}${d.pass?.blind ? ' (blind pass allowed)' : ''}`) : d.when === 'vote' ? 'vote on a second Charleston' : d.when === 'claim' ? 'a thrown tile on offer' : 'own turn',
      tilesLeftInWall: d.wallLeft,
      grade: d.grade,
      hand: d.hand.map(k => faceName(faceOf(k))).join(', '),
      exposed: d.melds.map(m => `${SIZE[m.kinds.length] ?? 'group'} of ${faceName(m.face)}`),
      nearestHands: d.near.map(nh),
      ...(d.offered ? { offered: `${faceName(faceOf(d.offered.kind))} from ${names[d.offered.from]}` } : {}),
      played: amMoveText(d.played),
      coachPrefers: amMoveText(d.best),
      tags: d.tags,
      why: d.text,
    })),
  };
}

// ---- Replay ----

export interface AmReplayStep { index: number; by: number | null; action: AmAction | null; events: AmEvent[]; view: AmView }
export interface AmReplay { steps: AmReplayStep[]; result: AmView['result']; scores: number[] }

/** The hand one action at a time, all four hands shown. Throws if the log does not replay. */
export function replayAmHand(log: AmHandLog): AmReplay {
  const g = setUp(log);
  const steps: AmReplayStep[] = [];
  steps.push({ index: 0, by: null, action: null, events: [g.startHand(log.seed), ...g.advance()], view: g.view(-1, true) });
  log.actions.forEach(([p, action], i) => {
    const events = [...g.apply(p, action), ...g.advance()];
    steps.push({ index: i + 1, by: p, action, events, view: g.view(-1, true) });
  });
  return { steps, result: g.view(-1).result, scores: g.scores.slice() };
}
