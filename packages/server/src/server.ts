// The game server: WebSocket connections in, rooms in memory, live state in
// the store, finished hands to the backend through an outbox.
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { ChatLimiter, MASTER, MEDIUM, PROTOCOL_VERSION, RATED_TABLE_CONFIG, TURN_MS, botLevelForDb, ratingFromLabel, readChat, turnMsForRating } from '@daily-mahjong/engine';
import type { ClientMsg, HandSummary, LobbyOp, ServerMsg, Standing, TableConfig } from '@daily-mahjong/engine';
import { handRecord } from './backend.ts';
import type { Backend, GameSpec, HandRecord, RatingChange, User } from './backend.ts';
import { Lobby, cleanName, cleanRules, newRoomCode } from './lobby.ts';
import type { LobbyHost } from './lobby.ts';
import { TableRoom } from './room.ts';
import { Tournament, tournamentCode } from './tournament.ts';
import { backHistory, fillerNames, houseCount, houseRating, houseRatingLabel, houseResults, houseRoster, newTally, tallyHand } from './house.ts';
import type { SeatTally } from './house.ts';
import { QUICK_HANDS, QUICK_ROOM, QUICK_ROOM_AMERICAN, FILL_MS, fillPlan, houseFor, planTables, seatsShown, shownPlayers } from './quick.ts';
import type { Waiting } from './quick.ts';
import { rateMatch, ratingLabel } from './rating.ts';
import { HouseChatter } from './house-chat.ts';
import { TableTalk } from './table-talk.ts';
import { planSettlement } from './settle.ts';
import { addressFingerprint } from './integrity.ts';
import type { Entrant, TournamentHost, TournamentSpec } from './tournament.ts';
import type { Conn, RoomHooks, RoomKind, SeatSpec } from './room.ts';
import type { Store } from './store.ts';

export interface ServerOptions {
  backend: Backend;
  store: Store;
  origins: string[];                       // allowed browser origins; ['*'] allows any (local development only)
  tableConfig?: Partial<TableConfig>;      // defaults for every table (tests shorten the clocks)
  helloMs?: number;                        // a socket must say hello within this long
  maxMessagesPerSecond?: number;
  maxMessageBytes?: number;
  outboxRetryMs?: number;
  idleCloseMs?: number;                    // a table nobody has touched for this long is closed
  finishedKeepMs?: number;                 // how long a finished table stays so players can read the result
  leaseMs?: number;
  trustProxy?: boolean;                    // the host's proxy sets x-real-ip / x-forwarded-for
  watchAddresses?: boolean;                // tests: compare addresses even with origins ['*']
  settleRetryMs?: number;                  // wait between tries when a settlement cannot be written
  resumeDelayMs?: number;                  // after a rebuild, wait this long for players before the clocks restart
  roomLeaveMs?: number;                    // rooms with friends: a player gone this long is covered by a bot
  maxLobbies?: number;
  maxSockets?: number;                     // connections open at once, across everyone; further ones are turned away. 0 = no limit
  maxSocketsPerAddress?: number;           // connections open at once from one address. 0 = no limit (the default: only a host's proxy tells us real addresses)
  guests?: boolean;                        // rooms with friends need no account: visitors play on a guest pass (default on)
  guestSecret?: string;                    // signs guest passes; without it one is made and kept in the store
  unusedRoomMs?: number;                   // a room nobody ever opened is closed after this long
  tournamentPollMs?: number;               // how often to look for tournaments due to start; 0 = never
  houseChatMs?: number;                    // how often house players may speak in tonight's tournament chat; 0 = never (default 30 s with tournaments on)
  tournamentStartMs?: number;              // a tournament table starts once everyone is seated, or after this long
  houseHistoryNights?: number;             // first start with house profiles: this many nights of back history (0 = none)
  quickTickMs?: number;                    // quick match: how often the queue is matched; 0 = never
  quickFillMs?: number;                    // quick match: after this long waiting, house players fill the empty seats
  talkRandom?: () => number;               // house players' table chat: the dice for who speaks (tests pass a fixed one)
  pingMs?: number;                         // how often each connection is checked for life; one that misses a check is dropped. 0 = never
  quiet?: boolean;
}

export interface NewRoom {
  id: string;                              // the room code
  kind: RoomKind;
  seats: SeatSpec[];
  host?: User | null;
  config?: Partial<TableConfig>;
  rules?: Record<string, unknown>;
  startAfterMs?: number;
  leaveMs?: number;
  botSkill?: number;
  tournament?: { id: string; round: number; tableNo: number };
}

interface Socket extends Conn {
  ws: WebSocket;
  user: User | null;
  room: TableRoom | null;
  lobby: Lobby | null;
  tour: Tournament | null;
  queued: boolean;                         // waiting in the quick match queue
  seat: number;
  address: string;                         // a fingerprint of where the connection came from, never the address itself
  alive: boolean;                          // answered the last check (see checkSockets)
  tokens: number;                          // rate limit: messages left in this second's bucket
  refilled: number;
}

type Queued = Waiting<Socket> & { rd: number; lastAt: number | null; show: boolean; rated: boolean; variant: 'hk' | 'american' };

// The id to store in the database for this player: none for a bot, or for a guest playing on a pass.
const accountId = (user: User | null | undefined): string | null => user && !user.id.startsWith('g_') ? user.id : null;

// What a guest who has not typed a name is called: the same every time for the same pass.
const placeholderName = (id: string): string => `Guest ${100 + createHmac('sha256', 'name').update(id).digest().readUInt16BE() % 900}`;

export class GameServer {
  readonly instance = randomUUID();
  readonly rooms = new Map<string, TableRoom>();
  readonly lobbies = new Map<string, Lobby>();
  readonly tournaments = new Map<string, Tournament>();
  draining = false;
  // Tournament play (and tests) listen here.
  onHandEnd: ((room: TableRoom, summary: HandSummary) => void) | null = null;
  private addressSalt = randomUUID();      // fingerprints from one run cannot be matched to another's
  onRoomOver: ((room: TableRoom, standings: Standing[]) => void) | null = null;
  private opts: Required<Omit<ServerOptions, 'backend' | 'store' | 'origins' | 'tableConfig' | 'quiet' | 'trustProxy' | 'watchAddresses' | 'guestSecret' | 'talkRandom'>> & ServerOptions;
  private http: Server;
  private wss: WebSocketServer;
  private sockets = new Set<Socket>();
  private loading = new Map<string, Promise<'ok' | 'busy' | 'none'>>();
  private created = new Map<string, number[]>();     // user id -> when they made rooms, for the per-account limit
  private timers: (ReturnType<typeof setInterval> | ReturnType<typeof setTimeout>)[] = [];
  private flushing: Promise<void> = Promise.resolve();
  private saving = new Set<Promise<void>>();
  private stats = { handsRecorded: 0, writeFailures: 0, rejected: 0, refused: 0 };
  private perAddress = new Map<string, number>();    // address fingerprint -> connections open now
  private tableChat = new ChatLimiter();    // quick phrases at tournament tables, per player

