// The coach's reading of a finished hand: every decision one seat made, graded against what a
// Master-level player would have done from the same chair.
//
// The hand is rebuilt from its log (seed, setup, actions) and stopped before each of the player's
// moves. At that point the engine works out, from only what that seat could see, how each choice
// leaves the hand: tiles from ready, useful tiles left, the faan route, and how dangerous the
// tile is. The move played is graded by how far it falls short of the best one.
//
// Two things are kept apart, as the coach PRD asks: the grade uses only what the player could see;
// `hidden` holds what turned out to matter once all hands are open (who was already waiting, and on
// what), and never changes a grade.
//
// Everything here is plain numbers and fixed sentences. A language model may reword the facts
// later, but it is never asked to work out tiles.
//
// This module is not part of the table's engine bundle: it is built into rules/review.js and loaded
// only when a player opens a review, so it imports the engine by its package name.
import { Game, MASTER, PAY, botAction, chooseDiscard, countKinds, discardOptions, kindName, kindOf, planValue, scoreHand, shanten, threatOf } from '@daily-mahjong/engine';
import type { Action, DiscardOption, Goal, HandLog } from '@daily-mahjong/engine';

export const REVIEW_VERSION = 1;

export type Grade = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';
export const GRADES: readonly Grade[] = ['best', 'good', 'inaccuracy', 'mistake', 'blunder'];
export const GRADE_LABEL: Record<Grade, string> = { best: 'Best', good: 'Good', inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder' };
// What each grade counts toward the hand's accuracy.
const GRADE_WORTH: Record<Grade, number> = { best: 1, good: 0.9, inaccuracy: 0.6, mistake: 0.25, blunder: 0 };

export type ReviewTag =
  | 'passed-win'      // a win was on offer and not taken
  | 'slower'          // the discard left the hand further from ready than it had to be
  | 'fewer-tiles'     // same distance, fewer tiles that help
  | 'broke-ready'     // a ready hand was on offer and the discard gave it up
  | 'weaker-wait'     // ready either way, but on a wait worth less
  | 'faan-route'      // kept a hand that struggles to reach the faan minimum
  | 'danger'          // pushed a dangerous tile when a safer one cost little
  | 'missed-claim'    // let a tile go that would have brought the hand closer
  | 'empty-claim'     // claimed without getting closer
  | 'opened-hand'     // gave up a concealed hand while still far from ready
  | 'kong'            // a kong that slowed the hand
  | 'dealt-in';       // outcome, not a judgement: this discard gave someone the win

export type Move =
  | { type: 'discard'; kind: number }
  | { type: 'win' | 'pass' | 'pung' }
  | { type: 'kong'; kind?: number }
  | { type: 'chow'; kinds: [number, number] };

/** One discard the player could have made, as the coach saw it. */
export interface OptionFacts {
  kind: number;
  away: number;                  // tiles from ready after throwing it (0 = ready)
  useful: number;                // unseen tiles that would bring the hand a step closer
  route: string;                 // 'the fastest hand', 'all pungs', 'a bamboo flush'
  danger: 'low' | 'medium' | 'high';
  waits?: number[];              // ready hands: the kinds that win
  waitTiles?: number;            // and how many of them are still unseen
  selfDrawOnly?: true;           // the hand only reaches the faan minimum by drawing the tile itself
}

export interface DecisionReview {
  step: number;                  // index into log.actions
  n: number;                     // the player's nth decision this hand, from 1
  when: 'turn' | 'claim';
  wallLeft: number;
  hand: number[];                // concealed kinds, sorted (includes the drawn tile on a turn)
  melds: { type: string; kind: number }[];
  drawn: number | null;          // kind just drawn, on a turn
  offered: { kind: number; from: number } | null;   // the discard on offer, in a claim
  played: Move;
  best: Move;
  grade: Grade;
  loss: number;                  // how far short of the best move, in tiles-from-ready (0 = none)
  tags: ReviewTag[];
  options: OptionFacts[];        // discards only: the best few, always with the one played
  hidden: { seat: number; waits: number[] }[];      // flagged discards only: who was ready, and on what
  text: string;                  // the plain explanation
}

export interface HandReview {
  v: number;
  seat: number;
  minFaan: number;
  decisions: DecisionReview[];
  counts: Record<Grade, number>;
  accuracy: number;              // 0-100
  keys: number[];                // indexes into decisions: the moves that cost most, worst first (at most 3)
  result: { type: 'win' | 'draw'; won: boolean; dealtIn: boolean; winner: number | null; selfDraw: boolean; faan: number; delta: number };
  tilesFromWin: number;          // how many tiles the player still needed when the hand ended (0 = they won, 1 = ready)
  summary: string;
}

const SUIT_NAMES = ['dots', 'bamboo', 'characters'];
const routeName = (goal: Goal): string => goal === 'any' ? 'the fastest hand' : goal === 'pungs' ? 'all pungs' : `a ${SUIT_NAMES[goal]} flush`;
const dangerWord = (d: number): OptionFacts['danger'] => d < 0.15 ? 'low' : d < 0.5 ? 'medium' : 'high';
const away = (n: number): string => n <= 0 ? 'ready to win' : n === 1 ? '1 tile from ready' : `${n} tiles from ready`;
const tiles = (n: number): string => `${n} useful tile${n === 1 ? '' : 's'}`;
const list = (kinds: number[]): string => {
  const names = kinds.map(kindName);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
};
const the = (k: number): string => `the ${kindName(k)}`;
const The = (k: number): string => `The ${kindName(k)}`;
const waiting = (f: OptionFacts): string => `waiting on ${list(f.waits!)} (${f.waitTiles} still unseen${f.selfDrawOnly ? ', and only by drawing it yourself' : ''})`;
const stands = (f: OptionFacts): string => `${away(f.away)} with ${tiles(f.useful)}, playing for ${f.route}`;

function gradeFor(loss: number): Grade {
  return loss <= 0.02 ? 'best' : loss <= 0.14 ? 'good' : loss <= 0.5 ? 'inaccuracy' : loss <= 1.3 ? 'mistake' : 'blunder';
}

// The kinds that would win for seat o right now, counting the faan minimum. With `selfDraw`, kinds
// that only win when drawn (the self-draw faan lifts them over the minimum) count too.
function waitsOf(game: Game, o: number, counts: number[] = countKinds(game.hands[o]), selfDraw = false): number[] {
  const base = { melds: game.melds[o], flowers: game.flowers[o].map(kindOf), seatWind: game.seatWind(o), roundWind: game.roundWind };
  const out: number[] = [];
  for (let t = 0; t < 34; t++) {
    if (counts[t] >= 4) continue;
    counts[t]++;
    const s = scoreHand({ ...base, concealedCounts: counts, selfDraw, winKind: t });
    counts[t]--;
    if (s.complete && s.faan >= game.minFaan) out.push(t);
  }
  return out;
}

function optionFacts(game: Game, p: number, o: DiscardOption, seen: number[]): OptionFacts {
  const facts: OptionFacts = { kind: o.kind, away: o.away, useful: o.useful, route: routeName(o.goal), danger: dangerWord(o.danger) };
  if (o.wait > 0) {
    const counts = countKinds(game.hands[p]);
    counts[o.kind]--;
    facts.waits = waitsOf(game, p, counts, true);
    if (!waitsOf(game, p, counts).length) facts.selfDrawOnly = true;
    // seen counts the tile being thrown as still in hand, which is right: it stays visible on the table.
    facts.waitTiles = facts.waits.reduce((n, k) => n + Math.max(0, 4 - seen[k]), 0);
  }
  return facts;
}

type Draft = Omit<DecisionReview, 'step' | 'n' | 'wallLeft' | 'hand' | 'melds'>;

function reviewDiscard(game: Game, p: number, a: Extract<Action, { type: 'discard' }>, names: string[]): Draft {
  const kind = kindOf(game.uidOf[a.tile]);
  const drawn = game.justDrew && game.justDrew.p === p ? kindOf(game.justDrew.uid) : null;
  const self = game.selfOptions(p);
  const played: Move = { type: 'discard', kind };
  if (self.win) {
    const pts = PAY[Math.min(self.win.faan, PAY.length - 1)] * 6;
    return { when: 'turn', drawn, offered: null, played, best: { type: 'win' }, grade: 'blunder', loss: 3, tags: ['passed-win'], options: [], hidden: [],
      text: `You had a winning hand here: ${self.win.faan} faan, self-drawn, worth ${pts} points. Throwing ${the(kind)} gave it up. When the Win button lights, take it.` };
  }
  const { options, minded } = discardOptions(game, p);
  const seen = game.seenCounts(p);
  const bestKind = kindOf(chooseDiscard(game, p, MASTER));
  const mine = options.find(o => o.kind === kind)!;
  const top = options.find(o => o.kind === bestKind)!;
  const loss = kind === bestKind ? 0 : Math.max(0, mine.score - top.score);
  let grade: Grade = kind === bestKind ? 'best' : gradeFor(loss);
  if (grade === 'best' && kind !== bestKind) grade = 'good';
  const a1 = optionFacts(game, p, mine, seen), b1 = optionFacts(game, p, top, seen);
  const tags: ReviewTag[] = [];
  let text: string;
  if (kind === bestKind) {
    text = mine.wait > 0 ? `Best move. Throwing ${the(kind)} leaves you ready, ${waiting(a1)}.` : `Best move. Throwing ${the(kind)} keeps you ${stands(a1)}.`;
  } else if (grade === 'good') {
    text = `Good. The coach slightly prefers throwing ${the(bestKind)}, but it is close.`;
  } else if (top.wait > 0 && mine.wait <= 0) {
    tags.push('broke-ready');
    text = `Throwing ${the(bestKind)} would have left you ready, ${waiting(b1)}. After ${the(kind)} you still need a tile before you can win.`;
  } else if (top.wait > 0) {
    tags.push('weaker-wait');
    text = `You are ready either way, but the waits differ. Throwing ${the(bestKind)} leaves you ${waiting(b1)}; throwing ${the(kind)} leaves you ${waiting(a1)}. The first is worth more over time.`;
  } else if (mine.away > top.away && (mine.goal === top.goal || mine.value > top.value + 0.5)) {
    tags.push('slower');
    text = `Throwing ${the(kind)} leaves you ${away(mine.away)}. Throwing ${the(bestKind)} keeps you ${stands(b1)}.`;
  } else if (mine.value > top.value + 0.5) {
    tags.push('faan-route');
    text = `After ${the(kind)} the hand struggles to reach the ${game.minFaan} faan it needs to win. Throwing ${the(bestKind)} keeps ${b1.route} open, which gets there, and leaves you ${away(top.away)}.`;
  } else if (minded && mine.danger - top.danger > 0.25 && mine.useful >= top.useful) {
    tags.push('danger');
    const o = [0, 1, 2, 3].filter(q => q !== p).sort((x, y) => threatOf(game, y) - threatOf(game, x))[0];
    text = `${names[o]} looks close to winning (${game.melds[o].length} set${game.melds[o].length === 1 ? '' : 's'} showing), and ${the(kind)} is a ${a1.danger}-danger tile. ${The(bestKind)} was safer and cost your hand little.`;
  } else {
    tags.push('fewer-tiles');
    text = `Throwing ${the(bestKind)} keeps you ${stands(b1)}. Throwing ${the(kind)} leaves you ${stands(a1)}: a weaker shape.`;
  }
  // Up to four choices for the panel: the coach's, the one played, then the next best.
  const order = [top, ...(mine === top ? [] : [mine]), ...options.filter(o => o !== top && o !== mine).sort((x, y) => x.score - y.score)].slice(0, 4);
  const hidden: DecisionReview['hidden'] = [];
  if (grade !== 'best' && grade !== 'good') {
    for (let o = 0; o < 4; o++) {
      if (o === p || shanten(countKinds(game.hands[o]), game.melds[o].length) !== 0) continue;
      const waits = waitsOf(game, o);
      if (waits.length) hidden.push({ seat: o, waits });
    }
  }
  return { when: 'turn', drawn, offered: null, played, best: { type: 'discard', kind: bestKind }, grade, loss: Math.round(loss * 100) / 100, tags,
    options: order.map(o => (o === mine ? a1 : o === top ? b1 : optionFacts(game, p, o, seen))), hidden, text };
}

function sameMove(a: Action, b: Action): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'chow' && b.type === 'chow') return a.kinds[0] === b.kinds[0] && a.kinds[1] === b.kinds[1];
  if (a.type === 'kong' && b.type === 'kong') return a.kind === b.kind;
  return true;
}
const moveOf = (a: Action, game: Game): Move => a.type === 'discard' ? { type: 'discard', kind: kindOf(game.uidOf[a.tile]) } : a as Move;
const CLAIM_WORD: Record<string, string> = { pung: 'a pung', kong: 'a kong', chow: 'a chow' };

