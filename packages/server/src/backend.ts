// Everything the game server asks of the outside world: who a session token
// belongs to, and where finished hands are kept for good. Supabase in
// production; an in-memory stand-in for tests and local play.
import { createHash, randomUUID } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { HandSummary } from '@daily-mahjong/engine';
import type { Entrant, TournamentResult, TournamentSpec } from './tournament.ts';
import type { SettlementPlan, TournamentMoney } from './settle.ts';
import type { LedgerRow } from '@daily-mahjong/payouts';
import type { Flag, PastSeating } from './integrity.ts';
import type { HouseResult } from './house.ts';

export type TournamentStatus = 'running' | 'final_table' | 'completed' | 'cancelled';

export interface User { id: string; name: string; guest: boolean }

export interface GameSpec {
  kind: 'solo' | 'room' | 'tournament' | 'quick';
  roomCode: string | null;
  rules: Record<string, unknown>;
  hostId: string | null;
  seats: { userId: string | null; botLevel: number | null }[];
  tournamentId?: string | null;
  round?: number | null;
  tableNo?: number | null;
}

// One finished hand, in the shape public.record_hand() takes.
export interface HandRecord {
  p_game_id: string;
  p_hand_no: number;
  p_seed: string;
  p_seed_hash: string;
  p_engine_version: string;
  p_dealer: number;
  p_round_wind: number;
  p_actions: unknown[];
  p_result: Record<string, unknown>;
  p_deltas: number[];
  p_started_at: string;
}

export interface Backend {
  verify(token: string): Promise<User | null>;
  createGame(spec: GameSpec): Promise<string>;                 // returns the game id
  recordHand(hand: HandRecord): Promise<void>;                 // must be safe to call twice for the same hand
  finishGame(gameId: string, status: 'finished' | 'abandoned'): Promise<void>;
  // Tournaments whose start time has come and that have not been started yet.
  dueTournaments(now: number): Promise<TournamentSpec[]>;
  // Closes check-in (paid entries that did not check in become no-shows) and returns who is playing.
  tournamentEntrants(id: string): Promise<Entrant[]>;
  // Arena events: everyone entered right now (no check-in step), asked again while joining is open.
  arenaEntrants(id: string): Promise<Entrant[]>;
  // Make sure the coming nights' Nightly 7 events exist. Returns how many were created.
  ensureNightly(days: number): Promise<number>;
  setTournamentStatus(id: string, status: TournamentStatus): Promise<void>;
  saveTournamentResults(id: string, results: TournamentResult[]): Promise<void>;
  // The event's money settings and ledger, read when it finishes. Null if the event is unknown.
  tournamentMoney(id: string): Promise<TournamentMoney | null>;
  // Writes a settlement's ledger rows and each entry's prize in one step. Safe to repeat.
  saveSettlement(plan: SettlementPlan): Promise<void>;
  // First-round tables of tournaments since `since`, for the seating check.
  seatingHistory(since: number): Promise<PastSeating[]>;
  // Adds to the organizer's review queue. A finding already stored (same key) is not stored again.
  saveFlags(flags: Flag[]): Promise<void>;
  // Ratings for one game type ('hk' or 'american'). Players with no rated match get their start rating, rd 350.
  ratingsFor(userIds: string[], variant: RatingVariant): Promise<PlayerRating[]>;
  // One rated match's new ratings. Safe to repeat with the same key.
  saveRatings(matchKey: string, variant: RatingVariant, rows: RatingChange[]): Promise<void>;
  // House players' matches, for their profiles. A retry of the same match saves nothing twice.
  saveHouseResults(rows: HouseResult[]): Promise<void>;
  houseResultsCount(): Promise<number>;
  // Tonight's tournament chat (house-chat.ts).
  tonightNightly(): Promise<{ seed: number; startAt: number } | null>;
  postHouseChat(name: string, body: string): Promise<void>;
  houseChatToday(): Promise<string[]>;
  chatFromPlayers(afterId: number): Promise<{ id: number; name: string; body: string }[]>;
  purgeChat(): Promise<number>;
}

export type RatingVariant = 'hk' | 'american';
export interface PlayerRating { userId: string; rating: number; rd: number; lastAt: number | null; show: boolean }
export interface RatingChange { userId: string; before: number; rating: number; rd: number }

function groupSeating(tables: { tournamentId: string; table: string[] }[]): PastSeating[] {
  const by = new Map<string, string[][]>();
  for (const t of tables) by.set(t.tournamentId, [...(by.get(t.tournamentId) ?? []), t.table]);
  return [...by].map(([tournamentId, list]) => ({ tournamentId, tables: list }));
}