  constructor(opts: ServerOptions) {
    this.opts = { helloMs: 5000, maxMessagesPerSecond: 20, maxMessageBytes: 2048, outboxRetryMs: 30000, idleCloseMs: 30 * 60000,
      finishedKeepMs: 10 * 60000, leaseMs: 30000, resumeDelayMs: 5000, roomLeaveMs: 60000, maxLobbies: 500, maxSockets: 6000, maxSocketsPerAddress: 0, guests: true, unusedRoomMs: 2 * 60000, tournamentPollMs: 30000, houseChatMs: 30000, tournamentStartMs: 15000, quickTickMs: 1000, quickFillMs: FILL_MS, houseHistoryNights: 56, settleRetryMs: 2000, pingMs: 25000, ...opts };
    this.http = createServer((req, res) => this.handleHttp(req, res));
    this.wss = new WebSocketServer({ noServer: true, maxPayload: this.opts.maxMessageBytes });
    this.http.on('upgrade', (req, socket, head) => {
      const path = (req.url ?? '').split('?')[0];
      if (path !== '/ws' || this.draining || !this.originAllowed(req.headers.origin)) {
        socket.write(`HTTP/1.1 ${this.draining ? '503 Service Unavailable' : path !== '/ws' ? '404 Not Found' : '403 Forbidden'}\r\nConnection: close\r\n\r\n`);
        socket.destroy();
        return;
      }
      const address = this.addressOf(req);
      // A flood of connections is turned away before it costs a WebSocket: everyone together, and from one address.
      const { maxSockets, maxSocketsPerAddress } = this.opts;
      if ((maxSockets && this.sockets.size >= maxSockets) || (maxSocketsPerAddress && (this.perAddress.get(address) ?? 0) >= maxSocketsPerAddress)) {
        this.stats.refused++;
        if (this.stats.refused % 100 === 1) this.log('warn', 'connection refused: too many', { sockets: this.sockets.size, fromAddress: this.perAddress.get(address) ?? 0, refused: this.stats.refused });
        socket.write('HTTP/1.1 429 Too Many Requests\r\nRetry-After: 10\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, ws => this.accept(ws, address));
    });
  }

  // A fingerprint of where a request came from, never the address itself.
  private addressOf(req: IncomingMessage): string {
    // Behind a host's proxy the caller's address is in a header the proxy sets; only believed when told there is one.
    const real = this.opts.trustProxy ? String(req.headers['x-real-ip'] ?? String(req.headers['x-forwarded-for'] ?? '').split(',').pop() ?? '').trim() : '';
    return addressFingerprint(real || req.socket.remoteAddress || '', this.addressSalt);
  }

  // ---- Guest passes ----
  // Rooms with friends ask for no account. A visitor gets a pass, "guest.<id>.<signature>", that this server
  // signs and can check without a database; the browser keeps it, so the same person keeps the same seat.

  private secret: Promise<Buffer> | null = null;

  private guestSecret(): Promise<Buffer> {
    return this.secret ??= (async () => {
      if (this.opts.guestSecret) return Buffer.from(this.opts.guestSecret, 'utf8');
      const { store } = this.opts;
      // Kept in the store so passes survive a deploy and every process signs alike. First writer wins.
      if (!await store.get('guest:secret')) {
        if (await store.acquire('guest:secret:lock', this.instance, 5000)) await store.set('guest:secret', randomBytes(32).toString('hex'));
        else await new Promise(r => setTimeout(r, 200));
      }
      const saved = await store.get('guest:secret');
      if (!saved) throw new Error('no guest secret');
      return Buffer.from(saved, 'utf8');
    })().catch(err => { this.secret = null; throw err; });
  }

  private async sign(id: string): Promise<string> {
    return createHmac('sha256', await this.guestSecret()).update(id).digest('base64url');
  }

  private async newGuest(name: unknown): Promise<{ user: User; token: string }> {
    const id = `g_${randomBytes(12).toString('base64url')}`;
    return { user: { id, name: cleanName(name) || placeholderName(id), guest: true }, token: `guest.${id}.${await this.sign(id)}` };
  }

  // Who a token belongs to: a guest pass, or a session the backend knows. A guest plays under the name they give.
  private async identify(token: string, name?: unknown): Promise<User | null> {
    const pass = /^guest\.(g_[A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{43})$/.exec(token);
    if (pass) {
      if (!this.opts.guests) return null;
      const want = Buffer.from(await this.sign(pass[1]));
      const got = Buffer.from(pass[2]);
      if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
      return { id: pass[1], name: cleanName(name) || placeholderName(pass[1]), guest: true };
    }
    const user = await this.opts.backend.verify(token).catch(() => null);
    if (user?.guest) { const typed = cleanName(name); if (typed) user.name = typed; }
    return user;
  }

  log(level: 'info' | 'warn' | 'error', msg: string, data: Record<string, unknown> = {}): void {
    if (this.opts.quiet && level !== 'error') return;
    console[level === 'info' ? 'log' : level](JSON.stringify({ level, msg, ...data }));
  }

  // ---- Starting and stopping ----

  async listen(port: number, host = '0.0.0.0'): Promise<number> {
    await new Promise<void>(resolve => this.http.listen(port, host, resolve));
    const { outboxRetryMs, leaseMs } = this.opts;
    this.timers.push(setInterval(() => void this.flushOutbox(), outboxRetryMs));
    this.timers.push(setInterval(() => void this.renewLeases(), leaseMs / 3));
    this.timers.push(setInterval(() => void this.sweep(), Math.min(60000, leaseMs)));
    if (this.opts.pingMs) this.timers.push(setInterval(() => this.checkSockets(), this.opts.pingMs));
    if (this.opts.quickTickMs) this.timers.push(setInterval(() => void this.matchQuick(), this.opts.quickTickMs));
    if (this.opts.tournamentPollMs) {
      this.timers.push(setInterval(() => void this.checkTournaments(), this.opts.tournamentPollMs));
      // The Nightly 7 puts itself on the schedule: a week of events, topped up every hour.
      const nightly = () => { if (!this.draining) this.opts.backend.ensureNightly(7).then(n => { if (n) this.log('info', 'nightly events created', { created: n }); }, err => this.log('error', 'nightly events not created', { error: String(err) })); };
      nightly();
      this.timers.push(setInterval(nightly, 3600000));
      const chatMs = this.opts.houseChatMs;
      if (chatMs > 0) {
        const chatter = new HouseChatter(this.opts.backend, {
          now: Date.now, rand: Math.random, log: (level, msg, data) => this.log(level, msg, data),
          later: (ms, fn) => { const t = setTimeout(() => { if (!this.draining) fn(); }, ms); t.unref?.(); },
          field: (seed, startAt, now) => houseRoster(seed, houseCount(seed, startAt, now)).map(p => p.name),
        }, chatMs);
        this.timers.push(setInterval(() => { if (!this.draining) void chatter.tick(); }, chatMs));
      }
      void this.checkTournaments();
      if (this.opts.houseHistoryNights > 0) this.timers.push(setTimeout(() => { if (!this.draining) void this.ensureHouseHistory(); }, 5000));
    }
    void this.flushOutbox();
    void this.sweep();
    const addr = this.http.address();
    return typeof addr === 'object' && addr ? addr.port : port;
  }

  // Deploys: stop taking players, save every table and hang up. Clients reconnect to the
  // new process, which rebuilds each table from the store the moment someone asks for it.
  async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    for (const t of this.timers) clearInterval(t);
    const codes = new Set([...this.rooms.keys(), ...this.lobbies.keys(), ...this.tournaments.keys()]);
    await Promise.all([...codes].map(async code => {
      await this.rooms.get(code)?.suspend();
      await this.lobbies.get(code)?.suspend();
      await this.tournaments.get(code)?.suspend();
      await this.opts.store.release(`owner:${code}`, this.instance);
    }));
    this.rooms.clear();
    this.lobbies.clear();
    this.tournaments.clear();
    await this.flushOutbox();
    for (const s of this.sockets) s.close(1012, 'The server is restarting');
    await new Promise<void>(resolve => { this.wss.close(() => resolve()); });
    await new Promise<void>(resolve => { this.http.close(() => resolve()); this.http.closeAllConnections?.(); });
  }

  // Tests: stop as a crash would, with no saving and no goodbye.
  async kill(): Promise<void> {
    this.draining = true;
    for (const t of this.timers) clearInterval(t);
    for (const room of this.rooms.values()) { await room.flushed(); room.abandon(); }
    for (const lobby of this.lobbies.values()) { await lobby.flushed(); lobby.abandon(); }
    for (const tour of this.tournaments.values()) { await tour.flushed(); tour.abandon(); }
    this.rooms.clear();
    this.lobbies.clear();
    this.tournaments.clear();
    for (const s of this.sockets) s.ws.terminate();
    await new Promise<void>(resolve => { this.wss.close(() => resolve()); });
    await new Promise<void>(resolve => { this.http.close(() => resolve()); this.http.closeAllConnections?.(); });
  }

  // ---- HTTP ----

  private originAllowed(origin: string | undefined): boolean {
    const { origins } = this.opts;
    return origins.includes('*') || (!!origin && origins.includes(origin));
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && (path === '/healthz' || path === '/')) {
      const outbox = await this.opts.store.smembers('outbox').then(k => k.length, () => -1);
      res.writeHead(this.draining ? 503 : 200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: !this.draining, protocol: PROTOCOL_VERSION, rooms: this.rooms.size, sockets: this.sockets.size, outbox, ...this.stats }));
      return;
    }
    if (path === '/rooms') { await this.handleCreate(req, res); return; }
    const tour = /^\/tournaments\/([A-Za-z0-9]{1,20})$/.exec(path);
    if (req.method === 'GET' && tour) {
      // Public standings. Cached for ten seconds at the edge, so no page ever polls the database.
      const t = this.tournaments.get(tour[1].toUpperCase());
      res.writeHead(t ? 200 : 404, { 'content-type': 'application/json', 'cache-control': 'public, max-age=10', 'access-control-allow-origin': '*' });
      res.end(JSON.stringify(t ? { code: t.code, name: t.spec.name, state: t.state, round: t.round, rounds: t.small ? 1 : t.format.rounds,
        standings: t.standings().map(r => ({ place: r.place, name: r.name, points: r.points, raw: r.raw })) } : { error: 'not_found' }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":"not_found"}');
  }

  // POST /rooms  ->  { code }, plus { token, name } for a visitor who was given a guest pass.
  // The body is JSON: { rules?, name?, token? } (or just the rules). The session token may come in the Authorization
  // header or in the body; a body sent as text/plain with no header needs no CORS preflight, which saves a round trip.
  // No token at all: the visitor gets a guest pass.
  private async handleCreate(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = req.headers.origin;
    const cors: Record<string, string> = this.originAllowed(origin)
      ? { 'access-control-allow-origin': this.opts.origins.includes('*') ? '*' : origin!, 'access-control-allow-headers': 'authorization, content-type',
          'access-control-allow-methods': 'POST, OPTIONS', 'access-control-max-age': '600', vary: 'origin' }
      : {};
    const reply = (code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors }); res.end(JSON.stringify(body)); };
    if (req.method === 'OPTIONS') { res.writeHead(cors['access-control-allow-origin'] ? 204 : 403, cors); res.end(); return; }
    if (req.method !== 'POST') return reply(405, { error: 'method', message: 'Use POST' });
    if (!this.originAllowed(origin)) return reply(403, { error: 'origin', message: 'Not allowed from this site' });
    if (this.draining) return reply(503, { error: 'restarting', message: 'The server is restarting. Try again in a moment.' });
    let raw = '';
    try {
      for await (const chunk of req) { raw += chunk; if (raw.length > this.opts.maxMessageBytes) return reply(413, { error: 'too_big', message: 'Too much data' }); }
    } catch { return reply(400, { error: 'bad_request', message: 'Could not read the request' }); }
    let body: unknown = {};
    if (raw) { try { body = JSON.parse(raw); } catch { return reply(400, { error: 'bad_request', message: 'Not JSON' }); } }
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const rules = b.rules && typeof b.rules === 'object' ? b.rules : b;
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? (typeof b.token === 'string' ? b.token : '');
    let user = token ? await this.identify(token, b.name) : null;
    let pass = '';
    if (!user) {
      // A bad or expired token is not quietly swapped for a guest: the page should sign in again.
      if (token || !this.opts.guests) return reply(401, { error: 'bad_token', message: 'Please sign in again' });
      try { ({ user, token: pass } = await this.newGuest(b.name)); }
      catch (err) { this.log('error', 'guest pass failed', { error: String(err) }); return reply(503, { error: 'busy', message: 'Could not make a room. Try again.' }); }
    }
    // Per account: five rooms a minute, three open at once. Per address (which is all that holds a guest back): ten a minute.
    const now = Date.now();
    const recent = (this.created.get(user.id) ?? []).filter(t => now - t < 60000);
    const from = `@${this.addressOf(req)}`;
    const nearby = (this.created.get(from) ?? []).filter(t => now - t < 60000);
    const open = [...this.lobbies.values()].filter(l => l.hostId === user.id).length;
    if (recent.length >= 5 || open >= 3 || nearby.length >= 10) return reply(429, { error: 'too_many', message: open >= 3 ? 'You already have three rooms open' : 'Too many rooms. Try again in a minute.' });
    if (this.lobbies.size >= this.opts.maxLobbies) return reply(503, { error: 'full', message: 'The server is full. Try again later.' });
    let code = '';
    for (let i = 0; i < 20 && !code; i++) {
      const c = newRoomCode();
      if (!this.lobbies.has(c) && !this.rooms.has(c) && !await this.opts.store.get(`lobby:${c}`) && !await this.opts.store.get(`room:${c}`)
        && await this.opts.store.acquire(`owner:${c}`, this.instance, this.opts.leaseMs)) code = c;
    }
    if (!code) return reply(503, { error: 'busy', message: 'Could not make a room. Try again.' });
    recent.push(now);
    nearby.push(now);
    this.created.set(user.id, recent);
    this.created.set(from, nearby);
    if (this.created.size > 10000) this.created.clear();
    this.lobbies.set(code, Lobby.create(code, user, cleanRules(rules), this.lobbyHost()));
    this.log('info', 'lobby created', { room: code, host: user.id });
    reply(201, pass ? { code, token: pass, name: user.name } : { code });
  }

