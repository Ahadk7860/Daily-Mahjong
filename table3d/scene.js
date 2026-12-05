// The 3D table: a square felt table with a walnut rim under a warm pendant lamp,
// and 144 tile meshes whose faces come from the tile art in images/tiles
// (Neon and After Dark sets). Units are centimetres; the felt is y = 0.
import * as THREE from 'three';
import { ALL_KINDS } from '../rules/engine.js';

export const TILE = { w: 3.0, h: 4.0, d: 2.0, r: 0.6 };
const PITCH = 3.04;
const FELT = 85;              // playing surface, edge to edge
let HUMAN = 1;                // the seat this player sits in; the camera looks from here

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

export const TILE_SETS = {
  neon: { label: 'Neon', dir: 'assets/tiles/neon', side: 0x0e3a3b, sideEmissive: 0x031f20, glow: 0.2 },
  'after-dark': { label: 'After Dark', dir: 'assets/tiles/after-dark', side: 0x7a0f07, sideEmissive: 0x1a0200, glow: 0.07 },
};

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
  constructor(canvas, { instant = false } = {}) {
    this.canvas = canvas;
    this.instant = instant;
    this.now = 0;
    this.onTileClick = null;
    this.onHover = null;
    this.pickable = [];
    this.hoverUid = null;
    this.sets = {};
    this.setName = null;
    this.layoutName = 'render';

    const renderer = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.maxAniso = renderer.capabilities.getMaxAnisotropy();

    const scene = this.scene = new THREE.Scene();
    scene.background = canvasTexture([64, 512], (g, w, h) => {
      const grad = g.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#1c0f07'); grad.addColorStop(0.35, '#0d0705'); grad.addColorStop(1, '#050303');
      g.fillStyle = grad; g.fillRect(0, 0, w, h);
    });
    scene.environment = this._environment();
    scene.environmentIntensity = 0.8;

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
    renderer.setAnimationLoop(t => this._frame(t));
  }

  // A dim room with one warm lamp overhead, used only for reflections.
  _environment() {
    const env = new THREE.Scene();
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
    const felt = new THREE.Mesh(new THREE.PlaneGeometry(FELT + 1.5, FELT + 1.5), new THREE.MeshStandardMaterial({ map: feltTexture(), roughness: 1, metalness: 0 }));
    felt.rotation.x = -Math.PI / 2; felt.receiveShadow = true;
    this.scene.add(felt);
    const ring = roundedRect(FELT + 12, FELT + 12, 7);
    ring.holes.push(roundedRect(FELT + 0.2, FELT + 0.2, 1.6));
    const wood = new THREE.MeshPhysicalMaterial({ map: woodTexture(), roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.3 });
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
    lamp.position.fromArray(LAYOUTS.render.lamp);
    this.lamp = lamp;
    this.scene.add(lamp);
  }

  _tiles() {
    const geo = tileGeometry();
    const common = { roughness: 0.3, clearcoat: 0.55, clearcoatRoughness: 0.22 };
    this.faceMats = ALL_KINDS.map(() => new THREE.MeshPhysicalMaterial({ ...common, emissive: 0xffffff, emissiveIntensity: 0 }));
    this.backMat = new THREE.MeshPhysicalMaterial({ ...common, emissive: 0xffffff, emissiveIntensity: 0 });
    this.sideMat = new THREE.MeshPhysicalMaterial({ ...common, roughness: 0.22, clearcoat: 0.8 });
    this.tiles = [];
    for (let uid = 0; uid < 144; uid++) {
      // A tile has no face until the table reveals it to this seat.
      const mesh = new THREE.Mesh(geo, [this.sideMat, this.backMat, this.sideMat]);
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
    const cfg = TILE_SETS[name];
    const loader = new THREE.TextureLoader();
    const load = id => loader.loadAsync(`${cfg.dir}/${id}.webp`).then(t => {
      t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = this.maxAniso; return t;
    });
    const [back, ...faces] = await Promise.all([load('tile-back'), ...ALL_KINDS.map(load)]);
    return (this.sets[name] = { faces, back });
  }

  async setTileSet(name) {
    const set = await this.loadSet(name);
    const cfg = TILE_SETS[name];
    this.faceMats.forEach((m, k) => { m.map = set.faces[k]; m.emissiveMap = set.faces[k]; m.emissiveIntensity = cfg.glow; m.needsUpdate = true; });
    this.backMat.map = set.back; this.backMat.emissiveMap = set.back; this.backMat.emissiveIntensity = cfg.glow * 0.6; this.backMat.needsUpdate = true;
    this.sideMat.color.setHex(cfg.side); this.sideMat.emissive.setHex(cfg.sideEmissive);
    this.setName = name;
    for (const t of this.tiles) t.mesh.visible = true;
  }

  tileImage(kind) { return `${TILE_SETS[this.setName].dir}/${ALL_KINDS[kind]}.webp`; }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  get layout() { return LAYOUTS[this.layoutName]; }
  setLayout(name) { if (LAYOUTS[name]) { this.layoutName = name; this.lamp.position.fromArray(LAYOUTS[name].lamp); } }

  setCameraMode(mode) { this.rig.mode = mode; }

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
    this.camera.position.set(r.dist * s * Math.sin(r.az), r.dist * c, r.tz + r.dist * s * Math.cos(r.az));
    this.camera.up.set(0, top ? 0 : 1, top ? -1 : 0);
    this.camera.lookAt(0, 0, r.tz);
    this.lamp.visible = !top && !tall;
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

  // One player's row along their edge of the table, left to right from their seat:
  // flowers (face-up), the standing hand, a slot for the tile just drawn, then melds.
  _row(game, p, ui, cfg) {
    const byKind = (a, b) => game.kindOf(a) - game.kindOf(b) || a - b;
    const jd = game.justDrew && game.justDrew.p === p ? game.justDrew.uid : null;
    const hand = game.hands[p].filter(u => u !== jd).sort(byKind);
    const flowers = game.flowers[p], melds = game.melds[p];
    const reveal = !!ui.reveal;
    const hp = PITCH * cfg.hs, mp = PITCH * cfg.ms, fp = PITCH * cfg.fs;
    const cols = Math.min(flowers.length, cfg.flowerCols);
    const flowersW = cols ? cols * fp + 1.1 : 0;
    const meldsW = melds.reduce((n, m) => n + m.tiles.length * mp + 1, 0);
    const handW = hand.length * hp + hp + 0.9 * cfg.hs;          // always keep room for the drawn tile
    let x = -(flowersW + handW + meldsW) / 2;
    flowers.forEach((uid, i) => {
      this._place(uid, p, x + (i % cols + 0.5) * fp, (TILE.d / 2 + Math.floor(i / cols) * TILE.d) * cfg.fs + 0.01, cfg.z, Q_UP, cfg.fs);
    });
    x += flowersW;
    const lean = reveal ? 0 : cfg.lean;
    const qHand = lean ? new THREE.Quaternion().setFromAxisAngle(X, -lean) : Q_STAND;
    const standY = ((TILE.h / 2) * Math.cos(lean) + (TILE.d / 2) * Math.sin(lean)) * cfg.hs + 0.01;
    const putHand = (uid, hx) => {
      if (reveal) { this._place(uid, p, hx, (TILE.d / 2) * cfg.hs + 0.01, cfg.z, Q_UP, cfg.hs); return; }
      const lift = p === HUMAN ? (uid === ui.selected ? 1.3 : uid === ui.hover ? 0.45 : 0) * cfg.hs : 0;
      this._place(uid, p, hx, standY + lift * Math.cos(lean), cfg.z - lift * Math.sin(lean), qHand, cfg.hs);
      if (p === HUMAN) this.pickable.push(this.tiles[uid].mesh);
    };
    hand.forEach((uid, i) => putHand(uid, x + (i + 0.5) * hp));
    if (jd !== null) putHand(jd, x + (hand.length + 0.5) * hp + 0.9 * cfg.hs);
    x += handW;
    for (const m of melds) {
      m.tiles.forEach((uid, i) => {
        const hidden = m.concealed && !reveal && (i === 0 || i === 3);
        this._place(uid, p, x + (i + 0.5) * mp, (TILE.d / 2) * cfg.ms + 0.01, cfg.z, hidden ? Q_DOWN : Q_UP, cfg.ms);
      });
      x += m.tiles.length * mp + 1;
    }
  }

  // Turn the table so seat p is the near edge.
  setSeat(p) {
    if (p === HUMAN) return;
    seatFrom(p);
    for (const t of this.tiles) t.placed = false;
  }

  // Lay every tile where the game state says it is. Tiles glide to new places.
  // ui: { selected, hover, reveal, stagger }
  sync(game, ui = {}) {
    if (!game.wall) return;
    for (const t of this.tiles) {
      const k = game.kindOf(t.uid);
      if (k !== t.kind) { t.kind = k; t.mesh.material = [k >= 0 ? this.faceMats[k] : this.sideMat, this.backMat, this.sideMat]; }
    }
    const L = this.layout, stagger = ui.stagger || 0;
    const dealt = game.phase !== 'deal' && game.phase !== 'flowers';
    if (L.wall.regroup && dealt && game.wall.length && (!this.wallRing || this.wallRing.hand !== game.handCount)) this._regroupWall(game);
    const ring = L.wall.regroup && dealt && this.wallRing && this.wallRing.hand === game.handCount ? this.wallRing : null;
    const wp = PITCH * L.wall.s + 0.02;
    game.wall.forEach((uid, i) => {
      const k = game.wallIndex[uid], layer = k & 1 ? 0 : 1;
      if (ring) {
        const at = ring.j0 + (k >> 1) - ring.k0, j = at % ring.side;
        const seat = (ring.seat - Math.floor(at / ring.side) % 4 + 4) % 4;
        this._place(uid, seat, ((ring.side - 1) / 2 - j) * PITCH, TILE.d / 2 + layer * TILE.d + 0.01, (ring.side * PITCH + TILE.h) / 2 + 0.1, Q_DOWN, 1);
      } else {
        const s = game.wallSlot(uid);
        this._place(uid, s.player, (8.5 - s.stack) * wp, (TILE.d / 2 + layer * TILE.d) * L.wall.s + 0.01, L.wall.z, Q_DOWN, L.wall.s, stagger * i);
      }
    });
    this.pickable = [];
    const D = L.discard, dp = PITCH * D.s;
    for (let p = 0; p < 4; p++) {
      const rows = D.rows[(p - HUMAN + 4) % 4];
      this._row(game, p, ui, p === HUMAN ? L.own : L.opp);
      game.discards[p].forEach((uid, i) => {
        let row, col;
        if (D.outside) {
          // Two rows of six as in the reference; later discards run on to the right, three at a time.
          if (i < 12) { row = Math.floor(i / 6); col = i % 6; }
          else { const j = i - 12, block = Math.floor(j / 3); row = block % 2; col = 6 + Math.floor(block / 2) * 3 + (j % 3); }
        } else { row = Math.min(rows.length - 1, Math.floor(i / 6)); col = i - row * 6; }
        this._place(uid, p, D.x0 + col * dp, (TILE.d / 2) * D.s + 0.01, rows[row], Q_UP, D.s);
      });
    }
    const last = game.lastDiscard && game.phase !== 'over' ? game.lastDiscard.uid : null;
    this.ringUid = last;
    this.ring.visible = last !== null;
  }

  // Once the hands are dealt the players push the live wall in to a tight square:
  // equal sides, tiles still drawn clockwise from the gap, replacements from its other side.
  _regroupWall(game) {
    const n = game.wall.length;
    const k0 = game.wallIndex[game.wall[0]] >> 1, kEnd = game.wallIndex[game.wall[n - 1]] >> 1;
    const side = Math.max(2, Math.ceil((kEnd - k0 + 2) / 4));
    this.wallRing = { hand: game.handCount, k0, side, j0: Math.floor(side * 0.42), seat: game.wallSlot(game.wall[0]).player };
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
    for (const tile of this.tiles) {
      if (!tile.active) continue;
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
      this.ring.material.opacity = 0.55 + 0.35 * Math.sin(t / 260);
    }
    this._updateCamera(dt);
    this.renderer.render(this.scene, this.camera);
    this.frames = (this.frames || 0) + 1;
  }

  get busy() { return this.tiles.some(t => t.active) || this.dice.some(d => d.active); }
}

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