// A kong declared on the player's own turn.
function reviewOwnKong(game: Game, p: number, a: Extract<Action, { type: 'kong' }>): Draft {
  const drawn = game.justDrew && game.justDrew.p === p ? kindOf(game.justDrew.uid) : null;
  const want = botAction(game, p, MASTER)!;
  const same = want.type === 'kong';
  return { when: 'turn', drawn, offered: null, played: moveOf(a, game), best: moveOf(want, game), grade: same ? 'best' : 'inaccuracy', loss: same ? 0 : 0.4,
    tags: same ? [] : ['kong'], options: [], hidden: [],
    text: same ? `Good kong of ${kindName(a.kind!)}: an extra draw, and it costs the hand nothing.`
      : `This kong of ${kindName(a.kind!)} takes tiles your hand was using elsewhere and leaves it further from ready. Keeping them was better.` };
}

// The player's answer to someone's discard (or to a kong they could rob).
function reviewClaim(game: Game, p: number, a: Action, names: string[]): Draft {
  const claim = game.claim!;
  const kind = kindOf(claim.uid);
  const opt = claim.options[p]!;
  const offered = { kind, from: claim.from };
  const base = { when: 'claim' as const, drawn: null, offered, played: moveOf(a, game), options: [], hidden: [] };
  if (opt.win) {
    if (a.type === 'win') return { ...base, best: { type: 'win' }, grade: 'best', loss: 0, tags: [], text: `You took the win on ${names[claim.from]}'s ${kindName(kind)}. Always right.` };
    const pts = PAY[Math.min(opt.win.faan, PAY.length - 1)] * 4;
    return { ...base, best: { type: 'win' }, grade: 'blunder', loss: 3, tags: ['passed-win'],
      text: `${names[claim.from]}'s ${kindName(kind)} completed your hand: ${opt.win.faan} faan, worth ${pts} points. Letting a win go is the costliest move there is.` };
  }
  const want = botAction(game, p, MASTER)!;
  const best = moveOf(want, game);
  const counts = countKinds(game.hands[p]);
  const melds = game.melds[p];
  const before = planValue(game, p, counts, melds, MASTER);
  // How the hand stands after a claim, by the same measure the bots use.
  const after = (x: Action): number => {
    const c = counts.slice();
    if (x.type === 'kong') { c[kind] -= 3; return planValue(game, p, c, [...melds, { type: 'kong', kind, concealed: false }], MASTER); }
    if (x.type === 'pung') { c[kind] -= 2; return planValue(game, p, c, [...melds, { type: 'pung', kind, concealed: false }], MASTER); }
    if (x.type === 'chow') { c[x.kinds[0]]--; c[x.kinds[1]]--; return planValue(game, p, c, [...melds, { type: 'chow', kind: Math.min(kind, x.kinds[0]), concealed: false }], MASTER); }
    return before;
  };
  if (sameMove(a, want) || (a.type === 'chow' && want.type === 'chow')) {
    const text = a.type === 'pass' ? `Right to let ${the(kind)} go: taking it would not have helped your hand enough to show your tiles.`
      : `Good claim. Taking ${the(kind)} for ${CLAIM_WORD[a.type]} brings your hand closer to ready.`;
    return { ...base, best, grade: 'best', loss: 0, tags: [], text };
  }
  if (a.type === 'pass') {
    const gain = before - after(want);
    const grade: Grade = gain >= 0.95 ? 'mistake' : 'inaccuracy';
    return { ...base, best, grade, loss: Math.round(Math.min(1.2, Math.max(0.3, gain)) * 100) / 100, tags: ['missed-claim'],
      text: `Taking ${names[claim.from]}'s ${kindName(kind)} for ${CLAIM_WORD[want.type]} would have brought your hand a step closer to ready. Passing left it where it was.` };
  }
  if (want.type === 'pass') {
    const gain = before - after(a);
    const wasConcealed = !melds.some(m => !m.concealed);
    if (gain <= 0.01) {
      return { ...base, best, grade: 'mistake', loss: 0.8, tags: ['empty-claim'],
        text: `Taking ${the(kind)} for ${CLAIM_WORD[a.type]} did not bring you closer to winning, and it showed the table part of your hand${wasConcealed ? ' and gave up the concealed-hand faan' : ''}. Passing was better.` };
    }
    return { ...base, best, grade: 'inaccuracy', loss: 0.35, tags: ['opened-hand'],
      text: wasConcealed
        ? `This ${a.type} moved you forward, but it opened your hand while still far from ready. A concealed hand is worth an extra faan, which doubles what a win pays. The coach would wait.`
        : `This ${a.type} moved you forward a little, but the coach would pass and keep the hand flexible.` };
  }
  // Both claimed, in different ways (a pung where a kong was better, and so on).
  return { ...base, best, grade: 'good', loss: 0.1, tags: [],
    text: `Fine. The coach would take ${the(kind)} for ${CLAIM_WORD[want.type]} instead of ${CLAIM_WORD[a.type]}, but there is little in it.` };
}

