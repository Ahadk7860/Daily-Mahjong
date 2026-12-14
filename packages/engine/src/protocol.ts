// Shared types for the engine, the game server and the client. Everything a
// player is sent is built from these; a tile is always [public id, kind].

export const ENGINE_VERSION = '1.0.0';
export const PROTOCOL_VERSION = 2;

export type Tile = [id: number, kind: number];

export type Action =
  | { type: 'discard'; tile: number }            // public id of a tile in the player's hand
  | { type: 'win' }                              // self-drawn win, or claim the discard / rob the kong
  | { type: 'kong'; kind?: number }              // own turn: `kind` to declare; claim window: no kind
  | { type: 'pung' }
  | { type: 'chow'; kinds: [number, number] }    // the two kinds from the hand that complete the run
  | { type: 'pass' };

// What a player may do right now. null means it is not their move.
export interface Options {
  discard?: number[];                            // public ids that may be discarded
  win?: number;                                  // faan of the win on offer
  complete?: number;                             // hand is complete but below the faan minimum
  kongs?: { type: 'concealed' | 'add'; kind: number }[];
  pung?: true;
  kong?: true;
  chows?: [number, number][];
  pass?: true;
}

export interface MeldView {
  type: 'chow' | 'pung' | 'kong';
  kind: number;
  concealed: boolean;
  from: number | null;
  tiles: Tile[];
  claimed?: number;                              // public id of the claimed discard
}

export interface ResultView {
  type: 'win' | 'draw';
  winner?: number;
  from?: number | null;
  selfDraw?: boolean;
  robbed?: boolean;
  tile?: Tile | null;
  faan?: number;
  parts?: [string, number][];
  unit?: number;
  deltas: number[];
}

// Engine events carry everything; `Game.redact` strips what a seat may not see.
export type GameEvent =
  | { e: 'start'; hand: number; dealer: number; roundWind: number; dealerPasses: number; streak: number; dice: number[]; scores: number[]; minFaan: number; commit?: string }   // commit: SHA-256 of the hand's seed, online only
  | { e: 'deal'; p: number; n: number; tiles?: Tile[] }
  | { e: 'flower'; p: number; tile: Tile; src: 'hand' | 'head' | 'tail' }
  | { e: 'draw'; p: number; tail: boolean; replacement?: boolean; last?: boolean; tile?: Tile }
  | { e: 'play'; p: number }
  | { e: 'discard'; p: number; tile: Tile }
  | { e: 'claim'; p: number; type: 'chow' | 'pung' | 'kong'; from: number; tiles: Tile[]; claimed: number }
  | { e: 'kong'; p: number; kind: number; tiles: Tile[] }
  | { e: 'addkong'; p: number; kind: number; tile: Tile }
  | { e: 'end'; result: ResultView; scores: number[]; hands: Tile[][]; seed: number | string; next: { dealer: number; roundWind: number; dealerPasses: number; streak: number } };

export interface SeatView {
  count: number;                                 // concealed tiles held
  tiles?: Tile[];                                // only for the viewer's own seat (and everyone once the hand is over)
  melds: MeldView[];
  flowers: Tile[];
  discards: Tile[];
}

export interface PlayerView {
  seat: number;
  hand: number;
  phase: 'idle' | 'deal' | 'flowers' | 'draw' | 'discard' | 'claim' | 'over';
  turn: number;
  dealer: number;
  roundWind: number;
  dealerPasses: number;
  streak: number;
  minFaan: number;
  scores: number[];
  dice: number[];
  wall: { head: number; tail: number; count: number };
  seats: SeatView[];
  justDrew: number | null;                       // public id of the viewer's own drawn tile
  lastDiscard: { p: number; tile: number } | null;
  claim: { kind: 'discard' | 'rob'; from: number; tile: Tile } | null;
  options: Options | null;
  result: ResultView | null;
  commit?: string | null;                        // SHA-256 of this hand's seed, published before the deal (online)
  seed?: number | string;                        // the seed itself, only once the hand is over
}

export interface HandSetup {
  minFaan: number;
  dealer: number;
  roundWind: number;
  dealerPasses: number;
  streak: number;
  scores: number[];
  handCount: number;                             // hands already played at this table
}

