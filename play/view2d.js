// The 2.5D table: the default view, built for laptops without real graphics
// hardware. The background is one picture of the empty table and every tile is
// an HTML element (a pre-rendered body with the face art laid over it) moved
// with CSS transforms, so the browser's compositor does the animating and
// nothing redraws while the table is still.
// Tile positions come from the same layout code as the 3D table and are
// projected through the camera the background and bodies were rendered with.
import M from './assets/manifest.js';
import { LAYOUTS, layoutTable } from '../table3d/layout.js';

export { LAYOUTS };
export const TILE_SETS = { neon: { label: 'Neon' }, 'after-dark': { label: 'After Dark' } };

const [SW, SH] = M.stage;
const [CW, CH] = M.cell;
const asset = name => new URL(`./assets/${name}`, import.meta.url).href;
const e = M.vp;

// World centimetres -> stage pixels, plus the depth used to size a tile.
function project(x, y, z) {
  const w = e[3] * x + e[7] * y + e[11] * z + e[15];
  return [((e[0] * x + e[4] * y + e[8] * z + e[12]) / w * 0.5 + 0.5) * SW, (1 - ((e[1] * x + e[5] * y + e[9] * z + e[13]) / w * 0.5 + 0.5)) * SH, w];
}
const COS = [1, 0, -1, 0], SIN = [0, 1, 0, -1];

// How each pose's face picture is laid onto its body: the three corners the
// renderer measured become one CSS matrix.
const FACE = {};
for (const [name, p] of Object.entries(M.poses)) {
  if (!p.face) continue;
  const [tl, tr, bl] = p.quad;
  FACE[name] = `matrix(${(tr[0] - tl[0]) / CW},${(tr[1] - tl[1]) / CW},${(bl[0] - tl[0]) / CH},${(bl[1] - tl[1]) / CH},${tl[0]},${tl[1]})`;
}

const STYLE = `
.flat{position:absolute;left:50%;top:50%;width:${SW}px;height:${SH}px;transform-origin:0 0;background-size:100% 100%;contain:strict;user-select:none;-webkit-user-select:none}
.flat .t{position:absolute;left:0;top:0;transform-origin:0 0;pointer-events:none;will-change:transform;transition:transform .3s cubic-bezier(.3,.7,.3,1)}
.flat.instant .t{transition:none}
.flat .t i{position:absolute;left:0;top:0;background-image:var(--bodies);background-size:${M.sets.neon.strip[0]}px ${M.sets.neon.strip[1]}px;background-repeat:no-repeat}
.flat .t b{position:absolute;left:0;top:0;width:${CW}px;height:${CH}px;transform-origin:0 0;background-image:var(--faces);background-size:700% 600%;border-radius:19%/14.5%;display:none}
/* Only the face takes clicks: the sprite box around it overlaps the next tile. */
.flat .t.pick b,.flat .t.look b{pointer-events:auto}
.flat .t.pick{cursor:pointer}
.flat .t.last b{box-shadow:0 0 0 2px #ffe2a6,0 0 10px 3px #ffc66dcc}
.flat .t.claim b{animation:flat-claim 1s ease-in-out infinite alternate}
@keyframes flat-glow{from{box-shadow:0 0 0 3px #ffd27f,0 0 10px 3px #ffc66d99}to{box-shadow:0 0 0 4px #fff3d0,0 0 22px 9px #ffc66d}}
.flat .t.glow b{animation:flat-glow .8s ease-in-out infinite alternate}
@media(prefers-reduced-motion:reduce){.flat .t.glow b{animation:none;box-shadow:0 0 0 4px #ffd27f,0 0 16px 6px #ffc66d}}
@keyframes flat-claim{to{box-shadow:0 0 0 3px #fff3d0,0 0 16px 7px #ffc66d}}
.flat .die{position:absolute;left:0;top:0;width:26px;height:26px;margin:-13px;box-sizing:border-box;padding:4px;border-radius:7px;background:radial-gradient(circle at 30% 25%,#fffef9,#f1e9d6 55%,#d9ccb0);box-shadow:inset 0 1px 0 #fff,inset 0 -2px 3px #8a7a5a55,0 2px 0 #c4b593,0 4px 0 #8f8062,0 7px 9px #000b;transition:transform .9s cubic-bezier(.2,.8,.3,1);display:none}
.flat .die b{display:grid;grid-template:repeat(3,1fr)/repeat(3,1fr);width:100%;height:100%;place-items:center}
.flat .die i{display:block;width:5px;height:5px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#5a5148,#15110d 70%);box-shadow:inset 0 1px 1px #000a,0 1px 0 #fff8}
.flat .die.red i{background:radial-gradient(circle at 35% 30%,#ff7a6a,#a3160f 70%)}
.flat .die.one i{width:8px;height:8px}
.flat-zoom{position:fixed;z-index:5;pointer-events:none;display:none;background:#111c18f2;border:1px solid #e9b378;border-radius:10px;padding:8px 10px;text-align:center;font-size:16px;color:#f3ecda;box-shadow:0 10px 30px #000a}
.flat-zoom span{display:block;width:84px;height:112px;margin:0 auto 6px;border-radius:12px;background-size:700% 600%}
@media(prefers-reduced-motion:reduce){.flat .t,.flat .die{transition:none}.flat .t.claim b{animation:none}}
`;

