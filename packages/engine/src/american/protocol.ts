// What an American table sends a seat, and what a seat may send back. The
// envelope (snapshot / event / prompt / seats / over, lobby and tournament
// messages) is the same one the Hong Kong table uses, so the game server, the
// relay and NetDriver carry it without knowing which game is being played.
import type { Tile } from '../protocol.ts';

export const AM_ENGINE_VERSION = 'american-1.0.0';

export type Direction = 'right' | 'across' | 'left';

export type AmAction =
  | { type: 'pass3'; tiles: number[] }           // Charleston: public ids of the tiles to pass (fewer than three only where allowed)
  | { type: 'vote'; go: boolean }                // play the second Charleston?
  | { type: 'discard'; tile: number }
  | { type: 'swap'; tile: number; seat: number; meld: number }   // trade a tile from the hand for a joker in an exposure
  | { type: 'call'; size: number; jokers: number }               // claim the discard for an exposure of `size`, using `jokers` from the hand
  | { type: 'win' }                              // Mahjong: on your own turn, or on the discard
  | { type: 'pass' };

export interface CharlestonPrompt {
  step: number;                // 0-5 the six passes, 6 the courtesy pass
  dir: Direction;
  min: number;                 // 3, or 0 where a blind or courtesy pass lets you choose fewer
  max: number;
  blind: boolean;
  tiles: number[];             // public ids that may be passed (never a joker)
}

export interface AmOptions {
  charleston?: CharlestonPrompt;
  vote?: true;
  discard?: number[];
  swaps?: { tile: number; seat: number; meld: number }[];
  calls?: { size: number; minJokers: number; maxJokers: number }[];
  win?: number;                // points of the hand on offer
  hand?: string;               // its id on the card
  pass?: true;
}

export interface AmMeldView { face: number; tiles: Tile[]; from: number; claimed: number }

export interface AmResultView {
  type: 'win' | 'draw';
  winner?: number;
  from?: number | null;
  selfDraw?: boolean;
  tile?: Tile | null;
  hand?: string;               // card hand id
  scoring?: 'tournament';      // present when the hand was scored in tournament points
  value?: number;
  jokerless?: boolean;
  parts?: [string, number][];
  faan?: number;
  unit?: number;
  deltas: number[];
}

export interface AmPassSeat { gave?: Tile[]; got?: Tile[]; n: number }

export type AmEvent =
  | { e: 'start'; variant: 'american'; hand: number; dealer: number; dice: number[]; scores: number[]; commit?: string }
  | { e: 'deal'; p: number; n: number; tiles?: Tile[] }
  | { e: 'charleston'; step: number; dir: Direction; blind: boolean }
  | { e: 'ask' }                                                   // the table is voting on a second Charleston
  | { e: 'voted'; go: boolean }
  | { e: 'waiting'; seats: number[] }                              // Charleston: who has still to choose
  | { e: 'passed'; step: number; dir: Direction; seats: AmPassSeat[] }
  | { e: 'play'; p: number }
  | { e: 'draw'; p: number; tile?: Tile }
  | { e: 'discard'; p: number; tile: Tile }
  | { e: 'expose'; p: number; from: number; face: number; tiles: Tile[]; claimed: number }
  | { e: 'swap'; p: number; seat: number; meld: number; tile: Tile; joker: Tile }
  | { e: 'end'; result: AmResultView; scores: number[]; hands: Tile[][]; seed: number | string; next: { dealer: number } };

export interface AmSeatView {
  count: number;
  tiles?: Tile[];
  melds: AmMeldView[];
  discards: Tile[];
}

export interface AmView {
  variant: 'american';
  seat: number;
  hand: number;
  phase: 'idle' | 'deal' | 'charleston' | 'draw' | 'discard' | 'claim' | 'over';
  turn: number;
  dealer: number;
  scores: number[];
  dice: number[];
  wall: { count: number };
  seats: AmSeatView[];
  justDrew: number | null;
  lastDiscard: { p: number; tile: number } | null;
  claim: { from: number; tile: Tile } | null;
  charleston: { stage: 'pass' | 'vote' | 'courtesy'; step: number; dir: Direction; blind: boolean; waiting: number[] } | null;
  options: AmOptions | null;
  result: AmResultView | null;
  commit?: string | null;
  seed?: number | string;
}

export interface AmHandSetup { dealer: number; scores: number[]; handCount: number; charleston?: false; scoring?: 'tournament' }   // charleston: false when the hand was played without one
export interface AmHandLog { v: string; variant: 'american'; seed: number | string; setup: AmHandSetup; actions: [p: number, action: AmAction][] }
