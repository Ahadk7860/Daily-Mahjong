// Shared types for the engine, the game server and the client. Everything a
// player is sent is built from these; a tile is always [public id, kind].

export const ENGINE_VERSION = '1.0.0';
export const PROTOCOL_VERSION = 1;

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
  | { e: 'start'; hand: number; dealer: number; roundWind: number; dealerPasses: number; streak: number; dice: number[]; scores: number[]; minFaan: number }
  | { e: 'deal'; p: number; n: number; tiles?: Tile[] }
  | { e: 'flower'; p: number; tile: Tile; src: 'hand' | 'head' | 'tail' }
  | { e: 'draw'; p: number; tail: boolean; replacement?: boolean; last?: boolean; tile?: Tile }
  | { e: 'play'; p: number }
  | { e: 'discard'; p: number; tile: Tile }
  | { e: 'claim'; p: number; type: 'chow' | 'pung' | 'kong'; from: number; tiles: Tile[]; claimed: number }
  | { e: 'kong'; p: number; kind: number; tiles: Tile[] }
  | { e: 'addkong'; p: number; kind: number; tile: Tile }
  | { e: 'end'; result: ResultView; scores: number[]; hands: Tile[][]; seed: number; next: { dealer: number; roundWind: number; dealerPasses: number; streak: number } };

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
  seed: number;
  setup: HandSetup;
  actions: [p: number, action: Action][];
}

// ---- Messages between a table and one seat ----

export interface SeatInfo { name: string; kind: 'human' | 'bot'; connected: boolean; away: boolean; ready?: boolean }

export interface PromptInfo {
  options: Options;
  ms: number;                                    // time allowed for this decision; 0 = no limit
  bank: number;                                  // time bank left for this hand, used after `ms` runs out
}

export interface Standing { seat: number; name: string; points: number; place: number }

export type ServerMsg =
  | { t: 'snapshot'; seq: number; view: PlayerView; seats: SeatInfo[]; prompt: PromptInfo | null; handsPlayed: number; maxHands: number; over: Standing[] | null }
  | { t: 'event'; seq: number; ev: GameEvent }
  | ({ t: 'prompt'; seq: number } & PromptInfo)
  | { t: 'seats'; seq: number; seats: SeatInfo[] }
  | { t: 'over'; seq: number; standings: Standing[] }
  | { t: 'error'; code: string; message: string }
  | { t: 'pong' }
  | { t: 'reload'; v: number };                  // the client's protocol version is out of date

export type ClientMsg =
  | { t: 'hello'; v: number; token: string; room: string; seq: number }
  | { t: 'act'; a: Action }
  | { t: 'next' }
  | { t: 'resync' }
  | { t: 'ping' };