  private lobbyHost(): LobbyHost {
    return {
      store: this.opts.store,
      now: Date.now,
      log: (level, msg, data) => this.log(level, msg, data),
      seatLeftMs: this.opts.roomLeaveMs,
      startTable: async lobby => {
        const r = lobby.rules;
        const hostSeat = lobby.seats.find(s => s.kind === 'human' && s.user.id === lobby.hostId);
        const room = await this.createRoom({
          id: lobby.code, kind: 'room', startAfterMs: 0, leaveMs: this.opts.roomLeaveMs, botSkill: r.botLevel, rules: { ...r },
          host: hostSeat && hostSeat.kind === 'human' ? hostSeat.user : null,
          seats: lobby.seats.map(s => s.kind === 'human' ? { user: s.user } : { user: null, skill: r.botLevel }),
          config: { minFaan: r.minFaan, maxHands: r.hands, turnMs: TURN_MS[r.speed], ...(r.variant ? { variant: r.variant } : {}) },
        });
        for (const s of this.sockets) {
          if (s.lobby !== lobby || !s.user) continue;
          const seat = lobby.seatOf(s.user.id);
          if (seat < 0) continue;
          s.room = room;
          s.seat = seat;
          room.attach(seat, s, s.user.name);
        }
        room.start();
      },
      closeTable: async lobby => { await this.closeLobbyTable(lobby.code); },
      setHold: (lobby, hold) => this.rooms.get(lobby.code)?.setHold(hold),
      takeSeat: (lobby, seat, user) => {
        const room = this.rooms.get(lobby.code);
        if (!room || !room.takeSeat(seat, user)) return false;
        for (const s of this.sockets) {
          if (s.lobby !== lobby || s.user?.id !== user.id || s.room) continue;
          s.room = room;
          s.seat = seat;
          room.attach(seat, s, user.name);
        }
        return true;
      },
      dropSeat: (lobby, seat) => {
        const room = this.rooms.get(lobby.code);
        if (!room) return;
        room.releaseSeat(seat);
        for (const s of this.sockets) if (s.room === room && s.seat === seat) { s.room = null; s.seat = -1; }
      },
      renameSeat: (lobby, seat, name) => this.rooms.get(lobby.code)?.rename(seat, name),
    };
  }

