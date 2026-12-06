// Where every tile sits on the table, in centimetres, for a given table state.
// Pure geometry with no rendering: the 3D scene turns each placement into a
// mesh transform, and the 2.5D table projects the same placements to the screen,
// so both views always agree.
// Each seat has its own frame: x runs left to right along that player's edge,
// z runs outward from the table centre toward them, y is height above the felt.

export const TILE = { w: 3.0, h: 4.0, d: 2.0, r: 0.6 };
export const PITCH = 3.04;
// Face-up tiles all read upright from the viewer's seat, so along the left and right
// players' edges they lie lengthwise and need the longer pitch.
export const PITCH_LONG = TILE.h + 0.04;

// Two ways to lay the same game on the table.
//  render:  follows the Higgsfield reference render. After the deal the live wall
//           closes up into a compact square in the middle, each player's discards
//           sit in rows of six outside their wall, and your own hand is enlarged
//           along the near edge.
//  classic: everything at one physical scale, discards inside the wall square.
export const LAYOUTS = {
  render: {
    label: 'Render',
    wall: { z: 23.1, s: 0.78, regroup: true },
    // Rows per seat (yours, right, opposite, left): the far rows sit further out so the wall does not hide them.
    discard: { s: 1.2, x0: -9.2, rows: [[25.3, 30.2], [25.6, 30.5], [29.4, 34.2], [25.6, 30.5]], outside: true },
    opp: { z: 40.1, hs: 1, ms: 1, fs: 1, lean: 0, flowerCols: 4 },
    own: { z: 38.6, hs: 1.5, ms: 1.2, fs: 1, lean: 0.6, flowerCols: 2 },
    dice: [[26.2, 18.6], [28.6, 16.5], [29.5, 19.8]],
    cam: { fov: 40, pol: 0.80, dist: 89, tz: 9.8, aspect: 1.72 },
    // The 2.5D table is drawn through a long lens from further back, so one sprite per pose fits anywhere.
    flat: { fov: 15, pol: 0.80, dist: 266, tz: 3.2, aspect: 16 / 9 },
    lamp: [0, 17.5, -37],
  },
  classic: {
    label: 'Classic',
    wall: { z: 29, s: 1 },
    discard: { s: 1, x0: -7.6, rows: Array(4).fill([11.5, 15.65, 19.8, 23.95]), outside: false },
    opp: { z: 36.6, hs: 1, ms: 1, fs: 1, lean: 0, flowerCols: 4 },
    own: { z: 36.6, hs: 1, ms: 1, fs: 1, lean: 0.2, flowerCols: 4 },
    dice: [[29.6, 29.4], [31.8, 31.0], [29.4, 32.3]],
    cam: { fov: 34, pol: 0.86, dist: 139, tz: 7.5, aspect: 1.62 },
    lamp: [0, 31, -27],
  },
};


// One player's row along their edge of the table, left to right from their seat:
// flowers (face-up), the standing hand, a slot for the tile just drawn, then melds.
function layoutRow(game, p, ui, cfg, own, put, pickable, side) {
  const byKind = (a, b) => game.kindOf(a) - game.kindOf(b) || a - b;
  const jd = game.justDrew && game.justDrew.p === p ? game.justDrew.uid : null;
  const hand = game.hands[p].filter(u => u !== jd).sort(byKind);
  const flowers = game.flowers[p], melds = game.melds[p];
  const reveal = !!ui.reveal;
  const up = side ? PITCH_LONG : PITCH;
  const hp = PITCH * cfg.hs, mp = up * cfg.ms, fp = up * cfg.fs;
  const cols = Math.min(flowers.length, cfg.flowerCols);
  const flowersW = cols ? cols * fp + 1.1 : 0;
  const meldsW = melds.reduce((n, m) => n + m.tiles.length * mp + 1, 0);
  const handW = hand.length * hp + hp + 0.9 * cfg.hs;          // always keep room for the drawn tile
  let x = -(flowersW + handW + meldsW) / 2;
  flowers.forEach((uid, i) => {
    put(uid, p, x + (i % cols + 0.5) * fp, (TILE.d / 2 + Math.floor(i / cols) * TILE.d) * cfg.fs + 0.01, cfg.z, 'up', cfg.fs, 0, 0, true);
  });
  x += flowersW;
  const lean = reveal ? 0 : cfg.lean;
  const standY = ((TILE.h / 2) * Math.cos(lean) + (TILE.d / 2) * Math.sin(lean)) * cfg.hs + 0.01;
  const putHand = (uid, hx) => {
    if (reveal) { put(uid, p, hx, (TILE.d / 2) * cfg.hs + 0.01, cfg.z, 'up', cfg.hs, 0, 0, true); return; }
    const lift = own ? (uid === ui.selected ? 1.3 : uid === ui.hover ? 0.45 : 0) * cfg.hs : 0;
    put(uid, p, hx, standY + lift * Math.cos(lean), cfg.z - lift * Math.sin(lean), 'stand', cfg.hs, 0, lean);
    if (own) pickable.push(uid);
  };
  hand.forEach((uid, i) => putHand(uid, x + (i + 0.5) * hp));
  if (jd !== null) putHand(jd, x + (hand.length + 0.5) * hp + 0.9 * cfg.hs);
  x += handW;
  for (const m of melds) {
    m.tiles.forEach((uid, i) => {
      const hidden = m.concealed && !reveal && (i === 0 || i === 3);
      put(uid, p, x + (i + 0.5) * mp, (TILE.d / 2) * cfg.ms + 0.01, cfg.z, hidden ? 'down' : 'up', cfg.ms, 0, 0, true);
    });
    x += m.tiles.length * mp + 1;
  }
}

