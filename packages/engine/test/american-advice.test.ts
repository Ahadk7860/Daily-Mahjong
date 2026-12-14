import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLOWER, JOKER, nearestHands, readCalls, readDiscards, readPass, readSwap, readVote, passCost, discardLoss, hotFacesOf } from '../src/american/index.ts';
import type { Sight } from '../src/american/index.ts';

function sight(tiles: (number | 'F' | 'J')[], extra: Partial<Sight> = {}): Sight {
  const counts = new Array<number>(36).fill(0);
  for (const t of tiles) counts[t === 'F' ? FLOWER : t === 'J' ? JOKER : t]++;
  return { counts, exposures: [], seen: counts.slice(), others: [[], [], []], ...extra };
}
const rep = <T,>(x: T, n: number): T[] => new Array<T>(n).fill(x);
const dot = (n: number) => n - 1, bam = (n: number) => 9 + n - 1, crak = (n: number) => 18 + n - 1;
const E = 27, N = 30;

test('nearest hands: a finished hand is 0 away and comes first', () => {
  // L1: FF and a kong of twos in each suit.
  const s = sight(['F', 'F', ...rep(dot(2), 4), ...rep(bam(2), 4), ...rep(crak(2), 4)]);
  const top = nearestHands(s.counts, [], 3);
  assert.equal(top[0].away, 0);
  assert.equal(top[0].hand.id, 'L1');
});

test('discard advice throws the tile no near hand uses, and never a joker a hand can use', () => {
  // One tile from L1 with a joker, plus a lone East.
  const s = sight(['F', 'F', ...rep(dot(2), 4), ...rep(bam(2), 4), ...rep(crak(2), 2), 'J', E]);
  const list = readDiscards(s);
  assert.equal(list[0].face, E);
  assert.equal(list[0].away, 1);
  assert.equal(list[0].hand, 'L1');
  assert.equal(list[list.length - 1].face, JOKER, 'the joker is the last thing to throw');
  assert.equal(discardLoss(list, E).tiles, 0);
  assert.ok(discardLoss(list, dot(2)).tiles >= 1, 'breaking the kong costs a tile');
});

test('call advice: take a tile that brings the hand closer, pass one that does not', () => {
  const s = sight(['F', 'F', ...rep(dot(2), 4), ...rep(bam(2), 4), ...rep(crak(2), 3), E]);
  const yes = readCalls(s, crak(2), [{ size: 4, minJokers: 0 }]);
  assert.ok(yes.best && yes.best.size === 4 && yes.best.away < yes.away);
  const far = sight([dot(1), dot(1), bam(5), crak(9), E, N, 'F', dot(3), bam(7), bam(8), crak(4), crak(6), 28]);
  const no = readCalls(far, dot(1), [{ size: 3, minJokers: 0 }]);
  assert.ok(no.calls.length === 1);
  if (no.best) assert.ok(no.best.away < no.away);
});

test('Charleston advice keeps the tiles the nearest hands use; a blind pass keeps a strong hand whole', () => {
  const strong = sight(['F', 'F', ...rep(dot(2), 4), ...rep(bam(2), 4), ...rep(crak(2), 2), E]);
  const p = readPass(strong, 3, false);
  assert.equal(p.best.length, 3);
  assert.ok(p.best.includes(E), 'the lone wind goes first');
  assert.ok(passCost(strong, [E]) === 0);
  assert.ok(passCost(strong, [dot(2), dot(2), dot(2)]) >= 2, 'passing the kong away costs tiles');
  const blind = readPass(strong, 0, true);
  assert.deepEqual(blind.best, [E], 'only the tile nothing wants leaves a strong hand');
  assert.equal(readVote(strong).go, false);
});

test('joker trade: worth it unless the tile is needed in a pair', () => {
  // Needs the pair of flowers (no jokers there): trading a flower away is a loss.
  const s = sight(['F', 'F', ...rep(dot(2), 4), ...rep(bam(2), 4), ...rep(crak(2), 3), E]);
  assert.equal(readSwap(s, E).take, true);
  const done = sight(['F', 'F', ...rep(dot(2), 4), ...rep(bam(2), 4), ...rep(crak(2), 4)]);
  assert.equal(readSwap(done, FLOWER).take, false);
});

test('hot tiles: what a seat with two exposures still needs', () => {
  const hot = hotFacesOf([[{ face: N, n: 4 }, { face: 28, n: 4 }], [], []]);
  assert.ok(hot.has(E) || hot.has(29), 'a winds hand needs the other winds');
  assert.equal(hotFacesOf([[{ face: N, n: 4 }], [], []]).size, 0, 'one exposure says too little');
});
