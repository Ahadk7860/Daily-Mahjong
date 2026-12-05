// The 3D table: a square felt table with a walnut rim under a warm pendant lamp,
// and 144 tile meshes whose faces come from the tile art in images/tiles
// (Neon and After Dark sets). Units are centimetres; the felt is y = 0.
import * as THREE from 'three';
import { ALL_KINDS } from '../rules/engine.js';

import { TILE, LAYOUTS, layoutTable } from './layout.js';
import manifest from '../play/assets/manifest.js';
import atlas3d from './assets/atlas3d.js';
export { TILE, LAYOUTS };
const FELT = 85;              // playing surface, edge to edge
let HUMAN = 1;                // the seat this player sits in; the camera looks from here

// Each set is one picture: 42 faces and the back in a 7 x 7 grid. The classic look uses the whole-tile
// pictures from tools/pack_sprites.py; the premium look uses faces cropped inside the designed rim
// (table3d/tools/make_atlas3d.py) and builds the pillow edge, lacquered body and rim lines in 3D.
// body: the lacquered back layer; front/back: the thin lines at the face rim and the back edge.
const asset = f => new URL(`assets/${f}`, import.meta.url).href;
export const TILE_SETS = {
  neon: { label: 'Neon', atlas: asset(manifest.sets.neon.atlas), side: 0x0e3a3b, sideEmissive: 0x031f20, glow: 0.2,
    faces3d: asset(atlas3d.sets.neon), body: '#0c3536', bodyDeep: '#061c1d', front: '#ff2d78', back: '#22f2f0', lineGlow: 1.7, faceGlow: 0.03 },
  'after-dark': { label: 'After Dark', atlas: asset(manifest.sets['after-dark'].atlas), side: 0x7a0f07, sideEmissive: 0x1a0200, glow: 0.07,
    faces3d: asset(atlas3d.sets['after-dark']), body: '#86140a', bodyDeep: '#4a0703', front: '#b3200f', back: '#5a0904', lineGlow: 0, faceGlow: 0.02 },
};
// The look of the room and tiles. 'premium' is the default; 'classic' is the look before Dec 2026
// (open /play/?view=3d&look=classic, or set look: 'classic' in the saved settings, to go back).
export const LOOKS = { premium: { label: 'Premium' }, classic: { label: 'Classic' } };

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
const Q_UP = new THREE.Quaternion().setFromAxisAngle(X, -Math.PI / 2);     // face up, readable by its owner
const Q_DOWN = new THREE.Quaternion().setFromAxisAngle(X, Math.PI / 2);    // face down
const Q_STAND = new THREE.Quaternion();                                     // standing, face toward its owner
const seatQuat = [0, 1, 2, 3].map(p => new THREE.Quaternion().setFromAxisAngle(Y, (p - HUMAN) * Math.PI / 2));
function seatFrom(p) { HUMAN = p; seatQuat.forEach((q, i) => q.setFromAxisAngle(Y, (i - HUMAN) * Math.PI / 2)); }

const clamp01 = v => Math.min(1, Math.max(0, v));
const ease = k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

function canvasTexture(size, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = size[0]; c.height = size[1];
  draw(c.getContext('2d'), size[0], size[1]);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  t.anisotropy = 8;
  return t;
}

// Small deterministic generator so the felt and wood look the same on every load.
function prng(seed) { let a = seed; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; }

function feltTexture() {
  return canvasTexture([512, 512], (g, w, h) => {
    const r = prng(7);
    g.fillStyle = '#1f5640'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 220; i++) {
      const x = r() * w, y = r() * h, rad = 20 + r() * 70;
      const dark = r() < 0.5;
      for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) {
        const grad = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
        grad.addColorStop(0, dark ? 'rgba(8,30,22,0.16)' : 'rgba(52,110,84,0.13)');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = grad;
        g.fillRect(x + dx - rad, y + dy - rad, rad * 2, rad * 2);
      }
    }
    const img = g.getImageData(0, 0, w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (r() - 0.5) * 26;
      d[i] += n * 0.6; d[i + 1] += n; d[i + 2] += n * 0.7;
    }
    g.putImageData(img, 0, 0);
  }, [2.6, 2.6]);
}

function woodTexture() {
  return canvasTexture([1024, 1024], (g, w, h) => {
    const r = prng(21);
    g.fillStyle = '#56301a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 46; i++) {                       // broad figure bands
      const y = r() * h, t = 14 + r() * 60;
      g.fillStyle = r() < 0.5 ? `rgba(24,9,3,${0.06 + r() * 0.12})` : `rgba(150,84,40,${0.04 + r() * 0.08})`;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= w; x += 64) g.lineTo(x, y + Math.sin(x / 150 + i) * 12 + Math.sin(x / 47 + i * 2) * 4);
      for (let x = w; x >= 0; x -= 64) g.lineTo(x, y + t + Math.sin(x / 130 + i * 3) * 12);
      g.fill();
    }
    for (let i = 0; i < 900; i++) {                      // fine grain
      const y = r() * h, x0 = r() * w, len = 80 + r() * 420;
      g.strokeStyle = r() < 0.6 ? `rgba(18,6,2,${0.08 + r() * 0.22})` : `rgba(190,110,58,${0.05 + r() * 0.1})`;
      g.lineWidth = 0.6 + r() * 1.4;
      g.beginPath(); g.moveTo(x0, y);
      for (let x = 0; x <= len; x += 40) g.lineTo(x0 + x, y + Math.sin((x0 + x) / 150 + y / 90) * 5);
      g.stroke();
    }
  }, [1 / 42, 1 / 42]);
}