// Once the hands are dealt the players push the live wall in to a tight square:
// equal sides, tiles still drawn clockwise from the gap, replacements from its other side.
function regroupWall(game) {
  const n = game.wall.length;
  const k0 = game.wallIndex[game.wall[0]] >> 1, kEnd = game.wallIndex[game.wall[n - 1]] >> 1;
  const side = Math.max(2, Math.ceil((kEnd - k0 + 2) / 4));
  return { hand: game.handCount, k0, side, j0: Math.floor(side * 0.42), seat: game.wallSlot(game.wall[0]).player };
}

// Place every tile. `put(uid, seat, x, y, z, pose, scale, delay, lean)` is called once per tile;
// pose is 'up' (lying face-up), 'down' (lying face-down) or 'stand' (on edge, face toward its owner).
// `upright` (the tenth argument) turns a lying tile to read the right way up from the viewer's
// seat instead of its owner's; it is set for every discard, flower and meld.
// `memo` keeps the regrouped wall between calls. ui: { selected, hover, reveal, stagger }.
// Returns the tiles the player may pick and the latest discard.
export function layoutTable(game, ui, L, me, memo, put) {
  const stagger = ui.stagger || 0;
  const pickable = [];
  const dealt = game.phase !== 'deal' && game.phase !== 'flowers';
  if (L.wall.regroup && dealt && game.wall.length && (!memo.wallRing || memo.wallRing.hand !== game.handCount)) memo.wallRing = regroupWall(game);
  const ring = L.wall.regroup && dealt && memo.wallRing && memo.wallRing.hand === game.handCount ? memo.wallRing : null;
  const wp = PITCH * L.wall.s + 0.02;
  game.wall.forEach((uid, i) => {
    const k = game.wallIndex[uid], layer = k & 1 ? 0 : 1;
    if (ring) {
      const at = ring.j0 + (k >> 1) - ring.k0, j = at % ring.side;
      const seat = (ring.seat - Math.floor(at / ring.side) % 4 + 4) % 4;
      put(uid, seat, ((ring.side - 1) / 2 - j) * PITCH, TILE.d / 2 + layer * TILE.d + 0.01, (ring.side * PITCH + TILE.h) / 2 + 0.1, 'down', 1);
    } else {
      const s = game.wallSlot(uid);
      put(uid, s.player, (8.5 - s.stack) * wp, (TILE.d / 2 + layer * TILE.d) * L.wall.s + 0.01, L.wall.z, 'down', L.wall.s, stagger * i);
    }
  });
  const D = L.discard;
  for (let p = 0; p < 4; p++) {
    const rel = (p - me + 4) % 4, rows = D.rows[rel], side = rel % 2 === 1;
    const dp = (side ? PITCH_LONG : PITCH) * D.s, x0 = side ? D.x0 * PITCH_LONG / PITCH : D.x0;
    layoutRow(game, p, ui, p === me ? L.own : L.opp, p === me, put, pickable, side);
    game.discards[p].forEach((uid, i) => {
      let row, col;
      if (D.outside) {
        // Two rows of six as in the reference; later discards run on to the right, three at a time.
        if (i < 12) { row = Math.floor(i / 6); col = i % 6; }
        else { const j = i - 12, block = Math.floor(j / 3); row = block % 2; col = 6 + Math.floor(block / 2) * 3 + (j % 3); }
      } else { row = Math.min(rows.length - 1, Math.floor(i / 6)); col = i - row * 6; }
      put(uid, p, x0 + col * dp, (TILE.d / 2) * D.s + 0.01, rows[row], 'up', D.s, 0, 0, true);
    });
  }
  const last = game.lastDiscard && game.phase !== 'over' ? game.lastDiscard.uid : null;
  return { pickable, last };
}