/**
 * Grade every decision `seat` made in a finished hand.
 * `names` are the four players' names by seat, used in the sentences.
 * Throws if the log does not replay on this engine version.
 */
export function reviewHand(log: HandLog, seat: number, names: string[] = ['East', 'South', 'West', 'North']): HandReview {
  const g = new Game({ minFaan: log.setup.minFaan, dealer: log.setup.dealer });
  g.roundWind = log.setup.roundWind;
  g.dealerPasses = log.setup.dealerPasses;
  g.streak = log.setup.streak;
  g.scores = log.setup.scores.slice();
  g.handCount = log.setup.handCount;
  g.startHand(log.seed);
  g.advance();
  const decisions: DecisionReview[] = [];
  log.actions.forEach(([p, a], step) => {
    if (p === seat) {
      const where = { step, n: decisions.length + 1, wallLeft: g.wall.length,
        hand: g.hands[seat].map(kindOf).sort((x, y) => x - y), melds: g.melds[seat].map(m => ({ type: m.type, kind: m.kind })) };
      let d: Draft | null = null;
      if (g.phase === 'discard' && g.turn === seat) {
        if (a.type === 'discard') d = reviewDiscard(g, seat, a, names);
        else if (a.type === 'kong') d = reviewOwnKong(g, seat, a);
        else if (a.type === 'win') {
          d = { when: 'turn', drawn: g.justDrew ? kindOf(g.justDrew.uid) : null, offered: null, played: { type: 'win' }, best: { type: 'win' }, grade: 'best', loss: 0,
            tags: [], options: [], hidden: [], text: 'You declared the self-drawn win. Always right.' };
        }
      } else if (g.phase === 'claim' && g.claim?.options[seat]) d = reviewClaim(g, seat, a, names);
      if (d) decisions.push({ ...where, ...d });
    }
    g.apply(p, a);
    g.advance();
  });

  const r = g.result;
  const dealtIn = !!r && r.type === 'win' && r.from === seat && !r.selfDraw && !r.robbed;
  if (dealtIn) {
    const last = [...decisions].reverse().find(d => d.played.type === 'discard');
    if (last) {
      last.tags.push('dealt-in');
      const sound = last.grade === 'best' || last.grade === 'good';
      last.text += ` ${names[r!.winner!]} won on this tile.${sound ? ' Nothing you could see said to hold it: this one was bad luck, not a mistake.' : ''}`;
    }
  }
  for (const d of decisions) {
    if (!d.hidden.length) continue;
    d.text += ` What you could not see: ${d.hidden.map(h => `${names[h.seat]} was already waiting on ${list(h.waits)}`).join('; ')}.`;
  }

  const counts = { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 } as Record<Grade, number>;
  for (const d of decisions) counts[d.grade]++;
  const accuracy = decisions.length ? Math.round(100 * decisions.reduce((n, d) => n + GRADE_WORTH[d.grade], 0) / decisions.length) : 100;
  const keys = decisions.map((d, i) => i).filter(i => decisions[i].loss > 0.14).sort((x, y) => decisions[y].loss - decisions[x].loss || x - y).slice(0, 3);
  const won = !!r && r.type === 'win' && r.winner === seat;
  const result = { type: (r?.type ?? 'draw') as 'win' | 'draw', won, dealtIn, winner: r?.type === 'win' ? r.winner! : null, selfDraw: !!r?.selfDraw,
    faan: r?.faan ?? 0, delta: r?.deltas[seat] ?? 0 };

  const tilesFromWin = won ? 0 : shanten(countKinds(g.hands[seat]), g.melds[seat].length) + 1;
  const slips = counts.inaccuracy + counts.mistake + counts.blunder;
  const outcome = won ? `You won with ${result.faan} faan.` : result.type === 'draw' ? 'The hand was drawn.'
    : dealtIn ? `${names[result.winner!]} won on your discard.` : `${names[result.winner!]} won${result.selfDraw ? ' by self-draw' : ''}.`;
  const verdict = !decisions.length ? 'You had no decisions to make.'
    : !slips ? `All ${decisions.length} of your decisions were sound.`
    : `${decisions.length - slips} of your ${decisions.length} decisions were sound; ${slips} could have been better.`;
  return { v: REVIEW_VERSION, seat, minFaan: log.setup.minFaan, decisions, counts, accuracy, keys, result, tilesFromWin, summary: `${outcome} ${verdict}` };
}

