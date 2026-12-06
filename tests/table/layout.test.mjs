// The 2.5D table draws every tile from the layout module through the camera
// its art was rendered with. These checks keep the three in step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClientTable, Table, mulberry32 } from '../../rules/engine.js';
import { LAYOUTS, layoutTable } from '../../table3d/layout.js';
import M from '../../play/assets/manifest.js';
import A3 from '../../table3d/assets/atlas3d.js';
import { existsSync } from 'node:fs';

const e = M.vp, [SW, SH] = M.stage;
const COS = [1, 0, -1, 0], SIN = [0, 1, 0, -1];
function project(x, y, z) {
  const w = e[3] * x + e[7] * y + e[11] * z + e[15];
  return [((e[0] * x + e[4] * y + e[8] * z + e[12]) / w * 0.5 + 0.5) * SW, (1 - ((e[1] * x + e[5] * y + e[9] * z + e[13]) / w * 0.5 + 0.5)) * SH, w];
}

test('the art manifest has every pose and both tile sets', () => {
  for (const pose of ['up', 'down', 'stand']) for (let r = 0; r < 4; r++) assert.ok(M.poses[pose + r], `pose ${pose}${r}`);
  for (let r = 0; r < 4; r++) assert.equal(M.poses[`up${r}`].face, true);
  assert.equal(M.poses.stand0.face, true, 'your own standing tiles show their faces');
  for (const r of [1, 2, 3]) assert.equal(M.poses[`stand${r}`].face, false, 'other hands show backs');
  for (const set of ['neon', 'after-dark']) for (const k of ['bodies1', 'bodies2', 'faces1', 'faces2']) assert.match(M.sets[set][k], /\.[0-9a-f]{8}\.webp$/);
  // The 3D table's atlases (table3d/tools/make_atlas3d.py) exist for both sets.
  for (const set of ['neon', 'after-dark']) {
    assert.match(A3.sets[set], /\.[0-9a-f]{8}\.webp$/);
    assert.ok(existsSync(new URL(`../../table3d/assets/${A3.sets[set]}`, import.meta.url)), `${set} 3D atlas file`);
  }
  assert.equal(M.kinds.length, 42);
});

test('every tile of every step of a played session lands on the table picture, for every seat', () => {
  // Bots play hands; each seat follows only its own messages, as a browser would.
  const clients = [0, 1, 2, 3].map(p => new ClientTable(p));
  const timers = [];
  const seeds = mulberry32(5), rand = mulberry32(6);
  let placed = 0;
  const check = p => {
    const game = clients[p];
    if (!game.wall.length && game.phase === 'idle') return;
    const seen = new Set();
    for (const reveal of [false, game.phase === 'over']) {
      seen.clear();
      layoutTable(game, { reveal }, LAYOUTS.render, p, {}, (uid, seat, lx, ly, lz, pose, scale, delay, lean, upright) => {
        const r = (seat - p + 4) % 4, name = pose + (upright ? 0 : r);
        const [x, y, w] = project(lx * COS[r] + lz * SIN[r], ly, -lx * SIN[r] + lz * COS[r]);
        assert.ok(M.poses[name], `pose ${name}`);
        assert.ok(x > 40 && x < SW - 40 && y > 10 && y < SH - 10, `tile at ${x.toFixed(0)},${y.toFixed(0)} is off the table (seat ${seat}, pose ${pose})`);
        assert.ok(w > 0 && scale > 0);
        assert.ok(!seen.has(uid), 'a tile is placed twice');
        seen.add(uid);
        placed++;
      });
      assert.equal(seen.size, 144, 'every tile has a place');
    }
  };
  const table = new Table([0, 1, 2, 3].map(i => ({ name: `Bot ${i}`, kind: 'bot' })), { maxHands: 6, minClaimMs: 0, botMs: [0, 0], nextMs: 1 }, {
    send: (p, msg) => { if (msg.t === 'event') { clients[p].apply(msg.ev); check(p); } },
    now: () => 0, setTimer: fn => timers.push(fn), clearTimer: h => { timers[h - 1] = null; },
    seed: () => Math.floor(seeds() * 2 ** 32), random: rand,
  });
  table.start();
  for (let i = 0; i < timers.length && !table.over; i++) timers[i]?.();
  assert.equal(table.over, true);
  assert.ok(placed > 100000);
});