// Enough to rebuild a hand exactly: the seed, where the table stood, and what the players did.
export interface HandLog {
  v: string;
  seed: number | string;
  setup: HandSetup;
  actions: [p: number, action: Action][];
}

// ---- Messages between a table and one seat ----

export interface SeatInfo { name: string; kind: 'human' | 'bot'; connected: boolean; away: boolean; ready?: boolean; rating?: string }

export interface PromptInfo {
  options: Options;
  ms: number;                                    // time allowed for this decision; 0 = no limit
  bank: number;                                  // time bank left for this hand, used after `ms` runs out
}

export interface Standing { seat: number; name: string; points: number; place: number }

// ---- Rooms with friends: the lobby around a table ----

export interface RoomRules {
  minFaan: 0 | 1 | 3;
  hands: 4 | 8 | 16;                             // length of a session
  speed: 'fast' | 'normal' | 'slow';             // 10, 20 or 40 seconds a turn
  botLevel: 0 | 1 | 2;                           // Beginner, Medium or Master (see bot.ts)
  tiles: string;                                 // the tile set new players see by default
  variant?: 'american';                          // which game the room plays; absent = Hong Kong. Set when the room is made, never changed.
}

export const DEFAULT_RULES: RoomRules = { minFaan: 3, hands: 8, speed: 'normal', botLevel: 1, tiles: 'neon' };
export const TURN_MS: Record<RoomRules['speed'], number> = { fast: 10000, normal: 20000, slow: 40000 };

// Rated live play (Play online, tournaments): stronger players get less time to discard.
// [rating at or above, seconds], highest first. No rating known: RATED_TURN_DEFAULT_MS.
export const RATED_TURN_TIERS: readonly (readonly [number, number])[] = [[1500, 8], [1000, 10], [700, 14], [0, 18]];
export const RATED_TURN_DEFAULT_MS = 12000;
export function turnMsForRating(rating: number | null | undefined): number {
  if (rating == null || !Number.isFinite(rating)) return RATED_TURN_DEFAULT_MS;
  for (const [min, s] of RATED_TURN_TIERS) if (rating >= min) return s * 1000;
  return RATED_TURN_TIERS[RATED_TURN_TIERS.length - 1][1] * 1000;
}
/** The rating inside a seat label such as "1,234" or "992?"; null when there is none. */
export function ratingFromLabel(label: string | null | undefined): number | null {
  const digits = label?.replace(/[^0-9]/g, '');
  return digits ? Number(digits) : null;
}
// Rated live tables: a short time bank, and house players who now and then take a few seconds like a person.
export const RATED_TABLE_CONFIG = { timeBankMs: 15000, botMs: [900, 2600] as [number, number], botSlowX: [1.35, 2.7] as [number, number], botSlowChance: 0.18 };   // slow turns: about 3.5 to 7 s

export interface LobbySeat { kind: 'empty' | 'human' | 'bot'; name: string; ready: boolean; connected: boolean; host: boolean }

export interface LobbyView {
  code: string;
  state: 'lobby' | 'playing' | 'finished';
  you: number;                                   // your seat, or -1 while the room is full and you wait
  host: boolean;                                 // you are the host
  rules: RoomRules;
  seats: LobbySeat[];
  paused: boolean;                               // the host has paused between hands
  session: number;                               // how many sessions this room has played
  standings: Standing[] | null;                  // the last finished session
  name: string;                                  // your own name as the room shows it
  ask: boolean;                                  // the host approves each newcomer before they sit
  pending: boolean;                              // you have asked for a seat and the host has not answered
  requests: { key: number; name: string }[];     // host only: who is asking for a seat
  watching: number;                              // people here without a seat
  chat: boolean;                                 // the host allows chat in this room
}