  // ---- Tournaments ----

  private tourOf(roomId: string): Tournament | undefined {
    const cut = roomId.indexOf('-R');
    return cut > 0 ? this.tournaments.get(roomId.slice(0, cut)) : undefined;
  }

  private tournamentHost(): TournamentHost {
    const { backend } = this.opts;
    return {
      store: this.opts.store,
      now: Date.now,
      log: (level, msg, data) => this.log(level, msg, data),
      openTable: async (t, slot, seats, hands, bots) => {
        // Every bot seat in a tournament gets a player username, never "East Bot".
        const names = fillerNames(slot.code, seats.map((u, i) => u ? u.name : bots?.names[i] ?? null));
        // Rated tables show each player's rating; a filler bot shows the rating of the house name it was given.
        const rating = (i: number) => bots?.ratings ? bots.ratings[i] ?? (seats[i] ? null : houseRatingLabel(names[i])) : null;
        const room = await this.createRoom({
          id: slot.code, kind: 'tournament', startAfterMs: this.opts.tournamentStartMs, botSkill: bots?.skill ?? MASTER,
          // Each player's time to discard follows their rating (see turnMsForRating).
          seats: seats.map((user, i) => ({ ...(user ? { user, turnMs: bots?.turnMs?.[i] ?? turnMsForRating(ratingFromLabel(bots?.ratings?.[i])) } : { user: null, skill: bots?.skill ?? MASTER, name: names[i] }), ...(rating(i) ? { rating: rating(i)! } : {}) })),
          // American events are scored in tournament points (value, +10 self-picked, +20 no jokers, the thrower loses 10/20/25).
          config: { maxHands: hands, minFaan: t.format.minFaan, ...(t.format.variant ? { variant: t.format.variant, scoring: 'tournament' } : {}) },
          tournament: { id: t.spec.id, round: t.round, tableNo: slot.no },
        });
        for (const s of this.sockets) {
          if (s.tour !== t || !s.user) continue;
          const seat = slot.players.indexOf(s.user.id);
          if (seat < 0) continue;
          s.room = room;
          s.seat = seat;
          room.attach(seat, s, s.user.name);
        }
      },
      closeTable: code => this.closeLobbyTable(code),
      capTable: code => this.rooms.get(code)?.table.endAfterHand(),
      tableResult: async code => {
        const room = await this.findRoom(code);
        if (room === 'busy') return undefined;
        if (!room) return null;
        return room.table.over ? room.table.standings() : undefined;
      },
      setStatus: (id, status) => backend.setTournamentStatus(id, status),
      saveResults: (id, results) => backend.saveTournamentResults(id, results),
      entrants: id => backend.arenaEntrants(id),
      seatingHistory: () => backend.seatingHistory(Date.now() - 90 * 86400000),
      saveFlags: flags => backend.saveFlags(flags),
      ratings: (ids, variant) => backend.ratingsFor(ids, variant),
      saveRatings: (key, variant, rows) => backend.saveRatings(key, variant, rows),
      saveHouseResults: rows => backend.saveHouseResults(rows),
      settle: async (id, finishers) => {
        const money = await backend.tournamentMoney(id);
        const plan = money && planSettlement(id, money, finishers, new Date().toISOString());
        if (!plan) return new Map();
        // The plan is the same every time it is worked out, so a failed write can simply be tried again.
        for (let attempt = 0; ; attempt++) {
          try { await backend.saveSettlement(plan); break; }
          catch (err) { if (attempt >= 3) throw err; await new Promise(r => setTimeout(r, this.opts.settleRetryMs)); }
        }
        this.log('info', 'tournament settled', { tournament: id, pool: plan.pool.prizePoolCents, houseCut: plan.pool.houseCutCents, overlay: plan.pool.overlayCents, prizes: plan.awards.length });
        return new Map(plan.awards.map(a => [a.userId, a.amountCents]));
      },
    };
  }

  // Start an event now. The scheduler calls this when a tournament's start time comes.
  async startTournament(spec: TournamentSpec, entrants: Entrant[]): Promise<Tournament> {
    const code = tournamentCode(spec.id);
    const live = this.tournaments.get(code);
    if (live) return live;
    if (await this.opts.store.get(`tour:${code}`) || !await this.opts.store.acquire(`owner:${code}`, this.instance, this.opts.leaseMs)) throw new Error('That tournament is already running');
    const pending = Tournament.start(spec, entrants, {
      ...this.tournamentHost(),
      // Tables open while start() is still running: make the tournament findable from its first table on.
      openTable: async (t, slot, seats, hands, bots) => { this.tournaments.set(code, t); await this.tournamentHost().openTable(t, slot, seats, hands, bots); },
    });
    const t = await pending;
    this.tournaments.set(code, t);
    return t;
  }

  private async checkTournaments(): Promise<void> {
    if (this.draining) return;
    try {
      for (const spec of await this.opts.backend.dueTournaments(Date.now())) {
        const code = tournamentCode(spec.id);
        if (this.tournaments.has(code) || await this.opts.store.get(`tour:${code}`)) continue;
        await this.startTournament(spec, spec.format.kind === 'arena' ? await this.opts.backend.arenaEntrants(spec.id) : await this.opts.backend.tournamentEntrants(spec.id));
      }
    } catch (err) { this.log('error', 'tournament check failed', { error: String(err) }); }
  }

  // Put a lobby's table away while its players stay connected to the lobby.
  private async closeLobbyTable(code: string): Promise<void> {
    const room = this.rooms.get(code);
    if (!room) return;
    this.rooms.delete(code);
    for (const s of this.sockets) if (s.room === room) { s.room = null; s.seat = -1; }
    if (room.overAt === null) this.opts.backend.finishGame(room.gameId, 'abandoned').catch(err => this.log('error', 'finishGame failed', { room: code, error: String(err) }));
    await room.destroy('', false);
  }

  // ---- Quick match ----
  // "Play online": one queue per game (Hong Kong and American), each with its own rating. A player waits
  // in one of them at a time. See quick.ts for who is seated with whom.

  private quick = new Map<string, Queued>();
  private quickCounts = new WeakMap<Socket, string>();
  private matching = false;

  private async joinQuick(s: Socket, user: User, variant: 'hk' | 'american' = 'hk'): Promise<void> {
    if (this.draining) { this.reject(s, 1013, 'moving', 'The server is restarting. Reconnecting…'); return; }
    const rated = !!accountId(user);
    let r = { rating: 1000, rd: 350, lastAt: null as number | null, show: true };
    if (rated) {
      try { const [row] = await this.opts.backend.ratingsFor([user.id], variant); if (row) r = { rating: row.rating, rd: row.rd, lastAt: row.lastAt, show: row.show }; }
      catch (err) { this.log('error', 'ratings not read', { error: String(err) }); }
    }
    if (s.ws.readyState !== 1) return;
    // The same player from a second window: the newer one waits, the older is told why it stopped.
    const before = this.quick.get(user.id);
    if (before && before.ref !== s) { before.ref.queued = false; this.reject(before.ref, 4001, 'replaced', 'You joined from another window'); }
    s.queued = true;
    this.quick.set(user.id, { id: user.id, rating: r.rating, rd: r.rd, lastAt: r.lastAt, show: r.show, rated, since: Date.now(), fill: fillPlan(Math.random, this.opts.quickFillMs), house: houseFor(r.rating, 3, Math.random), ref: s, variant });
    this.tellQueue(true);
    void this.matchQuick();
  }