function roundedRect(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

// One tile body: a rounded slab with softened edges. Triangles are regrouped so
// material 0 is the face (+z), 1 the back (-z) and 2 the sides, and the face and
// back carry flat UVs that map the whole tile picture onto them.
function tileGeometry() {
  const { w, h, d, r } = TILE, b = 0.17;
  const src = new THREE.ExtrudeGeometry(roundedRect(w - 2 * b, h - 2 * b, r - b), {
    depth: d - 2 * b, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 3, curveSegments: 6 });
  src.translate(0, 0, -(d - 2 * b) / 2);
  const pos = src.getAttribute('position'), nor = src.getAttribute('normal');
  const buckets = [[], [], []];
  for (let i = 0; i < pos.count; i += 3) {
    const nz = (nor.getZ(i) + nor.getZ(i + 1) + nor.getZ(i + 2)) / 3;
    buckets[nz > 0.5 ? 0 : nz < -0.5 ? 1 : 2].push(i);
  }
  const P = [], N = [], U = [];
  const g = new THREE.BufferGeometry();
  let start = 0;
  buckets.forEach((tris, group) => {
    for (const i of tris) for (let v = i; v < i + 3; v++) {
      const x = pos.getX(v), y = pos.getY(v);
      P.push(x, y, pos.getZ(v)); N.push(nor.getX(v), nor.getY(v), nor.getZ(v));
      const u = (x + w / 2) / w;
      U.push(group === 1 ? 1 - u : u, (y + h / 2) / h);
    }
    g.addGroup(start, tris.length * 3, group);
    start += tris.length * 3;
  });
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  src.dispose();
  return g;
}

// The premium tile: a deeper pillow edge like the designed art. Material 0 is the face and its
// rounded edge (mapped flat, so the art wraps over the pillow), 1 the back, 2 the sides, whose
// v coordinate runs from the back edge (0) to the face rim (1) for the body and rim-line texture.
function premiumTileGeometry() {
  const { w, h, d, r } = TILE, b = 0.3;
  // The outline as points with no repeated start/end point, which would pinch the bevel at one corner.
  const pts = roundedRect(w - 2 * b, h - 2 * b, r - b * 0.6).getPoints(8)
    .filter((p, i, a) => i === 0 || p.distanceTo(a[i - 1]) > 1e-5);
  if (pts.length > 1 && pts[0].distanceTo(pts[pts.length - 1]) < 1e-5) pts.pop();
  const src = new THREE.ExtrudeGeometry(new THREE.Shape(pts), {
    depth: d - 2 * b, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 5, curveSegments: 1 });
  src.translate(0, 0, -(d - 2 * b) / 2);
  src.computeBoundingBox();
  const bb = src.boundingBox, bw = bb.max.x - bb.min.x, bh = bb.max.y - bb.min.y;
  const pos = src.getAttribute('position'), nor = src.getAttribute('normal');
  const buckets = [[], [], []];
  for (let i = 0; i < pos.count; i += 3) {
    const nz = (nor.getZ(i) + nor.getZ(i + 1) + nor.getZ(i + 2)) / 3;
    buckets[nz > 0.6 ? 0 : nz < -0.6 ? 1 : 2].push(i);
  }
  // Smooth normals: every edge of the tile is rounded, so shared corners average their faces
  // and the pillow catches light as one curve instead of flat facets.
  const key = v => `${Math.round(pos.getX(v) * 1e4)},${Math.round(pos.getY(v) * 1e4)},${Math.round(pos.getZ(v) * 1e4)}`;
  const sum = new Map();
  for (let v = 0; v < pos.count; v++) {
    const k = key(v), n = sum.get(k) || [0, 0, 0];
    n[0] += nor.getX(v); n[1] += nor.getY(v); n[2] += nor.getZ(v); sum.set(k, n);
  }
  const smooth = v => { const n = sum.get(key(v)), l = Math.hypot(...n) || 1; return [n[0] / l, n[1] / l, n[2] / l]; };
  // The sides' v runs over the sides alone, so v = 1 is exactly where the face's pillow begins.
  let z0 = Infinity, z1 = -Infinity;
  for (const i of buckets[2]) for (let v = i; v < i + 3; v++) { z0 = Math.min(z0, pos.getZ(v)); z1 = Math.max(z1, pos.getZ(v)); }
  const P = [], N = [], U = [];
  const g = new THREE.BufferGeometry();
  let start = 0;
  buckets.forEach((tris, group) => {
    for (const i of tris) for (let v = i; v < i + 3; v++) {
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      P.push(x, y, z); N.push(...smooth(v));
      const u = (x - bb.min.x) / bw;
      if (group === 2) U.push(u, (z - z0) / (z1 - z0));
      else U.push(group === 1 ? 1 - u : u, (y - bb.min.y) / bh);
    }
    g.addGroup(start, tris.length * 3, group);
    start += tris.length * 3;
  });
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  src.dispose();
  return g;
}

// The side of a premium tile, top of the picture = face rim. A lacquered body with a thin line at
// the rim and one at the back edge; emit=true draws only the lines, for the glow.
function sideTexture(cfg, emit) {
  const t = canvasTexture([4, 256], (g, w, h) => {
    const band = (a, b, c) => { g.fillStyle = c; g.fillRect(0, a * h, w, (b - a) * h); };
    if (emit) band(0, 1, '#000');
    else {
      const grad = g.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, cfg.body); grad.addColorStop(0.55, cfg.body); grad.addColorStop(1, cfg.bodyDeep);
      g.fillStyle = grad; g.fillRect(0, 0, w, h);
    }
    band(0, 0.12, cfg.front);
    band(0.88, 0.94, cfg.back);
  });
  t.wrapS = THREE.ClampToEdgeWrapping;
  return t;
}

