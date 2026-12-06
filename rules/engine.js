// Generated from packages/engine/src by `npm run build`. Do not edit by hand.
var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

// packages/engine/src/tiles.ts
var SUITS = ["dots", "bamboo", "characters"];
var KINDS = [];
for (const s of SUITS) for (let n = 1; n <= 9; n++) KINDS.push(`${s}-${n}`);
KINDS.push("winds-east", "winds-south", "winds-west", "winds-north", "dragons-red", "dragons-green", "dragons-white");
var BONUS = [
  "flowers-plum",
  "flowers-orchid",
  "flowers-bamboo",
  "flowers-chrysanthemum",
  "seasons-spring",
  "seasons-summer",
  "seasons-autumn",
  "seasons-winter"
];
var ALL_KINDS = [...KINDS, ...BONUS];
var WINDS = ["East", "South", "West", "North"];
var WIND_CHARS = ["\u6771", "\u5357", "\u897F", "\u5317"];
var kindOf = (uid) => uid < 136 ? uid >> 2 : 34 + (uid - 136);
var isBonus = (k) => k >= 34;
var isSuited = (k) => k < 27;
var isHonor = (k) => k >= 27 && k < 34;
var isWind = (k) => k >= 27 && k <= 30;
var isDragon = (k) => k >= 31 && k <= 33;
var suitOf = (k) => k < 27 ? Math.floor(k / 9) : -1;
var SUIT_NAMES = ["dots", "bamboo", "characters"];
var DRAGON_NAMES = ["Red dragon", "Green dragon", "White dragon"];
var BONUS_NAMES = ["Plum", "Orchid", "Bamboo", "Chrysanthemum", "Spring", "Summer", "Autumn", "Winter"];
function kindName(k) {
  if (k < 0) return "Hidden tile";
  if (k < 27) return `${k % 9 + 1} of ${SUIT_NAMES[Math.floor(k / 9)]}`;
  if (k < 31) return `${WINDS[k - 27]} wind`;
  if (k < 34) return DRAGON_NAMES[k - 31];
  return BONUS_NAMES[k - 34];
}
function countKinds(uids) {
  const c = new Array(34).fill(0);
  for (const u of uids) {
    const k = kindOf(u);
    if (k < 34) c[k]++;
  }
  return c;
}

// packages/engine/src/rng.ts
function step(state) {
  const a = state + 1831565813 >>> 0;
  let t = a;
  t = Math.imul(t ^ t >>> 15, t | 1);
  t ^= t + Math.imul(t ^ t >>> 7, t | 61);
  return { state: a, value: ((t ^ t >>> 14) >>> 0) / 4294967296 };
}
function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    const r = step(s);
    s = r.state;
    return r.value;
  };
}
var K = new Uint32Array([
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
]);
function sha256Words(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i++) {
    let c = text.codePointAt(i);
    if (c > 65535) i++;
    if (c < 128) bytes.push(c);
    else if (c < 2048) bytes.push(192 | c >> 6, 128 | c & 63);
    else if (c < 65536) bytes.push(224 | c >> 12, 128 | c >> 6 & 63, 128 | c & 63);
    else bytes.push(240 | c >> 18, 128 | c >> 12 & 63, 128 | c >> 6 & 63, 128 | c & 63);
  }
  const bits = bytes.length * 8;
  bytes.push(128);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let s = 56; s >= 0; s -= 8) bytes.push(s >= 32 ? Math.floor(bits / 2 ** s) & 255 : bits >>> s & 255);
  const h = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => x >>> n | x << 32 - n;
  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = bytes[off + i * 4] << 24 | bytes[off + i * 4 + 1] << 16 | bytes[off + i * 4 + 2] << 8 | bytes[off + i * 4 + 3];
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ w[i - 15] >>> 3;
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ w[i - 2] >>> 10;
      w[i] = w[i - 16] + s0 + w[i - 7] + s1 | 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const t1 = hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + (e & f ^ ~e & g) + K[i] + w[i] | 0;
      const t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + (a & b ^ a & c ^ b & c) | 0;
      hh = g;
      g = f;
      f = e;
      e = d + t1 | 0;
      d = c;
      c = b;
      b = a;
      a = t1 + t2 | 0;
    }
    h[0] += a;
    h[1] += b;
    h[2] += c;
    h[3] += d;
    h[4] += e;
    h[5] += f;
    h[6] += g;
    h[7] += hh;
  }
  return h;
}
function sha256Hex(text) {
  return Array.from(sha256Words(text), (x) => x.toString(16).padStart(8, "0")).join("");
}
function seedStream(seed) {
  let block = 0, at = 8;
  let words = new Uint32Array(8);
  return () => {
    if (at === 8) {
      words = sha256Words(seed + ":" + block++);
      at = 0;
    }
    return words[at++] / 4294967296;
  };
}
function isWideSeed(seed) {
  return typeof seed === "string" && /^[0-9a-f]{32,128}$/.test(seed);
}
function parseSeed(text) {
  if (typeof text === "number") return text;
  return isWideSeed(text) && !/^\d{1,10}$/.test(text) ? text : Number(text);
}

// packages/engine/src/scoring.ts
function decompose(counts, need) {
  const out = [];
  const sets = [];
  const c = counts.slice();
  (function rec(i, pair) {
    while (i < 34 && c[i] === 0) i++;
    if (i === 34) {
      if (pair >= 0 && sets.length === need) out.push({ pair, sets: sets.map((s) => ({ ...s })) });
      return;
    }
    if (pair < 0 && c[i] >= 2) {
      c[i] -= 2;
      rec(i, i);
      c[i] += 2;
    }
    if (sets.length < need) {
      if (c[i] >= 3) {
        c[i] -= 3;
        sets.push({ type: "pung", kind: i });
        rec(i, pair);
        sets.pop();
        c[i] += 3;
      }
      if (i < 27 && i % 9 <= 6 && c[i + 1] && c[i + 2]) {
        c[i]--;
        c[i + 1]--;
        c[i + 2]--;
        sets.push({ type: "chow", kind: i });
        rec(i, pair);
        sets.pop();
        c[i]++;
        c[i + 1]++;
        c[i + 2]++;
      }
    }
  })(0, -1);
  return out;
}
var ORPHANS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
function isThirteenOrphans(counts) {
  let pair = false;
  for (const k of ORPHANS) {
    if (!counts[k]) return false;
    if (counts[k] === 2) pair = true;
  }
  let total = 0;
  for (let k = 0; k < 34; k++) total += counts[k];
  return pair && total === 14;
}
var LIMIT = 13;
var PAY = [1, 2, 4, 8, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384];
function scoreHand(ctx) {
  const { concealedCounts, melds, flowers, seatWind, roundWind, selfDraw } = ctx;
  const need = 4 - melds.length;
  const bonusParts = [];
  if (selfDraw) bonusParts.push(["Self-draw", 1]);
  if (!melds.some((m) => !m.concealed)) bonusParts.push(["Concealed hand", 1]);
  if (!flowers.length) bonusParts.push(["No flowers", 1]);
  for (let set = 0; set < 2; set++) {
    const have = flowers.filter((k) => k >= 34 + set * 4 && k < 38 + set * 4);
    if (have.length === 4) bonusParts.push([set ? "All four seasons" : "All four flowers", 2]);
    else if (have.includes(34 + set * 4 + seatWind)) bonusParts.push([set ? "Seat season" : "Seat flower", 1]);
  }
  if (ctx.lastTile) bonusParts.push([selfDraw ? "Last tile of the wall" : "Last discard", 1]);
  if (ctx.kongDraw) bonusParts.push(["Win on a kong replacement", 1]);
  if (ctx.robKong) bonusParts.push(["Robbing the kong", 1]);
  const finish = (parts) => {
    const sum = parts.reduce((n, [, f]) => n + f, 0);
    return { complete: true, faan: Math.min(LIMIT, sum), parts };
  };
  if (!melds.length && isThirteenOrphans(concealedCounts)) return finish([["Thirteen orphans", 13]]);
  let best = null;
  for (const d of decompose(concealedCounts, need)) {
    const sets = [
      ...melds.map((m) => ({ type: m.type === "chow" ? "chow" : "pung", kind: m.kind, kong: m.type === "kong", concealed: !!m.concealed })),
      ...d.sets.map((s) => ({
        ...s,
        kong: false,
        // A pung finished by someone else's discard is not a concealed pung.
        concealed: s.type === "pung" ? selfDraw || ctx.winKind !== s.kind || concealedCounts[s.kind] === 4 : true
      }))
    ];
    const pungs = sets.filter((s) => s.type === "pung");
    const kinds = [d.pair, ...sets.flatMap((s) => s.type === "chow" ? [s.kind, s.kind + 1, s.kind + 2] : [s.kind])];
    const suits = new Set(kinds.filter(isSuited).map(suitOf));
    const honors = kinds.some(isHonor);
    const dragonPungs = pungs.filter((s) => isDragon(s.kind));
    const windPungs = pungs.filter((s) => isWind(s.kind));
    const parts = [];
    if (ctx.heavenly) parts.push(["Heavenly hand", 13]);
    if (windPungs.length === 4) parts.push(["Big four winds", 13]);
    else if (windPungs.length === 3 && isWind(d.pair)) parts.push(["Small four winds", 6]);
    if (dragonPungs.length === 3) parts.push(["Big three dragons", 8]);
    else if (dragonPungs.length === 2 && isDragon(d.pair)) parts.push(["Small three dragons", 5]);
    else for (const s of dragonPungs) parts.push([`${DRAGON_NAMES[s.kind - 31]} pung`, 1]);
    if (pungs.some((s) => s.kind === 27 + seatWind)) parts.push([`Seat wind (${WINDS[seatWind]}) pung`, 1]);
    if (pungs.some((s) => s.kind === 27 + roundWind)) parts.push([`Round wind (${WINDS[roundWind]}) pung`, 1]);
    if (sets.filter((s) => s.kong).length === 4) parts.push(["All kongs", 13]);
    if (pungs.length === 4) {
      const terminalsOnly = kinds.every((k) => k < 27 && (k % 9 === 0 || k % 9 === 8));
      if (terminalsOnly) parts.push(["All terminals", 10]);
      else if (pungs.every((s) => s.concealed)) parts.push(["Four concealed pungs", 8]);
      else parts.push(["All pungs", 3]);
    } else if (!pungs.length) parts.push(["Common hand (all chows)", 1]);
    if (!suits.size) parts.push(["All honors", 10]);
    else if (suits.size === 1) parts.push(honors ? ["Half flush", 3] : ["Full flush", 7]);
    const scored = finish([...parts, ...bonusParts]);
    if (!best || scored.faan > best.faan) best = scored;
  }
  return best || { complete: false, faan: 0, parts: [] };
}

