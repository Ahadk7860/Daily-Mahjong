// Generated from packages/server/src (peer.ts, lobby.ts, room.ts) and packages/engine/src by `npm run build`. Do not edit by hand.
var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key2, value) => key2 in obj ? __defProp(obj, key2, { enumerable: true, configurable: true, writable: true, value }) : obj[key2] = value;
var __publicField = (obj, key2, value) => __defNormalProp(obj, typeof key2 !== "symbol" ? key2 + "" : key2, value);

// packages/server/src/peer.ts
import { DEFAULT_RULES as DEFAULT_RULES2, PROTOCOL_VERSION, TURN_MS } from "../rules/engine.js";

// packages/server/src/random.ts
function randomHex(bytes) {
  const buf = globalThis.crypto.getRandomValues(new Uint8Array(bytes));
  let out = "";
  for (const b of buf) out += b.toString(16).padStart(2, "0");
  return out;
}

// packages/server/src/lobby.ts
import { DEFAULT_RULES } from "../rules/engine.js";
function cleanRules(input, base = DEFAULT_RULES) {
  const r = input && typeof input === "object" ? input : {};
  const pick = (value, allowed, fallback) => allowed.includes(value) ? value : fallback;
  return {
    minFaan: pick(r.minFaan, [0, 1, 3], base.minFaan),
    hands: pick(r.hands, [4, 8, 16], base.hands),
    speed: pick(r.speed, ["fast", "normal", "slow"], base.speed),
    botLevel: pick(r.botLevel, [0, 1], base.botLevel),
    tiles: typeof r.tiles === "string" && /^[a-z0-9-]{1,20}$/.test(r.tiles) ? r.tiles : base.tiles
  };
}
function cleanName(input) {
  if (typeof input !== "string") return "";
  return input.normalize("NFKC").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").replace(/\s+/g, " ").trim().slice(0, 20).trim();
}
var key = (code) => `lobby:${code}`;
var Lobby = class _Lobby {
  // a start or close is in flight
  constructor(rec, host) {
    __publicField(this, "code");
    __publicField(this, "createdAt");
    __publicField(this, "hostId");
    __publicField(this, "rules");
    __publicField(this, "seats");
    __publicField(this, "state", "lobby");
    __publicField(this, "paused", false);
    __publicField(this, "session", 0);
    __publicField(this, "standings", null);
    __publicField(this, "lastActive");
    __publicField(this, "closed", false);
    __publicField(this, "ask", false);
    __publicField(this, "removed", []);
    __publicField(this, "joined", false);
    // someone has opened this room since it was made or loaded
    __publicField(this, "requests", []);
    // people asking the host for a seat (kept only while they are here)
    __publicField(this, "admitted", /* @__PURE__ */ new Set());
    // people the host has said yes to
    __publicField(this, "nextKey", 1);
    __publicField(this, "members", /* @__PURE__ */ new Map());
    // everyone connected to this room, seated or waiting
    __publicField(this, "host");
    __publicField(this, "writes", Promise.resolve());
    __publicField(this, "leaving", /* @__PURE__ */ new Map());
    __publicField(this, "busy", false);
    this.code = rec.code;
    this.createdAt = rec.createdAt;
    this.hostId = rec.hostId;
    this.rules = rec.rules;
    this.seats = rec.seats;
    this.state = rec.state;
    this.paused = rec.paused;
    this.session = rec.session;
    this.standings = rec.standings;
    this.ask = rec.ask === true;
    this.removed = rec.removed ?? [];
    this.host = host;
    this.lastActive = host.now();
  }
  static create(code, creator, rules, host) {
    const lobby = new _Lobby({
      code,
      hostId: creator.id,
      rules,
      seats: [{ kind: "empty" }, { kind: "empty" }, { kind: "empty" }, { kind: "empty" }],
      state: "lobby",
      paused: false,
      session: 0,
      standings: null,
      createdAt: host.now()
    }, host);
    lobby.save();
    lobby.queue(() => host.store.sadd("lobbies", code));
    return lobby;
  }
  static async load(code, host) {
    const raw = await host.store.get(key(code));
    return raw ? new _Lobby(JSON.parse(raw), host) : null;
  }
  // ---- Saving ----
  queue(fn) {
    this.writes = this.writes.then(fn).then(() => void 0, (err) => this.host.log("error", "lobby save failed", { room: this.code, error: String(err) }));
  }
  flushed() {
    return this.writes;
  }
  save() {
    if (this.closed) return;
    const rec = {
      code: this.code,
      hostId: this.hostId,
      rules: this.rules,
      seats: this.seats,
      state: this.state,
      paused: this.paused,
      session: this.session,
      standings: this.standings,
      createdAt: this.createdAt,
      ask: this.ask,
      removed: this.removed
    };
    const json = JSON.stringify(rec);
    this.queue(() => this.host.store.set(key(this.code), json));
  }
  // ---- Who is where ----
  seatOf(userId) {
    return this.seats.findIndex((s) => s.kind === "human" && s.user.id === userId);
  }
  here(userId) {
    for (const u of this.members.values()) if (u.id === userId) return true;
    return false;
  }
  view(user) {
    const seats = this.seats.map((s, i) => s.kind === "human" ? { kind: "human", name: s.user.name, ready: s.ready, connected: this.here(s.user.id), host: s.user.id === this.hostId } : { kind: s.kind, name: s.kind === "bot" ? BOT_NAMES[i] : "", ready: s.kind === "bot", connected: s.kind === "bot", host: false });
    const isHost = user.id === this.hostId;
    const seated = new Set(this.seats.map((s) => s.kind === "human" ? s.user.id : ""));
    const watching = new Set([...this.members.values()].map((u) => u.id).filter((id) => !seated.has(id))).size;
    return {
      code: this.code,
      state: this.state,
      you: this.seatOf(user.id),
      host: isHost,
      rules: this.rules,
      seats,
      paused: this.paused,
      session: this.session,
      standings: this.standings,
      name: user.name,
      ask: this.ask,
      pending: this.requests.some((r) => r.user.id === user.id),
      requests: isHost ? this.requests.map((r) => ({ key: r.key, name: r.user.name })) : [],
      watching
    };
  }
  // May this person sit without asking? The host always; otherwise anyone, unless the host approves newcomers or took them out.
  allowed(userId) {
    return userId === this.hostId || this.admitted.has(userId) || !this.ask && !this.removed.includes(userId);
  }
  request(user) {
    if (this.requests.some((r) => r.user.id === user.id) || this.requests.length >= 12) return;
    this.requests.push({ key: this.nextKey++, user });
  }
  // Seat a newcomer wherever there is room: an empty seat (then a bot's) in the lobby, a bot's seat mid-game.
  place(user, want = -1) {
    if (this.state === "lobby") {
      let seat2 = want >= 0 ? want : this.seats.findIndex((s) => s.kind === "empty");
      if (seat2 < 0) seat2 = this.seats.findIndex((s) => s.kind === "bot");
      if (seat2 < 0 || this.seats[seat2].kind === "human") return -1;
      this.seats[seat2] = { kind: "human", user, ready: false };
      return seat2;
    }
    if (this.state !== "playing" || this.busy) return -1;
    const seat = want >= 0 ? want : this.seats.findIndex((s) => s.kind === "bot");
    if (seat < 0 || this.seats[seat].kind !== "bot") return -1;
    this.seats[seat] = { kind: "human", user, ready: true };
    if (!this.host.takeSeat(this, seat, user)) {
      this.seats[seat] = { kind: "bot" };
      return -1;
    }
    return seat;
  }
  tell(userId, message) {
    for (const [conn, u] of this.members) if (u.id === userId) conn.send({ t: "error", code: "lobby", message });
  }
  broadcast() {
    for (const [conn, user] of this.members) conn.send({ t: "lobby", room: this.view(user) });
  }
  // A connection arrives. Returns the player's seat, or -1 if they are waiting for one.
  join(conn, user) {
    this.lastActive = this.host.now();
    this.joined = true;
    this.members.set(conn, user);
    const timer = this.leaving.get(user.id);
    if (timer) {
      clearTimeout(timer);
      this.leaving.delete(user.id);
    }
    let seat = this.seatOf(user.id);
    if (seat >= 0) {
      const s = this.seats[seat];
      if (s.user.name !== user.name && this.state === "playing") this.host.renameSeat(this, seat, user.name);
      s.user = user;
    } else if (!this.allowed(user.id)) this.request(user);
    else seat = this.place(user);
    this.save();
    this.broadcast();
    return seat;
  }
  // A connection goes. In the lobby the seat is kept for a moment in case it was a refresh.
  leave(conn) {
    const user = this.members.get(conn);
    if (!user) return;
    this.members.delete(conn);
    if (this.closed) return;
    if (!this.here(user.id)) {
      this.requests = this.requests.filter((r) => r.user.id !== user.id);
      if (this.seatOf(user.id) >= 0 && (this.state === "lobby" || user.id === this.hostId)) {
        this.leaving.set(user.id, setTimeout(() => {
          this.leaving.delete(user.id);
          if (this.here(user.id)) return;
          if (this.state === "lobby") this.vacate(user.id);
          else if (user.id === this.hostId && this.passHost(true)) {
            this.save();
            this.broadcast();
          }
        }, this.host.seatLeftMs));
      }
    }
    this.broadcast();
  }
  // The room passes to a seated player who is still here (or, in the lobby, to anyone seated).
  passHost(onlyHere = false) {
    const others = this.seats.filter((s) => s.kind === "human" && s.user.id !== this.hostId);
    const next = others.find((s) => this.here(s.user.id)) ?? (onlyHere ? void 0 : others[0]);
    if (!next) return false;
    this.hostId = next.user.id;
    return true;
  }
  // Give up a seat: empty in the lobby, a bot's during a game.
  vacate(userId) {
    const seat = this.seatOf(userId);
    if (seat < 0) return;
    if (this.state === "playing") {
      this.seats[seat] = { kind: "bot" };
      this.host.dropSeat(this, seat);
    } else this.seats[seat] = this.state === "finished" ? { kind: "bot" } : { kind: "empty" };
    if (userId === this.hostId) this.passHost();
    this.save();
    this.broadcast();
  }
  // ---- What players ask for. Returns an error message, or null. ----
  async apply(conn, op) {
    const user = this.members.get(conn);
    if (!user || this.closed) return "You are not in this room";
    this.lastActive = this.host.now();
    const isHost = user.id === this.hostId;
    const seat = this.seatOf(user.id);
    const inLobby = this.state === "lobby";
    const validSeat = (n) => Number.isInteger(n) && n >= 0 && n < 4;
    if (this.busy) return "One moment\u2026";
    switch (op.op) {
      case "ready": {
        if (!inLobby || seat < 0) return "Nothing to be ready for yet";
        this.seats[seat].ready = op.ready === true;
        break;
      }
      case "sit": {
        if (!validSeat(op.seat)) return "No such seat";
        if (this.seats[op.seat].kind === "human") return "That seat is taken";
        if (seat < 0) {
          if (!this.allowed(user.id)) {
            this.request(user);
            break;
          }
          if (this.state === "finished") return "Seats open again when the host starts another game";
          if (this.place(user, op.seat) < 0) return this.state === "playing" ? "Only a bot's seat can be taken during a game" : "That seat is taken";
          break;
        }
        if (!inLobby) return "Seats are fixed once the game starts";
        const mine = this.seats[seat];
        this.seats[seat] = { kind: "empty" };
        this.seats[op.seat] = mine;
        break;
      }
      case "name": {
        const name = cleanName(op.name);
        if (!name) return "Type a name first";
        if (!user.guest) return "Change your name on your account page";
        for (const u of this.members.values()) if (u.id === user.id) u.name = name;
        for (const r of this.requests) if (r.user.id === user.id) r.user.name = name;
        if (seat >= 0) {
          this.seats[seat].user.name = name;
          if (this.state === "playing") this.host.renameSeat(this, seat, name);
        }
        break;
      }
      case "ask": {
        if (!isHost) return "Only the host can change who may join";
        this.ask = op.on === true;
        if (!this.ask) {
          for (const r of [...this.requests]) {
            if (this.removed.includes(r.user.id)) continue;
            this.requests = this.requests.filter((x) => x !== r);
            this.place(r.user);
          }
        }
        break;
      }
      case "admit": {
        if (!isHost) return "Only the host can let players in";
        const r = this.requests.find((x) => x.key === op.key);
        if (!r) return "That request has gone";
        this.requests = this.requests.filter((x) => x !== r);
        if (op.ok === true) {
          this.admitted.add(r.user.id);
          this.removed = this.removed.filter((id) => id !== r.user.id);
          if (this.place(r.user) < 0) this.tell(r.user.id, this.state === "finished" ? "You are in. You get a seat when the host starts another game." : "You are in. Take a seat when one opens.");
        } else {
          if (!this.removed.includes(r.user.id)) this.removed = [...this.removed, r.user.id].slice(-50);
          this.tell(r.user.id, "The host did not let you in.");
        }
        break;
      }
      case "kick": {
        if (!isHost) return "Only the host can remove players";
        if (!validSeat(op.seat)) return "No such seat";
        const s = this.seats[op.seat];
        if (s.kind !== "human" || s.user.id === user.id) return "No player to remove in that seat";
        const gone = s.user.id;
        this.admitted.delete(gone);
        if (!this.removed.includes(gone)) this.removed = [...this.removed, gone].slice(-50);
        this.vacate(gone);
        this.tell(gone, "The host removed you from the table.");
        return null;
      }
      case "host": {
        if (!isHost) return "Only the host can hand the room over";
        if (!validSeat(op.seat)) return "No such seat";
        const s = this.seats[op.seat];
        if (s.kind !== "human" || s.user.id === user.id) return "Pick another player to be host";
        this.hostId = s.user.id;
        break;
      }
      case "move": {
        if (!isHost) return "Only the host can move players";
        if (!inLobby) return "Seats are fixed once the game starts";
        if (!validSeat(op.from) || !validSeat(op.to) || op.from === op.to) return "No such seat";
        [this.seats[op.from], this.seats[op.to]] = [this.seats[op.to], this.seats[op.from]];
        break;
      }
      case "bot": {
        if (!isHost) return "Only the host can add or remove bots";
        if (!inLobby) return "Seats are fixed once the game starts";
        if (!validSeat(op.seat)) return "No such seat";
        const s = this.seats[op.seat];
        if (op.add === true) {
          if (s.kind !== "empty") return "That seat is taken";
          this.seats[op.seat] = { kind: "bot" };
        } else {
          if (s.kind !== "bot") return "No bot in that seat";
          this.seats[op.seat] = { kind: "empty" };
        }
        break;
      }
      case "rules": {
        if (!isHost) return "Only the host can change the rules";
        if (!inLobby) return "Rules are fixed once the game starts";
        this.rules = cleanRules({ ...this.rules, ...op.rules && typeof op.rules === "object" ? op.rules : {} }, this.rules);
        break;
      }
      case "start": {
        if (!isHost) return "Only the host can start the game";
        if (!inLobby) return "The game has already started";
        if (seat < 0) return "Take a seat first";
        this.seats = this.seats.map((s) => s.kind === "empty" ? { kind: "bot" } : s.kind === "human" ? { ...s, ready: true } : s);
        this.busy = true;
        try {
          this.state = "playing";
          this.paused = false;
          this.standings = null;
          this.session++;
          await this.host.startTable(this);
        } catch (err) {
          this.state = "lobby";
          this.session--;
          this.host.log("error", "could not start table", { room: this.code, error: String(err) });
          return "The game could not start. Try again in a moment.";
        } finally {
          this.busy = false;
        }
        break;
      }
      case "pause": {
        if (!isHost) return "Only the host can pause";
        if (this.state !== "playing") return "Nothing to pause";
        this.paused = op.paused === true;
        this.host.setHold(this, this.paused);
        break;
      }
      case "again":
      case "stop": {
        if (!isHost) return op.op === "stop" ? "Only the host can end the game" : "Only the host can start another game";
        if (op.op === "again" && this.state !== "finished") return "The game is not over yet";
        if (op.op === "stop" && this.state !== "playing") return "No game is running";
        this.busy = true;
        try {
          await this.host.closeTable(this);
        } finally {
          this.busy = false;
        }
        this.state = "lobby";
        this.paused = false;
        for (const s of this.seats) if (s.kind === "human") s.ready = false;
        for (const u of new Set(this.members.values())) {
          if (this.seatOf(u.id) >= 0 || !this.allowed(u.id)) continue;
          const free = this.seats.findIndex((s) => s.kind === "bot");
          if (free >= 0) this.seats[free] = { kind: "human", user: u, ready: false };
        }
        break;
      }
      case "leave": {
        this.requests = this.requests.filter((r) => r.user.id !== user.id);
        if (seat >= 0) this.vacate(user.id);
        else {
          this.save();
          this.broadcast();
        }
        return null;
      }
      default:
        return "Unknown request";
    }
    this.save();
    this.broadcast();
    return null;
  }
  // The table's session is over.
  finished(standings) {
    this.state = "finished";
    this.paused = false;
    this.standings = standings;
    this.save();
    this.broadcast();
  }
  // The table was closed for being idle: nothing left to return to.
  tableGone() {
    if (this.state !== "playing") return;
    this.state = "finished";
    this.save();
    this.broadcast();
  }
  // ---- Leaving memory ----
  stopTimers() {
    for (const t of this.leaving.values()) clearTimeout(t);
    this.leaving.clear();
  }
  // Save and hang up, leaving the record for another process.
  async suspend() {
    this.stopTimers();
    this.save();
    this.closed = true;
    await this.writes;
    for (const conn of [...this.members.keys()]) conn.close(1012, "The server is restarting");
    this.members.clear();
  }
  async destroy(reason) {
    this.stopTimers();
    this.closed = true;
    this.queue(async () => {
      await this.host.store.del(key(this.code));
      await this.host.store.srem("lobbies", this.code);
    });
    await this.writes;
    for (const conn of [...this.members.keys()]) conn.close(4e3, reason);
    this.members.clear();
  }
  abandon() {
    this.stopTimers();
    this.closed = true;
    for (const conn of [...this.members.keys()]) conn.close(1012, "The room moved");
    this.members.clear();
  }
};
var BOT_NAMES = ["East Bot", "South Bot", "West Bot", "North Bot"];