const moveText = (m: Move): string => m.type === 'discard' ? `throw ${kindName(m.kind)}` : m.type === 'chow' ? 'take the chow' : m.type === 'kong' ? 'declare the kong' : m.type;

/**
 * The review as a short fact sheet in words, for the coach's language model: the result, the
 * grades, and each decision that was not sound. Every tile is already named, so the model has
 * nothing to work out.
 */
export function reviewFacts(review: HandReview, names: string[] = ['East', 'South', 'West', 'North']): Record<string, unknown> {
  return {
    result: review.summary,
    points: review.result.delta,
    tilesFromWinningAtTheEnd: review.tilesFromWin,
    accuracy: review.accuracy,
    decisions: review.decisions.length,
    grades: review.counts,
    faanMinimum: review.minFaan,
    opponents: names.filter((_, p) => p !== review.seat),
    notSound: review.decisions.filter(d => d.grade !== 'best' && d.grade !== 'good').map(d => ({
      decision: d.n,
      tilesLeftInWall: d.wallLeft,
      grade: d.grade,
      hand: d.hand.map(kindName).join(', '),
      ...(d.offered ? { offered: `${kindName(d.offered.kind)} from ${names[d.offered.from]}` } : {}),
      played: moveText(d.played),
      coachPrefers: moveText(d.best),
      tags: d.tags,
      why: d.text,
    })),
  };
}