// packages/engine/src/wall.ts
function takeHead(wall) {
  return wall.shift();
}
function takeTail(wall, positionOf) {
  const n = wall.length;
  if (n >= 2 && positionOf(wall[n - 2]) >> 1 === positionOf(wall[n - 1]) >> 1) return wall.splice(n - 2, 1)[0];
  return wall.pop();
}
function wallSlot(k, diceTotal, breakWall) {
  const pos = diceTotal + (k >> 1);
  const wallNo = Math.floor(pos / 18) % 4;
  return { player: (breakWall - wallNo + 4) % 4, stack: pos % 18, layer: k & 1 ? 0 : 1 };
}
var breakWallFor = (dealer, diceTotal) => (dealer + diceTotal - 1) % 4;

// packages/engine/src/protocol.ts
var ENGINE_VERSION = "1.0.0";
var PROTOCOL_VERSION = 2;
var DEFAULT_RULES = { minFaan: 3, hands: 8, speed: "normal", botLevel: 1, tiles: "neon" };
var TURN_MS = { fast: 1e4, normal: 2e4, slow: 4e4 };

// packages/engine/src/game.ts
var IllegalAction = class extends Error {
};
var Game = class _Game {
  // seats played by autoPlay(): tournament seats whose player has dropped
  constructor(opts = {}) {
    __publicField(this, "rngState");
    __publicField(this, "minFaan");
    __publicField(this, "dealer");
    __publicField(this, "roundWind", 0);
    __publicField(this, "dealerPasses", 0);
    // how many times the deal has moved on
    __publicField(this, "streak", 0);
    // consecutive hands kept by the same dealer
    __publicField(this, "scores", [0, 0, 0, 0]);
    __publicField(this, "phase", "idle");
    __publicField(this, "handCount", 0);
    __publicField(this, "handSeed", 0);
    __publicField(this, "commit", null);
    // SHA-256 of a wide seed, shown to players before the deal
    __publicField(this, "setup", null);
    __publicField(this, "log", []);
    __publicField(this, "dice", []);
    __publicField(this, "diceTotal", 0);
    __publicField(this, "breakWall", 0);
    __publicField(this, "wall", []);
    __publicField(this, "wallIndex", []);
    __publicField(this, "pid", []);
    // uid -> public id for this hand
    __publicField(this, "uidOf", []);
    // public id -> uid
    __publicField(this, "headTaken", 0);
    __publicField(this, "tailTaken", 0);
    __publicField(this, "hands", [[], [], [], []]);
    __publicField(this, "melds", [[], [], [], []]);
    __publicField(this, "flowers", [[], [], [], []]);
    __publicField(this, "discards", [[], [], [], []]);
    __publicField(this, "turn", 0);
    __publicField(this, "justDrew", null);
    __publicField(this, "lastDiscard", null);
    __publicField(this, "claim", null);
    __publicField(this, "result", null);
    __publicField(this, "next", null);
    __publicField(this, "fromTail", false);
    __publicField(this, "afterKong", false);
    __publicField(this, "canSelfWin", false);
    __publicField(this, "canKong", false);
    __publicField(this, "firstTurn", true);
    __publicField(this, "discardCount", 0);
    __publicField(this, "drawCtx", null);
    __publicField(this, "dealQueue", []);
    __publicField(this, "disconnected", []);
    this.rngState = (typeof opts.seed === "number" ? opts.seed : Math.floor(Math.random() * 2 ** 32)) >>> 0;
    this.minFaan = opts.minFaan ?? 3;
    this.dealer = opts.dealer ?? 0;
  }
  rand() {
    const r = step(this.rngState);
    this.rngState = r.state;
    return r.value;
  }
  seatWind(p) {
    return (p - this.dealer + 4) % 4;
  }
  get handInRound() {
    return this.dealerPasses % 4 + 1;
  }
  tile(uid) {
    return [this.pid[uid], kindOf(uid)];
  }
  // ---- Hand set-up ----
  // Shuffle and build the walls. With a seed the hand is fully determined by it;
  // without one the generator simply carries on from the previous hand.
  // A number is a small seed for solo play and tests. A string is a wide seed
  // from the server: unguessable, and committed to by its hash (see rng.ts).
  startHand(seed) {
    let rand;
    if (typeof seed === "string") {
      if (!isWideSeed(seed)) throw new Error("a text seed must be 32 to 128 lowercase hex characters");
      this.handSeed = seed;
      this.commit = sha256Hex(seed);
      rand = seedStream(seed);
    } else {
      if (seed !== void 0) this.rngState = seed >>> 0;
      this.handSeed = this.rngState;
      this.commit = null;
      rand = () => this.rand();
    }
    this.setup = {
      minFaan: this.minFaan,
      dealer: this.dealer,
      roundWind: this.roundWind,
      dealerPasses: this.dealerPasses,
      streak: this.streak,
      scores: this.scores.slice(),
      handCount: this.handCount
    };
    this.log = [];
    const order = Array.from({ length: 144 }, (_, i) => i);
    for (let i = 143; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    this.dice = [0, 0, 0].map(() => 1 + Math.floor(rand() * 6));
    this.diceTotal = this.dice[0] + this.dice[1] + this.dice[2];
    this.breakWall = breakWallFor(this.dealer, this.diceTotal);
    const ids = Array.from({ length: 144 }, (_, i) => i);
    for (let i = 143; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    this.pid = ids;
    this.uidOf = new Array(144);
    ids.forEach((id, uid) => {
      this.uidOf[id] = uid;
    });
    this.wall = order;
    this.wallIndex = new Array(144);
    order.forEach((uid, k) => {
      this.wallIndex[uid] = k;
    });
    this.headTaken = 0;
    this.tailTaken = 0;
    this.hands = [[], [], [], []];
    this.melds = [[], [], [], []];
    this.flowers = [[], [], [], []];
    this.discards = [[], [], [], []];
    this.turn = this.dealer;
    this.justDrew = null;
    this.lastDiscard = null;
    this.claim = null;
    this.result = null;
    this.next = null;
    this.fromTail = false;
    this.afterKong = false;
    this.canSelfWin = false;
    this.canKong = false;
    this.firstTurn = true;
    this.discardCount = 0;
    this.drawCtx = null;
    this.handCount++;
    this.phase = "deal";
    this.dealQueue = [];
    for (let round = 0; round < 3; round++) for (let i = 0; i < 4; i++) this.dealQueue.push([(this.dealer + i) % 4, 4]);
    for (let i = 0; i < 4; i++) this.dealQueue.push([(this.dealer + i) % 4, 1]);
    this.dealQueue.push([this.dealer, 1]);
    return {
      e: "start",
      hand: this.handCount,
      dealer: this.dealer,
      roundWind: this.roundWind,
      dealerPasses: this.dealerPasses,
      streak: this.streak,
      dice: this.dice.slice(),
      scores: this.scores.slice(),
      minFaan: this.minFaan,
      ...this.commit ? { commit: this.commit } : {}
    };
  }
  nextHand(seed) {
    if (this.next) Object.assign(this, this.next);
    this.next = null;
    return this.startHand(seed);
  }
  wallSlot(uid) {
    return wallSlot(this.wallIndex[uid], this.diceTotal, this.breakWall);
  }
  takeHead() {
    this.headTaken++;
    return takeHead(this.wall);
  }
  takeTail() {
    this.tailTaken++;
    return takeTail(this.wall, (u) => this.wallIndex[u]);
  }
  // ---- Low-level steps (the automatic parts of a hand) ----
  dealStep() {
    if (this.phase !== "deal") return null;
    const [p, n] = this.dealQueue.shift();
    const tiles = [];
    for (let i = 0; i < n; i++) {
      const u = this.takeHead();
      this.hands[p].push(u);
      tiles.push(u);
    }
    if (!this.dealQueue.length) this.phase = "flowers";
    return { p, tiles };
  }
  // Replace one flower from the dealt hands; returns null once nobody holds one.
  flowerStep() {
    if (this.phase !== "flowers") return null;
    for (let i = 0; i < 4; i++) {
      const p = (this.dealer + i) % 4;
      const idx = this.hands[p].findIndex((u) => isBonus(kindOf(u)));
      if (idx < 0) continue;
      const [flower] = this.hands[p].splice(idx, 1);
      this.flowers[p].push(flower);
      const replacement = this.takeTail();
      this.hands[p].push(replacement);
      return { p, flower, replacement };
    }
    this.turn = this.dealer;
    this.phase = "discard";
    this.canSelfWin = true;
    this.canKong = true;
    this.justDrew = null;
    return null;
  }
  drawStep() {
    if (this.phase !== "draw") return null;
    const p = this.turn;
    if (!this.wall.length) {
      this.finishDraw();
      return { type: "exhausted" };
    }
    const tail = this.fromTail;
    const uid = tail ? this.takeTail() : this.takeHead();
    this.firstTurn = false;
    if (isBonus(kindOf(uid))) {
      this.flowers[p].push(uid);
      this.fromTail = true;
      return { type: "flower", p, uid, tail };
    }
    this.hands[p].push(uid);
    this.justDrew = { p, uid };
    this.drawCtx = { kongDraw: this.afterKong, lastTile: this.wall.length === 0 };
    this.fromTail = false;
    this.afterKong = false;
    this.canSelfWin = true;
    this.canKong = true;
    this.phase = "discard";
    return { type: "draw", p, uid, tail };
  }
  scoreFor(p, extraUid, extra) {
    const uids = extraUid == null ? this.hands[p] : [...this.hands[p], extraUid];
    return scoreHand({
      concealedCounts: countKinds(uids),
      melds: this.melds[p],
      flowers: this.flowers[p].map(kindOf),
      seatWind: this.seatWind(p),
      roundWind: this.roundWind,
      ...extra
    });
  }
  // What the player to move may do besides discarding.
  selfOptions(p) {
    const out = { win: null, complete: null, kongs: [] };
    if (this.phase !== "discard" || this.turn !== p) return out;
    if (this.canSelfWin && this.hands[p].length % 3 === 2) {
      const ctx = this.drawCtx;
      const heavenly = this.firstTurn && p === this.dealer && !this.justDrew;
      const s = this.scoreFor(p, null, {
        selfDraw: true,
        winKind: this.justDrew ? kindOf(this.justDrew.uid) : -1,
        lastTile: !!ctx?.lastTile,
        kongDraw: !!ctx?.kongDraw,
        heavenly
      });
      if (s.complete) {
        out.complete = s;
        if (s.faan >= this.minFaan) out.win = s;
      }
    }
    if (this.canKong && this.wall.length > 0) {
      const counts = countKinds(this.hands[p]);
      for (let k = 0; k < 34; k++) {
        if (counts[k] === 4) out.kongs.push({ type: "concealed", kind: k });
        else if (counts[k] === 1 && this.melds[p].some((m) => m.type === "pung" && m.kind === k)) out.kongs.push({ type: "add", kind: k });
      }
    }
    return out;
  }
  declareSelfWin(p) {
    const win = this.selfOptions(p).win;
    if (!win) throw new IllegalAction("No self-drawn win available");
    this.finishWin(p, win, null, this.justDrew ? this.justDrew.uid : null);
    return this.result;
  }
  declareKong(p, kind) {
    const opt = this.selfOptions(p).kongs.find((k) => k.kind === kind);
    if (!opt) throw new IllegalAction("Kong not available");
    const hand = this.hands[p];
    this.justDrew = null;
    if (opt.type === "concealed") {
      const tiles = hand.filter((u) => kindOf(u) === kind);
      this.hands[p] = hand.filter((u) => kindOf(u) !== kind);
      this.melds[p].push({ type: "kong", kind, tiles, concealed: true, from: null });
      this.kongDraw(p);
      return { type: "concealed", rob: false, tiles };
    }
    const uid = hand.find((u) => kindOf(u) === kind);
    hand.splice(hand.indexOf(uid), 1);
    const meld = this.melds[p].find((m) => m.type === "pung" && m.kind === kind);
    meld.type = "kong";
    meld.tiles.push(uid);
    meld.added = uid;
    const options = [0, 1, 2, 3].map((q) => {
      if (q === p) return null;
      const s = this.scoreFor(q, uid, { selfDraw: false, winKind: kind, robKong: true });
      return s.complete && s.faan >= this.minFaan ? { win: s } : null;
    });
    if (options.some(Boolean)) {
      this.claim = { kind: "rob", from: p, uid, options, responses: [null, null, null, null] };
      this.phase = "claim";
      return { type: "add", rob: true, tiles: [uid] };
    }
    this.kongDraw(p);
    return { type: "add", rob: false, tiles: [uid] };
  }
  kongDraw(p) {
    this.turn = p;
    this.fromTail = true;
    this.afterKong = true;
    this.phase = "draw";
  }
  discard(p, uid) {
    if (this.phase !== "discard" || this.turn !== p) throw new IllegalAction("Not this player's discard");
    const i = this.hands[p].indexOf(uid);
    if (i < 0) throw new IllegalAction("Tile not in hand");
    this.hands[p].splice(i, 1);
    this.discards[p].push(uid);
    this.lastDiscard = { p, uid };
    this.justDrew = null;
    this.firstTurn = false;
    this.discardCount++;
    const kind = kindOf(uid);
    const lastTile = this.wall.length === 0;
    const options = [0, 1, 2, 3].map((q) => {
      if (q === p) return null;
      const o = {};
      const counts = countKinds(this.hands[q]);
      const s = this.scoreFor(q, uid, { selfDraw: false, winKind: kind, lastTile });
      if (s.complete && s.faan >= this.minFaan) o.win = s;
      if (!lastTile) {
        if (counts[kind] >= 2) o.pung = true;
        if (counts[kind] >= 3) o.kong = true;
        if (q === (p + 1) % 4 && kind < 27) {
          const r = kind % 9;
          const chows = [];
          for (const [a, b] of [[-2, -1], [-1, 1], [1, 2]]) {
            if (r + a < 0 || r + b > 8) continue;
            if (counts[kind + a] && counts[kind + b]) chows.push([kind + a, kind + b]);
          }
          if (chows.length) o.chows = chows;
        }
      }
      return Object.keys(o).length ? o : null;
    });
    this.claim = { kind: "discard", from: p, uid, options, responses: [null, null, null, null] };
    this.phase = "claim";
    return this.claim;
  }
  // decisions[q]: what seat q answered; a missing answer is a pass. Win beats pung
  // and kong, which beat chow; between equal claims the nearest seat after the
  // discarder wins.
  resolveClaims(decisions = []) {
    if (this.phase !== "claim" || !this.claim) throw new IllegalAction("No claim to resolve");
    const { kind: claimKind, from, uid, options } = this.claim;
    const tileKind = kindOf(uid);
    const rank = { win: 3, kong: 2, pung: 2, chow: 1 };
    let chosen = null;
    for (let s = 1; s <= 3; s++) {
      const q2 = (from + s) % 4;
      const d = decisions[q2];
      const o = options[q2];
      if (!d || !o || d.type === "pass" || d.type === "discard") continue;
      const ok = d.type === "win" && o.win || d.type === "pung" && o.pung || d.type === "kong" && o.kong || d.type === "chow" && o.chows && o.chows.some((c) => c[0] === d.kinds[0] && c[1] === d.kinds[1]);
      if (!ok) continue;
      if (!chosen || rank[d.type] > rank[chosen.type]) chosen = { q: q2, type: d.type, kinds: d.type === "chow" ? d.kinds : void 0 };
    }
    this.claim = null;
    if (!chosen) {
      if (claimKind === "rob") {
        this.kongDraw(from);
        return { type: "none" };
      }
      if (!this.wall.length) {
        this.finishDraw();
        return { type: "exhausted" };
      }
      this.turn = (from + 1) % 4;
      this.phase = "draw";
      return { type: "none" };
    }
    const q = chosen.q;
    if (chosen.type === "win") {
      if (claimKind === "rob") {
        const meld = this.melds[from].find((m) => m.added === uid);
        meld.type = "pung";
        meld.tiles.splice(meld.tiles.indexOf(uid), 1);
        delete meld.added;
      } else this.discards[from].pop();
      this.hands[q].push(uid);
      this.finishWin(q, options[q].win, from, uid, claimKind === "rob");
      return { type: "win", q };
    }
    this.discards[from].pop();
    this.lastDiscard = null;
    const take = (k) => {
      const u = this.hands[q].find((x) => kindOf(x) === k);
      this.hands[q].splice(this.hands[q].indexOf(u), 1);
      return u;
    };
    this.turn = q;
    this.justDrew = null;
    if (chosen.type === "chow") {
      const tiles = [take(chosen.kinds[0]), take(chosen.kinds[1]), uid].sort((a, b) => kindOf(a) - kindOf(b));
      this.melds[q].push({ type: "chow", kind: kindOf(tiles[0]), tiles, concealed: false, from, claimed: uid });
    } else {
      const n = chosen.type === "kong" ? 3 : 2;
      const tiles = [];
      for (let i = 0; i < n; i++) tiles.push(take(tileKind));
      tiles.push(uid);
      this.melds[q].push({ type: chosen.type, kind: tileKind, tiles, concealed: false, from, claimed: uid });
    }
    if (chosen.type === "kong") {
      this.kongDraw(q);
      return { type: "kong", q };
    }
    this.phase = "discard";
    this.canSelfWin = false;
    this.canKong = false;
    return { type: chosen.type, q };
  }
  finishDraw() {
    this.phase = "over";
    this.result = { type: "draw", deltas: [0, 0, 0, 0] };
    this.nextDealer(null);
  }
  finishWin(winner, score, from, uid, robbed = false) {
    const unit = PAY[score.faan];
    const deltas = [0, 0, 0, 0];
    for (let q = 0; q < 4; q++) {
      if (q === winner) continue;
      const pay = from === null || q === from ? unit * 2 : unit;
      deltas[q] -= pay;
      deltas[winner] += pay;
    }
    for (let q = 0; q < 4; q++) this.scores[q] += deltas[q];
    this.phase = "over";
    this.result = { type: "win", winner, from, selfDraw: from === null, robbed, tile: uid, faan: score.faan, parts: score.parts, deltas, unit };
    this.nextDealer(winner);
  }
  // The dealer keeps the deal after winning or a drawn hand; otherwise it passes to the right.
  nextDealer(winner) {
    this.next = { dealer: this.dealer, roundWind: this.roundWind, dealerPasses: this.dealerPasses, streak: this.streak + 1 };
    if (winner !== null && winner !== this.dealer) {
      const passes = this.dealerPasses + 1;
      this.next = { dealer: (this.dealer + 1) % 4, dealerPasses: passes, roundWind: Math.floor(passes / 4) % 4, streak: 0 };
    }
  }
  // Tiles a player can see: own hand, every discard, every meld and flower.
  seenCounts(p) {
    const c = countKinds(this.hands[p]);
    for (let q = 0; q < 4; q++) {
      for (const u of this.discards[q]) c[kindOf(u)]++;
      for (const m of this.melds[q]) for (const u of m.tiles) c[kindOf(u)]++;
    }
    return c;
  }
  // ---- Actions: the only way players change the game ----
  // What seat p may do now, or null when it is not their move.
  legalActions(p) {
    if (this.phase === "discard" && this.turn === p) {
      const s = this.selfOptions(p);
      const o = { discard: this.hands[p].map((u) => this.pid[u]) };
      if (s.win) o.win = s.win.faan;
      else if (s.complete) o.complete = s.complete.faan;
      if (s.kongs.length) o.kongs = s.kongs;
      return o;
    }
    if (this.phase === "claim" && this.claim) {
      const c = this.claim.options[p];
      if (!c || this.claim.responses[p]) return null;
      const o = { pass: true };
      if (c.win) o.win = c.win.faan;
      if (c.pung) o.pung = true;
      if (c.kong) o.kong = true;
      if (c.chows) o.chows = c.chows;
      return o;
    }
    return null;
  }
  // The move made for a player who runs out of time: discard the drawn tile, pass on claims.
  defaultAction(p) {
    if (this.phase === "discard" && this.turn === p) {
      const hand = this.hands[p];
      const uid = this.justDrew && this.justDrew.p === p ? this.justDrew.uid : hand[hand.length - 1];
      return { type: "discard", tile: this.pid[uid] };
    }
    if (this.legalActions(p)) return { type: "pass" };
    return null;
  }
  // Play for every disconnected seat that owes a move: it discards the tile it
  // drew and passes every claim, even a winning one, so it can never win a hand.
  // Settles the claim once nobody else is left to answer.
  autoPlay() {
    const out = [];
    const answering = this.phase === "claim";
    for (const p of this.waitingOn()) {
      if (!this.disconnected.includes(p)) continue;
      out.push(...this.apply(p, this.defaultAction(p)));
    }
    if (answering && this.claim && !this.waitingOn().length) this.resolveClaims(this.claim.responses);
    return out;
  }
  // Seats that still owe an answer.
  waitingOn() {
    if (this.phase === "discard") return [this.turn];
    if (this.phase === "claim" && this.claim) return [0, 1, 2, 3].filter((q) => this.claim.options[q] && !this.claim.responses[q]);
    return [];
  }
  // Validate and apply one player action. Anything not in legalActions(p) throws.
  // A claim answer is only recorded; advance() settles the claim once every seat
  // that could claim has answered.
  apply(p, a) {
    const o = this.legalActions(p);
    if (!o || !a || typeof a !== "object") throw new IllegalAction("Not your move");
    let events;
    let clean;
    if (this.phase === "discard") {
      if (a.type === "discard") {
        if (!Number.isInteger(a.tile) || !o.discard.includes(a.tile)) throw new IllegalAction("Tile not in hand");
        clean = { type: "discard", tile: a.tile };
        const uid = this.uidOf[a.tile];
        this.discard(p, uid);
        events = [{ e: "discard", p, tile: this.tile(uid) }];
      } else if (a.type === "win") {
        if (o.win === void 0) throw new IllegalAction("No win available");
        clean = { type: "win" };
        this.declareSelfWin(p);
        events = [this.endEvent()];
      } else if (a.type === "kong") {
        const k = o.kongs?.find((x) => x.kind === a.kind);
        if (!k) throw new IllegalAction("Kong not available");
        clean = { type: "kong", kind: k.kind };
        const r = this.declareKong(p, k.kind);
        events = r.type === "concealed" ? [{ e: "kong", p, kind: k.kind, tiles: r.tiles.map((u) => this.tile(u)) }] : [{ e: "addkong", p, kind: k.kind, tile: this.tile(r.tiles[0]) }];
      } else throw new IllegalAction("Not allowed now");
    } else {
      if (a.type === "pass") clean = { type: "pass" };
      else if (a.type === "win" && o.win !== void 0) clean = { type: "win" };
      else if (a.type === "pung" && o.pung) clean = { type: "pung" };
      else if (a.type === "kong" && o.kong) clean = { type: "kong" };
      else if (a.type === "chow" && Array.isArray(a.kinds) && o.chows?.some((c) => c[0] === a.kinds[0] && c[1] === a.kinds[1])) clean = { type: "chow", kinds: [a.kinds[0], a.kinds[1]] };
      else throw new IllegalAction("Claim not available");
      this.claim.responses[p] = clean;
      events = [];
    }
    this.log.push([p, clean]);
    return events;
  }
  // Run every automatic step (deal, flowers, draws, settling a fully answered
  // claim) until a player has to decide something or the hand is over.
  advance() {
    const out = [];
    for (; ; ) {
      if (this.phase === "deal") {
        const d = this.dealStep();
        out.push({ e: "deal", p: d.p, n: d.tiles.length, tiles: d.tiles.map((u) => this.tile(u)) });
      } else if (this.phase === "flowers") {
        const f = this.flowerStep();
        if (f) {
          out.push({ e: "flower", p: f.p, tile: this.tile(f.flower), src: "hand" });
          out.push({ e: "draw", p: f.p, tail: true, replacement: true, tile: this.tile(f.replacement) });
        } else out.push({ e: "play", p: this.turn });
      } else if (this.phase === "draw") {
        const d = this.drawStep();
        if (d.type === "exhausted") out.push(this.endEvent());
        else if (d.type === "flower") out.push({ e: "flower", p: d.p, tile: this.tile(d.uid), src: d.tail ? "tail" : "head" });
        else out.push({ e: "draw", p: d.p, tail: d.tail, last: this.wall.length === 0 || void 0, tile: this.tile(d.uid) });
      } else if (this.phase === "claim" && !this.waitingOn().length) {
        const { from, uid, responses } = this.claim;
        const r = this.resolveClaims(responses);
        if (r.type === "win" || r.type === "exhausted") out.push(this.endEvent());
        else if ("q" in r) {
          const m = this.melds[r.q][this.melds[r.q].length - 1];
          out.push({ e: "claim", p: r.q, type: m.type, from, tiles: m.tiles.map((u) => this.tile(u)), claimed: this.pid[uid] });
        }
      } else break;
    }
    return out;
  }
  resultView() {
    const r = this.result;
    if (!r) return null;
    return { ...r, tile: r.tile == null ? null : this.tile(r.tile) };
  }
  endEvent() {
    return {
      e: "end",
      result: this.resultView(),
      scores: this.scores.slice(),
      hands: this.hands.map((h) => h.map((u) => this.tile(u))),
      seed: this.handSeed,
      next: { ...this.next }
    };
  }
  // ---- What a seat may see ----
  // Strip an engine event down to what seat p may know. Only dealt and drawn
  // tiles are private; everything else happens face-up on the table.
  redact(ev, p) {
    if ((ev.e === "deal" || ev.e === "draw") && ev.p !== p) {
      const { tiles: _t, tile: _u, ...rest } = ev;
      return rest;
    }
    return ev;
  }
  meldView(m) {
    const v = { type: m.type, kind: m.kind, concealed: m.concealed, from: m.from, tiles: m.tiles.map((u) => this.tile(u)) };
    if (m.claimed !== void 0) v.claimed = this.pid[m.claimed];
    return v;
  }
  // Everything seat p may see, and nothing else: other players' concealed tiles
  // are a count, the wall is a count. Pass p = -1 for a spectator's view.
  // What seat p may see. `all` shows every hand: for replays of finished hands only, never sent to a player mid-hand.
  view(p, all = false) {
    const over = this.phase === "over" || all;
    return {
      seat: p,
      hand: this.handCount,
      phase: this.phase,
      turn: this.turn,
      dealer: this.dealer,
      roundWind: this.roundWind,
      dealerPasses: this.dealerPasses,
      streak: this.streak,
      minFaan: this.minFaan,
      scores: this.scores.slice(),
      dice: this.dice.slice(),
      wall: { head: this.headTaken, tail: this.tailTaken, count: this.wall.length },
      seats: [0, 1, 2, 3].map((q) => ({
        count: this.hands[q].length,
        ...q === p || over ? { tiles: this.hands[q].map((u) => this.tile(u)) } : {},
        melds: this.melds[q].map((m) => this.meldView(m)),
        flowers: this.flowers[q].map((u) => this.tile(u)),
        discards: this.discards[q].map((u) => this.tile(u))
      })),
      justDrew: this.justDrew && this.justDrew.p === p ? this.pid[this.justDrew.uid] : null,
      lastDiscard: this.lastDiscard ? { p: this.lastDiscard.p, tile: this.pid[this.lastDiscard.uid] } : null,
      claim: this.claim ? { kind: this.claim.kind, from: this.claim.from, tile: this.tile(this.claim.uid) } : null,
      options: p >= 0 ? this.legalActions(p) : null,
      result: this.resultView(),
      commit: this.commit,
      ...this.phase === "over" ? { seed: this.handSeed } : {}
    };
  }
  // ---- Saving, restoring and replaying ----
  handLog() {
    return { v: ENGINE_VERSION, seed: this.handSeed, setup: structuredClone(this.setup), actions: structuredClone(this.log) };
  }
  // Rebuild a hand exactly from its seed and the actions taken.
  static fromLog(log) {
    const g = new _Game({ seed: log.seed, minFaan: log.setup.minFaan, dealer: log.setup.dealer });
    g.roundWind = log.setup.roundWind;
    g.dealerPasses = log.setup.dealerPasses;
    g.streak = log.setup.streak;
    g.scores = log.setup.scores.slice();
    g.handCount = log.setup.handCount;
    g.startHand(log.seed);
    g.advance();
    for (const [p, a] of log.actions) {
      g.apply(p, a);
      g.advance();
    }
    return g;
  }
  // The whole game as plain data, safe to JSON.stringify mid-hand.
  snapshot() {
    return structuredClone({ ...this });
  }
  static restore(data) {
    return Object.assign(new _Game({ seed: 0 }), structuredClone(data));
  }
};

// packages/engine/src/client.ts
var IDENTITY = Array.from({ length: 144 }, (_, i) => i);
var ClientTable = class _ClientTable {
  constructor(seat, random = Math.random) {
    __publicField(this, "seat");
    __publicField(this, "handCount", 0);
    __publicField(this, "phase", "idle");
    __publicField(this, "turn", 0);
    __publicField(this, "dealer", 0);
    __publicField(this, "roundWind", 0);
    __publicField(this, "dealerPasses", 0);
    __publicField(this, "streak", 0);
    __publicField(this, "minFaan", 3);
    __publicField(this, "scores", [0, 0, 0, 0]);
    __publicField(this, "dice", []);
    __publicField(this, "diceTotal", 0);
    __publicField(this, "breakWall", 0);
    __publicField(this, "wall", []);
    __publicField(this, "wallIndex", IDENTITY);
    __publicField(this, "hands", [[], [], [], []]);
    __publicField(this, "melds", [[], [], [], []]);
    __publicField(this, "flowers", [[], [], [], []]);
    __publicField(this, "discards", [[], [], [], []]);
    __publicField(this, "justDrew", null);
    __publicField(this, "lastDiscard", null);
    __publicField(this, "claim", null);
    __publicField(this, "options", null);
    __publicField(this, "result", null);
    __publicField(this, "seed", null);
    __publicField(this, "commit", null);
    // hash of the seed, shown before the deal
    __publicField(this, "dealChecked", null);
    // once the hand is over: does the seed match the hash shown before it?
    __publicField(this, "discardCount", 0);
    __publicField(this, "kinds", new Array(144).fill(-1));
    __publicField(this, "pids", new Array(144).fill(-1));
    __publicField(this, "local", /* @__PURE__ */ new Map());
    __publicField(this, "random");
    this.seat = seat;
    this.random = random;
  }
  kindOf(id) {
    return this.kinds[id];
  }
  pidOf(id) {
    return this.pids[id];
  }
  idOf(pid) {
    return this.local.get(pid);
  }
  seatWind(p) {
    return (p - this.dealer + 4) % 4;
  }
  get handInRound() {
    return this.dealerPasses % 4 + 1;
  }
  wallSlot(id) {
    return wallSlot(id, this.diceTotal, this.breakWall);
  }
  bind(id, t) {
    this.pids[id] = t[0];
    this.kinds[id] = t[1];
    this.local.set(t[0], id);
    return id;
  }
  // A tile in seat p's hand is shown. If this seat never saw it, any of p's
  // unknown tiles stands in for it: hands are private, so which one is not known.
  reveal(p, t) {
    const known = this.local.get(t[0]);
    if (known !== void 0) return known;
    const hidden = this.hands[p].filter((id) => this.pids[id] < 0);
    if (!hidden.length) throw new Error("Out of step with the table");
    return this.bind(hidden[Math.floor(this.random() * hidden.length)], t);
  }
  take(tail) {
    return tail ? takeTail(this.wall, (k) => k) : takeHead(this.wall);
  }
  fromHand(p, t) {
    const id = this.reveal(p, t);
    this.hands[p].splice(this.hands[p].indexOf(id), 1);
    return id;
  }
  resetHand() {
    this.kinds = new Array(144).fill(-1);
    this.pids = new Array(144).fill(-1);
    this.local = /* @__PURE__ */ new Map();
    this.hands = [[], [], [], []];
    this.melds = [[], [], [], []];
    this.flowers = [[], [], [], []];
    this.discards = [[], [], [], []];
    this.justDrew = null;
    this.lastDiscard = null;
    this.claim = null;
    this.options = null;
    this.result = null;
    this.seed = null;
    this.commit = null;
    this.dealChecked = null;
    this.discardCount = 0;
  }
  setDice(dice) {
    this.dice = dice.slice();
    this.diceTotal = dice.reduce((a, b) => a + b, 0);
    this.breakWall = breakWallFor(this.dealer, this.diceTotal);
  }
  apply(ev) {
    switch (ev.e) {
      case "start":
        this.resetHand();
        this.commit = ev.commit ?? null;
        this.handCount = ev.hand;
        this.dealer = ev.dealer;
        this.roundWind = ev.roundWind;
        this.dealerPasses = ev.dealerPasses;
        this.streak = ev.streak;
        this.minFaan = ev.minFaan;
        this.scores = ev.scores.slice();
        this.setDice(ev.dice);
        this.wall = IDENTITY.slice();
        this.turn = ev.dealer;
        this.phase = "deal";
        break;
      case "deal":
        for (let i = 0; i < ev.n; i++) {
          const id = this.take(false);
          this.hands[ev.p].push(id);
          if (ev.tiles) this.bind(id, ev.tiles[i]);
        }
        break;
      case "flower":
        if (ev.src === "hand") {
          this.phase = "flowers";
          this.flowers[ev.p].push(this.fromHand(ev.p, ev.tile));
        } else this.flowers[ev.p].push(this.bind(this.take(ev.src === "tail"), ev.tile));
        break;
      case "draw": {
        const id = this.take(ev.tail);
        this.hands[ev.p].push(id);
        if (ev.tile) this.bind(id, ev.tile);
        if (!ev.replacement) {
          this.justDrew = { p: ev.p, uid: id };
          this.turn = ev.p;
          this.phase = "discard";
        }
        break;
      }
      case "play":
        this.turn = ev.p;
        this.justDrew = null;
        this.phase = "discard";
        break;
      case "discard": {
        const id = this.fromHand(ev.p, ev.tile);
        this.discards[ev.p].push(id);
        this.lastDiscard = { p: ev.p, uid: id };
        this.claim = { kind: "discard", from: ev.p, uid: id };
        this.justDrew = null;
        this.discardCount++;
        this.phase = "claim";
        break;
      }
      case "claim": {
        const claimed = this.local.get(ev.claimed);
        this.discards[ev.from].pop();
        const tiles = ev.tiles.map((t) => t[0] === ev.claimed ? claimed : this.fromHand(ev.p, t));
        this.melds[ev.p].push({ type: ev.type, kind: ev.tiles[0][1], concealed: false, from: ev.from, tiles, claimed });
        this.lastDiscard = null;
        this.claim = null;
        this.justDrew = null;
        this.turn = ev.p;
        this.phase = ev.type === "kong" ? "draw" : "discard";
        break;
      }
      case "kong":
        this.melds[ev.p].push({ type: "kong", kind: ev.kind, concealed: true, from: null, tiles: ev.tiles.map((t) => this.fromHand(ev.p, t)) });
        this.justDrew = null;
        this.phase = "draw";
        break;
      case "addkong": {
        const id = this.fromHand(ev.p, ev.tile);
        const meld = this.melds[ev.p].find((m) => m.type === "pung" && m.kind === ev.kind);
        meld.type = "kong";
        meld.tiles.push(id);
        this.justDrew = null;
        this.phase = "draw";
        break;
      }
      case "end": {
        const r = ev.result;
        let tileId = null;
        if (r.type === "win" && r.tile) {
          if (!r.selfDraw) {
            tileId = this.local.get(r.tile[0]);
            if (r.robbed) {
              const meld = this.melds[r.from].find((m) => m.tiles.includes(tileId));
              meld.type = "pung";
              meld.tiles.splice(meld.tiles.indexOf(tileId), 1);
            } else this.discards[r.from].pop();
            this.hands[r.winner].push(tileId);
          }
        }
        ev.hands.forEach((tiles, q) => {
          for (const t of tiles) this.reveal(q, t);
        });
        if (r.type === "win" && r.tile) tileId = this.local.get(r.tile[0]);
        this.result = { ...r, tile: tileId };
        this.scores = ev.scores.slice();
        this.seed = ev.seed;
        this.dealChecked = this.commit ? sha256Hex(String(ev.seed)) === this.commit : null;
        this.claim = null;
        this.options = null;
        this.phase = "over";
        break;
      }
    }
  }
  // Rebuild the table from a snapshot, on joining or after missing an event.
  static fromView(v, random = Math.random) {
    const t = new _ClientTable(v.seat, random);
    t.handCount = v.hand;
    t.phase = v.phase;
    t.turn = v.turn;
    t.dealer = v.dealer;
    t.roundWind = v.roundWind;
    t.dealerPasses = v.dealerPasses;
    t.streak = v.streak;
    t.minFaan = v.minFaan;
    t.scores = v.scores.slice();
    if (v.dice.length) t.setDice(v.dice);
    t.commit = v.commit ?? null;
    if (v.seed !== void 0) {
      t.seed = v.seed;
      t.dealChecked = t.commit ? sha256Hex(String(v.seed)) === t.commit : null;
    }
    const wall = IDENTITY.slice();
    for (let i = 0; i < v.wall.tail; i++) takeTail(wall, (k) => k);
    wall.splice(0, v.wall.head);
    t.wall = v.phase === "idle" ? [] : wall;
    const left = new Set(t.wall);
    const pool = IDENTITY.filter((k) => !left.has(k));
    const place = (tile) => {
      const id = pool.shift();
      if (tile) t.bind(id, tile);
      return id;
    };
    v.seats.forEach((s, q) => {
      t.flowers[q] = s.flowers.map(place);
      t.discards[q] = s.discards.map(place);
      t.melds[q] = s.melds.map((m) => {
        const tiles = m.tiles.map(place);
        return {
          type: m.type,
          kind: m.kind,
          concealed: m.concealed,
          from: m.from,
          tiles,
          ...m.claimed !== void 0 ? { claimed: t.local.get(m.claimed) } : {}
        };
      });
      t.hands[q] = s.tiles ? s.tiles.map(place) : Array.from({ length: s.count }, () => place());
      t.discardCount += s.discards.length;
    });
    if (v.justDrew !== null) t.justDrew = { p: v.seat, uid: t.local.get(v.justDrew) };
    else if (v.phase === "discard" && v.turn !== v.seat && t.hands[v.turn].length % 3 === 2) {
      t.justDrew = { p: v.turn, uid: t.hands[v.turn][t.hands[v.turn].length - 1] };
    }
    if (v.lastDiscard) t.lastDiscard = { p: v.lastDiscard.p, uid: t.local.get(v.lastDiscard.tile) };
    if (v.claim) t.claim = { kind: v.claim.kind, from: v.claim.from, uid: t.local.get(v.claim.tile[0]) };
    t.options = v.options;
    if (v.result) t.result = { ...v.result, tile: v.result.tile ? t.local.get(v.result.tile[0]) ?? null : null };
    return t;
  }
};

// packages/engine/src/bot.ts
var memo = /* @__PURE__ */ new Map();
function groupTable(a, n, runs) {
  let key = runs ? 1 : 0;
  for (let i = 0; i < n; i++) key = key * 5 + a[i];
  let t = memo.get(key);
  if (t) return t;
  t = [new Int8Array(5).fill(-1), new Int8Array(5).fill(-1)];
  const table = t;
  const c = a.slice(0, n);
  (function rec(i, sets, parts, pair) {
    while (i < n && c[i] === 0) i++;
    if (i >= n) {
      if (sets <= 4 && parts > table[pair][sets]) table[pair][sets] = parts;
      return;
    }
    if (c[i] >= 3) {
      c[i] -= 3;
      rec(i, sets + 1, parts, pair);
      c[i] += 3;
    }
    if (runs && i + 2 < n && c[i + 1] && c[i + 2]) {
      c[i]--;
      c[i + 1]--;
      c[i + 2]--;
      rec(i, sets + 1, parts, pair);
      c[i]++;
      c[i + 1]++;
      c[i + 2]++;
    }
    if (c[i] >= 2) {
      c[i] -= 2;
      if (!pair) rec(i, sets, parts, 1);
      rec(i, sets, parts + 1, pair);
      c[i] += 2;
    }
    if (runs) {
      if (i + 1 < n && c[i + 1]) {
        c[i]--;
        c[i + 1]--;
        rec(i, sets, parts + 1, pair);
        c[i]++;
        c[i + 1]++;
      }
      if (i + 2 < n && c[i + 2]) {
        c[i]--;
        c[i + 2]--;
        rec(i, sets, parts + 1, pair);
        c[i]++;
        c[i + 2]++;
      }
    }
    c[i]--;
    rec(i, sets, parts, pair);
    c[i]++;
  })(0, 0, 0, 0);
  memo.set(key, t);
  return t;
}
function shanten(counts, m, onlySuit = -1) {
  let dp = [new Int8Array(5).fill(-1), new Int8Array(5).fill(-1)];
  dp[0][0] = 0;
  for (let g = 0; g < 4; g++) {
    if (g < 3 && onlySuit >= 0 && g !== onlySuit) continue;
    const t = g < 3 ? groupTable(counts.slice(g * 9, g * 9 + 9), 9, true) : groupTable(counts.slice(27, 34), 7, false);
    const nd = [new Int8Array(5).fill(-1), new Int8Array(5).fill(-1)];
    for (let p1 = 0; p1 < 2; p1++) for (let s1 = 0; s1 < 5; s1++) {
      if (dp[p1][s1] < 0) continue;
      for (let p2 = 0; p2 < 2 - p1; p2++) for (let s2 = 0; s1 + s2 < 5; s2++) {
        if (t[p2][s2] < 0) continue;
        const v = dp[p1][s1] + t[p2][s2];
        if (v > nd[p1 + p2][s1 + s2]) nd[p1 + p2][s1 + s2] = v;
      }
    }
    dp = nd;
  }
  let best = 8;
  for (let pair = 0; pair < 2; pair++) for (let S = 0; S < 5; S++) {
    if (dp[pair][S] < 0) continue;
    const s = S + m;
    if (s > 4) continue;
    const p = Math.min(dp[pair][S], 4 - s);
    best = Math.min(best, 8 - 2 * s - p - pair);
  }
  return best;
}
function pungShanten(counts, m) {
  let trip = m, pairs = 0;
  for (let k = 0; k < 34; k++) {
    if (counts[k] >= 3) trip++;
    else if (counts[k] === 2) pairs++;
  }
  trip = Math.min(trip, 4);
  return 2 * (4 - trip) + 1 - Math.min(pairs, 5 - trip) - 1;
}
function goalShanten(goal, counts, m) {
  if (goal === "any") return shanten(counts, m);
  if (goal === "pungs") return pungShanten(counts, m);
  return shanten(counts, m, goal);
}
function goalsFor(game, p, counts, melds, skill) {
  if (game.minFaan <= 0 || skill < 1) return [["any", 0]];
  const seat = game.seatWind(p);
  const scoring = (k) => isDragon(k) || k === 27 + seat || k === 27 + game.roundWind;
  let sure = 0;
  for (const m of melds) if (m.type !== "chow" && scoring(m.kind)) sure++;
  for (let k = 27; k < 34; k++) if (counts[k] >= 3 && scoring(k)) sure++;
  const flowers = game.flowers[p].map(kindOf);
  if (!flowers.length) sure++;
  sure += flowers.filter((k) => (k - 34) % 4 === seat).length;
  if (!melds.some((m) => !m.concealed)) sure++;
  const goals = [["any", Math.max(0, game.minFaan - sure - 1) * 1.2]];
  const extra = Math.max(0, game.minFaan - 3 - sure) * 1.2;
  if (!melds.some((m) => m.type === "chow")) goals.push(["pungs", 0.3 + extra]);
  for (let s = 0; s < 3; s++) {
    if (melds.every((m) => m.kind >= 27 || Math.floor(m.kind / 9) === s)) goals.push([s, 0.3 + extra]);
  }
  return goals;
}
function planValue(game, p, counts, melds, skill) {
  let best = Infinity;
  for (const [goal, penalty] of goalsFor(game, p, counts, melds, skill)) {
    best = Math.min(best, goalShanten(goal, counts, melds.length) + penalty);
  }
  return best;
}
function keepScore(game, p, counts, k) {
  let v = (counts[k] - 1) * 3;
  if (k < 27) {
    const r = k % 9;
    if (r > 0 && counts[k - 1]) v += 2;
    if (r < 8 && counts[k + 1]) v += 2;
    if (r > 1 && counts[k - 2]) v += 1;
    if (r < 7 && counts[k + 2]) v += 1;
    v += r === 0 || r === 8 ? 0 : 0.5;
  } else if (isDragon(k) || k === 27 + game.seatWind(p) || k === 27 + game.roundWind) v += 0.6;
  return v;
}
function chooseDiscard(game, p, skill = 1, rand = Math.random) {
  const hand = game.hands[p];
  const counts = countKinds(hand);
  const melds = game.melds[p];
  const m = melds.length;
  const kinds = [...new Set(hand.map(kindOf))];
  let pick = null;
  for (const [goal, penalty] of goalsFor(game, p, counts, melds, skill)) {
    for (const k of kinds) {
      counts[k]--;
      const sh = goalShanten(goal, counts, m);
      counts[k]++;
      const value = sh + penalty;
      if (!pick || value < pick.value - 1e-9) pick = { value, goal, sh, kinds: [k] };
      else if (Math.abs(value - pick.value) < 1e-9 && goal === pick.goal) pick.kinds.push(k);
    }
  }
  const chosen = pick;
  let bestKind = chosen.kinds[0];
  if (chosen.kinds.length > 1) {
    const seen = game.seenCounts(p);
    let bestScore = -Infinity;
    for (const k of chosen.kinds) {
      counts[k]--;
      let accept = 0;
      if (skill >= 1) {
        for (let t = 0; t < 34; t++) {
          if (seen[t] >= 4) continue;
          if (typeof chosen.goal === "number" && t < 27 && Math.floor(t / 9) !== chosen.goal) continue;
          counts[t]++;
          if (goalShanten(chosen.goal, counts, m) < chosen.sh) accept += 4 - seen[t];
          counts[t]--;
        }
      }
      counts[k]++;
      const offGoal = typeof chosen.goal === "number" && k < 27 && Math.floor(k / 9) !== chosen.goal ? 50 : 0;
      const score = offGoal + accept * 2 - keepScore(game, p, counts, k) + (skill < 1 ? rand() * 4 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestKind = k;
      }
    }
  }
  const drawn = game.justDrew && game.justDrew.p === p && kindOf(game.justDrew.uid) === bestKind ? game.justDrew.uid : null;
  return drawn ?? hand.find((u) => kindOf(u) === bestKind);
}
function decideSelf(game, p, skill, rand) {
  const opts = game.selfOptions(p);
  if (opts.win) return { type: "win" };
  if (opts.kongs.length) {
    const counts = countKinds(game.hands[p]);
    const melds = game.melds[p];
    const before = planValue(game, p, counts, melds, skill);
    for (const k of opts.kongs) {
      const c = counts.slice();
      c[k.kind] = 0;
      const after = k.type === "concealed" ? planValue(game, p, c, [...melds, { type: "kong", kind: k.kind, concealed: true }], skill) : planValue(game, p, c, melds, skill);
      if (after <= before + 1e-9) return { type: "kong", kind: k.kind };
    }
  }
  return { type: "discard", tile: game.pid[chooseDiscard(game, p, skill, rand)] };
}
function decideClaim(game, p, skill) {
  const o = game.claim && game.claim.options[p];
  if (!o) return { type: "pass" };
  if (o.win) return { type: "win" };
  const kind = kindOf(game.claim.uid);
  const counts = countKinds(game.hands[p]);
  const melds = game.melds[p];
  const before = planValue(game, p, counts, melds, skill);
  let best = { type: "pass" }, bestValue = before - 0.01;
  const consider = (decision, c, meld) => {
    const v = planValue(game, p, c, [...melds, meld], skill);
    if (v < bestValue) {
      bestValue = v;
      best = decision;
    }
  };
  if (o.kong) {
    const c = counts.slice();
    c[kind] -= 3;
    consider({ type: "kong" }, c, { type: "kong", kind, concealed: false });
  }
  if (o.pung) {
    const c = counts.slice();
    c[kind] -= 2;
    consider({ type: "pung" }, c, { type: "pung", kind, concealed: false });
  }
  if (o.chows && skill >= 1) {
    for (const kinds of o.chows) {
      const c = counts.slice();
      c[kinds[0]]--;
      c[kinds[1]]--;
      consider({ type: "chow", kinds }, c, { type: "chow", kind: Math.min(kind, kinds[0]), concealed: false });
    }
  }
  return best;
}
function botAction(game, p, skill = 1, rand = Math.random) {
  if (game.phase === "discard" && game.turn === p) return decideSelf(game, p, skill, rand);
  if (game.legalActions(p)) return decideClaim(game, p, skill);
  return null;
}

// packages/engine/src/table.ts
var DEFAULT_CONFIG = {
  minFaan: 3,
  maxHands: 0,
  turnMs: 2e4,
  claimMs: 8e3,
  minClaimMs: 1200,
  timeBankMs: 6e4,
  firstTurnGraceMs: 6e3,
  botMs: [800, 2500],
  nextMs: 15e3,
  awayMs: 1500,
  awayPolicy: "bot"
};
var Table = class _Table {
  constructor(seats, config, io) {
    __publicField(this, "config");
    __publicField(this, "game");
    __publicField(this, "seats");
    __publicField(this, "handsPlayed", 0);
    __publicField(this, "over", false);
    __publicField(this, "paused", false);
    __publicField(this, "hold", false);
    // the host has asked for a break: finish the hand, then wait
    __publicField(this, "io");
    __publicField(this, "seq", [0, 0, 0, 0]);
    __publicField(this, "bank", [0, 0, 0, 0]);
    __publicField(this, "timers", /* @__PURE__ */ new Set());
    __publicField(this, "since", 0);
    // when the current decision opened
    __publicField(this, "allowed", 0);
    // time allowed for it before the bank is used
    __publicField(this, "minPassed", true);
    __publicField(this, "startedAt", 0);
    __publicField(this, "begun", false);
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.io = io;
    this.seats = seats.map((s) => ({ name: s.name, kind: s.kind, skill: s.skill ?? 1, connected: s.kind === "human", away: false, ready: false }));
    this.game = new Game({ seed: io.seed(), minFaan: this.config.minFaan });
  }
  // ---- Timers ----
  after(ms, fn) {
    const handle = this.io.setTimer(() => {
      this.timers.delete(handle);
      if (!this.paused) fn();
    }, Math.max(0, ms));
    this.timers.add(handle);
  }
  clearTimers() {
    for (const h of this.timers) this.io.clearTimer(h);
    this.timers.clear();
  }
  botDelay() {
    const [lo, hi] = this.config.botMs;
    return lo + this.io.random() * (hi - lo);
  }
  // ---- Sending ----
  emit(events) {
    for (const ev of events) for (let p = 0; p < 4; p++) this.io.send(p, { t: "event", seq: ++this.seq[p], ev: this.game.redact(ev, p) });
  }
  seatInfo() {
    return this.seats.map((s) => ({ name: s.name, kind: s.kind, connected: s.connected, away: s.away, ready: s.ready }));
  }
  sendSeats() {
    const seats = this.seatInfo();
    for (let p = 0; p < 4; p++) this.io.send(p, { t: "seats", seq: ++this.seq[p], seats });
  }
  promptFor(p) {
    const options = this.game.legalActions(p);
    if (!options) return null;
    const limit = this.game.phase === "claim" ? this.config.claimMs : this.allowed;
    const ms = limit ? Math.max(0, limit - (this.io.now() - this.since)) : 0;
    return { options, ms, bank: this.game.phase === "claim" ? 0 : this.bank[p] };
  }
  prompt(p) {
    const info = this.promptFor(p);
    if (info) this.io.send(p, { t: "prompt", seq: ++this.seq[p], ...info });
  }
  standings() {
    const order = [0, 1, 2, 3].sort((a, b) => this.game.scores[b] - this.game.scores[a] || a - b);
    return order.map((seat, i) => {
      const tiedWith = order.findIndex((s) => this.game.scores[s] === this.game.scores[seat]);
      return { seat, name: this.seats[seat].name, points: this.game.scores[seat], place: Math.min(i, tiedWith) + 1 };
    });
  }
  // Everything a seat needs to draw the table from nothing: sent on joining and after a missed message.
  snapshot(p) {
    return {
      t: "snapshot",
      seq: this.seq[p],
      view: this.game.view(p),
      seats: this.seatInfo(),
      prompt: this.over ? null : this.promptFor(p),
      handsPlayed: this.handsPlayed,
      maxHands: this.config.maxHands,
      over: this.over ? this.standings() : null
    };
  }
  // ---- Running a hand ----
  start() {
    if (this.begun) return;
    this.begun = true;
    this.startHand();
  }
  startHand() {
    this.clearTimers();
    const seed = this.io.seed();
    const ev = this.game.handCount ? this.game.nextHand(seed) : this.game.startHand(seed);
    this.bank = [0, 0, 0, 0].map(() => this.config.timeBankMs);
    for (const s of this.seats) s.ready = false;
    this.startedAt = this.io.now();
    this.io.onHandStart?.(this.game.handCount, this.game.handLog());
    this.emit([ev]);
    this.advance();
  }
  advance() {
    this.emit(this.game.advance());
    this.enter();
  }
  // Arm the timers and prompts for whatever the game is now waiting on.
  enter() {
    this.clearTimers();
    const g = this.game, cfg = this.config;
    if (g.phase === "over") {
      this.handOver();
      return;
    }
    this.since = this.io.now();
    if (g.phase === "discard") {
      const p = g.turn, seat = this.seats[p];
      const grace = g.discardCount === 0 && g.melds.every((m) => !m.length) ? cfg.firstTurnGraceMs : 0;
      this.allowed = cfg.turnMs ? cfg.turnMs + grace : 0;
      if (seat.kind === "bot") {
        this.after(this.botDelay() + grace, () => this.auto(p, botAction(g, p, seat.skill, this.io.random)));
        return;
      }
      this.prompt(p);
      if (seat.away) this.after(cfg.awayMs + grace, () => this.auto(p, this.awayAction(p)));
      else if (cfg.turnMs) this.after(this.allowed + this.bank[p], () => this.timeout(p));
    } else if (g.phase === "claim") {
      this.minPassed = cfg.minClaimMs <= 0;
      for (const p of g.waitingOn()) {
        const seat = this.seats[p];
        if (seat.kind === "bot") {
          g.apply(p, botAction(g, p, seat.skill, this.io.random));
          this.io.onAction?.(g.handCount, g.log.length - 1, p, g.log[g.log.length - 1][1]);
        } else {
          this.prompt(p);
          if (seat.away) this.after(Math.min(cfg.awayMs, cfg.claimMs || cfg.awayMs), () => this.auto(p, this.awayAction(p)));
        }
      }
      if (cfg.claimMs) this.after(cfg.claimMs, () => this.closeClaims());
      if (!this.minPassed) this.after(cfg.minClaimMs, () => {
        this.minPassed = true;
        this.settle();
      });
      this.settle();
    }
  }
  awayAction(p) {
    if (this.config.awayPolicy === "bot") return botAction(this.game, p, 0, this.io.random);
    return this.game.defaultAction(p);
  }
  auto(p, action) {
    if (action && this.game.legalActions(p)) this.perform(p, action);
  }
  // Out of time: play the default move. A seat that times out while disconnected is treated as away.
  timeout(p) {
    const seat = this.seats[p];
    this.bank[p] = 0;
    if (!seat.connected && !seat.away) {
      seat.away = true;
      this.sendSeats();
    }
    this.auto(p, this.game.defaultAction(p));
  }
  closeClaims() {
    for (const p of this.game.waitingOn()) {
      const seat = this.seats[p];
      if (!seat.connected && !seat.away) {
        seat.away = true;
        this.sendSeats();
      }
      this.game.apply(p, { type: "pass" });
      this.io.onAction?.(this.game.handCount, this.game.log.length - 1, p, { type: "pass" });
    }
    this.minPassed = true;
    this.settle();
  }
  settle() {
    if (this.game.phase === "claim" && this.minPassed && !this.game.waitingOn().length) this.advance();
  }
  // Apply one action and move the table on. Throws IllegalAction for anything not allowed.
  perform(p, action) {
    const g = this.game;
    const wasClaim = g.phase === "claim";
    const events = g.apply(p, action);
    if (!wasClaim && this.allowed) {
      const over = this.io.now() - this.since - this.allowed;
      if (over > 0) this.bank[p] = Math.max(0, this.bank[p] - over);
    }
    this.io.onAction?.(g.handCount, g.log.length - 1, p, g.log[g.log.length - 1][1]);
    this.emit(events);
    if (wasClaim) {
      this.settle();
      return;
    }
    if (g.phase === "claim") {
      this.enter();
      return;
    }
    if (events.some((e) => e.e === "addkong") && this.config.minClaimMs > 0) {
      this.clearTimers();
      this.after(this.config.minClaimMs, () => this.advance());
      return;
    }
    this.advance();
  }
  handOver() {
    const g = this.game;
    this.handsPlayed++;
    const view = g.view(-1);
    this.io.onHandEnd?.({
      handNo: g.handCount,
      log: g.handLog(),
      result: view.result,
      deltas: g.result.deltas.slice(),
      scores: g.scores.slice(),
      dealer: g.dealer,
      roundWind: g.roundWind,
      startedAt: this.startedAt,
      endedAt: this.io.now()
    });
    if (this.config.maxHands && this.handsPlayed >= this.config.maxHands) {
      this.finish();
      return;
    }
    for (const s of this.seats) s.ready = s.kind === "bot";
    this.armNext();
    this.maybeNext();
  }
  armNext() {
    if (this.config.nextMs && !this.hold) this.after(this.config.nextMs, () => {
      if (!this.hold) this.startHand();
    });
  }
  maybeNext() {
    if (this.over || this.hold || this.game.phase !== "over") return;
    const humans = this.seats.filter((s) => s.kind === "human" && s.connected && !s.away);
    if (humans.length ? humans.every((s) => s.ready) : !this.config.nextMs) this.startHand();
  }
  // ---- What players (and the room around them) may do ----
  // A player's action. Returns an error message for the client, or null when it was accepted.
  act(p, action) {
    if (this.over || this.paused || !this.begun) return "The table is not running";
    if (this.seats[p]?.kind !== "human") return "Not a player seat";
    if (!this.game.legalActions(p)) return "Not your move";
    const ownTurn = this.game.phase !== "claim", took = this.io.now() - this.since;
    try {
      this.perform(p, action);
    } catch (e) {
      if (e instanceof IllegalAction) return e.message;
      throw e;
    }
    if (ownTurn) this.io.onResponse?.(p, took);
    return null;
  }
  // Ready for the next hand.
  next(p) {
    if (this.game.phase !== "over" || this.over || this.seats[p]?.kind !== "human") return;
    this.seats[p].ready = true;
    this.sendSeats();
    this.maybeNext();
  }
  setConnected(p, connected) {
    const seat = this.seats[p];
    if (!seat || seat.kind !== "human") return;
    const wasAway = seat.away;
    seat.connected = connected;
    if (connected) seat.away = false;
    this.sendSeats();
    if (!this.begun || this.over || this.paused) return;
    if (connected && wasAway && this.game.phase === "discard" && this.game.turn === p) this.enter();
    if (!connected) this.maybeNext();
  }
  // A player who is not here when their table starts (a tournament no-show) is played for from the first move,
  // rather than holding the table for a full clock.
  markAway(p) {
    const seat = this.seats[p];
    if (!seat || seat.kind !== "human" || seat.connected || seat.away) return;
    seat.away = true;
    this.sendSeats();
    if (!this.begun || this.over || this.paused) return;
    if (this.game.phase === "discard" && this.game.turn === p) this.enter();
    else if (this.game.phase === "claim" && this.game.legalActions(p)) this.after(this.config.awayMs, () => this.auto(p, this.awayAction(p)));
    else this.maybeNext();
  }
  // Hand a seat to a bot or back to a person (rooms: a player who left for good, or reclaimed their seat).
  setSeat(p, setup) {
    const s = this.seats[p];
    Object.assign(s, { name: setup.name, kind: setup.kind, skill: setup.skill ?? 1, connected: setup.kind === "human", away: false });
    this.sendSeats();
    if (!this.begun || this.over || this.paused) return;
    if (this.game.phase === "over") {
      s.ready = s.kind === "bot";
      this.maybeNext();
    } else if (this.game.phase === "claim") {
      if (s.kind === "bot" && this.game.legalActions(p)) {
        this.game.apply(p, botAction(this.game, p, s.skill, this.io.random));
        this.io.onAction?.(this.game.handCount, this.game.log.length - 1, p, this.game.log[this.game.log.length - 1][1]);
        this.settle();
      } else this.prompt(p);
    } else if (this.game.turn === p) this.enter();
  }
  // A break between hands: the hand in play finishes, the next one waits until the hold is lifted.
  setHold(hold) {
    if (this.hold === hold) return;
    this.hold = hold;
    if (!this.begun || this.over || this.paused || this.game.phase !== "over") return;
    if (hold) this.clearTimers();
    else {
      this.armNext();
      this.maybeNext();
    }
  }
  // Tournament round cap: the hand in play is the last one. Between hands, the session ends now.
  endAfterHand() {
    if (this.over || !this.begun) return;
    this.config = { ...this.config, maxHands: Math.max(1, this.handsPlayed + (this.game.phase === "over" ? 0 : 1)) };
    if (this.game.phase !== "over") return;
    this.clearTimers();
    this.finish();
  }
  finish() {
    this.over = true;
    const standings = this.standings();
    for (let p = 0; p < 4; p++) this.io.send(p, { t: "over", seq: ++this.seq[p], standings });
    this.io.onOver?.(standings);
  }
  pause() {
    this.paused = true;
    this.clearTimers();
  }
  resume() {
    if (!this.paused && this.timers.size) return;
    this.paused = false;
    if (!this.begun || this.over) return;
    if (this.game.phase === "over") {
      this.armNext();
      this.maybeNext();
    } else if (this.game.phase === "claim" || this.game.phase === "discard") this.enter();
    else this.advance();
  }
  stop() {
    this.over = true;
    this.clearTimers();
  }
  // ---- Surviving a restart ----
  serialize() {
    return {
      config: this.config,
      seats: structuredClone(this.seats),
      game: this.game.snapshot(),
      bank: this.bank.slice(),
      handsPlayed: this.handsPlayed,
      startedAt: this.startedAt,
      over: this.over,
      paused: this.paused,
      hold: this.hold
    };
  }
  // Rebuild a table saved with serialize(). Call resume() to restart its clocks;
  // everyone is sent a snapshot when they reconnect.
  static restore(state, io) {
    const t = new _Table(state.seats, state.config, { ...io, seed: () => 0 });
    t.io = io;
    t.seats = structuredClone(state.seats).map((s) => ({ ...s, connected: false }));
    t.game = Game.restore(state.game);
    t.bank = state.bank.slice();
    t.handsPlayed = state.handsPlayed;
    t.startedAt = state.startedAt;
    t.over = state.over;
    t.hold = !!state.hold;
    t.begun = true;
    t.paused = true;
    return t;
  }
};

// packages/engine/src/driver.ts
var LocalDriver = class {
  constructor(opts = {}) {
    __publicField(this, "onMessage", null);
    __publicField(this, "onStatus", null);
    __publicField(this, "seat");
    __publicField(this, "table");
    __publicField(this, "closed", false);
    __publicField(this, "restored");
    const seat = this.seat = opts.seat ?? 1;
    const speed = opts.speed ?? 1;
    const names = opts.names ?? ["Jo", "You", "Leon", "May"];
    const seed = (opts.seed ?? Math.floor(Math.random() * 2 ** 32)) >>> 0;
    const seeds = mulberry32(seed);
    const seats = names.map((name, p) => ({ name, kind: p === seat && !opts.auto ? "human" : "bot", skill: p === seat ? 1 : opts.skill ?? 1 }));
    const config = {
      minFaan: opts.minFaan ?? 3,
      maxHands: opts.maxHands ?? 0,
      turnMs: 0,
      claimMs: 0,
      minClaimMs: 0,
      timeBankMs: 0,
      firstTurnGraceMs: 0,
      botMs: [0, 0],
      nextMs: opts.auto ? 1 : 0,
      awayPolicy: "bot"
    };
    const io = {
      send: (p, msg) => {
        if (p === seat) queueMicrotask(() => {
          if (!this.closed) this.onMessage?.(msg);
        });
      },
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms * speed),
      clearTimer: (h) => clearTimeout(h),
      seed: () => Math.floor(seeds() * 2 ** 32),
      random: Math.random
    };
    this.restored = !!opts.state;
    this.table = opts.state ? Table.restore(opts.state, io) : new Table(seats, config, io);
  }
  start() {
    this.onStatus?.("open");
    const first = this.table.snapshot(this.seat);
    queueMicrotask(() => {
      if (!this.closed) this.onMessage?.(first);
    });
    if (this.restored) {
      this.table.setConnected(this.seat, true);
      this.table.resume();
    } else this.table.start();
  }
  // Everything needed to carry on this table later with { state }.
  save() {
    return this.table.serialize();
  }
  act(action) {
    const error = this.table.act(this.seat, action);
    if (error) queueMicrotask(() => this.onMessage?.({ t: "error", code: "illegal", message: error }));
  }
  next() {
    this.table.next(this.seat);
  }
  resync() {
    const snap = this.table.snapshot(this.seat);
    queueMicrotask(() => {
      if (!this.closed) this.onMessage?.(snap);
    });
  }
  close() {
    this.closed = true;
    this.table.stop();
    this.onStatus?.("closed");
  }
};
var BACKOFF = [1e3, 2e3, 4e3, 8e3];
var FINAL_CODES = [4e3, 4001, 4403, 4404, 4426];
var NetDriver = class {
  constructor(opts) {
    __publicField(this, "onMessage", null);
    __publicField(this, "onStatus", null);
    __publicField(this, "opts");
    __publicField(this, "ws", null);
    __publicField(this, "seq", 0);
    __publicField(this, "synced", false);
    __publicField(this, "attempts", 0);
    __publicField(this, "closed", false);
    __publicField(this, "ping", null);
    __publicField(this, "retry", null);
    this.opts = opts;
  }
  start() {
    void this.connect();
  }
  async connect() {
    if (this.closed) return;
    this.onStatus?.(this.attempts ? "reconnecting" : "connecting");
    let token;
    try {
      token = await this.opts.token();
    } catch {
      this.schedule();
      return;
    }
    if (this.closed) return;
    const WS = this.opts.WebSocket ?? WebSocket;
    const ws = this.ws = new WS(this.opts.url);
    ws.onopen = () => {
      const name = this.opts.name?.();
      this.send({ t: "hello", v: PROTOCOL_VERSION, token, room: this.opts.room, seq: this.seq, ...name ? { name } : {} });
      this.ping = setInterval(() => this.send({ t: "ping" }), 15e3);
    };
    ws.onmessage = (e) => {
      if (ws === this.ws) this.receive(String(e.data));
    };
    ws.onclose = (e) => {
      if (ws !== this.ws) return;
      this.ws = null;
      this.stopPing();
      if (FINAL_CODES.includes(e.code)) {
        this.closed = true;
        this.onStatus?.("closed");
      } else this.schedule();
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
      }
    };
  }
  receive(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (msg.t === "pong") return;
    if (msg.t === "reload") {
      this.close();
      this.onMessage?.(msg);
      return;
    }
    if (msg.t === "snapshot") {
      this.seq = msg.seq;
      this.synced = true;
      this.attempts = 0;
      this.onStatus?.("open");
    } else if ("seq" in msg) {
      if (!this.synced) return;
      if (msg.seq !== this.seq + 1) {
        this.synced = false;
        this.send({ t: "resync" });
        return;
      }
      this.seq = msg.seq;
    }
    this.onMessage?.(msg);
  }
  send(msg) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg));
  }
  stopPing() {
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
  }
  schedule() {
    if (this.closed) return;
    this.synced = false;
    this.onStatus?.("reconnecting");
    const wait = BACKOFF[this.attempts] ?? 1e4;
    this.attempts++;
    this.retry = setTimeout(() => void this.connect(), wait);
  }
  act(action) {
    this.send({ t: "act", a: action });
  }
  next() {
    this.send({ t: "next" });
  }
  resync() {
    this.synced = false;
    this.send({ t: "resync" });
  }
  lobby(op) {
    this.send({ t: "lobby", ...op });
  }
  close() {
    this.closed = true;
    this.stopPing();
    if (this.retry) clearTimeout(this.retry);
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close();
    } catch {
    }
    this.onStatus?.("closed");
  }
};

