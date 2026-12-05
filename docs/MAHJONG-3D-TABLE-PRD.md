# Mahjong Kings / Daily Mahjong — 3D Table PRD and Project Context

*Compiled 5 Dec 2026. One file holding all context from the planning chat: product background, what the current table gets wrong, the real-life table spec, the Higgsfield assets already generated, and the PRD for a playable photoreal 3D table.*

Related live docs (same content, editable):
- PRD — Mahjong Kings 3D Table (Hong Kong Mahjong): https://claude.ai/artifact/EZzdYPtkHzEyXPLKZFVod5
- PRD — Mahjong Kings Playable 3D Table (Web): https://claude.ai/artifact/6X1iJBhnNcgjYs3DEsKWwJ

---

## 1. Product context

**Mahjong Kings** (working names: Mahjong Arcade, Daily Mahjong) is an Asian take on Arcade by Triumph: a real-money competitive skill-gaming platform, starting with Mahjong and later adding more Asian games.

| Version | Scope |
| --- | --- |
| V1 | Free play against bots and with friends |
| V2 | Cash version with daily tournaments |
| V3 | More daily tournaments |
| V4 | Live matching against other players |

- **Launch:** web first, mobile apps later. An iMessage agent is on hold (if it returns: opt-in notifications only, not a place to play).
- **Partner:** Lucra (real-money tournament SDK), in discussion to power the cash layer.
- **Ruleset for this work:** Hong Kong Mahjong, 4 players, 144 tiles including 8 flowers/seasons.
- **Why the 3D table matters:** a real-money skill game needs to look trustworthy. The current table reads as a mock-up; a table a real player recognises instantly is the trust signal.

Open product questions (unchanged): which rulesets after Hong Kong; launch markets and real-money skill-gaming rules per market; tournament format, entry fees, prize pools and rake; Lucra vs another payments provider; first-player acquisition; when to go native.

---

## 2. Current repo state (Daily-Mahjong, commit b11a851)

Static site, no server, bot play in the browser.

| Path | What it is |
| --- | --- |
| `index.html`, `hero.webp` | Landing page |
| `table/index.html`, `table/game.js` (224 lines), `table/sound.js` | Overhead table (DOM/CSS), game logic, synthesised wooden sounds |
| ~~`room/index.html`, `room/room.css`, `room/room.webp`~~ | Seated view with photographic backdrop. Removed Dec 2026 at the owner's request. |
| `tiles/*.webp` | **The tile art package:** 42 faces + `tile-back.webp` |
| `instrument-serif.ttf` | Brand font |
| `images/renders/hk-table-hero-render.png` | Higgsfield photoreal table render (art-direction reference) |
| `images/tiles/neon/{front,left,right}/*.png` | Full-size Hong Kong Neon 3D tile set, 43 tiles × 3 angles, 480 × 600 PNG (see `images/README.md`) |
| `images/tiles/after-dark/{front,left,right}/*.png` | Full-size Hong Kong After Dark 3D tile set (red backs and sides), 43 tiles × 3 angles, 480 × 600 PNG |

Tile file names (use these as texture ids): `dots-1..9`, `bamboo-1..9`, `characters-1..9`, `winds-east|south|west|north`, `dragons-red|green|white`, `flowers-plum|orchid|bamboo|chrysanthemum`, `seasons-spring|summer|autumn|winter`, `tile-back`.

`game.js` facts worth keeping: `seats = ['east','south','west','north']`, `human = 1` (South), dealer = East (index 0), state shape `{wall, hands, melds, flowers, discards, turn, phase, selected, latest}`, flowers auto-replaced from the wall's end, `arrangements()` already finds winning decompositions. Turn order E → S → W → N is correct in code; only the visual seat placement is wrong.

---

## 3. What the current table gets wrong

From the 5 Dec 2026 screenshot of the practice table and the repo CSS.