const facePos = kind => `${(kind % 7) / 6 * 100}% ${Math.floor(kind / 7) / 5 * 100}%`;

// A small picture of one tile face, for the rack, the result sheet and the zoom bubble.
export function faceStyle(setName, kind, dense = true) {
  const f = M.sets[setName];
  return { backgroundImage: `url(${asset(dense ? f.faces2 : f.faces1)})`, backgroundSize: '700% 600%', backgroundPosition: facePos(kind) };
}

export class FlatView {
  constructor(host, { instant = false } = {}) {
    this.host = host;
    this.onTileClick = null;
    this.onHover = null;
    this.rig = { mode: 'seat' };
    this.layoutName = 'render';
    this.setName = null;
    this.me = 1;
    this.large = false;
    this.wallRing = null;
    this.zoomNames = null;      // (kind) => label, set by the page
    if (!document.getElementById('flat-style')) {
      const s = document.createElement('style'); s.id = 'flat-style'; s.textContent = STYLE; document.head.append(s);
    }
    const board = this.board = document.createElement('div');
    board.className = 'flat' + (instant ? ' instant' : '');
    this.tiles = [];
    for (let uid = 0; uid < 144; uid++) {
      const el = document.createElement('div'); el.className = 't'; el.style.display = 'none'; el.dataset.uid = uid;
      const body = document.createElement('i'), face = document.createElement('b');
      el.append(body, face);
      board.append(el);
      this.tiles.push({ uid, el, body, face, pose: '', kind: -2, key: '', z: 0, cls: '' });
    }
    this.dice = [0, 1, 2].map(() => {
      const el = document.createElement('div'); el.className = 'die'; board.append(el);
      // Shaped like the 3D view's dice so the page can hide them the same way.
      return { el, mesh: { set visible(v) { el.style.display = v ? 'block' : 'none'; } } };
    });
    host.append(board);
    this.zoom = document.createElement('div'); this.zoom.className = 'flat-zoom';
    this.zoom.append(document.createElement('span'), document.createElement('div'));
    document.body.append(this.zoom);
    this._bind();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  // Place tiles without their glide (used when the page swaps views mid-game).
  setInstant(on) { this.board.classList.toggle('instant', !!on); }

  get layout() { return this._layout || LAYOUTS.render; }
  setLayout() { /* the 2.5D table has one layout: the one its background was rendered for */ }
  setCameraMode() {}
  setSeat(p) { if (p !== this.me) { this.me = p; for (const t of this.tiles) t.key = ''; } }

  // Bigger tiles in your own hand, for small or low-resolution screens.
  setLarge(on) {
    this.large = !!on;
    const L = LAYOUTS.render;
    this._layout = on ? { ...L, own: { ...L.own, hs: 1.72, ms: 1.3 } } : null;
  }

  resize() {
    const w = this.host.clientWidth || window.innerWidth, h = this.host.clientHeight || window.innerHeight;
    // Fit the whole table; the art has spare room at its sides, so a narrow window may crop those a little.
    const k = this.scale = Math.min(w / (SW * 0.92), h / SH);
    this.board.style.transform = `translate(${-SW * k / 2}px,${-SH * k / 2}px) scale(${k})`;
    const dense = k * (window.devicePixelRatio || 1) > 1.3;
    if (dense !== this.dense) { this.dense = dense; this._art(); }
  }

  _art() {
    const f = M.sets[this.setName || 'neon'];
    const dense = this.dense;
    this.board.style.backgroundImage = `url(${asset(M.table[dense ? '2560' : '1600'])})`;
    this.board.style.setProperty('--bodies', `url(${asset(dense ? f.bodies2 : f.bodies1)})`);
    this.board.style.setProperty('--faces', `url(${asset(dense ? f.faces2 : f.faces1)})`);
  }

  // Fetch a set's two pictures (bodies and faces) ahead of use.
  loadSet(name) {
    const f = M.sets[name], dense = this.dense;
    return Promise.all([dense ? f.bodies2 : f.bodies1, dense ? f.faces2 : f.faces1, M.table[dense ? '2560' : '1600']].map(file => new Promise((resolve, reject) => {
      const img = new Image(); img.onload = resolve; img.onerror = () => reject(new Error(`Could not load ${file}`)); img.src = asset(file);
    })));
  }

  async setTileSet(name) {
    await this.loadSet(name);
    this.setName = name;
    this._art();
  }

  faceStyle(kind) { return faceStyle(this.setName, kind, this.dense); }

  _bind() {
    const uidOf = ev => { const t = ev.target.closest?.('.t'); return t ? Number(t.dataset.uid) : null; };
    this.board.addEventListener('click', ev => {
      const uid = uidOf(ev);
      if (uid === null) return;
      if (this.tiles[uid].el.classList.contains('pick')) this.onTileClick?.(uid);
      else this._showZoom(uid, ev);
    });
    this.board.addEventListener('pointerover', ev => {
      const uid = uidOf(ev);
      if (uid === null) return;
      if (this.tiles[uid].el.classList.contains('pick')) { if (ev.pointerType === 'mouse' && uid !== this.hoverUid) { this.hoverUid = uid; this.onHover?.(uid); } }
      else if (ev.pointerType === 'mouse') this._showZoom(uid, ev);
    });
    // A long press on one of your own tiles (touch) shows its name; the tap that follows does not lift it.
    this.board.addEventListener('pointerdown', ev => {
      const uid = uidOf(ev);
      if (uid === null || ev.pointerType === 'mouse' || !this.tiles[uid].el.classList.contains('pick')) return;
      clearTimeout(this._press);
      this._press = setTimeout(() => { this._pressed = true; this.onLongPress?.(uid); }, 450);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) this.board.addEventListener(type, () => clearTimeout(this._press));
    this.board.addEventListener('click', ev => { if (this._pressed) { this._pressed = false; ev.stopImmediatePropagation(); } }, true);
    this.board.addEventListener('pointerout', ev => {
      const uid = uidOf(ev);
      if (uid === null) return;
      this.zoom.style.display = 'none';
      if (uid === this.hoverUid) { this.hoverUid = null; this.onHover?.(null); }
    });
  }

  // Hover or tap any face-up tile on the table to see it large.
  _showZoom(uid, ev) {
    const t = this.tiles[uid];
    if (t.kind < 0) return;
    Object.assign(this.zoom.firstChild.style, this.faceStyle(t.kind));
    this.zoom.lastChild.textContent = this.zoomNames ? this.zoomNames(t.kind) : '';
    this.zoom.style.display = 'block';
    const r = t.el.getBoundingClientRect();
    this.zoom.style.left = `${Math.min(window.innerWidth - 120, Math.max(8, r.left + r.width / 2 - 52))}px`;
    this.zoom.style.top = `${Math.max(8, r.top - 170)}px`;
    if (ev.pointerType !== 'mouse') { clearTimeout(this._zoomT); this._zoomT = setTimeout(() => { this.zoom.style.display = 'none'; }, 1800); }
  }

  // Lay every tile where the table state says it is. ui: { selected, hover, reveal, stagger, claim }
  sync(game, ui = {}) {
    if (!game.wall) return;
    const me = this.me, seen = new Uint8Array(144);
    const out = layoutTable(game, ui, this.layout, me, this, (uid, seat, lx, ly, lz, pose, scale, delay, lean, upright) => {
      const r = (seat - me + 4) % 4;
      const [sx, sy, w] = project(lx * COS[r] + lz * SIN[r], ly, -lx * SIN[r] + lz * COS[r]);
      const name = pose + (upright ? 0 : r), P = M.poses[name];
      const s = P.depth / w * scale;
      const t = this.tiles[uid];
      seen[uid] = 1;
      const key = `${name}|${(sx - P.ax * s).toFixed(1)}|${(sy - P.ay * s).toFixed(1)}|${s.toFixed(3)}`;
      if (key !== t.key) {
        t.key = key;
        if (t.pose !== name) {
          t.pose = name;
          t.body.style.width = `${P.w}px`; t.body.style.height = `${P.h}px`;
          t.body.style.backgroundPosition = `${-P.x}px 0`;
          t.face.style.transform = FACE[name] || '';
          t.faceOn = null;
        }
        t.el.style.transitionDelay = delay ? `${delay}ms` : '';
        t.el.style.transform = `translate(${(sx - P.ax * s).toFixed(1)}px,${(sy - P.ay * s).toFixed(1)}px) scale(${s.toFixed(3)})`;
        // Nearer the camera draws on top; a stacked tile is nearer than the one under it.
        const z = 5000 - Math.round(w * 12);
        if (z !== t.z) { t.z = z; t.el.style.zIndex = z; }
      }
      const kind = game.kindOf(uid);
      if (kind !== t.kind) { t.kind = kind; if (kind >= 0) t.face.style.backgroundPosition = facePos(kind); t.faceOn = null; }
      const faceOn = !!FACE[name] && kind >= 0;
      if (faceOn !== t.faceOn) { t.faceOn = faceOn; t.face.style.display = faceOn ? 'block' : 'none'; }
      t.next = pose === 'up' ? 'look' : '';
    });
    for (const uid of out.pickable) this.tiles[uid].next = 'pick';
    if (out.last !== null) this.tiles[out.last].next += ui.claim ? ' last claim' : ' last';
    // A tip names tiles in the hand: they glow until the player acts.
    for (const uid of ui.glow || []) if (seen[uid]) this.tiles[uid].next += ' glow';
    for (const t of this.tiles) {
      const cls = seen[t.uid] ? `t ${t.next}` : '';
      if (cls === t.cls) continue;
      t.cls = cls;
      if (cls) { t.el.className = cls; t.el.style.display = ''; } else { t.el.style.display = 'none'; t.key = ''; }
    }
  }

  rollDice(values, dealer) {
    // An ivory die drawn in CSS: pips on a 3 x 3 grid, with a darker edge underneath so it sits up
    // off the cloth. One and four are red, as on Chinese dice.
    const SPOTS = [[4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
    const pips = (v) => {
      const grid = document.createElement('b');
      for (let k = 0; k < 9; k++) {
        const cell = document.createElement('span');
        if (SPOTS[v - 1].includes(k)) cell.append(document.createElement('i'));
        grid.append(cell);
      }
      return grid;
    };
    const r = (dealer - this.me + 4) % 4;
    this.dice.forEach((d, i) => {
      const [lx, lz] = this.layout.dice[i];
      const [sx, sy] = project(lx * COS[r] + lz * SIN[r], 0.8, -lx * SIN[r] + lz * COS[r]);
      d.el.replaceChildren(pips(values[i]));
      d.el.setAttribute('aria-label', `Die showing ${values[i]}`);
      d.el.className = 'die' + (values[i] === 1 || values[i] === 4 ? ' red' : '') + (values[i] === 1 ? ' one' : '');
      d.el.style.display = 'block';
      d.el.style.transform = `translate(${SW / 2 + (i - 1) * 14}px,${SH / 2}px) rotate(${-200 - i * 70}deg)`;
      void d.el.offsetWidth;
      d.el.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px) rotate(${(i * 37 + values[i] * 11) % 40 - 20}deg)`;
    });
  }

  // How long until a tile that was just moved settles on screen, for the table sounds.
  // The .3s glide is 97% of the way there after about 200ms.
  landsIn(uid) {
    const t = this.tiles[uid];
    if (!t || this.board.classList.contains('instant') || matchMedia('(prefers-reduced-motion: reduce)').matches) return 0;
    return 200 + (parseFloat(t.el.style.transitionDelay) || 0);
  }

  get busy() { return false; }
}