  // Everyone waiting hears how many are in the queue, how full their table looks and who has sat down so far
  // (only when it changes). House players show exactly as a real player would: a username and a rating.
  private tellQueue(force = false, now = Date.now()): void {
    const everyone = [...this.quick.values()];
    for (const w of everyone) {
      const queue = everyone.filter(x => x.variant === w.variant);
      const waiting = queue.length;
      const count = seatsShown(w, queue, now);
      const shown = shownPlayers(w, queue, now);
      const players = [
        ...shown.real.map(b => ({ name: b.ref.user?.name ?? 'Player', ...(b.rated && b.show ? { rating: ratingLabel({ rating: b.rating, rd: b.rd }) } : {}) })),
        ...shown.house.map(h => ({ name: h.name, rating: houseRatingLabel(h.name) ?? undefined })),
      ];
      const key = `${waiting}|${count}|${players.map(p => p.name).join(',')}`;
      if (!force && this.quickCounts.get(w.ref) === key) continue;
      this.quickCounts.set(w.ref, key);
      w.ref.send({ t: 'quick', waiting, count, since: w.since, players });
    }
  }

  async matchQuick(now = Date.now()): Promise<void> {
    if (this.matching || this.draining || !this.quick.size) return;
    this.matching = true;
    try {
      const all = [...this.quick.values()];
      const plans = (['hk', 'american'] as const).flatMap(v => planTables<Socket, Queued>(all.filter(w => w.variant === v), now, this.opts.quickFillMs));
      for (const group of plans) {
        for (const w of group) this.quick.delete(w.id);
        await this.seatQuick(group).catch(err => {
          this.log('error', 'quick match table not made', { error: String(err) });
          for (const w of group) if (w.ref.ws.readyState === 1) { w.ref.queued = false; this.reject(w.ref, 1013, 'moving', 'Could not make the table. Reconnecting…'); }
        });
      }
      this.tellQueue(false, now);
    } finally { this.matching = false; }
  }

  private async seatQuick(group: Queued[]): Promise<void> {
    const avg = group.reduce((t, w) => t + w.rating, 0) / group.length;
    // The house players the longest-waiting player already saw join come first, so the names never change.
    const realNames = new Set(group.map(w => w.ref.user?.name));
    const planned = (group[0].house ?? []).filter(h => !realNames.has(h.name)).slice(0, 4 - group.length);
    const house = [...planned, ...houseFor(avg, 4 - group.length - planned.length, Math.random, new Set(planned.map(h => h.name)))];
    // Seats in a random order, so nobody can tell who waited longest.
    const seats: ({ w: typeof group[number] } | { h: typeof house[number] })[] = [...group.map(w => ({ w })), ...house.map(h => ({ h }))];
    for (let i = seats.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [seats[i], seats[j]] = [seats[j], seats[i]]; }
    let code = '';
    for (let i = 0; i < 20 && !code; i++) {
      const c = `Q${newRoomCode()}`;
      if (!this.rooms.has(c) && !await this.opts.store.get(`room:${c}`) && await this.opts.store.acquire(`owner:${c}`, this.instance, this.opts.leaseMs)) code = c;
    }
    if (!code) throw new Error('no free code');
    // Who sat where and what they were rated going in, so the result can be rated even after a restart.
    const field = seats.map(x => 'w' in x
      ? { userId: x.w.rated ? x.w.id : null, rating: x.w.rating, rd: x.w.rd, lastAt: x.w.lastAt }
      : { userId: null, rating: x.h.rating, rd: 60, lastAt: null });
    const variant = group[0].variant;
    await this.opts.store.set(`quick:${code}`, JSON.stringify({ variant, field }));
    const room = await this.createRoom({
      id: code, kind: 'quick', startAfterMs: 0, botSkill: 1,
      seats: seats.map(x => 'w' in x
        ? { user: x.w.ref.user!, turnMs: turnMsForRating(x.w.rating), ...(x.w.rated && x.w.show ? { rating: ratingLabel({ rating: x.w.rating, rd: x.w.rd }) } : {}) }
        : { user: null, skill: x.h.skill, name: x.h.name, rating: houseRatingLabel(x.h.name) ?? undefined }),
      config: { maxHands: QUICK_HANDS, ...(variant === 'american' ? { variant } : {}) },
    });
    seats.forEach((x, seat) => {
      if (!('w' in x)) return;
      const s = x.w.ref;
      s.queued = false;
      if (s.ws.readyState !== 1) return;
      s.send({ t: 'quick', room: code, count: 4 });
      s.room = room;
      s.seat = seat;
      room.attach(seat, s, s.user!.name);
    });
    room.start();
    this.log('info', 'quick match seated', { room: code, variant, players: group.length, house: house.length, avg: Math.round(avg) });
  }

  // A finished quick match: each rated player against the other three. House players count at their own
  // rating and never change. Keyed by table, so a retry after a restart saves nothing twice.
  private async rateQuick(room: TableRoom, standings: Standing[]): Promise<void> {
    try {
      const raw = await this.opts.store.get(`quick:${room.id}`);
      if (!raw) return;
      const meta = JSON.parse(raw) as { variant: 'hk' | 'american'; field: { userId: string | null; rating: number; rd: number; lastAt: number | null }[] };
      const points = [0, 1, 2, 3].map(seat => standings.find(r => r.seat === seat)?.points ?? 0);
      const next = rateMatch(meta.field, points, Date.now());
      const rows: RatingChange[] = [];
      meta.field.forEach((p, seat) => { if (p.userId) rows.push({ userId: p.userId, before: p.rating, rating: next[seat].rating, rd: next[seat].rd }); });
      if (rows.length) await this.opts.backend.saveRatings(`quick:${room.id}:${room.gameId}`, meta.variant, rows);
      await this.opts.store.del(`quick:${room.id}`);
    } catch (err) { this.log('error', 'quick match not rated', { room: room.id, error: String(err) }); }
  }

  // ---- Rooms ----

  private hooks(): RoomHooks {
    return {
      store: this.opts.store,
      now: Date.now,
      log: (level, msg, data) => this.log(level, msg, data),
      onHandEnd: (room, summary) => {
        void this.enqueueHand(handRecord(room.gameId, summary));
        if (room.kind !== 'room') { const t = this.tallies.get(room.id) ?? newTally(); tallyHand(t, summary.result); this.tallies.set(room.id, t); }
        this.tourOf(room.id)?.handEnded(room.id, summary);
        this.onHandEnd?.(room, summary);
      },
      onResponse: (room, seat, ms) => this.tourOf(room.id)?.responded(room.id, seat, ms),
      onOver: (room, standings) => {
        this.opts.backend.finishGame(room.gameId, 'finished').catch(err => this.log('error', 'finishGame failed', { room: room.id, error: String(err) }));
        this.lobbies.get(room.id)?.finished(standings);
        this.tourOf(room.id)?.tableOver(room.id, standings).catch(err => this.log('error', 'tournament table result failed', { room: room.id, error: String(err) }));
        if (room.kind === 'quick') void this.rateQuick(room, standings);
        if (room.kind !== 'room') this.recordHouse(room, standings);
        this.onRoomOver?.(room, standings);
      },
    };
  }