| Area | Current | Real-life Hong Kong table |
| --- | --- | --- |
| Seat winds | You South (bottom), **East right, West left**, North top. CSS: `.west{left…}` `.east{right…}` in `table/index.html` and `room/room.css` | Play runs counter-clockwise E → S → W → N, so the next player always sits on your right. With You = South: **East on your left, West on your right**, North opposite. Fix: swap the `.east` and `.west` position rules. |
| Table shape | Trapezoid from a flat CSS tilt | Square table about 85 cm a side, true perspective |
| Walls | Thin strips; a "37 left" counter | Four walls, 18 stacks × 2 tiles, forming a closed square in the centre |
| Hands | Thin strips of tile backs | 13 tiles standing upright on their long edge, backs to opponents |
| Your hand | Flat row floating below the table | Standing on your table edge (the UI may also show an enlarged tap-row) |
| Discards | Loose clusters | Face-up, flat, **in the middle of the table inside the wall square** |
| Tiles | Faces only, no depth | Two-layer tiles with real thickness: ivory face, green back |
| Props | Missing | Three dice, East (dealer) marker, scoring chips, exposed melds to each owner's right |

Seat winds on a mahjong table run opposite to a map compass, so never place them by compass.

---

## 4. Decisions made

1. **Hong Kong Mahjong**, 144 tiles, 3-faan minimum (configurable).
2. **Discards go inside the wall square.** Authentic Hong Kong play tosses them loosely into the middle; rows of 6 per player is the Riichi/online convention. **Chosen: rows of 6 per player, inside the walls**, because a skill/cash game needs discards readable at a glance (who threw what, in what order).
3. **Real-time 3D, not pre-rendered angles.** One table model + one tile model + the 42 faces from `tiles/`, drawn live in the browser. Higgsfield stills are for art direction and marketing.
4. **Table and tile are separate meshes.** Never one baked mesh with 144 tiles: tiles must move, flip and reorder at runtime.
5. **Server-authoritative rules** before any cash play (V2). The browser only draws and sends moves.

---

## 5. Real-life table spec

### Table

| Part | Spec |
| --- | --- |
| Playing surface | Square, 85 × 85 cm, dark green felt, woven texture, slight nap |
| Rim | Raised hardwood rail, 4 cm wide, 2 cm above the felt, rounded inner edge; dark walnut or rosewood lacquer |
| Height | 76 cm floor to felt |
| Legs | Four straight square legs, slightly tapered |
| Drawers | One small drawer per side under the rim, for chips |
| Corners | Square, small radius (~1 cm), not a rounded tray |
| Centre | Plain felt; no logo, no auto-shuffle hardware, no control panel |

### Tile

| Attribute | Spec |
| --- | --- |
| Size (W × H × D) | 30 × 40 × 22 mm |
| Construction | Two bonded layers: ivory face (~60% of depth), green back (~40%), visible seam |
| Edges | Softly rounded, 2 mm radius |
| Face | Engraved, paint-filled characters, slightly recessed |
| Material | Glossy melamine/resin, low roughness, subtle glow on the ivory |
| Set (144) | 3 suits 1–9 × 4 = 108; winds × 4 = 16; dragons × 4 = 12; 4 flowers + 4 seasons = 8 |

### Layout (player = South, bottom of screen)

| Seat | Screen position | Turn |
| --- | --- | --- |
| East (dealer) | Left edge | Just before you |
| South (you) | Bottom edge | — |
| West | Right edge | Just after you |
| North | Top edge, opposite | After West |

Zones on each side, from the rim inward:
1. **Hand:** 13 tiles (14 after drawing) standing on the long edge, ~5 cm in from the rim, centred, faces toward the owner.
2. **Exposed melds and flowers:** face-up, flat, to the owner's right of the hand; Kong = 4 tiles; claimed tile turned sideways.
3. **Wall:** 18 stacks × 2, face-down, ~54 cm long. The four walls form a closed square. Drawing proceeds clockwise from the dice-determined break; replacements come from the other end.
4. **Discards:** face-up, flat, rows of 6, inside the wall square in front of the owner's wall, readable by the owner, in discard order left to right. Newest discard highlighted ~2 s.

**Props:** three white dice (16 mm, red 1 and 4 pips) near the dealer's wall; East marker in front of the dealer; chips in drawers.

### Art direction

- Premium Hong Kong mahjong parlour at night: warm, quiet, photoreal; matches the current dark UI with gold accents.
- **Gameplay camera:** South player's seated eye-line, ~40° above the felt, 35 mm equivalent; whole table in frame, own hand large.
- **Hero camera:** 3/4 from the South-East corner, ~30° down (marketing, loading screens).
- **Lighting:** one warm overhead pendant (~3200 K), soft falloff to a dark room, rim light on tile edges, soft contact shadows under every tile.
- **Palette:** felt `#1F4A3A`, walnut `#4A2E1E`, ivory `#F3EBD8`, tile back `#2E7D5B`, UI gold `#C9A86A` (current site uses `#E9B378` / `#EDBD79` golds).
- **Avoid:** cartoon/low-poly, floating or intersecting tiles, invented characters on faces, extra/missing walls, text or logos on the table.