// The room behind the table: warm wood panelling, a doorway glow and soft out-of-focus lights,
// painted once into a picture so it costs nothing to draw.
function roomTexture() {
  return canvasTexture([1024, 512], (g, w, h) => {
    const r = prng(11);
    const wall = g.createLinearGradient(0, 0, 0, h);
    wall.addColorStop(0, '#24130a'); wall.addColorStop(0.45, '#160b06'); wall.addColorStop(1, '#060303');
    g.fillStyle = wall; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 64) {                        // panel seams
      g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x, 0, 3, h * 0.62);
      g.fillStyle = 'rgba(255,190,120,0.035)'; g.fillRect(x + 3, 0, 2, h * 0.62);
    }
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, h * 0.62, w, 4);   // dado rail
    const glow = (x, y, rad, col, a) => {
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, col.replace('A', a)); gr.addColorStop(1, col.replace('A', 0));
      g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    };
    for (const x of [0.16, 0.5, 0.84]) glow(x * w, h * 0.3, 120, 'rgba(255,170,90,A)', 0.22);    // wall sconces
    for (let i = 0; i < 26; i++) {                                                                // bokeh
      const neon = r() < 0.3, x = r() * w, y = h * (0.12 + r() * 0.45), rad = 6 + r() * 22;
      glow(x, y, rad, neon ? (r() < 0.5 ? 'rgba(255,60,130,A)' : 'rgba(60,230,230,A)') : 'rgba(255,200,140,A)', 0.12 + r() * 0.2);
    }
    const vig = g.createRadialGradient(w / 2, h * 0.4, h * 0.2, w / 2, h * 0.4, w * 0.6);
    vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0,0,0,0.6)');
    g.fillStyle = vig; g.fillRect(0, 0, w, h);
  });
}

function feltTextureFine() {
  return canvasTexture([1024, 1024], (g, w, h) => {
    const r = prng(7);
    g.fillStyle = '#1a4b38'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
      const x = r() * w, y = r() * h, rad = 40 + r() * 140, dark = r() < 0.5;
      for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) {
        const grad = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
        grad.addColorStop(0, dark ? 'rgba(8,30,22,0.1)' : 'rgba(52,110,84,0.08)');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = grad; g.fillRect(x + dx - rad, y + dy - rad, rad * 2, rad * 2);
      }
    }
    const img = g.getImageData(0, 0, w, h), d = img.data;          // fine woollen fibre
    for (let i = 0; i < d.length; i += 4) {
      const n = (r() - 0.5) * 14;
      d[i] += n * 0.6; d[i + 1] += n; d[i + 2] += n * 0.7;
    }
    g.putImageData(img, 0, 0);
  }, [1.6, 1.6]);
}

function dieTexture(n) {
  return canvasTexture([128, 128], (g, w) => {
    g.fillStyle = '#f4efe2'; g.fillRect(0, 0, w, w);
    const grad = g.createRadialGradient(w / 2, w / 2, w * 0.2, w / 2, w / 2, w * 0.75);
    grad.addColorStop(0, 'rgba(255,255,255,0)'); grad.addColorStop(1, 'rgba(120,100,70,0.35)');
    g.fillStyle = grad; g.fillRect(0, 0, w, w);
    const spots = { 1: [[2, 2]], 2: [[1, 1], [3, 3]], 3: [[1, 1], [2, 2], [3, 3]], 4: [[1, 1], [1, 3], [3, 1], [3, 3]],
      5: [[1, 1], [1, 3], [2, 2], [3, 1], [3, 3]], 6: [[1, 1], [1, 2], [1, 3], [3, 1], [3, 2], [3, 3]] }[n];
    g.fillStyle = n === 1 || n === 4 ? '#b3121b' : '#17171c';
    for (const [cx, cy] of spots) { g.beginPath(); g.arc(cx * w / 4, cy * w / 4, n === 1 ? w * 0.17 : w * 0.095, 0, 7); g.fill(); }
  });
}
// BoxGeometry material order is +x, -x, +y, -y, +z, -z.
const DIE_FACES = [3, 4, 1, 6, 2, 5];
const DIE_UP = {
  1: new THREE.Quaternion(),
  6: new THREE.Quaternion().setFromAxisAngle(X, Math.PI),
  2: new THREE.Quaternion().setFromAxisAngle(X, -Math.PI / 2),
  5: new THREE.Quaternion().setFromAxisAngle(X, Math.PI / 2),
  3: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2),
  4: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2),
};

