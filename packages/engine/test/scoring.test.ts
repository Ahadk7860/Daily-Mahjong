// Fixed-hand checks for win detection and faan.
import { test } from 'node:test';
import { scoreHand, KINDS, BONUS, Game, kindOf, shanten } from '../src/index.ts';
import type { ScoreContext } from '../src/index.ts';

const K = (name: string) => { const i = KINDS.indexOf(name); if (i < 0) throw new Error('bad tile ' + name); return i; };
const counts = (names: string) => { const c = new Array<number>(34).fill(0); for (const n of names.split(' ')) c[K(n)]++; return c; };
const d = (n: number) => `dots-${n}`, b = (n: number) => `bamboo-${n}`, c = (n: number) => `characters-${n}`;
let failed = 0;
function expect(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
}
const base: Omit<ScoreContext, 'concealedCounts'> = { melds: [], flowers: [BONUS.indexOf('flowers-orchid') + 34], seatWind: 0, roundWind: 0, selfDraw: false, winKind: -1 };
const faan = (hand: string, extra: Partial<ScoreContext> = {}) => { const s = scoreHand({ ...base, concealedCounts: counts(hand), ...extra }); return s.complete ? s.faan : null; };
const names = (hand: string, extra: Partial<ScoreContext> = {}) => scoreHand({ ...base, concealedCounts: counts(hand), ...extra }).parts.map(p => p[0]);