export function handRecord(gameId: string, s: HandSummary): HandRecord {
  const seed = String(s.log.seed);
  const r = s.result;
  return {
    p_game_id: gameId,
    p_hand_no: s.handNo,
    p_seed: seed,
    p_seed_hash: createHash('sha256').update(seed, 'utf8').digest('hex'),
    p_engine_version: s.log.v,
    p_dealer: s.dealer,
    p_round_wind: s.roundWind,
    p_actions: s.log.actions,
    p_result: {
      winner: r.type === 'win' ? r.winner ?? null : null,
      self_draw: !!r.selfDraw,
      discarder: r.type === 'win' && !r.selfDraw ? r.from ?? null : null,
      faan: r.faan ?? 0,
      breakdown: r.parts ?? [],
      robbed: !!r.robbed,
      unit: r.unit ?? 0,
      setup: s.log.setup,                                      // with the seed and actions, enough to replay the hand
      scores: s.scores,
    },
    p_deltas: s.deltas,
    p_started_at: new Date(s.startedAt).toISOString(),
  };
}

// ---- Local stand-in ----

// Tokens look like "dev:<user id>:<name>". Only ever enabled by DEV_AUTH=1 or in tests.
export class MemoryBackend implements Backend {
  games = new Map<string, GameSpec & { status: string }>();
  hands = new Map<string, HandRecord>();
  failWrites = false;                                          // tests flip this to act out a database outage
  writes = 0;

  async verify(token: string): Promise<User | null> {
    const m = /^dev:([A-Za-z0-9_-]{1,64}):(.{1,24})$/.exec(token);
    return m ? { id: m[1], name: m[2], guest: m[1].startsWith('guest') } : null;
  }

  async createGame(spec: GameSpec): Promise<string> {
    // The same rule as the database (games_room_code_format), so a code it would refuse fails here too.
    if (spec.roomCode !== null && !/^[A-Z0-9]{6}$/.test(spec.roomCode)) throw new Error('games_room_code_format');
    const id = randomUUID();
    this.games.set(id, { ...spec, status: 'open' });
    return id;
  }

  async recordHand(hand: HandRecord): Promise<void> {
    this.writes++;
    if (this.failWrites) throw new Error('database unavailable');
    const key = `${hand.p_game_id}:${hand.p_hand_no}`;
    if (!this.hands.has(key)) this.hands.set(key, hand);
  }

  async finishGame(gameId: string, status: 'finished' | 'abandoned'): Promise<void> {
    const g = this.games.get(gameId);
    if (g) g.status = status;
  }

  tournaments = new Map<string, { spec: TournamentSpec; startAt: number; status: string; entrants: Entrant[]; results: TournamentResult[]; money?: Omit<TournamentMoney, 'ledger'>; ledger?: LedgerRow[]; prizes?: Map<string, number> }>();

  async dueTournaments(now: number): Promise<TournamentSpec[]> {
    return [...this.tournaments.values()].filter(t => (t.status === 'registration' || t.status === 'check_in') && t.startAt <= now).map(t => t.spec);
  }

  async tournamentEntrants(id: string): Promise<Entrant[]> { return this.tournaments.get(id)?.entrants ?? []; }
  async arenaEntrants(id: string): Promise<Entrant[]> { return this.tournaments.get(id)?.entrants ?? []; }
  async ensureNightly(): Promise<number> { return 0; }

  async setTournamentStatus(id: string, status: TournamentStatus): Promise<void> {
    const t = this.tournaments.get(id);
    if (t) t.status = status;
  }

  async saveTournamentResults(id: string, results: TournamentResult[]): Promise<void> {
    const t = this.tournaments.get(id);
    if (t) t.results = results;
  }

  async tournamentMoney(id: string): Promise<TournamentMoney | null> {
    const t = this.tournaments.get(id);
    if (!t) return null;
    if (this.failWrites) throw new Error('database unavailable');
    return { config: t.money?.config ?? { entryCents: 0 }, payoutTable: t.money?.payoutTable ?? null, ledger: [...(t.ledger ?? [])] };
  }