  // House players' figures: each table's hands are counted as they end, and a house player's match is
  // saved when the table is over. A table rebuilt after a restart counts only the hands since.
  private tallies = new Map<string, SeatTally>();
  private recordHouse(room: TableRoom, standings: Standing[]): void {
    const tally = this.tallies.get(room.id) ?? newTally();
    this.tallies.delete(room.id);
    const names = room.table.seats.map(s => s.name);
    const points = [0, 1, 2, 3].map(seat => standings.find(r => r.seat === seat)?.points ?? 0);
    const rows = houseResults(names, points, tally, room.kind === 'quick' ? 'quick' : 'tournament', `${room.kind}:${room.id}:${room.gameId}`);
    if (rows.length) this.opts.backend.saveHouseResults(rows).catch(err => this.log('warn', 'house results not saved', { room: room.id, error: String(err) }));
  }

  // The first time house players have profiles, give them the weeks before as real headless matches.
  private async ensureHouseHistory(): Promise<void> {
    try {
      if (await this.opts.backend.houseResultsCount() > 0 || !await this.opts.store.acquire('house:history', this.instance, 10 * 60000)) return;
      const rows = await backHistory(this.opts.houseHistoryNights, Date.now(), undefined, () => new Promise(r => setImmediate(r)));
      for (let i = 0; i < rows.length; i += 400) await this.opts.backend.saveHouseResults(rows.slice(i, i + 400));
      this.log('info', 'house history written', { rows: rows.length });
    } catch (err) { this.log('warn', 'house history not written', { error: String(err) }); }
  }

  async createRoom(spec: NewRoom): Promise<TableRoom> {
    if (this.draining) throw new Error('The server is restarting');
    if (spec.seats.length !== 4) throw new Error('A table has four seats');
    if (this.rooms.has(spec.id) || await this.opts.store.get(`room:${spec.id}`)) throw new Error('That room code is taken');
    // House players have no account: the game keeps the names they played under, for everyone's game history.
    const house = spec.seats.map(s => !s.user && s.name && houseRating(s.name) !== undefined ? s.name : null);
    const game: GameSpec = {
      // Only friend rooms keep their code on the game: tournament and quick match codes are not six characters.
      kind: spec.kind, roomCode: spec.kind === 'tournament' || spec.kind === 'quick' ? null : spec.id, rules: { ...spec.rules, ...(house.some(Boolean) ? { house } : {}) }, hostId: accountId(spec.host),
      // A guest on a pass has no account to record the game against: the seat is stored as a person with no profile.
      seats: spec.seats.map(s => ({ userId: accountId(s.user), botLevel: s.user ? null : botLevelForDb(s.skill ?? MEDIUM) })),
      tournamentId: spec.tournament?.id ?? null, round: spec.tournament?.round ?? null, tableNo: spec.tournament?.tableNo ?? null,
    };
    const gameId = await this.opts.backend.createGame(game);
    await this.opts.store.acquire(`owner:${spec.id}`, this.instance, this.opts.leaseMs);
    const room = TableRoom.create({ id: spec.id, gameId, kind: spec.kind, seats: spec.seats, config: { ...(spec.kind === 'quick' || spec.kind === 'tournament' ? RATED_TABLE_CONFIG : {}), ...this.opts.tableConfig, ...spec.config }, startAfterMs: spec.startAfterMs,
      leaveMs: spec.leaveMs, botSkill: spec.botSkill }, this.hooks());
    this.giveTalk(room);
    this.rooms.set(room.id, room);
    this.log('info', 'room created', { room: room.id, game: gameId, kind: spec.kind });
    return room;
  }

  // Quick match and tournament tables: house players there chat like the people they sit with (table-talk.ts).
  private giveTalk(room: TableRoom): void {
    if (room.kind !== 'quick' && room.kind !== 'tournament') return;
    room.talk = new TableTalk({
      house: seat => { const s = room.table.seats[seat]; return s && s.kind === 'bot' && houseRating(s.name) !== undefined ? s.name : null; },
      say: (seat, q) => room.say(seat, q, Date.now()),
      random: this.opts.talkRandom ?? Math.random,
      now: Date.now,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: h => clearTimeout(h as ReturnType<typeof setTimeout>),
    });
  }

  // Make sure whatever is saved under this code (a lobby, a table, or both) is in memory here.
  // 'busy' means another live process still runs it: the client should try again shortly.
  private ensure(code: string): Promise<'ok' | 'busy' | 'none'> {
    if (this.rooms.has(code) || this.lobbies.has(code) || this.tournaments.has(code)) return Promise.resolve('ok');
    if (this.draining) return Promise.resolve('busy');
    let pending = this.loading.get(code);
    if (!pending) {
      pending = this.adopt(code).finally(() => this.loading.delete(code));
      this.loading.set(code, pending);
    }
    return pending;
  }

  private async adopt(code: string): Promise<'ok' | 'busy' | 'none'> {
    const { store, leaseMs, resumeDelayMs } = this.opts;
    if (!await store.get(`room:${code}`) && !await store.get(`lobby:${code}`) && !await store.get(`tour:${code}`)) return 'none';
    if (!await store.acquire(`owner:${code}`, this.instance, leaseMs)) return 'busy';
    const lobby = await Lobby.load(code, this.lobbyHost());
    const room = await TableRoom.load(code, this.hooks());
    const tour = await Tournament.load(code, this.tournamentHost());
    if (tour) {
      this.tournaments.set(code, tour);
      this.log('info', 'tournament rebuilt', { tournament: tour.spec.id, state: tour.state, round: tour.round });
      setTimeout(() => { tour.resume().catch(err => this.log('error', 'tournament resume failed', { tournament: tour.spec.id, error: String(err) })); }, resumeDelayMs);
      return 'ok';
    }
    if (!lobby && !room) { await store.release(`owner:${code}`, this.instance); return 'none'; }
    if (lobby) this.lobbies.set(code, lobby);
    if (room) {
      this.giveTalk(room);
      this.rooms.set(code, room);
      this.log('info', 'room rebuilt', { room: code, hand: room.table.game.handCount, phase: room.table.game.phase });
      // Give the players a moment to come back before their clocks run again.
      setTimeout(() => room.resume(), resumeDelayMs);
    } else lobby?.tableGone();
    return 'ok';
  }

  async findRoom(id: string): Promise<TableRoom | 'busy' | null> {
    return await this.ensure(id) === 'busy' ? 'busy' : this.rooms.get(id) ?? null;
  }

  async findTournament(id: string): Promise<Tournament | 'busy' | null> {
    return await this.ensure(id) === 'busy' ? 'busy' : this.tournaments.get(id) ?? null;
  }

  async findLobby(id: string): Promise<Lobby | 'busy' | null> {
    return await this.ensure(id) === 'busy' ? 'busy' : this.lobbies.get(id) ?? null;
  }

  private async renewLeases(): Promise<void> {
    // All at once: with hundreds of tables, one after another would take longer than the gap between renewals
    // whenever Redis is more than a few milliseconds away.
    await Promise.all([...new Set([...this.rooms.keys(), ...this.lobbies.keys(), ...this.tournaments.keys()])].map(async code => {
      try {
        if (!await this.opts.store.acquire(`owner:${code}`, this.instance, this.opts.leaseMs)) {
          this.log('warn', 'room taken over by another process', { room: code });
          this.rooms.get(code)?.abandon();
          this.lobbies.get(code)?.abandon();
          this.tournaments.get(code)?.abandon();
          this.rooms.delete(code);
          this.lobbies.delete(code);
          this.tournaments.delete(code);
        }
      } catch (err) { this.log('error', 'lease renewal failed', { room: code, error: String(err) }); }
    }));
  }