// packages/engine/src/replay.ts
function replayHand(log) {
  const g = new Game({ minFaan: log.setup.minFaan, dealer: log.setup.dealer });
  g.roundWind = log.setup.roundWind;
  g.dealerPasses = log.setup.dealerPasses;
  g.streak = log.setup.streak;
  g.scores = log.setup.scores.slice();
  g.handCount = log.setup.handCount;
  const steps = [];
  const first = [g.startHand(log.seed), ...g.advance()];
  steps.push({ index: 0, by: null, action: null, events: first, view: g.view(-1, true) });
  log.actions.forEach(([p, action], i) => {
    const events = [...g.apply(p, action), ...g.advance()];
    steps.push({ index: i + 1, by: p, action, events, view: g.view(-1, true) });
  });
  return { steps, result: g.view(-1).result, scores: g.scores.slice(), commit: typeof log.seed === "string" ? sha256Hex(log.seed) : null };
}
export {
  ALL_KINDS,
  BONUS,
  ClientTable,
  DEFAULT_CONFIG,
  DEFAULT_RULES,
  DRAGON_NAMES,
  ENGINE_VERSION,
  Game,
  IllegalAction,
  KINDS,
  LIMIT,
  LocalDriver,
  NetDriver,
  PAY,
  PROTOCOL_VERSION,
  SUITS,
  TURN_MS,
  Table,
  WINDS,
  WIND_CHARS,
  botAction,
  breakWallFor,
  chooseDiscard,
  countKinds,
  decompose,
  isBonus,
  isDragon,
  isHonor,
  isSuited,
  isThirteenOrphans,
  isWideSeed,
  isWind,
  kindName,
  kindOf,
  mulberry32,
  parseSeed,
  pungShanten,
  replayHand,
  scoreHand,
  seedStream,
  sha256Hex,
  sha256Words,
  shanten,
  step,
  suitOf,
  takeHead,
  takeTail,
  wallSlot
};