  async saveSettlement(plan: SettlementPlan): Promise<void> {
    const t = this.tournaments.get(plan.tournamentId);
    if (!t) return;
    if (this.failWrites) throw new Error('database unavailable');
    const ledger = t.ledger ??= [];
    for (const r of plan.rows) {
      if (ledger.some(x => x.idempotencyKey === r.idempotencyKey)) continue;
      const seq = ledger.length + 1;
      ledger.push({ id: `${plan.tournamentId}:${seq}`, seq, tournamentId: plan.tournamentId, userId: r.userId, type: r.type, amountCents: r.amountCents, status: r.status, externalRef: null, note: r.note, createdBy: 'system', createdAt: new Date().toISOString(), idempotencyKey: r.idempotencyKey });
    }
    t.prizes = new Map(plan.awards.map(a => [a.userId, a.amountCents]));
  }

  flags: Flag[] = [];

  async seatingHistory(_since: number): Promise<PastSeating[]> {
    return groupSeating([...this.games.values()].filter(g => g.tournamentId && g.round === 1).map(g => ({ tournamentId: g.tournamentId!, table: g.seats.map(s => s.userId ?? 'bot:') })));
  }

  async saveFlags(flags: Flag[]): Promise<void> {
    if (this.failWrites) throw new Error('database unavailable');
    for (const f of flags) if (!this.flags.some(x => x.key === f.key)) this.flags.push(f);
  }

  chat: { id: number; name: string; body: string; player: boolean }[] = [];
  nightly: { seed: number; startAt: number } | null = null;
  async tonightNightly() { return this.nightly; }
  async postHouseChat(name: string, body: string): Promise<void> { this.chat.push({ id: this.chat.length + 1, name, body, player: false }); }
  async houseChatToday(): Promise<string[]> { return this.chat.filter(m => !m.player).map(m => m.body); }
  async chatFromPlayers(afterId: number) { return this.chat.filter(m => m.player && m.id > afterId).map(({ id, name, body }) => ({ id, name, body })); }
  async purgeChat(): Promise<number> { return 0; }

  houseResults = new Map<string, HouseResult>();               // `${name}:${match_key}`
  async saveHouseResults(rows: HouseResult[]): Promise<void> {
    if (this.failWrites) throw new Error('database unavailable');
    for (const r of rows) if (!this.houseResults.has(`${r.name}:${r.match_key}`)) this.houseResults.set(`${r.name}:${r.match_key}`, r);
  }
  async houseResultsCount(): Promise<number> { return this.houseResults.size; }

  ratings = new Map<string, PlayerRating>();                   // `${variant}:${userId}`
  ratingKeys = new Set<string>();
  hiddenRatings = new Set<string>();                           // user ids that turned "Show my rating" off

  async ratingsFor(userIds: string[], variant: RatingVariant): Promise<PlayerRating[]> {
    return userIds.map(userId => this.ratings.get(`${variant}:${userId}`) ?? { userId, rating: 1000, rd: 350, lastAt: null, show: !this.hiddenRatings.has(userId) });
  }

  async saveRatings(matchKey: string, variant: RatingVariant, rows: RatingChange[]): Promise<void> {
    if (this.failWrites) throw new Error('database unavailable');
    for (const r of rows) {
      const key = `${matchKey}:${r.userId}`;
      if (this.ratingKeys.has(key)) continue;
      this.ratingKeys.add(key);
      this.ratings.set(`${variant}:${r.userId}`, { userId: r.userId, rating: r.rating, rd: r.rd, lastAt: Date.now(), show: !this.hiddenRatings.has(r.userId) });
    }
  }
}

// ---- Supabase ----

export interface SupabaseOptions {
  url: string;                 // https://<project>.supabase.co
  serviceKey: string;          // service-role key: server only, never sent to a browser
  jwtSecret?: string;          // only for projects still on the legacy shared-secret (HS256) tokens
  fetch?: typeof fetch;
}

export class SupabaseBackend implements Backend {
  private url: string;
  private key: string;
  private fetch: typeof fetch;
  private jwks: ReturnType<typeof createRemoteJWKSet>;
  private secret: Uint8Array | null;
  private names = new Map<string, { name: string; at: number }>();

  constructor(opts: SupabaseOptions) {
    this.url = opts.url.replace(/\/+$/, '');
    this.key = opts.serviceKey;
    this.fetch = opts.fetch ?? fetch;
    this.jwks = createRemoteJWKSet(new URL(`${this.url}/auth/v1/.well-known/jwks.json`));
    this.secret = opts.jwtSecret ? new TextEncoder().encode(opts.jwtSecret) : null;
  }