  // Close finished and idle tables, and adopt saved tables that no process is running
  // (after a crash), so their clocks and bots carry on even if nobody has reconnected yet.
  private async sweep(): Promise<void> {
    if (this.draining) return;
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      const finished = room.overAt !== null && now - room.overAt > this.opts.finishedKeepMs;
      const idle = now - room.lastActive > this.opts.idleCloseMs;
      if (!finished && !idle) continue;
      if (this.tourOf(room.id)) continue;                        // the tournament puts its own tables away
      const lobby = this.lobbies.get(room.id);
      if (lobby) {
        // The room itself lives on: only the table is put away.
        await this.closeLobbyTable(room.id);
        lobby.tableGone();
      } else {
        this.rooms.delete(room.id);
        if (!finished) this.opts.backend.finishGame(room.gameId, 'abandoned').catch(err => this.log('error', 'finishGame failed', { room: room.id, error: String(err) }));
        await room.destroy(finished ? 'This table has finished' : 'This table was closed after 30 minutes without a move');
        if (room.kind === 'quick') await this.opts.store.del(`quick:${room.id}`).catch(() => {});
        await this.opts.store.release(`owner:${room.id}`, this.instance);
      }
      this.log('info', 'room closed', { room: room.id, reason: finished ? 'finished' : 'idle' });
    }
    for (const lobby of [...this.lobbies.values()]) {
      // A room nobody ever opened (a link made and never used) goes quickly; any other after the idle time.
      const unused = !lobby.joined && lobby.members.size === 0 && now - lobby.lastActive > this.opts.unusedRoomMs;
      if (this.rooms.has(lobby.code) || (!unused && now - lobby.lastActive <= this.opts.idleCloseMs)) continue;
      this.lobbies.delete(lobby.code);
      for (const s of this.sockets) if (s.lobby === lobby) s.lobby = null;
      await lobby.destroy('This room was closed after 30 minutes without activity');
      await this.opts.store.release(`owner:${lobby.code}`, this.instance);
      this.log('info', 'lobby closed', { room: lobby.code });
    }
    for (const tour of [...this.tournaments.values()]) {
      if (tour.doneAt === null || now - tour.doneAt <= this.opts.finishedKeepMs * 3) continue;
      this.tournaments.delete(tour.code);
      for (const s of this.sockets) if (s.tour === tour) s.tour = null;
      await tour.destroy();
      await this.opts.store.release(`owner:${tour.code}`, this.instance);
    }
    try {
      const saved = new Set([...await this.opts.store.smembers('tours'), ...await this.opts.store.smembers('rooms'), ...await this.opts.store.smembers('lobbies')]);
      for (const code of saved) if (!this.draining) await this.ensure(code);
    } catch (err) { this.log('error', 'sweep failed', { error: String(err) }); }
  }

  // ---- Finished hands ----

  // A finished hand waits in the store until the database confirms it, so an outage loses nothing.
  private async enqueueHand(hand: HandRecord): Promise<void> {
    const key = `outbox:${hand.p_game_id}:${hand.p_hand_no}`;
    const saved = (async () => {
      await this.opts.store.set(key, JSON.stringify(hand));
      await this.opts.store.sadd('outbox', key);
    })();
    this.saving.add(saved);
    try {
      await saved;
    } catch (err) {
      this.saving.delete(saved);
      // The store is down too: try the database directly rather than drop the hand.
      this.log('error', 'outbox save failed', { key, error: String(err) });
      try { await this.opts.backend.recordHand(hand); this.stats.handsRecorded++; } catch (e) { this.stats.writeFailures++; this.log('error', 'hand lost', { key, hand, error: String(e) }); }
      return;
    }
    this.saving.delete(saved);
    await this.flushOutbox();
  }

  // Send everything waiting in the outbox. Passes run one after another, and each starts only
  // once the hands that have just ended are safely in the outbox, so a caller that waits for
  // this (a deploy draining, a test) knows every hand finished so far has been tried.
  flushOutbox(): Promise<void> {
    this.flushing = this.flushing.then(async () => {
      await Promise.allSettled([...this.saving]);
      await this.flushOnce();
    });
    return this.flushing;
  }

  private async flushOnce(): Promise<void> {
    const { store, backend } = this.opts;
    let keys: string[];
    try { keys = await store.smembers('outbox'); } catch (err) { this.log('error', 'outbox read failed', { error: String(err) }); return; }
    // Keys are outbox:<game>:<hand number>. Each game's hands go in the order they were played; different games do
    // not wait for each other, so a busy night (or the catch-up after an outage) is not one long queue.
    const games = new Map<string, { key: string; hand: number }[]>();
    for (const key of keys) {
      const cut = key.lastIndexOf(':');
      const game = key.slice(0, cut);
      games.set(game, [...(games.get(game) ?? []), { key, hand: Number(key.slice(cut + 1)) }]);
    }
    const waiting = [...games.keys()].sort().map(g => games.get(g)!.sort((a, b) => a.hand - b.hand));
    let failed = false;
    await Promise.all(Array.from({ length: Math.min(8, waiting.length) }, async () => {
      for (let hands = waiting.shift(); hands && !failed; hands = waiting.shift()) {
        for (const { key } of hands) {
          try {
            const raw = await store.get(key);
            if (raw) { await backend.recordHand(JSON.parse(raw)); this.stats.handsRecorded++; }
            await store.del(key);
            await store.srem('outbox', key);
          } catch (err) {
            // Stop here: this game keeps its order, and the next tick tries everything again.
            if (!failed) { this.stats.writeFailures++; this.log('warn', 'hand not recorded yet, will retry', { key, error: String(err) }); }
            failed = true;
            break;
          }
        }
      }
    }));
  }

  // ---- Connections ----

  private accept(ws: WebSocket, address = ''): void {
    const { maxMessagesPerSecond } = this.opts;
    const raw = (ws as unknown as { _socket?: { cork(): void; uncork(): void } | null })._socket;
    let corked = false;
    const uncork = () => { corked = false; raw!.uncork(); };
    const s: Socket = {
      ws, user: null, room: null, lobby: null, tour: null, queued: false, seat: -1, address, alive: true, tokens: maxMessagesPerSecond, refilled: Date.now(),
      send: (msg: ServerMsg) => {
        if (ws.readyState !== 1) return;
        if (ws.bufferedAmount > 1 << 20) { ws.terminate(); return; }   // a reader this far behind is gone
        // One move often means several messages for the same player (the event, then their prompt; a whole deal at
        // the start of a hand). Hold the socket until this turn of the event loop is done so they leave in one write
        // and one packet, not one each. Nothing is delayed: the hold ends before the server does anything else.
        if (!corked && raw?.cork) { corked = true; raw.cork(); process.nextTick(uncork); }
        ws.send(JSON.stringify(msg));
      },
      close: (code: number, reason: string) => { try { ws.close(code, reason); } catch { ws.terminate(); } },
    };
    this.sockets.add(s);
    this.perAddress.set(address, (this.perAddress.get(address) ?? 0) + 1);
    const helloTimer = setTimeout(() => { if (!s.room && !s.lobby && !s.tour && !s.queued) this.reject(s, 4401, 'no_hello', 'No sign-in received'); }, this.opts.helloMs);
    let busy: Promise<void> = Promise.resolve();
    ws.on('pong', () => { s.alive = true; });
    ws.on('message', (data, isBinary) => {
      s.alive = true;
      const now = Date.now();
      if (now - s.refilled >= 1000) { s.tokens = maxMessagesPerSecond; s.refilled = now; }
      if (--s.tokens < 0) { this.reject(s, 4008, 'rate_limited', 'Too many messages'); return; }
      if (isBinary) { this.reject(s, 4400, 'bad_message', 'Text messages only'); return; }
      let msg: ClientMsg;
      try { msg = JSON.parse(String(data)); } catch { this.reject(s, 4400, 'bad_message', 'Not JSON'); return; }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') { this.reject(s, 4400, 'bad_message', 'Not a message'); return; }
      // One at a time per connection, so nothing overtakes the hello.
      busy = busy.then(() => this.handle(s, msg)).catch(err => this.log('error', 'message failed', { error: String(err) }));
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      this.sockets.delete(s);
      const left = (this.perAddress.get(address) ?? 1) - 1;
      if (left > 0) this.perAddress.set(address, left); else this.perAddress.delete(address);
      s.room?.detach(s.seat, s);
      s.lobby?.leave(s);
      s.tour?.leave(s);
      if (s.queued && s.user && this.quick.get(s.user.id)?.ref === s) this.quick.delete(s.user.id);
    });
    ws.on('error', () => ws.terminate());      // oversized frames arrive here; the close handler tidies up
  }

  // A phone that loses its signal, or a laptop whose lid closes, does not say goodbye: the connection looks open
  // for minutes while the seat's clock runs out turn after turn. Every browser answers a WebSocket ping by itself
  // (even in a background tab), so a connection that has not answered since the last check is gone. Dropping it
  // marks the seat disconnected, which lets the table play for it quickly, and frees the seat for the reconnect.
  // The ping also keeps a host's proxy from closing a quiet connection.
  private checkSockets(): void {
    for (const s of this.sockets) {
      if (!s.alive) { s.ws.terminate(); continue; }
      s.alive = false;
      try { s.ws.ping(); } catch { s.ws.terminate(); }
    }
  }

  private reject(s: Socket, code: number, error: string, message: string): void {
    this.stats.rejected++;
    s.send({ t: 'error', code: error, message });
    s.close(code, message);
  }

  private async handle(s: Socket, msg: ClientMsg): Promise<void> {
    if (msg.t === 'ping') { s.send({ t: 'pong' }); return; }
    if (s.queued) return;                  // waiting for a quick match table: nothing to act on yet
    if (msg.t === 'hello') {
      if (s.room || s.lobby || s.tour || s.user) { this.reject(s, 4400, 'bad_message', 'Already signed in'); return; }
      if (msg.v !== PROTOCOL_VERSION) { s.send({ t: 'reload', v: PROTOCOL_VERSION }); s.close(4426, 'Reload for the latest version'); return; }
      if (typeof msg.token !== 'string' || typeof msg.room !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(msg.room)) { this.reject(s, 4400, 'bad_message', 'Bad hello'); return; }
      const code = msg.room.toUpperCase();
      let user: User | null = null;
      if (msg.token === '' && this.opts.guests) {
        // A visitor with no session: a guest pass, good for rooms with friends, sent before anything else.
        try {
          const guest = await this.newGuest(msg.name);
          user = guest.user;
          s.send({ t: 'guest', token: guest.token, name: user.name });
        } catch (err) { this.log('error', 'guest pass failed', { error: String(err) }); }
      } else user = await this.identify(msg.token, msg.name);
      if (s.ws.readyState !== 1) return;
      if (!user) { this.reject(s, 4401, 'bad_token', 'Please sign in again'); return; }
      s.user = user;
      if (code === QUICK_ROOM || code === QUICK_ROOM_AMERICAN) {
        // Play online is rated and needs an account: a visitor on a guest pass (or an anonymous
        // session) is asked to sign up first. Rooms with friends still take guest passes.
        if (user.guest) { this.reject(s, 4403, 'account_needed', 'Sign up or log in to play online'); return; }
        await this.joinQuick(s, user, code === QUICK_ROOM_AMERICAN ? 'american' : 'hk');
        return;
      }
      const tour = /^EV[A-Z0-9]{1,12}$/.test(code) ? await this.findTournament(code) : null;
      if (s.ws.readyState !== 1) return;
      if (tour === 'busy') { this.reject(s, 1013, 'moving', 'The tournament is moving. Reconnecting…'); return; }
      if (tour && !tour.closed) {
        // A tournament: standings for everyone, and a seat at this round's table for those playing.
        s.tour = tour;
        tour.join(s, user);
        if (s.address && (this.opts.watchAddresses ?? !this.opts.origins.includes('*'))) tour.seen(user.id, s.address);
        const at = tour.placeOf(user.id);
        const table = at ? await this.findRoom(at.slot.code) : null;
        if (s.ws.readyState !== 1 || !at || !table || table === 'busy' || table.closed) return;
        s.room = table;
        s.seat = at.seat;
        table.attach(at.seat, s, user.name);
        return;
      }
      const lobby = await this.findLobby(code);
      if (s.ws.readyState !== 1) return;
      if (lobby === 'busy') { this.reject(s, 1013, 'moving', 'The table is moving. Reconnecting…'); return; }
      if (lobby && !lobby.closed) {
        // A room with friends: take a seat in the lobby, and at the table if a game is on.
        if (lobby.members.size >= 40) { this.reject(s, 4000, 'full', 'This room is full'); return; }
        s.lobby = lobby;
        const seat = lobby.join(s, user);
        const table = this.rooms.get(code);
        // (A newcomer who took a bot's seat mid-game is already attached.)
        if (table && !table.closed && seat >= 0 && !s.room) { s.room = table; s.seat = seat; table.attach(seat, s, user.name); }
        return;
      }
      const room = await this.findRoom(code);
      if (s.ws.readyState !== 1) return;
      if (room === 'busy') { this.reject(s, 1013, 'moving', 'The table is moving. Reconnecting…'); return; }
      if (!room || room.closed) { this.reject(s, 4404, 'no_room', 'That table does not exist'); return; }
      const seat = room.seatOf(user.id);
      if (seat < 0) { this.reject(s, 4403, 'not_seated', 'You do not have a seat at this table'); return; }
      s.room = room;
      s.seat = seat;
      room.attach(seat, s, user.name);
      return;
    }
    if (msg.t === 'lobby') {
      if (!s.lobby) {
        // Signed in at a plain table: there is no lobby to change, but that is no reason to hang up.
        if (s.room || s.tour) s.send({ t: 'error', code: 'lobby', message: 'This table has no lobby' });
        else this.reject(s, 4401, 'no_hello', 'Say hello first');
        return;
      }
      const error = await s.lobby.apply(s, msg as unknown as LobbyOp);
      if (error) s.send({ t: 'error', code: 'lobby', message: error });
      return;
    }
    if (msg.t === 'chat') {
      // Rooms with friends: typing, to everyone in the room. Any other table (a tournament's): the quick phrases only, to its four seats.
      let error: string | null = null;
      if (s.lobby) error = s.lobby.say(s, msg);
      else if (s.room && !s.room.closed && s.user) {
        const body = readChat(msg, false);
        if (typeof body === 'string') error = body;
        else if (!('q' in body)) error = 'Only the quick phrases can be used at a tournament table';
        else if (!this.tableChat.allow(s.user.id, Date.now())) error = 'Slow down a little';
        else s.room.say(s.seat, body.q, Date.now());
      } else error = 'There is no table to talk at yet';
      if (error) s.send({ t: 'error', code: 'chat', message: error });
      return;
    }
    const room = s.room;
    if (!room || room.closed) {
      // "Ready for the next hand" that crosses with the table being put away (the last hand of a round) needs no answer.
      if (s.lobby || s.tour) { if (msg.t !== 'next') s.send({ t: 'error', code: 'no_table', message: 'No game is running' }); }
      // The table is being saved for a restart or a move: this message crossed with the hang-up.
      else if (room || this.draining) this.reject(s, 1013, 'moving', 'The table is moving. Reconnecting…');
      else this.reject(s, 4401, 'no_hello', 'Say hello first');
      return;
    }
    if (msg.t === 'act') {
      const error = room.act(s.seat, msg.a);
      if (error) { this.stats.rejected++; s.send({ t: 'error', code: 'illegal', message: error }); }
    } else if (msg.t === 'next') room.next(s.seat);
    else if (msg.t === 'resync') room.resync(s.seat);
    else s.send({ t: 'error', code: 'bad_message', message: 'Unknown message' });
  }
}