// A flower that is not the seat flower scores nothing, so `base` adds only "Concealed hand".
expect('incomplete hand', faan(`${d(1)} ${d(2)} ${d(3)} ${b(1)} ${b(2)} ${b(3)} ${c(1)} ${c(2)} ${c(3)} ${c(5)} ${c(6)} ${c(8)} ${c(9)} ${c(9)}`), null);
expect('common hand, concealed', faan(`${d(1)} ${d(2)} ${d(3)} ${b(1)} ${b(2)} ${b(3)} ${c(1)} ${c(2)} ${c(3)} ${c(5)} ${c(6)} ${c(7)} ${c(9)} ${c(9)}`), 2);
expect('self-draw adds one', faan(`${d(1)} ${d(2)} ${d(3)} ${b(1)} ${b(2)} ${b(3)} ${c(1)} ${c(2)} ${c(3)} ${c(5)} ${c(6)} ${c(7)} ${c(9)} ${c(9)}`, { selfDraw: true }), 3);
expect('no flowers adds one', faan(`${d(1)} ${d(2)} ${d(3)} ${b(1)} ${b(2)} ${b(3)} ${c(1)} ${c(2)} ${c(3)} ${c(5)} ${c(6)} ${c(7)} ${c(9)} ${c(9)}`, { flowers: [] }), 3);
expect('seat flower adds one', faan(`${d(1)} ${d(2)} ${d(3)} ${b(1)} ${b(2)} ${b(3)} ${c(1)} ${c(2)} ${c(3)} ${c(5)} ${c(6)} ${c(7)} ${c(9)} ${c(9)}`, { flowers: [34] }), 3);
expect('full flush', faan(`${d(1)} ${d(1)} ${d(1)} ${d(2)} ${d(3)} ${d(4)} ${d(5)} ${d(6)} ${d(7)} ${d(7)} ${d(8)} ${d(9)} ${d(9)} ${d(9)}`), 8);
expect('half flush + dragon pung', faan(`${d(1)} ${d(2)} ${d(3)} ${d(4)} ${d(5)} ${d(6)} ${d(7)} ${d(8)} ${d(9)} dragons-red dragons-red dragons-red winds-west winds-west`), 5);
expect('all pungs (one finished by a discard)', names(`${d(2)} ${d(2)} ${d(2)} ${b(4)} ${b(4)} ${b(4)} ${c(6)} ${c(6)} ${c(6)} ${c(8)} ${c(8)} ${c(8)} ${b(9)} ${b(9)}`, { winKind: K(c(8)) }), ['All pungs', 'Concealed hand']);
expect('four concealed pungs (self-drawn)', faan(`${d(2)} ${d(2)} ${d(2)} ${b(4)} ${b(4)} ${b(4)} ${c(6)} ${c(6)} ${c(6)} ${c(8)} ${c(8)} ${c(8)} ${b(9)} ${b(9)}`, { selfDraw: true, winKind: K(c(8)) }), 10);
expect('thirteen orphans', faan(`${d(1)} ${d(9)} ${b(1)} ${b(9)} ${c(1)} ${c(9)} winds-east winds-south winds-west winds-north dragons-red dragons-green dragons-white ${d(1)}`), 13);
expect('big three dragons', names(`dragons-red dragons-red dragons-red dragons-green dragons-green dragons-green dragons-white dragons-white dragons-white ${d(1)} ${d(2)} ${d(3)} ${b(5)} ${b(5)}`).includes('Big three dragons'), true);
expect('small three dragons', faan(`dragons-red dragons-red dragons-red dragons-green dragons-green dragons-green dragons-white dragons-white ${d(1)} ${d(2)} ${d(3)} ${b(5)} ${b(6)} ${b(7)}`), 6);
expect('seat and round wind pung', faan(`winds-east winds-east winds-east ${d(1)} ${d(2)} ${d(3)} ${b(1)} ${b(2)} ${b(3)} ${c(4)} ${c(5)} ${c(6)} ${c(9)} ${c(9)}`), 3);
expect('exposed chow loses concealed', faan(`${b(1)} ${b(2)} ${b(3)} ${c(1)} ${c(2)} ${c(3)} ${c(5)} ${c(6)} ${c(7)} ${c(9)} ${c(9)}`, { melds: [{ type: 'chow', kind: K(d(1)), concealed: false }] }), 1);
expect('all honors is a limit hand', faan('winds-east winds-east winds-east winds-south winds-south winds-south winds-west winds-west winds-west dragons-red dragons-red dragons-red dragons-green dragons-green'), 13);
expect('shanten of a complete hand', shanten(counts(`${d(1)} ${d(2)} ${d(3)} ${b(1)} ${b(2)} ${b(3)} ${c(1)} ${c(2)} ${c(3)} ${c(5)} ${c(6)} ${c(7)} ${c(9)} ${c(9)}`), 0), -1);
expect('shanten of a ready hand', shanten(counts(`${d(1)} ${d(2)} ${d(3)} ${b(1)} ${b(2)} ${b(3)} ${c(1)} ${c(2)} ${c(3)} ${c(5)} ${c(6)} ${c(9)} ${c(9)}`), 0), 0);

// Wall geometry: the dice pick the wall, tiles come off clockwise, 13/14 tiles are dealt.
const g = new Game({ seed: 42 });
g.startHand();
const first = g.wallSlot(g.wall[0]);
expect('break wall counted from the dealer', first.player === g.breakWall || g.diceTotal === 18, true);
expect('first stack sits just past the dice count', first.stack, g.diceTotal % 18);
while (g.phase === 'deal') g.dealStep();
while (g.flowerStep());
expect('dealer holds 14, others 13', g.hands.map(h => h.length), [14, 13, 13, 13]);
expect('no flowers left in hands', g.hands.flat().every(u => kindOf(u) < 34), true);
expect('payments on a 3-faan discard win (discarder pays all)', (() => { const x: any = new Game({ seed: 1 }); x.startHand(); x.dealer = 0; x.finishWin(2, { faan: 3, parts: [] }, 1, 0); return x.result.deltas; })(), [0, -32, 32, 0]);
expect('payments on a 3-faan self-draw', (() => { const x: any = new Game({ seed: 1 }); x.startHand(); x.finishWin(2, { faan: 3, parts: [] }, null, 0); return x.result.deltas; })(), [-16, -16, 48, -16]);
test('fixed-hand scoring checks', () => { if (failed) throw new Error(`${failed} scoring checks failed`); });