export type LobbyOp =
  | { op: 'ready'; ready: boolean }
  | { op: 'sit'; seat: number }                  // move yourself to an empty or bot seat
  | { op: 'move'; from: number; to: number }     // host: swap two seats
  | { op: 'bot'; seat: number; add: boolean }    // host: put a bot in an empty seat, or take one out
  | { op: 'rules'; rules: Partial<RoomRules> }   // host
  | { op: 'start' }                              // host, once at least one player is ready
  | { op: 'pause'; paused: boolean }             // host, takes effect between hands
  | { op: 'again' }                              // host, after a session: back to the lobby with the same seats
  | { op: 'leave' }
  | { op: 'name'; name: string }                 // change your own name
  | { op: 'ask'; on: boolean }                   // host: approve newcomers before they sit
  | { op: 'admit'; key: number; ok: boolean }    // host: answer a request for a seat
  | { op: 'kick'; seat: number }                 // host: take a player out of a seat
  | { op: 'host'; seat: number }                 // host: hand the room to another player
  | { op: 'chat'; on: boolean }                  // host: turn the room's chat on or off
  | { op: 'stop' };                              // host: end the game in play and go back to the lobby

// ---- Tournaments ----

// prize: cents owed, once the event is settled. house: a Cloud Mahjong bot that is part of the field (place 0: bots never place).
// rating: the player's rating as shown, e.g. "1,234" or "1,234?" while provisional; absent when hidden.
export interface TournamentRow { place: number; name: string; points: number; raw: number; you: boolean; prize?: number; matches?: number; fire?: boolean; house?: boolean; rating?: string }

export interface TournamentView {
  code: string;
  name: string;
  state: 'round' | 'break' | 'final' | 'arena' | 'done' | 'cancelled';
  round: number;                                 // 1-based; the final is rounds + 1
  rounds: number;                                // qualifying rounds
  players: number;
  table: number | null;                          // your table this round, if you are playing
  seat: number | null;
  nextInMs: number | null;                       // during a break: time until the next round
  top: TournamentRow[];                          // the leaders
  you: TournamentRow | null;                     // your own line, wherever you stand
  // Arena events only. joinInMs: time left to join and to start new matches. nextInMs: your pause before the next match (null while playing or once joining has closed).
  arena?: { joinInMs: number; endsInMs: number; entered: boolean; minMatches: number; matchHands: number; nextInMs: number | null };
  // Your own rating (always shown to you) and how much your last match here moved it.
  myRating?: { label: string; change: number | null };
}

export type ServerMsg =
  | { t: 'snapshot'; seq: number; view: PlayerView; seats: SeatInfo[]; prompt: PromptInfo | null; handsPlayed: number; maxHands: number; over: Standing[] | null }
  | { t: 'event'; seq: number; ev: GameEvent }
  | ({ t: 'prompt'; seq: number } & PromptInfo)
  | { t: 'seats'; seq: number; seats: SeatInfo[] }
  | { t: 'over'; seq: number; standings: Standing[] }
  | { t: 'tournament'; tour: TournamentView }      // not numbered
  | { t: 'lobby'; room: LobbyView }                // not numbered: always the whole lobby
  | { t: 'guest'; token: string; name: string }    // not numbered: a guest pass for a visitor who arrived without a session
  // not numbered: quick match. While waiting: how many are in the queue and since when; once seated: the table's code.
  | { t: 'quick'; waiting?: number; count?: number; since?: number; room?: string; players?: { name: string; rating?: string }[] }   // count: the X/4 the waiting player sees; players: who has sat down so far (not them)
  // not numbered: something said at the table. seat -1 = someone watching. `free` rooms carry text; all carry phrases (q, see chat.ts).
  | { t: 'chat'; name: string; seat: number; you: boolean; at: number; text?: string; q?: string }
  | { t: 'error'; code: string; message: string }
  | { t: 'pong' }
  | { t: 'reload'; v: number };                  // the client's protocol version is out of date

export type ClientMsg =
  // token '' asks for a guest pass (rooms with friends only); name is the name a guest plays under
  | { t: 'hello'; v: number; token: string; room: string; seq: number; name?: string }
  | { t: 'act'; a: Action }
  | { t: 'next' }
  | ({ t: 'lobby' } & LobbyOp)
  | { t: 'chat'; text?: string; q?: string }
  | { t: 'resync' }
  | { t: 'ping' };
