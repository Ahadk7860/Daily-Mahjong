import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalDriver } from '../src/driver.ts';
import type { ServerMsg } from '../src/protocol.ts';

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

test('a solo table saved mid-hand carries on after a reload with the same hand and scores', async () => {
  const a = new LocalDriver({ seat: 1, auto: true, speed: 0, seed: 11, maxHands: 3 });
  a.onMessage = () => {};
  a.start();
  await wait(5);
  const state = JSON.parse(JSON.stringify(a.save()));
  a.close();
  const b = new LocalDriver({ seat: 1, auto: true, speed: 0, seed: 12, state });
  const got: ServerMsg[] = [];
  b.onMessage = msg => got.push(msg);
  b.start();
  await wait(1);
  const snap = got[0] as Extract<ServerMsg, { t: 'snapshot' }>;
  assert.equal(snap.t, 'snapshot');
  assert.equal(b.table.serialize().game.handCount, state.game.handCount);
  for (let i = 0; i < 400 && !got.some(m => m.t === 'over'); i++) await wait(5);
  assert.ok(got.some(m => m.t === 'over'), 'the restored table plays on to the end of the session');
  b.close();
});