---

## 6. Higgsfield assets already generated (5 Dec 2026)

Cost ~82 credits total. None were visually inspected from the chat (downloads were blocked), so review each before use.

| # | Asset | Model | Job ID | Result |
| --- | --- | --- | --- | --- |
| 1 | Hero render, mid-hand | GPT Image 2.6, high, 2k, 16:9 | `7767fff0-ec29-470b-b3dd-050d77bffc4a` | https://d8j0ntlcm91z4.cloudfront.net/user_3MndwjCeWPSKhiYS9ZC2lrutTRd/hf_20261205_094127_7767fff0-ec29-470b-b3dd-050d77bffc4a.png |
| 2 | Empty table image | GPT Image 2.6, high, 2k, 4:3 | `a2804e6e-178c-43d3-962e-84f89d0f94ce` | https://d8j0ntlcm91z4.cloudfront.net/user_3MndwjCeWPSKhiYS9ZC2lrutTRd/hf_20261205_094127_a2804e6e-178c-43d3-962e-84f89d0f94ce.png |
| 3 | Single tile image | GPT Image 2.6, high, 2k, 1:1 | `7e1fed3e-8db3-4451-af7a-969d60f98e18` | https://d8j0ntlcm91z4.cloudfront.net/user_3MndwjCeWPSKhiYS9ZC2lrutTRd/hf_20261205_094127_7e1fed3e-8db3-4451-af7a-969d60f98e18.png |
| 4 | Table mesh (from #2) | Meshy 7 image-to-3D, textured, PBR, ~30k tris | `d1011ca9-8001-48ab-858d-feb7ecd3793c` | https://d8j0ntlcm91z4.cloudfront.net/user_3MndwjCeWPSKhiYS9ZC2lrutTRd/hf_20261205_094231_d1011ca9-8001-48ab-858d-feb7ecd3793c.glb |
| 5 | Tile mesh (from #3) | Meshy 7 image-to-3D, textured, PBR, ~3k tris | `125dc1a2-59ef-4883-8d3f-db410ae4c437` | https://d8j0ntlcm91z4.cloudfront.net/user_3MndwjCeWPSKhiYS9ZC2lrutTRd/hf_20261205_094233_125dc1a2-59ef-4883-8d3f-db410ae4c437.glb |

**Known issue with #1:** its prompt said discards lie "in front of each wall", which doesn't say which side. Regenerate with the corrected prompt below (~2 credits).

### Prompts

**Hero render (corrected discard placement):**
```text
Photorealistic render of a real Hong Kong mahjong game in progress on a square 85 cm table with dark green felt and a raised dark walnut wooden rim, seen from the seated South player's eye-line about 40 degrees above the felt, 35 mm lens. In the centre, four walls of face-down mahjong tiles, each wall 18 stacks long and 2 tiles high, forming a closed square; one wall has a gap at the break point. Each of the four players has 13 tiles standing upright on their long edge just inside the rim: the near hand shows ivory faces toward the camera, the other three hands show plain green backs. Face-up discards lie flat in the open middle of the table, inside the square formed by the four walls, in neat rows of 6 per player, each player's rows nearest their own wall. The right-hand player has one exposed pung of three identical tiles lying face-up to their right. Three white dice with red pips sit near the left wall. Tiles are two-layer, ivory face and green back, softly rounded edges, glossy resin, real thickness, traditional red, green and blue engraved characters, dots and bamboo. Warm overhead pendant light, soft contact shadows, near-black out-of-focus parlour background. No people, no hands, no text, no logos.
```

**Empty table (mesh source):**
```text
Studio product photo of an empty square Hong Kong mahjong table: 85 cm square dark green felt playing surface, raised dark walnut hardwood rim 4 cm wide with a rounded inner edge, four straight slightly tapered square wooden legs, one small drawer under the rim on each side. Three-quarter view from a high corner, whole table in frame including legs and feet, plain light grey seamless background, soft even lighting. Nothing on the table: no tiles, no dice, no objects, no text.
```

**Single tile (mesh source):**
```text
Studio macro product photo of one Hong Kong mahjong tile standing upright, three-quarter view showing its face, one side and the top. Tile proportions 30 mm wide, 40 mm tall, 22 mm deep. Two bonded layers: ivory-white front layer and green back layer with a clean visible seam, softly rounded edges, glossy resin. Face engraved with the traditional five-of-dots pattern in blue, green and red. Plain white seamless background, soft even light, sharp focus.
```

---

## 7. PRD — Playable photoreal 3D table (web)

### 7.1 Feasibility

A playable, near-photoreal 3D mahjong table in the browser is achievable today with WebGL/WebGPU, physically based materials and image-based lighting.

- **Real-time 3D (chosen):** free camera, every tile a live clickable object, lighting/shadows update as tiles move. Ceiling: very good "product render" quality, roughly 85–90% of a Higgsfield still, at 60 fps.
- **Pre-rendered images (rejected for play):** 100% photoreal but flat; 144 tiles in thousands of positions cannot be pre-rendered.
- **Hybrid (optional polish):** a Higgsfield-rendered room backdrop behind the real-time table, as `room/room.webp` already does for the DOM view.

Mahjong is slow-paced (a few moves a minute), so the whole frame budget can go to visual quality.

### 7.2 Assets and angles

**Angles needed for gameplay: 0.** A real-time scene renders from any angle; Higgsfield supplies models and textures, not views. With the hybrid backdrop: **1 angle**, because every player always sits South on their own screen. Marketing: 1 hero still + a short orbit video.

| Asset | Source | Count | Notes |
| --- | --- | --- | --- |
| Table model (GLB) | Higgsfield → Meshy 7 (job `d1011ca9…`) | 1 | Clean up in Blender: scale to 85 cm, flatten felt, fix UVs |
| Tile body model | Higgsfield GLB or hand-modelled rounded box | 1 | A rounded box is ~1 hour in Blender and usually cleaner than AI output |
| Tile faces | `tiles/*.webp` (existing package) | 42 + back | Pack into one 2048 × 2048 atlas for production; crop away any drawn edge/shadow so only the face area maps onto the 3D face |
| Felt, wood, ivory materials | Higgsfield textures or free PBR library | 3–4 sets | Albedo, roughness, normal |
| Lighting (HDRI) | Free HDRI or Higgsfield equirectangular | 1 | Reflections on glossy tiles |
| Room backdrop (optional) | Higgsfield still from gameplay camera | 1 | Hybrid look |
| Dice, chips, wind marker | Modelled or generated | 3 small | Low priority |

### 7.3 Architecture

```
Asset CDN ──loads──▶ Browser client ──moves──▶ Game server ──results──▶ Lucra (V2)
(table GLB, tile GLB,  (React Three Fiber /     ◀──state──  (HK rules engine,     (cash tournaments,
 tile-face atlas,        Three.js renderer,                    deals, claims, faan,   payouts)
 HDRI, PBR textures)     instanced tiles, tap UI,              bots ×3, rooms)
                         animates server state)
```

The browser only draws; the server decides every deal, claim and score, so the same engine can carry real money in V2. Moves and state travel over a WebSocket. Opponents' concealed tile ids are never sent to the client.

### 7.4 Photorealism spec

1. **Renderer:** Three.js (via React Three Fiber in production); WebGPU where available, WebGL 2 fallback.
2. **Materials:** physically based. Tiles: clearcoat 0.6, roughness 0.25, slight sheen on ivory. Felt: roughness 0.95 + fibre normal map. Wood: varnished, clearcoat 0.4.
3. **Lighting:** one HDRI for reflections + one warm 3200 K spotlight over the table with 4096 px soft shadows.
4. **Shadows/occlusion:** baked AO on the table, contact shadows under every tile, SSAO where the device allows.
5. **Post:** ACES filmic tone mapping, gentle bloom, subtle vignette, shallow depth of field on the hero camera only.
6. **Motion:** tiles slide, tilt and land with eased 150–250 ms animations plus the existing wooden click sounds (`table/sound.js`). Motion sells realism as much as rendering.
7. **Quality tiers:** High (desktop), Medium (recent phones), Low (older phones: no SSAO, 1024 px shadows).

### 7.5 Gameplay scope (V1: free play vs bots and friends)

- **Deal:** shuffle animation, four walls built, three dice rolled, wall broken, 13 tiles each (14 to East). Flowers auto-replaced from the wall's end.
- **Your turn:** draw lands on the right of your hand. Tap a tile to lift; tap again to discard. Drag to reorder; one-tap auto-sort.
- **Claims:** Pung, Kong, Chow (left player only) and Win buttons for 5 s when legal. Priority: Win > Pung/Kong > Chow.
- **Discards:** flat, face-up, inside the wall square, rows of 6 per player, newest highlighted 2 s.
- **Melds:** exposed face-up to each owner's right; Kong = 4 tiles.
- **Scoring:** Hong Kong faan table, 3-faan minimum (configurable), result sheet over the table.
- **Bots:** three difficulty levels, server-side.
- **Camera:** fixed gameplay view, small orbit on drag with snap-back, top-down toggle for reading discards.
- **Out of scope for V1:** cash stakes, live matchmaking, other rulesets.

### 7.6 Performance targets

| Target | Desktop | Recent phone (iPhone 13+, Pixel 7+) | Older phone |
| --- | --- | --- | --- |
| Frame rate | 60 fps | 60 fps | 30 fps |
| First load | < 6 MB | < 6 MB | < 4 MB |
| Time to playable | < 3 s broadband | < 5 s 4G | < 8 s 4G |
| Draw calls | < 30 | < 30 | < 20 |
| Quality tier | High | Medium | Low |

144 copies of one tile drawn as an instanced mesh keep draw calls low.

### 7.7 Milestones (~8 weeks, 1 front-end 3D engineer + 1 game/back-end engineer)

1. **Week 1 — Prototype (not started):** single-page 3D table with real tiles from `tiles/`, walls, hands, discards inside the walls, draw/discard against the existing bots in `game.js`, self-draw win.
2. **Weeks 2–3 — Real assets:** Higgsfield table cleaned in Blender, final tile mesh, tile atlas, HDRI + PBR, quality tiers.
3. **Weeks 3–5 — Full rules engine:** HK rules with claims, flowers, faan scoring, 3 bot levels; server-side, deterministic, auditable.
4. **Weeks 5–6 — Play with friends:** rooms, invite links, WebSocket sync, reconnect.
5. **Weeks 6–8 — Polish and launch:** animations, sound, onboarding, mobile tuning, analytics.

### 7.8 Acceptance criteria

- [ ] A full hand plays to a win or draw against 3 bots, with all claims and correct faan
- [ ] Seats: East left, West right, North opposite; play passes to your right
- [ ] Walls 18 × 2; discards inside the wall square; melds to each owner's right
- [ ] 60 fps on iPhone 13 / Pixel 7; under 6 MB first load
- [ ] All 42 faces from `tiles/` legible from the gameplay camera
- [ ] Blind test: 7 of 10 viewers rate the gameplay view a "photo or render" rather than a "game"
- [ ] Rules engine runs on the server, so every result can be audited for later cash play
- [ ] Table GLB empty, < 40k triangles, PBR materials load in Three.js; tile GLB < 5k triangles with a flat face area for the face texture

---

## 8. Implementation notes for this repo

### Suggested structure

```
table3d/
  index.html     # importmap for three, canvas, HTML overlay for buttons/status
  scene.js       # renderer, camera, lights, table, tile factory, layout functions
  main.js        # wires game state -> layout; picking; animation loop
rules/
  engine.js      # game.js logic with the DOM removed (wall, hands, claims, arrangements, scoring)
```

First step: pull the rules out of `table/game.js` into a DOM-free module so the overhead view, the room view and the 3D view all render the same state (and so it can move server-side later).

### Coordinate system (units: cm, felt top at y = 0)

- Each seat has a local frame: **local +z points toward that player, local +x is the player's right.** World transform = rotation about Y by the seat angle.
- Seat angles: `south: 0`, `west: +π/2` (world +x, screen right), `north: π`, `east: −π/2` (world −x, screen left).
- Hand row: `z = 36.5`, standing, face toward +z. Own hand may lean back ~0.25 rad for readability.
- Wall: `z = 29`, stacks at `x = 25.5 − 3.0·j` (j = 0..17), layers at `y = 1.1` and `y = 3.3`, face-down. Corners leave a small pinwheel gap; walls don't overlap.
- Discards: rows of 6, `x = −7.6 + 3.05·col`, `z = 11 + 4.2·row`, face-up, top of the glyph pointing toward the centre so the owner reads it upright. First row starting at z = 11 avoids collisions with neighbours' discard blocks at the corners; 4 rows (24 tiles) fit inside the wall.
- Draw order: clockwise viewed from above = decreasing local x along each wall, walls in order South → East → North → West.

### Starter code (Three.js r160+, ES modules)

```html
<!-- table3d/index.html -->
<script type="importmap">
{ "imports": {
  "three": "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js",
  "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"
} }
</script>
<script type="module" src="./scene.js"></script>
```

```js
// table3d/scene.js
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const T = { w: 3.0, h: 4.0, d: 2.2 };          // tile size, cm
const WALL_Z = 29, HAND_Z = 36.5;
const SEAT_ANGLE = { south: 0, west: Math.PI / 2, north: Math.PI, east: -Math.PI / 2 };
const Y = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
const Q_STAND = new THREE.Quaternion();                                   // face toward owner
const Q_FACE_UP = new THREE.Quaternion().setFromAxisAngle(X, -Math.PI / 2);
const Q_FACE_DOWN = new THREE.Quaternion().setFromAxisAngle(X, Math.PI / 2);

// Renderer, scene, camera
export const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

export const scene = new THREE.Scene();
scene.background = new THREE.Color('#0e110f');
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;

export const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 1, 1000);
camera.position.set(0, 72, 74);                       // South player's eye-line
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0, 6);
controls.enableDamping = true;
controls.minPolarAngle = 0.15; controls.maxPolarAngle = 1.15;

// Warm pendant over the table (decay 0 avoids unit issues with cm scale)
const lamp = new THREE.SpotLight('#ffd9a8', 2.5, 0, 0.75, 0.6, 0);
lamp.position.set(0, 120, 10);
lamp.castShadow = true;
lamp.shadow.mapSize.set(2048, 2048);
scene.add(lamp, new THREE.AmbientLight('#ffffff', 0.15));

// Procedural table (swap for the cleaned Higgsfield GLB later)
const felt = new THREE.Mesh(new THREE.BoxGeometry(85, 1, 85),
  new THREE.MeshStandardMaterial({ color: '#1f4a3a', roughness: 0.95 }));
felt.position.y = -0.5; felt.receiveShadow = true; scene.add(felt);
const wood = new THREE.MeshPhysicalMaterial({ color: '#4a2e1e', roughness: 0.45, clearcoat: 0.4 });
for (const [x, z, w, d] of [[0, 44.5, 93, 4], [0, -44.5, 93, 4], [44.5, 0, 4, 85], [-44.5, 0, 4, 85]]) {
  const rail = new THREE.Mesh(new RoundedBoxGeometry(w, 3, d, 3, 0.8), wood);
  rail.position.set(x, 0.5, z); rail.castShadow = rail.receiveShadow = true; scene.add(rail);
}

// Tile factory: two-layer body, face texture from the existing tiles/ package
const loader = new THREE.TextureLoader();
const faceCache = {};
const ivory = new THREE.MeshPhysicalMaterial({ color: '#f3ebd8', roughness: 0.3, clearcoat: 0.6 });
const green = new THREE.MeshPhysicalMaterial({ color: '#2e7d5b', roughness: 0.3, clearcoat: 0.6 });
const frontGeo = new RoundedBoxGeometry(T.w, T.h, 1.3, 3, 0.25);
const backGeo = new RoundedBoxGeometry(T.w, T.h, 0.95, 3, 0.25);

function faceMaterial(id) {                            // id = 'dots-5', or null for a hidden tile
  if (!id) return ivory;
  if (!faceCache[id]) {
    const map = loader.load(`../tiles/${id}.webp`);
    map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    faceCache[id] = new THREE.MeshPhysicalMaterial({ map, roughness: 0.3, clearcoat: 0.6 });
  }
  return faceCache[id];
}

export function makeTile(id) {
  const g = new THREE.Group();
  // BoxGeometry material order: +x, -x, +y, -y, +z (face), -z
  const front = new THREE.Mesh(frontGeo, [ivory, ivory, ivory, ivory, faceMaterial(id), ivory]);
  front.position.z = 0.45;
  const back = new THREE.Mesh(backGeo, green);
  back.position.z = -0.675;
  for (const m of [front, back]) { m.castShadow = m.receiveShadow = true; g.add(m); }
  g.userData = { id, front, targetPos: new THREE.Vector3(), targetQuat: new THREE.Quaternion() };
  scene.add(g);
  return g;
}
export function setFace(tile, id) { tile.userData.front.material[4] = faceMaterial(id); tile.userData.id = id; }

// Layout: local seat coordinates -> world target; the loop eases tiles toward targets
function place(tile, seat, local, qLocal) {
  const qSeat = new THREE.Quaternion().setFromAxisAngle(Y, SEAT_ANGLE[seat]);
  tile.userData.targetPos.copy(local).applyQuaternion(qSeat);
  tile.userData.targetQuat.copy(qSeat).multiply(qLocal);
}
export function layoutHand(seat, tiles, lean = 0) {
  const step = T.w + 0.05, x0 = -(tiles.length - 1) * step / 2;
  const q = new THREE.Quaternion().setFromAxisAngle(X, -lean);
  tiles.forEach((t, i) => place(t, seat, new THREE.Vector3(x0 + i * step, T.h / 2 + 0.02, HAND_Z), q));
}
export function layoutWall(seat, stacks) {            // stacks[j] = [bottomTile, topTile] or nulls
  stacks.forEach((pair, j) => pair.forEach((t, layer) => t &&
    place(t, seat, new THREE.Vector3(25.5 - j * T.w, T.d / 2 + layer * T.d + 0.02, WALL_Z), Q_FACE_DOWN)));
}
export function layoutDiscards(seat, tiles) {
  tiles.forEach((t, n) => place(t, seat,
    new THREE.Vector3(-7.6 + (n % 6) * (T.w + 0.05), T.d / 2 + 0.02, 11 + Math.floor(n / 6) * (T.h + 0.2)), Q_FACE_UP));
}

// Animation loop
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const k = 1 - Math.exp(-clock.getDelta() * 12);
  scene.traverse(o => { if (o.userData.targetPos) {
    o.position.lerp(o.userData.targetPos, k); o.quaternion.slerp(o.userData.targetQuat, k); } });
  controls.update();
  renderer.render(scene, camera);
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
```

Wiring to the existing game: after every state change, call `layoutHand` for each seat (opponents with `setFace(tile, null)` so faces stay hidden), `layoutDiscards` per seat, `layoutWall` from the remaining wall, and lay melds/flowers face-up to each owner's right. Picking: `THREE.Raycaster` against the South hand's meshes; treat a pointer move under 6 px as a click so orbiting doesn't discard. Production: switch tiles to one `InstancedMesh` per layer, with faces from a texture atlas.

### Quick fixes for the current DOM views

- Swap seat positions: in `table/index.html` change `.west{left:1%…}` / `.east{right:1%…}` to `.east{left:1%…}` / `.west{right:1%…}`; in `room/room.css` swap `.west{left:3%;top:55%}` and `.east{right:3%;top:55%}` the same way. In `room/index.html` the opponent hands are swapped the same way (`near-left` has `data-hand="2"` = West, `near-right` has `data-hand="0"` = East): change them to `near-left data-hand="0"` and `near-right data-hand="2"`.
- Put discards inside the wall square in rows of 6 per player (the felt grid already sits inside the walls).

---

## 9. Next steps

1. Apply the seat-swap CSS fix in both views.
2. Regenerate the hero render with the corrected discard prompt (~2 credits) and review it plus the two GLBs.
3. Extract the rules from `table/game.js` into `rules/engine.js`.
4. Build `table3d/` from the starter code using `tiles/*.webp`; then swap in the cleaned Higgsfield table GLB.

---

## 10. V1 build (5 Dec 2026)

`table3d/` is the first playable build; see `table3d/README.md`. What changed from the plan above:

- **Layout follows the reference render, not section 5.** The default "Render" layout copies
  `images/renders/hk-table-hero-render.png`: after the deal the live wall closes into a compact square,
  discards sit in rows of six *outside* each wall, the player's hand is enlarged along the near edge, melds
  lie to the right of each hand and the dice rest by the dealer's right hand. This reverses decision 2 in
  section 4. The section 5 layout (one tile size, discards inside the walls) is kept as the "Classic" option.
- **Tile faces come from the Neon and After Dark sets** in `images/tiles/`, switchable in play.
- **Rules run in `rules/engine.js`** (client-side for now): dice break, deal, flowers, pung / kong / chow /
  win claims, robbing a kong, faan, payments and dealer rotation, with bots in `rules/bot.js`.
- **The table is built in code.** The Higgsfield GLB meshes could not be downloaded into the build
  environment, so the felt, walnut rim and lamp are procedural. Swapping in a cleaned mesh is still open.
- Not built yet: play with friends, server-side engine, drag-to-reorder, quality tiers, instanced tiles.