  private async rest(method: string, path: string, body?: unknown, prefer?: string): Promise<unknown> {
    const res = await this.fetch(`${this.url}/rest/v1/${path}`, {
      method,
      headers: { apikey: this.key, authorization: `Bearer ${this.key}`, 'content-type': 'application/json', ...(prefer ? { prefer } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`supabase ${method} ${path.split('?')[0]} ${res.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  }

  // Checks the signature against the project's public keys, then the issuer, audience and expiry.
  async verify(token: string): Promise<User | null> {
    if (typeof token !== 'string' || token.length < 20 || token.length > 4096) return null;
    const checks = { issuer: `${this.url}/auth/v1`, audience: 'authenticated' };
    let payload;
    try {
      payload = (await jwtVerify(token, this.jwks, checks)).payload;
    } catch (err) {
      if (!this.secret) return null;
      try { payload = (await jwtVerify(token, this.secret, { ...checks, algorithms: ['HS256'] })).payload; } catch { return null; }
    }
    if (typeof payload.sub !== 'string') return null;
    return { id: payload.sub, name: await this.displayName(payload.sub), guest: payload.is_anonymous === true };
  }

  private async displayName(id: string): Promise<string> {
    const cached = this.names.get(id);
    if (cached && Date.now() - cached.at < 60000) return cached.name;
    let name = 'Player';
    try {
      const rows = await this.rest('GET', `profiles?id=eq.${encodeURIComponent(id)}&select=display_name`) as { display_name: string }[];
      if (rows[0]?.display_name) name = rows[0].display_name;
    } catch { /* the name is cosmetic; the table still works without it */ }
    this.names.set(id, { name, at: Date.now() });
    if (this.names.size > 5000) this.names.delete(this.names.keys().next().value!);
    return name;
  }

  async createGame(spec: GameSpec): Promise<string> {
    const rows = await this.rest('POST', 'games', {
      kind: spec.kind, room_code: spec.roomCode, rules: spec.rules, host_id: spec.hostId, status: 'open',
      tournament_id: spec.tournamentId ?? null, round: spec.round ?? null, table_no: spec.tableNo ?? null,
    }, 'return=representation') as { id: string }[];
    const id = rows[0].id;
    await this.rest('POST', 'game_seats', spec.seats.map((s, seat) => ({ game_id: id, seat, user_id: s.userId, bot_level: s.botLevel })));
    return id;
  }

  async recordHand(hand: HandRecord): Promise<void> {
    await this.rest('POST', 'rpc/record_hand', hand);
  }

  async finishGame(gameId: string, status: 'finished' | 'abandoned'): Promise<void> {
    await this.rest('PATCH', `games?id=eq.${encodeURIComponent(gameId)}`, { status, ended_at: new Date().toISOString() });
  }

  async dueTournaments(now: number): Promise<TournamentSpec[]> {
    const rows = await this.rest('GET', `tournaments?status=in.(registration,check_in)&start_at=lte.${encodeURIComponent(new Date(now).toISOString())}&select=*`) as
      { id: string; name: string; min_players: number; max_players: number; format: Record<string, unknown> | null;
        start_at: string; kind?: string; house_fill?: boolean; house_seed?: number }[];
    const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
    return rows.map(r => {
      const f = r.format ?? {};
      const format: TournamentSpec['format'] = {};
      const set = (k: Exclude<keyof TournamentSpec['format'], 'kind' | 'variant'>, v: number | undefined) => { if (v !== undefined) format[k] = v; };
      if (f.kind === 'arena') format.kind = 'arena';
      if (f.variant === 'american') format.variant = 'american';
      const mins = (k: 'arenaMs' | 'joinMs', v: number | undefined) => set(k, v === undefined ? undefined : v * 60000);
      mins('arenaMs', num(f.minutes));
      mins('joinMs', num(f.join_minutes));
      set('matchHands', num(f.match_hands));
      set('minMatches', num(f.min_matches));
      const fill = num(f.bot_fill_seconds);
      set('botFillMs', fill === undefined ? undefined : fill * 1000);
      set('rounds', num(f.rounds));
      set('handsPerRound', num(f.hands_per_round));
      set('finalHands', num(f.final_hands));
      set('carryOverPct', num(f.carry_over_pct));
      set('minFaan', num(f.min_faan));
      const cap = num(f.round_cap_minutes), brk = num(f.break_minutes);
      set('roundCapMs', cap === undefined ? undefined : cap * 60000);
      set('breakMs', brk === undefined ? undefined : brk * 60000);
      // House players: official events only, once the house-players migration is in (older databases have no such columns).
      const house = r.house_fill && typeof r.house_seed === 'number' && r.kind !== 'custom' ? { seed: r.house_seed, startAt: Date.parse(r.start_at) } : null;
      return { id: r.id, name: r.name, minPlayers: r.min_players, maxPlayers: r.max_players, format, house };
    });
  }

  // The bot strength that suits each player, from their saved hands. Unknown (or an older database): left out.
  private async withLevels(list: Entrant[]): Promise<Entrant[]> {
    if (!list.length) return list;
    try {
      const rows = await this.rest('POST', 'rpc/player_levels', { p_user_ids: list.map(e => e.userId) }) as { user_id: string; level: number }[];
      const by = new Map(rows.map(r => [r.user_id, r.level]));
      return list.map(e => by.has(e.userId) ? { ...e, level: by.get(e.userId)! } : e);
    } catch { return list; }
  }

  async tournamentEntrants(id: string): Promise<Entrant[]> {
    const t = encodeURIComponent(id);
    await this.rest('PATCH', `entries?tournament_id=eq.${t}&status=eq.paid`, { status: 'no_show' });
    const rows = await this.rest('GET', `entries?tournament_id=eq.${t}&status=eq.checked_in&select=id,user_id,registered_at,profiles(display_name)&order=registered_at`) as
      { id: string; user_id: string; registered_at: string; profiles: { display_name: string } | null }[];
    return this.withLevels(rows.map(r => ({ entryId: r.id, userId: r.user_id, name: r.profiles?.display_name ?? 'Player', registeredAt: Date.parse(r.registered_at) })));
  }

  async arenaEntrants(id: string): Promise<Entrant[]> {
    const rows = await this.rest('GET', `entries?tournament_id=eq.${encodeURIComponent(id)}&status=in.(registered,paid,checked_in)&select=id,user_id,registered_at,profiles(display_name)&order=registered_at`) as
      { id: string; user_id: string; registered_at: string; profiles: { display_name: string } | null }[];
    return this.withLevels(rows.map(r => ({ entryId: r.id, userId: r.user_id, name: r.profiles?.display_name ?? 'Player', registeredAt: Date.parse(r.registered_at) })));
  }

  async ensureNightly(days: number): Promise<number> {
    return Number(await this.rest('POST', 'rpc/ensure_nightly_tournaments', { p_days: days })) || 0;
  }

  async setTournamentStatus(id: string, status: TournamentStatus): Promise<void> {
    await this.rest('PATCH', `tournaments?id=eq.${encodeURIComponent(id)}`, { status });
  }

  async saveTournamentResults(_id: string, results: TournamentResult[]): Promise<void> {
    for (let i = 0; i < results.length; i += 8) {
      await Promise.all(results.slice(i, i + 8).map(r => this.rest('PATCH', `entries?id=eq.${encodeURIComponent(r.entryId)}`, { place: r.place, points: r.points })));
    }
  }

  async tournamentMoney(id: string): Promise<TournamentMoney | null> {
    const t = encodeURIComponent(id);
    const [row] = await this.rest('GET', `tournaments?id=eq.${t}&select=entry_cents,cut_bps,cut_flat_cents,added_cents,guarantee_cents,unit_cents,payout_table`) as
      { entry_cents: number; cut_bps: number; cut_flat_cents: number; added_cents: number; guarantee_cents: number; unit_cents: number; payout_table: unknown }[];
    if (!row) return null;
    const rows = await this.rest('GET', `ledger_current?tournament_id=eq.${t}&select=id,user_id,type,amount_cents,status,external_ref,note,idempotency_key,created_at&order=id`) as
      { id: number; user_id: string | null; type: LedgerRow['type']; amount_cents: number; status: LedgerRow['status']; external_ref: string | null; note: string | null; idempotency_key: string | null; created_at: string }[];
    const table = Array.isArray(row.payout_table) && row.payout_table.every(n => typeof n === 'number') ? row.payout_table as number[] : null;
    return {
      // A flat cut of 0 in the database means "not set": the percentage applies.
      config: { entryCents: Number(row.entry_cents), cutBps: row.cut_bps, cutFlatCents: Number(row.cut_flat_cents) > 0 ? Number(row.cut_flat_cents) : null, addedCents: Number(row.added_cents), guaranteeCents: Number(row.guarantee_cents), unitCents: row.unit_cents },
      payoutTable: table,
      ledger: rows.map(r => ({ id: String(r.id), seq: r.id, tournamentId: id, userId: r.user_id, type: r.type, amountCents: Number(r.amount_cents), status: r.status, externalRef: r.external_ref, note: r.note, createdBy: 'db', createdAt: r.created_at, idempotencyKey: r.idempotency_key })),
    };
  }

  async saveSettlement(plan: SettlementPlan): Promise<void> {
    await this.rest('POST', 'rpc/record_settlement', {
      p_tournament_id: plan.tournamentId,
      p_rows: plan.rows.map(r => ({ user_id: r.userId, type: r.type, amount_cents: r.amountCents, status: r.status, note: r.note, idempotency_key: r.idempotencyKey })),
      p_prizes: plan.awards.map(a => ({ user_id: a.userId, prize_cents: a.amountCents })),
      p_summary: { pool: plan.pool, table: plan.table },
    });
  }

  async seatingHistory(since: number): Promise<PastSeating[]> {
    const from = encodeURIComponent(new Date(since).toISOString());
    const rows = await this.rest('GET', 'games?kind=eq.tournament&round=eq.1&created_at=gte.' + from + '&select=tournament_id,game_seats(user_id)&limit=20000') as
      { tournament_id: string; game_seats: { user_id: string | null }[] }[];
    return groupSeating(rows.map(r => ({ tournamentId: r.tournament_id, table: r.game_seats.map(s => s.user_id ?? 'bot:') })));
  }

  async saveFlags(flags: Flag[]): Promise<void> {
    if (!flags.length) return;
    await this.rest('POST', 'flags?on_conflict=dedupe_key', flags.map(f => ({ kind: f.kind, user_ids: f.userIds, tournament_id: f.tournamentId, evidence: f.evidence, dedupe_key: f.key })), 'resolution=ignore-duplicates');
  }
  async ratingsFor(userIds: string[], variant: RatingVariant): Promise<PlayerRating[]> {
    if (!userIds.length) return [];
    const rows = await this.rest('POST', 'rpc/ratings_for', { p_user_ids: userIds, p_variant: variant }) as
      { user_id: string; rating: number; rd: number | string; last_at: string | null; show: boolean }[];
    return rows.map(r => ({ userId: r.user_id, rating: r.rating, rd: Number(r.rd), lastAt: r.last_at ? Date.parse(r.last_at) : null, show: r.show }));
  }

  async saveHouseResults(rows: HouseResult[]): Promise<void> {
    if (rows.length) await this.rest('POST', 'rpc/save_house_results', { p_rows: rows });
  }
  async houseResultsCount(): Promise<number> {
    return Number(await this.rest('POST', 'rpc/house_results_count', {}));
  }
  async saveRatings(matchKey: string, variant: RatingVariant, rows: RatingChange[]): Promise<void> {
    if (!rows.length) return;
    await this.rest('POST', 'rpc/save_ratings', { p_match_key: matchKey, p_variant: variant,
      p_rows: rows.map(r => ({ user_id: r.userId, before: r.before, rating: r.rating, rd: r.rd })) });
  }
  async tonightNightly(): Promise<{ seed: number; startAt: number } | null> {
    const from = new Date(Date.now() - 5 * 3600e3).toISOString(), to = new Date(Date.now() + 24 * 3600e3).toISOString();
    const rows = await this.rest('GET', `tournaments?kind=eq.nightly&start_at=gte.${encodeURIComponent(from)}&start_at=lte.${encodeURIComponent(to)}&status=neq.cancelled&select=house_seed,start_at&order=start_at&limit=1`) as
      { house_seed: number; start_at: string }[];
    return rows[0] ? { seed: rows[0].house_seed, startAt: Date.parse(rows[0].start_at) } : null;
  }

  async postHouseChat(name: string, body: string): Promise<void> {
    await this.rest('POST', 'rpc/post_house_chat', { p_name: name, p_body: body });
  }

  async houseChatToday(): Promise<string[]> {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const rows = await this.rest('GET', `tournament_chat?select=body&room=eq.${day}&user_id=is.null&order=id&limit=5000`) as { body: string }[];
    return rows.map(r => r.body);
  }

  async chatFromPlayers(afterId: number): Promise<{ id: number; name: string; body: string }[]> {
    return await this.rest('POST', 'rpc/chat_from_players', { p_after: afterId }) as { id: number; name: string; body: string }[];
  }

  async purgeChat(): Promise<number> {
    return Number(await this.rest('POST', 'rpc/purge_tournament_chat', {})) || 0;
  }


}