export class TableView {
  constructor(canvas, { instant = false, alpha = false, manual = false, look = 'premium' } = {}) {
    this.canvas = canvas;
    this.look = LOOKS[look] ? look : 'premium';
    const premium = this.look === 'premium';
    this.instant = instant;
    this.now = 0;
    this.onTileClick = null;
    this.onHover = null;
    this.pickable = [];
    this.hoverUid = null;
    this.sets = {};
    this.setName = null;
    this.layoutName = 'render';

    const renderer = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha, powerPreference: 'high-performance' });
    // Premium renders at least 1.5x on standard screens so edges and tile art stay crisp; the table
    // only redraws while something moves, and degrade() steps this down on a slow machine.
    const dpr = window.devicePixelRatio || 1;
    this.pixelRatio = premium ? Math.min(2, Math.max(dpr, 1.5)) : Math.min(dpr, 2);
    renderer.setPixelRatio(this.pixelRatio);
    renderer.toneMapping = premium ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = premium ? 1.0 : 1.15;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();

    const scene = this.scene = new THREE.Scene();
    scene.background = premium ? roomTexture() : canvasTexture([64, 512], (g, w, h) => {
      const grad = g.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#1c0f07'); grad.addColorStop(0.35, '#0d0705'); grad.addColorStop(1, '#050303');
      g.fillStyle = grad; g.fillRect(0, 0, w, h);
    });
    scene.environment = this._environment(premium);
    scene.environmentIntensity = premium ? 1.0 : 0.8;

    this.camera = new THREE.PerspectiveCamera(LAYOUTS.render.cam.fov, 1, 5, 600);
    this.rig = { az: 0, pol: LAYOUTS.render.cam.pol, dist: 1, tz: LAYOUTS.render.cam.tz, mode: 'seat', dragAz: 0, dragPol: 0 };

    this._lights();
    this._table();
    this._lamp();
    this._tiles();
    this._dice();
    this._ring();
    this._bindPointer();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this._last = performance.now();
    if (!manual) renderer.setAnimationLoop(t => this._frame(t));
  }

  // A dim room with one warm lamp overhead, used only for reflections.
  _environment(premium) {
    const env = new THREE.Scene();
    if (premium) {
      // Window strips and sconces for long streaks on the lacquer, and faint neon signs.
      for (const [x, z, ry] of [[-150, -40, Math.PI / 2], [150, 40, -Math.PI / 2]]) {
        const strip = new THREE.Mesh(new THREE.PlaneGeometry(160, 26), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 0.95, 0.65) }));
        strip.position.set(x, 55, z); strip.rotation.y = ry; env.add(strip);
      }
      for (const [x, c] of [[-80, [1.6, 0.2, 0.6]], [80, [0.2, 1.4, 1.4]]]) {
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(60, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(...c) }));
        sign.position.set(x, 70, -195); env.add(sign);
      }
    }
    env.add(new THREE.Mesh(new THREE.BoxGeometry(400, 300, 400), new THREE.MeshBasicMaterial({ color: 0x120a06, side: THREE.BackSide })));
    const lamp = new THREE.Mesh(new THREE.CircleGeometry(46, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 2.9, 1.6) }));
    lamp.position.set(0, 120, -20); lamp.rotation.x = Math.PI / 2; env.add(lamp);
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(260, 110), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.3, 0.17) }));
    fill.position.set(0, 30, 190); fill.rotation.y = Math.PI; env.add(fill);
    const back = fill.clone(); back.position.set(0, 40, -190); back.rotation.y = 0; env.add(back);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const tex = pmrem.fromScene(env, 0.04).texture;
    pmrem.dispose();
    return tex;
  }

  _lights() {
    const spot = this.spot = new THREE.SpotLight(0xffd3a2, 6.2, 0, 0.78, 0.85, 0);
    spot.position.set(0, 82, -4);
    spot.target.position.set(0, 0, 3);
    spot.castShadow = true;
    spot.shadow.mapSize.set(2048, 2048);
    spot.shadow.camera.near = 30; spot.shadow.camera.far = 170;
    spot.shadow.bias = -0.0006; spot.shadow.normalBias = 0.04; spot.shadow.radius = 5;
    this.scene.add(spot, spot.target);
    this.scene.add(new THREE.HemisphereLight(0xffe3c4, 0x12261b, 0.95));
  }

  _table() {
    const premium = this.look === 'premium';
    const felt = new THREE.Mesh(new THREE.PlaneGeometry(FELT + 1.5, FELT + 1.5), new THREE.MeshStandardMaterial({ map: premium ? feltTextureFine() : feltTexture(), roughness: 1, metalness: 0 }));
    felt.rotation.x = -Math.PI / 2; felt.receiveShadow = true;
    this.scene.add(felt);
    const ring = roundedRect(FELT + 12, FELT + 12, 7);
    ring.holes.push(roundedRect(FELT + 0.2, FELT + 0.2, 1.6));
    const wood = new THREE.MeshPhysicalMaterial({ map: woodTexture(), roughness: 0.42, clearcoat: premium ? 0.9 : 0.7, clearcoatRoughness: premium ? 0.15 : 0.3 });
    const rimGeo = new THREE.ExtrudeGeometry(ring, { depth: 2.3, bevelEnabled: true, bevelSize: 0.75, bevelThickness: 0.75, bevelSegments: 4, curveSegments: 10 });
    // Run the grain along each side of the frame, meeting in mitres at the corners.
    const rp = rimGeo.getAttribute('position'), ruv = rimGeo.getAttribute('uv');
    for (let i = 0; i < rp.count; i += 3) {
      const cx = rp.getX(i) + rp.getX(i + 1) + rp.getX(i + 2), cy = rp.getY(i) + rp.getY(i + 1) + rp.getY(i + 2);
      const side = Math.abs(cx) > Math.abs(cy);
      for (let v = i; v < i + 3; v++) ruv.setXY(v, side ? rp.getY(v) : rp.getX(v), (side ? rp.getX(v) : rp.getY(v)) + rp.getZ(v));
    }
    const rim = new THREE.Mesh(rimGeo, wood);
    rim.rotation.x = -Math.PI / 2; rim.position.y = 0.2;
    rim.castShadow = true; rim.receiveShadow = true;
    this.scene.add(rim);
    const apron = new THREE.Mesh(new THREE.BoxGeometry(FELT + 10, 14, FELT + 10), new THREE.MeshStandardMaterial({ color: 0x2a140a, roughness: 0.6 }));
    apron.position.y = -7.3;
    this.scene.add(apron);
    if (premium) {
      // A thin brass inlay where the felt meets the walnut.
      const inlay = roundedRect(FELT + 1.6, FELT + 1.6, 1.9);
      inlay.holes.push(roundedRect(FELT + 0.6, FELT + 0.6, 1.5));
      const brass = new THREE.Mesh(new THREE.ExtrudeGeometry(inlay, { depth: 0.12, bevelEnabled: false, curveSegments: 6 }),
        new THREE.MeshStandardMaterial({ color: 0xc89a52, metalness: 1, roughness: 0.28 }));
      brass.rotation.x = -Math.PI / 2; brass.position.y = 0.02;
      this.scene.add(brass);
    }
  }

  _lamp() {
    const lamp = new THREE.Group();
    const profile = [[3, 13], [5, 12.5], [13, 6], [21, 0.6], [21.6, 0]].map(([x, y]) => new THREE.Vector2(x, y));
    const shade = new THREE.Mesh(new THREE.LatheGeometry(profile, 48),
      new THREE.MeshStandardMaterial({ color: 0x7a431c, metalness: 0.85, roughness: 0.32, side: THREE.DoubleSide, emissive: 0x2a1204 }));
    const glow = new THREE.Mesh(new THREE.CircleGeometry(20.6, 48), new THREE.MeshBasicMaterial({ toneMapped: false, map: canvasTexture([256, 256], (g, w) => {
      const grad = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      grad.addColorStop(0, '#fff3cf'); grad.addColorStop(0.35, '#ffc56e'); grad.addColorStop(0.8, '#e2862c'); grad.addColorStop(1, '#8c4a14');
      g.fillStyle = grad; g.fillRect(0, 0, w, w);
    }) }));
    glow.rotation.x = Math.PI / 2; glow.position.y = 0.9;
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 120), new THREE.MeshStandardMaterial({ color: 0x120a06 }));
    cord.position.y = 73;
    lamp.add(shade, glow, cord);
    if (this.look === 'premium') {
      // A soft halo round the lamp, drawn as one flat picture rather than a costly blur pass.
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: canvasTexture([128, 128], (g, w) => {
        const grad = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
        grad.addColorStop(0, 'rgba(255,200,130,0.55)'); grad.addColorStop(0.4, 'rgba(255,160,80,0.18)'); grad.addColorStop(1, 'rgba(255,140,60,0)');
        g.fillStyle = grad; g.fillRect(0, 0, w, w);
      }), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      halo.scale.set(80, 80, 1); halo.position.y = 2;
      lamp.add(halo);
    }
    lamp.position.fromArray(LAYOUTS.render.lamp);
    this.lamp = lamp;
    this.scene.add(lamp);
  }

  _tiles() {
    const premium = this.look === 'premium';
    const geo = premium ? premiumTileGeometry() : tileGeometry();
    const common = premium ? { roughness: 0.34, clearcoat: 0.9, clearcoatRoughness: 0.12 } : { roughness: 0.3, clearcoat: 0.55, clearcoatRoughness: 0.22 };
    this.faceMats = ALL_KINDS.map(() => new THREE.MeshPhysicalMaterial({ ...common, emissive: 0xffffff, emissiveIntensity: 0 }));
    this.backMat = new THREE.MeshPhysicalMaterial({ ...common, emissive: 0xffffff, emissiveIntensity: 0 });
    this.sideMat = new THREE.MeshPhysicalMaterial({ ...common, roughness: 0.22, clearcoat: premium ? 1 : 0.8, clearcoatRoughness: premium ? 0.08 : 0.22 });
    // A face not yet revealed to this seat: plain ivory in the premium look, the body colour in classic.
    this.blankMat = premium ? new THREE.MeshPhysicalMaterial({ ...common, color: 0xe7ad72 }) : this.sideMat;
    this.tiles = [];
    for (let uid = 0; uid < 144; uid++) {
      // A tile has no face until the table reveals it to this seat.
      const mesh = new THREE.Mesh(geo, [this.blankMat, this.backMat, this.sideMat]);
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.userData.uid = uid;
      mesh.visible = false;
      this.scene.add(mesh);
      this.tiles.push({ uid, mesh, tp: new THREE.Vector3(0, -50, 0), tq: new THREE.Quaternion(), ts: 1, fromP: new THREE.Vector3(), fromQ: new THREE.Quaternion(), fromS: 1,
        t0: 0, dur: 0, arc: 0, active: false, placed: false, kind: -1 });
    }
  }

  _dice() {
    const mats = DIE_FACES.map(n => new THREE.MeshPhysicalMaterial({ map: dieTexture(n), roughness: 0.25, clearcoat: 0.6 }));
    const geo = new THREE.BoxGeometry(1.6, 1.6, 1.6);
    this.dice = [0, 1, 2].map(() => {
      const mesh = new THREE.Mesh(geo, mats);
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.visible = false;
      this.scene.add(mesh);
      return { mesh, from: new THREE.Vector3(), to: new THREE.Vector3(), q: new THREE.Quaternion(), axis: new THREE.Vector3(1, 0, 0), t0: 0, dur: 0, active: false };
    });
  }

  // Soft gold outline that marks the latest discard.
  _ring() {
    const tex = canvasTexture([128, 160], (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.shadowColor = '#ffcf7a'; g.shadowBlur = 14; g.strokeStyle = '#ffe2a6'; g.lineWidth = 5;
      const m = 20, r = 22;
      g.beginPath(); g.roundRect(m, m, w - 2 * m, h - 2 * m, r); g.stroke(); g.stroke();
    });
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(TILE.w * 1.5, TILE.h * 1.42),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.ring.visible = false;
    this.ring.renderOrder = 2;
    this.scene.add(this.ring);
  }

  async loadSet(name) {
    if (this.sets[name]) return this.sets[name];
    const cfg = TILE_SETS[name], premium = this.look === 'premium';
    const base = await new THREE.TextureLoader().loadAsync(premium ? cfg.faces3d : cfg.atlas);
    // One upload: each face is a window onto the same picture. Premium cells carry a gutter.
    const [cw, ch] = premium ? atlas3d.cell : [base.image.width / 7, base.image.height / 7];
    const pad = premium ? atlas3d.pad : 0, W = 7 * cw, H = 7 * ch;
    const cell = i => {
      const t = base.clone();
      t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = this.maxAniso;
      t.repeat.set((cw - 2 * pad) / W, (ch - 2 * pad) / H);
      t.offset.set(((i % 7) * cw + pad) / W, 1 - ((Math.floor(i / 7) + 1) * ch - pad) / H);
      t.needsUpdate = true;
      return t;
    };
    const set = { faces: ALL_KINDS.map((_, i) => cell(i)), back: cell(ALL_KINDS.length) };
    if (premium) { set.side = sideTexture(cfg, false); set.sideGlow = sideTexture(cfg, true); set.side.anisotropy = set.sideGlow.anisotropy = this.maxAniso; }
    return (this.sets[name] = set);
  }

  async setTileSet(name) {
    const set = await this.loadSet(name);
    const cfg = TILE_SETS[name];
    this.faceMats.forEach((m, k) => { m.map = set.faces[k]; m.emissiveMap = set.faces[k]; m.emissiveIntensity = cfg.glow; m.needsUpdate = true; });
    this.backMat.map = set.back; this.backMat.emissiveMap = set.back; this.backMat.emissiveIntensity = cfg.glow * 0.6; this.backMat.needsUpdate = true;
    if (set.side) {
      this.faceMats.forEach(m => { m.emissiveIntensity = cfg.faceGlow; });
      this.backMat.emissiveIntensity = cfg.faceGlow;
      Object.assign(this.sideMat, { map: set.side, emissiveMap: set.sideGlow, emissiveIntensity: cfg.lineGlow });
      this.sideMat.color.setHex(0xffffff); this.sideMat.emissive.setHex(0xffffff); this.sideMat.needsUpdate = true;
    } else { this.sideMat.color.setHex(cfg.side); this.sideMat.emissive.setHex(cfg.sideEmissive); }
    this.setName = name;
    for (const t of this.tiles) t.mesh.visible = true;
    this.dirty = true;
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  get layout() { return LAYOUTS[this.layoutName]; }
  setLayout(name) { if (LAYOUTS[name]) { this.layoutName = name; this.lamp.position.fromArray(LAYOUTS[name].lamp); this.dirty = true; } }

  setCameraMode(mode) { this.rig.mode = mode; this.dirty = true; }

  _updateCamera(dt) {
    const r = this.rig, cam = this.layout.cam, k = this.instant ? 1 : 1 - Math.exp(-dt * 0.007);
    const top = r.mode === 'top', aspect = this.camera.aspect;
    // On tall phone screens look more steeply down so the square table fills the width.
    const tall = !top && aspect < 1.15;
    const wantDist = top ? 150 * Math.max(1, 1.05 / aspect)
      : tall ? 106 / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * aspect)
        : cam.dist * Math.max(1, cam.aspect / aspect);
    const wantFov = top ? 36 : cam.fov;
    if (Math.abs(this.camera.fov - wantFov) > 0.01) { this.camera.fov += (wantFov - this.camera.fov) * k; this.camera.updateProjectionMatrix(); }
    r.az += (r.dragAz - r.az) * k;
    r.pol += ((top ? 0.05 : tall ? 0.36 : cam.pol) + r.dragPol - r.pol) * k;
    r.dist += (wantDist - r.dist) * k;
    r.tz += ((top ? 0 : tall ? 3 : cam.tz) - r.tz) * k;
    const s = Math.sin(r.pol), c = Math.cos(r.pol);
    _v.copy(this.camera.position);
    this.camera.position.set(r.dist * s * Math.sin(r.az), r.dist * c, r.tz + r.dist * s * Math.cos(r.az));
    this.camera.up.set(0, top ? 0 : 1, top ? -1 : 0);
    this.camera.lookAt(0, 0, r.tz);
    this.lamp.visible = !top && !tall;
    // Still moving if the camera has not reached where it is heading.
    return _v.distanceToSquared(this.camera.position) > 1e-5 || Math.abs(this.camera.fov - wantFov) > 0.01;
  }

  _bindPointer() {
    const el = this.canvas, ray = new THREE.Raycaster(), v = new THREE.Vector2();
    let down = null;
    const pick = e => {
      const rect = el.getBoundingClientRect();
      v.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(v, this.camera);
      const hit = ray.intersectObjects(this.pickable, false)[0];
      return hit ? hit.object.userData.uid : null;
    };
    this.pickAt = (x, y) => pick({ clientX: x, clientY: y });
    el.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, moved: false, uid: pick(e) }; el.setPointerCapture?.(e.pointerId); });
    el.addEventListener('pointermove', e => {
      if (down) {
        const dx = e.clientX - down.x, dy = e.clientY - down.y;
        if (Math.hypot(dx, dy) > 6) down.moved = true;
        if (down.moved && down.uid === null) {
          this.rig.dragAz = Math.max(-0.26, Math.min(0.26, -dx * 0.0022));
          this.rig.dragPol = Math.max(-0.5, Math.min(0.2, -dy * 0.0022));
        }
        return;
      }
      if (e.pointerType === 'mouse') {
        const uid = pick(e);
        if (uid !== this.hoverUid) { this.hoverUid = uid; el.style.cursor = uid === null ? '' : 'pointer'; this.onHover?.(uid); }
      }
    });
    const up = e => {
      if (down && !down.moved) { const uid = pick(e); if (uid !== null && uid === down.uid) this.onTileClick?.(uid); }
      down = null; this.rig.dragAz = 0; this.rig.dragPol = 0;      // the view springs back to the seat
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', () => { down = null; this.rig.dragAz = 0; this.rig.dragPol = 0; });
    el.addEventListener('pointerleave', () => { if (this.hoverUid !== null) { this.hoverUid = null; this.onHover?.(null); } });
  }

  _place(uid, player, lx, ly, lz, qLocal, scale = 1, delay = 0) {
    const t = this.tiles[uid];
    const pos = _v.set(lx, ly, lz).applyQuaternion(seatQuat[player]);
    const quat = _q.copy(seatQuat[player]).multiply(qLocal);
    if (t.placed && t.ts === scale && t.tp.distanceToSquared(pos) < 1e-6 && Math.abs(t.tq.dot(quat)) > 0.99999) return;
    if (!t.placed || this.instant) {
      t.mesh.position.copy(pos); t.mesh.quaternion.copy(quat); t.mesh.scale.setScalar(scale); t.active = false;
    } else {
      t.fromP.copy(t.mesh.position); t.fromQ.copy(t.mesh.quaternion); t.fromS = t.mesh.scale.x;
      const dist = t.fromP.distanceTo(pos);
      t.t0 = this.now + delay;
      t.dur = 150 + Math.min(330, dist * 7);
      t.arc = dist > 2.6 ? Math.min(6, 1.2 + dist * 0.08) : 0;
      t.active = true;
    }
    t.tp.copy(pos); t.tq.copy(quat); t.ts = scale; t.placed = true;
  }

  // Turn the table so seat p is the near edge.
  setSeat(p) {
    if (p === HUMAN) return;
    seatFrom(p);
    for (const t of this.tiles) t.placed = false;
  }

  // Lay every tile where the table state says it is. Tiles glide to new places.
  // ui: { selected, hover, reveal, stagger }
  sync(game, ui = {}) {
    if (!game.wall) return;
    for (const t of this.tiles) {
      const k = game.kindOf(t.uid);
      if (k !== t.kind) { t.kind = k; t.mesh.material = [k >= 0 ? this.faceMats[k] : this.blankMat, this.backMat, this.sideMat]; }
    }
    const out = layoutTable(game, ui, this.layout, HUMAN, this, (uid, seat, x, y, z, pose, scale, delay, lean) => {
      const q = pose === 'up' ? Q_UP : pose === 'down' ? Q_DOWN : lean ? _q3.setFromAxisAngle(X, -lean) : Q_STAND;
      this._place(uid, seat, x, y, z, q, scale, delay);
    });
    this.pickable = out.pickable.map(uid => this.tiles[uid].mesh);
    this.ringUid = out.last;
    this.ring.visible = out.last !== null;
    this.dirty = true;
  }

  // Tumble the three dice out from the middle of the table to rest by the dealer's right hand.
  rollDice(values, dealer) {
    const spots = this.layout.dice;
    this.dice.forEach((d, i) => {
      const yaw = _q2.setFromAxisAngle(Y, (i * 2.1 + values[i]) % 6.283).clone();
      d.q.copy(seatQuat[dealer]).multiply(yaw).multiply(DIE_UP[values[i]]);
      d.to.set(spots[i][0], 0.81, spots[i][1]).applyQuaternion(seatQuat[dealer]);
      d.from.set((i - 1) * 4, 9, (i - 1) * 2);
      d.axis.set(Math.sin(i * 2 + 1), 0.3, Math.cos(i * 2 + 1)).normalize();
      d.t0 = this.now; d.dur = this.instant ? 0 : 950 + i * 90; d.active = true;
      d.mesh.visible = true;
    });
  }

  _frame(t) {
    const dt = Math.min(64, t - this._last);
    this._last = t; this.now = t;
    let moving = !!this.dirty;
    this.dirty = false;
    for (const tile of this.tiles) {
      if (!tile.active) continue;
      moving = true;
      const k = tile.dur ? clamp01((t - tile.t0) / tile.dur) : 1;
      if (k <= 0) continue;
      const e = ease(k);
      tile.mesh.position.lerpVectors(tile.fromP, tile.tp, e);
      tile.mesh.position.y += tile.arc * Math.sin(Math.PI * k);
      tile.mesh.quaternion.slerpQuaternions(tile.fromQ, tile.tq, e);
      tile.mesh.scale.setScalar(tile.fromS + (tile.ts - tile.fromS) * e);
      if (k >= 1) tile.active = false;
    }
    for (const d of this.dice) {
      if (!d.active) continue;
      moving = true;
      const k = d.dur ? clamp01((t - d.t0) / d.dur) : 1;
      d.mesh.position.lerpVectors(d.from, d.to, 1 - Math.pow(1 - k, 2));
      d.mesh.position.y = d.to.y + Math.abs(Math.sin(k * Math.PI * 3)) * (1 - k) * 7 + (1 - k) * 2;
      d.mesh.quaternion.copy(d.q).multiply(_q2.setFromAxisAngle(d.axis, (1 - k) * (1 - k) * 16));
      if (k >= 1) d.active = false;
    }
    if (this.ring.visible && this.ringUid != null) {
      const m = this.tiles[this.ringUid].mesh;
      this.ring.position.set(m.position.x, 0.06, m.position.z);
      this.ring.quaternion.copy(this.tiles[this.ringUid].tq);
      this.ring.scale.setScalar(this.tiles[this.ringUid].ts);
      this.ring.material.opacity = 0.8;
    }
    if (this._updateCamera(dt)) moving = true;
    // Redraw only while something moves; a still table costs nothing.
    if (!moving && !this.rig.dragAz && !this.rig.dragPol) return;
    this.renderer.render(this.scene, this.camera);
    this.frames = (this.frames || 0) + 1;
  }

  // How long until a tile that was just moved touches down, for the table sounds (its arc ends at the very end of the glide).
  landsIn(uid) {
    const t = this.tiles[uid];
    return t && t.active ? Math.max(0, t.t0 + t.dur * 0.96 - this.now) : 0;
  }

  // Step quality down once on a slow machine: standard resolution and a smaller shadow map.
  degrade() {
    if (this.degraded) return false;
    this.degraded = true;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 1.25);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.spot.shadow.mapSize.set(1024, 1024);
    this.spot.shadow.map?.dispose(); this.spot.shadow.map = null;
    this.resize();
    return true;
  }

  get busy() { return this.tiles.some(t => t.active) || this.dice.some(d => d.active); }
}

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
