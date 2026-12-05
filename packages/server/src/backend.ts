// Everything the game server asks of the outside world: who a session token
// belongs to, and where finished hands are kept for good. Supabase in
// production; an in-memory stand-in for tests and local play.
import { createHash, randomUUID } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { HandSummary } from '@daily-mahjong/engine';

export interface User { id: string; name: string; guest: boolean }

export interface GameSpec {
  kind: 'solo' | 'room' | 'tournament';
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
}