// packages/server/src/room.ts
import { Game, Table } from "../rules/engine.js";
var roomKey = (id) => `room:${id}`;
var logKey = (id, hand) => `room:${id}:log:${hand}`;
var TableRoom = class _TableRoom {
  constructor(rec, hooks) {
    __publicField(this, "id");
    __publicField(this, "gameId");
    __publicField(this, "kind");
    __publicField(this, "users");
    __publicField(this, "createdAt");
    __publicField(this, "table");
    __publicField(this, "conns", [null, null, null, null]);
    __publicField(this, "lastActive");
    __publicField(this, "started", false);
    __publicField(this, "overAt", null);
    __publicField(this, "closed", false);
    __publicField(this, "leaveMs", 0);
    __publicField(this, "botSkill", 1);
    __publicField(this, "subs", [null, null, null, null]);
    __publicField(this, "leaveTimers", [null, null, null, null]);
    __publicField(this, "hooks");
    __publicField(this, "game0", {});
    __publicField(this, "logHand", null);
    __publicField(this, "writes", Promise.resolve());
    __publicField(this, "startTimer", null);
    this.id = rec.id;
    this.gameId = rec.gameId;
    this.kind = rec.kind;
    this.users = rec.users;
    this.createdAt = rec.createdAt;
    this.hooks = hooks;
    this.lastActive = hooks.now();
  }
  // ---- Making and rebuilding ----
  static create(opts, hooks) {
    const room = new _TableRoom({ id: opts.id, gameId: opts.gameId, kind: opts.kind, users: opts.seats.map((s) => s.user?.id ?? null), createdAt: hooks.now() }, hooks);
    const seats = opts.seats.map((s, i) => s.user ? { name: s.user.name, kind: "human" } : { name: BOT_NAMES2[i], kind: "bot", skill: s.skill ?? 1 });
    room.table = new Table(seats, { awayPolicy: opts.kind === "tournament" ? "default" : "bot", ...opts.config }, room.io());
    room.leaveMs = opts.leaveMs ?? 0;
    room.botSkill = opts.botSkill ?? 1;
    for (let p = 0; p < 4; p++) room.table.setConnected(p, false);
    room.game0 = room.table.game.snapshot();
    room.save();
    room.queue(() => hooks.store.sadd("rooms", room.id));
    if (opts.startAfterMs !== 0) room.startTimer = setTimeout(() => room.start(), opts.startAfterMs ?? 3e4);
    return room;
  }
  static async load(id, hooks) {
    const raw = await hooks.store.get(roomKey(id));
    if (!raw) return null;
    const rec = JSON.parse(raw);
    const room = new _TableRoom(rec, hooks);
    room.started = rec.started;
    room.overAt = rec.overAt;
    room.leaveMs = rec.leaveMs ?? 0;
    room.botSkill = rec.botSkill ?? 1;
    room.subs = rec.subs ?? [null, null, null, null];
    room.game0 = rec.table.game;
    room.logHand = rec.logHand;
    let game = rec.table.game;
    if (rec.logHand !== null) {
      const g = Game.restore(rec.table.game);
      const actions = (await hooks.store.lrange(logKey(id, rec.logHand))).map((s) => JSON.parse(s));
      let applied = 0;
      try {
        g.advance();
        for (const [p, a] of actions) {
          g.apply(p, a);
          g.advance();
          applied++;
        }
      } catch (err) {
        hooks.log("error", "room replay stopped early", { room: id, hand: rec.logHand, applied, saved: actions.length, error: String(err) });
      }
      game = g.snapshot();
    }
    room.table = Table.restore({ ...rec.table, game }, room.io());
    return room;
  }
  io() {
    const { hooks } = this;
    return {
      send: (seat, msg) => this.conns[seat]?.send(msg),
      now: hooks.now,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h),
      seed: () => randomHex(32),
      // 256 bits from the operating system's secure source: nobody can work the wall out from their own tiles
      random: Math.random,
      // bot timing and casual-bot choices only
      onHandStart: (handNo) => {
        const previous = this.logHand;
        this.logHand = handNo;
        this.game0 = this.table.game.snapshot();
        this.save();
        if (previous !== null && previous !== handNo) this.queue(() => hooks.store.del(logKey(this.id, previous)));
      },
      onAction: (handNo, _index, p, action) => {
        this.queue(() => hooks.store.rpush(logKey(this.id, handNo), JSON.stringify([p, action])));
      },
      onResponse: (p, ms) => hooks.onResponse?.(this, p, ms),
      onHandEnd: (summary) => {
        const hand = this.logHand;
        this.logHand = null;
        this.game0 = this.table.game.snapshot();
        this.save();
        if (hand !== null) this.queue(() => hooks.store.del(logKey(this.id, hand)));
        hooks.onHandEnd(this, summary);
      },
      onOver: (standings) => {
        this.overAt = hooks.now();
        this.save();
        hooks.onOver(this, standings);
      }
    };
  }
  // ---- Saving ----
  queue(fn) {
    this.writes = this.writes.then(fn).then(() => void 0, (err) => this.hooks.log("error", "room save failed", { room: this.id, error: String(err) }));
  }
  // Resolves once everything queued so far has reached the store.
  flushed() {
    return this.writes;
  }
  save() {
    if (this.closed) return;
    const rec = {
      id: this.id,
      gameId: this.gameId,
      kind: this.kind,
      users: this.users,
      table: { ...this.table.serialize(), game: this.game0 },
      logHand: this.logHand,
      started: this.started,
      createdAt: this.createdAt,
      overAt: this.overAt,
      leaveMs: this.leaveMs,
      botSkill: this.botSkill,
      subs: this.subs
    };
    const json = JSON.stringify(rec);
    this.queue(() => this.hooks.store.set(roomKey(this.id), json));
  }
  // ---- Players ----
  seatOf(userId) {
    return this.users.indexOf(userId);
  }
  get connected() {
    return this.conns.filter(Boolean).length;
  }
  start() {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    if (this.started || this.closed) return;
    this.started = true;
    for (let p = 0; p < 4; p++) if (this.users[p] !== null && !this.conns[p]) this.table.markAway(p);
    this.table.start();
  }
  attach(seat, conn, name) {
    const old = this.conns[seat];
    this.conns[seat] = null;
    old?.close(4001, "Signed in from another window");
    this.lastActive = this.hooks.now();
    this.clearLeave(seat);
    if (this.subs[seat] !== null) {
      this.table.setSeat(seat, { name: name ?? this.subs[seat], kind: "human" });
      this.subs[seat] = null;
    }
    if (name && this.table.seats[seat].name !== name) this.table.seats[seat].name = name;
    this.table.setConnected(seat, true);
    this.conns[seat] = conn;
    conn.send(this.table.snapshot(seat));
    this.save();
    const allHere = this.users.every((u, p) => u === null || this.conns[p]);
    if (!this.started && allHere) this.start();
    else if (this.table.paused && allHere) this.resume();
  }
  detach(seat, conn) {
    if (this.conns[seat] !== conn) return;
    this.conns[seat] = null;
    if (this.closed) return;
    this.table.setConnected(seat, false);
    this.save();
    this.armLeave(seat);
  }
  clearLeave(seat) {
    const t = this.leaveTimers[seat];
    if (t) clearTimeout(t);
    this.leaveTimers[seat] = null;
  }
  // Rooms with friends: a player gone for a minute is covered by a bot, and takes the seat back on return.
  armLeave(seat) {
    this.clearLeave(seat);
    if (!this.leaveMs || this.closed || this.overAt !== null || this.users[seat] === null || this.subs[seat] !== null) return;
    this.leaveTimers[seat] = setTimeout(() => {
      this.leaveTimers[seat] = null;
      if (this.closed || this.conns[seat] || this.table.over || this.table.seats[seat].kind !== "human") return;
      const name = this.table.seats[seat].name;
      this.subs[seat] = name;
      this.table.setSeat(seat, { name: `${name} (bot)`, kind: "bot", skill: this.botSkill });
      this.save();
    }, this.leaveMs);
  }
  // Rooms with friends: someone arriving mid-game takes over a bot's seat, hand and all.
  takeSeat(seat, user) {
    if (this.closed || this.table.over || this.users[seat] !== null) return false;
    this.users[seat] = user.id;
    this.subs[seat] = null;
    this.table.setSeat(seat, { name: user.name, kind: "human" });
    this.table.setConnected(seat, false);
    this.save();
    return true;
  }
  // The reverse: a player leaves for good (or the host removes them) and a bot plays on. Returns their connection, if any.
  releaseSeat(seat) {
    if (this.closed || this.users[seat] === null) return null;
    this.clearLeave(seat);
    const conn = this.conns[seat];
    this.conns[seat] = null;
    this.users[seat] = null;
    this.subs[seat] = null;
    if (!this.table.over) this.table.setSeat(seat, { name: BOT_NAMES2[seat], kind: "bot", skill: this.botSkill });
    this.save();
    return conn;
  }
  rename(seat, name) {
    if (this.closed || this.users[seat] === null) return;
    if (this.subs[seat] !== null) {
      this.subs[seat] = name;
      this.table.seats[seat].name = `${name} (bot)`;
    } else this.table.seats[seat].name = name;
    this.table.setConnected(seat, !!this.conns[seat]);
    this.save();
  }
  // Returns an error message for the player, or null.
  act(seat, action) {
    this.lastActive = this.hooks.now();
    try {
      return this.table.act(seat, action);
    } catch (err) {
      this.hooks.log("error", "action failed", { room: this.id, seat, error: String(err) });
      return "That move could not be played";
    }
  }
  next(seat) {
    this.lastActive = this.hooks.now();
    this.table.next(seat);
  }
  resync(seat) {
    this.conns[seat]?.send(this.table.snapshot(seat));
  }
  // After a rebuild: restart the clocks.
  resume() {
    if (!this.started || this.closed) return;
    this.table.resume();
    for (let p = 0; p < 4; p++) if (!this.conns[p] && !this.leaveTimers[p]) this.armLeave(p);
  }
  setHold(hold) {
    this.table.setHold(hold);
    this.save();
  }
  stopTimers() {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    for (let p = 0; p < 4; p++) this.clearLeave(p);
  }
  // ---- Leaving memory ----
  // Stop the clocks, save, and hang up, leaving the saved table for another process to pick up.
  async suspend(reason = "The server is restarting") {
    if (this.closed) return;
    this.stopTimers();
    this.table.pause();
    this.save();
    this.closed = true;
    await this.writes;
    this.hangUp(1012, reason);
  }
  // The table is finished or abandoned: remove it for good.
  // `hangUp: false` when the players stay connected to the room's lobby.
  async destroy(reason = "This table has closed", hangUp = true) {
    this.stopTimers();
    this.closed = true;
    this.table.stop();
    const hand = this.logHand;
    this.queue(async () => {
      await this.hooks.store.del(roomKey(this.id), ...hand !== null ? [logKey(this.id, hand)] : []);
      await this.hooks.store.srem("rooms", this.id);
    });
    await this.writes;
    if (hangUp) this.hangUp(4e3, reason);
    else this.conns = [null, null, null, null];
  }
  // Another process now runs this table: let go without touching what is saved.
  abandon() {
    this.stopTimers();
    this.closed = true;
    this.table.stop();
    this.hangUp(1012, "The table moved");
  }
  hangUp(code, reason) {
    for (let p = 0; p < 4; p++) {
      const c = this.conns[p];
      this.conns[p] = null;
      c?.close(code, reason);
    }
  }
};
var BOT_NAMES2 = ["East Bot", "South Bot", "West Bot", "North Bot"];

// packages/server/src/peer.ts
function placeholderName(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = h * 31 + id.charCodeAt(i) >>> 0;
  return `Guest ${100 + h % 900}`;
}
var PeerServer = class _PeerServer {
  constructor(opts) {
    __publicField(this, "code");
    __publicField(this, "lobby");
    __publicField(this, "room", null);
    __publicField(this, "closed", false);
    __publicField(this, "opts");
    __publicField(this, "peers", /* @__PURE__ */ new Set());
    __publicField(this, "resumeTimer", null);
    this.opts = { roomLeaveMs: 6e4, resumeDelayMs: 3e3, maxConnections: 24, maxMessagesPerSecond: 20, ...opts };
    this.code = opts.code.toUpperCase();
  }
  // Pick the room up from storage (the host refreshed), or make it.
  static async open(opts) {
    const server = new _PeerServer(opts);
    const lobby = await Lobby.load(server.code, server.lobbyHost());
    if (lobby) {
      server.lobby = lobby;
      server.room = await TableRoom.load(server.code, server.hooks());
      if (server.room) server.resumeTimer = setTimeout(() => server.room?.resume(), server.opts.resumeDelayMs);
      else lobby.tableGone();
    } else {
      server.lobby = Lobby.create(server.code, { id: opts.owner, name: placeholderName(opts.owner), guest: true }, cleanRules(opts.rules ?? {}, DEFAULT_RULES2), server.lobbyHost());
    }
    return server;
  }
  log(level, msg, data = {}) {
    if (this.opts.log) this.opts.log(level, msg, data);
    else if (level === "error") console.error(msg, data);
  }
  hooks() {
    return {
      store: this.opts.store,
      now: Date.now,
      log: (level, msg, data) => this.log(level, msg, data),
      onHandEnd: () => {
      },
      onOver: (_room, standings) => this.lobby.finished(standings)
    };
  }
  lobbyHost() {
    return {
      store: this.opts.store,
      now: Date.now,
      log: (level, msg, data) => this.log(level, msg, data),
      seatLeftMs: this.opts.roomLeaveMs,
      startTable: async (lobby) => {
        const r = lobby.rules;
        const room = this.room = TableRoom.create({
          id: this.code,
          gameId: globalThis.crypto.randomUUID(),
          kind: "room",
          startAfterMs: 0,
          leaveMs: this.opts.roomLeaveMs,
          botSkill: r.botLevel,
          seats: lobby.seats.map((s) => s.kind === "human" ? { user: s.user } : { user: null, skill: r.botLevel }),
          config: { ...this.opts.tableConfig, minFaan: r.minFaan, maxHands: r.hands, turnMs: TURN_MS[r.speed] }
        }, this.hooks());
        for (const p of this.peers) {
          if (!p.user) continue;
          const seat = lobby.seatOf(p.user.id);
          if (seat < 0) continue;
          p.room = room;
          p.seat = seat;
          room.attach(seat, p, p.user.name);
        }
        room.start();
      },
      closeTable: async () => {
        const room = this.room;
        if (!room) return;
        this.room = null;
        for (const p of this.peers) if (p.room === room) {
          p.room = null;
          p.seat = -1;
        }
        await room.destroy("", false);
      },
      setHold: (_lobby, hold) => this.room?.setHold(hold),
      takeSeat: (_lobby, seat, user) => {
        const room = this.room;
        if (!room || !room.takeSeat(seat, user)) return false;
        for (const p of this.peers) {
          if (p.user?.id !== user.id || p.room) continue;
          p.room = room;
          p.seat = seat;
          room.attach(seat, p, user.name);
        }
        return true;
      },
      dropSeat: (_lobby, seat) => {
        const room = this.room;
        if (!room) return;
        room.releaseSeat(seat);
        for (const p of this.peers) if (p.room === room && p.seat === seat) {
          p.room = null;
          p.seat = -1;
        }
      },
      renameSeat: (_lobby, seat, name) => this.room?.rename(seat, name)
    };
  }
  // ---- Connections ----
  accept(sock) {
    if (this.closed) {
      sock.close(1012, "The table is closing");
      return;
    }
    const p = {
      sock,
      user: null,
      room: null,
      seat: -1,
      tokens: this.opts.maxMessagesPerSecond,
      refilled: Date.now(),
      send: (msg) => {
        try {
          sock.send(JSON.stringify(msg));
        } catch {
        }
      },
      close: (code, reason) => sock.close(code, reason)
    };
    if (this.peers.size >= this.opts.maxConnections) {
      p.send({ t: "error", code: "full", message: "This room is full" });
      sock.close(4e3, "This room is full");
      return;
    }
    this.peers.add(p);
    let busy = Promise.resolve();
    sock.onmessage = (text) => {
      const now = Date.now();
      if (now - p.refilled >= 1e3) {
        p.tokens = this.opts.maxMessagesPerSecond;
        p.refilled = now;
      }
      if (--p.tokens < 0 || text.length > 2048) {
        this.reject(p, 4008, "rate_limited", "Too many messages");
        return;
      }
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        this.reject(p, 4400, "bad_message", "Not JSON");
        return;
      }
      if (!msg || typeof msg !== "object" || typeof msg.t !== "string") {
        this.reject(p, 4400, "bad_message", "Not a message");
        return;
      }
      busy = busy.then(() => this.handle(p, msg)).catch((err) => this.log("error", "message failed", { error: String(err) }));
    };
    sock.onclose = () => {
      if (!this.peers.delete(p)) return;
      p.room?.detach(p.seat, p);
      this.lobby.leave(p);
    };
  }
  reject(p, code, error, message) {
    p.send({ t: "error", code: error, message });
    p.close(code, message);
  }
  async handle(p, msg) {
    if (msg.t === "ping") {
      p.send({ t: "pong" });
      return;
    }
    if (msg.t === "hello") {
      if (p.user) {
        this.reject(p, 4400, "bad_message", "Already signed in");
        return;
      }
      if (msg.v !== PROTOCOL_VERSION) {
        p.send({ t: "reload", v: PROTOCOL_VERSION });
        p.close(4426, "Reload for the latest version");
        return;
      }
      if (typeof msg.room !== "string" || msg.room.toUpperCase() !== this.code || this.lobby.closed) {
        this.reject(p, 4404, "no_room", "That table does not exist");
        return;
      }
      const user = { id: p.sock.id, name: cleanName(msg.name) || placeholderName(p.sock.id), guest: true };
      p.user = user;
      const seat = this.lobby.join(p, user);
      const table = this.room;
      if (table && !table.closed && seat >= 0 && !p.room) {
        p.room = table;
        p.seat = seat;
        table.attach(seat, p, user.name);
      }
      return;
    }
    if (!p.user) {
      this.reject(p, 4401, "no_hello", "Say hello first");
      return;
    }
    if (msg.t === "lobby") {
      const error = await this.lobby.apply(p, msg);
      if (error) p.send({ t: "error", code: "lobby", message: error });
      return;
    }
    const room = p.room;
    if (!room || room.closed) {
      p.send({ t: "error", code: "no_table", message: "No game is running" });
      return;
    }
    if (msg.t === "act") {
      const error = room.act(p.seat, msg.a);
      if (error) p.send({ t: "error", code: "illegal", message: error });
    } else if (msg.t === "next") room.next(p.seat);
    else if (msg.t === "resync") room.resync(p.seat);
    else p.send({ t: "error", code: "bad_message", message: "Unknown message" });
  }
  // The host's page is going away: stop the clocks and leave everything saved for the next load.
  async close() {
    if (this.closed) return;
    this.closed = true;
    if (this.resumeTimer) clearTimeout(this.resumeTimer);
    const peers = [...this.peers];
    this.peers.clear();
    await this.room?.suspend("The host left");
    await this.lobby.suspend();
    for (const p of peers) p.close(1012, "The host left");
  }
};
var StorageStore = class {
  constructor(kv, prefix) {
    __publicField(this, "kv");
    __publicField(this, "prefix");
    this.kv = kv;
    this.prefix = prefix;
  }
  k(key2) {
    return this.prefix + key2;
  }
  list(key2) {
    try {
      return JSON.parse(this.kv.getItem(this.k(key2)) ?? "[]");
    } catch {
      return [];
    }
  }
  async get(key2) {
    return this.kv.getItem(this.k(key2));
  }
  async set(key2, value) {
    this.kv.setItem(this.k(key2), value);
  }
  async del(...keys) {
    for (const key2 of keys) this.kv.removeItem(this.k(key2));
  }
  async rpush(key2, value) {
    this.kv.setItem(this.k(key2), JSON.stringify([...this.list(key2), value]));
  }
  async lrange(key2) {
    return this.list(key2);
  }
  async sadd(key2, member) {
    const l = this.list(key2);
    if (!l.includes(member)) this.kv.setItem(this.k(key2), JSON.stringify([...l, member]));
  }
  async srem(key2, member) {
    this.kv.setItem(this.k(key2), JSON.stringify(this.list(key2).filter((m) => m !== member)));
  }
  async smembers(key2) {
    return this.list(key2);
  }
  async acquire() {
    return true;
  }
  async release() {
  }
  async close() {
  }
};
export {
  PeerServer,
  StorageStore
};
