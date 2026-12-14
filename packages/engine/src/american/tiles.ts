// The American set: 152 tiles. No DOM, no rendering.
//
//   uid   0-135  four copies of the 34 suit, wind and dragon kinds (the same order as the Hong Kong set)
//   uid 136-143  eight flowers (kinds 34-41: eight different pictures, one meaning)
//   uid 144-151  eight jokers (kind 42)
//
// The card only cares what a tile *means*, so matching uses a second, smaller
// numbering: 0-33 as above, FLOWER for any flower, JOKER for a joker.
import { kindName as baseName } from '../tiles.ts';

export const AM_TILES = 152;
export const JOKER_KIND = 42;
export const FLOWER = 34;
export const JOKER = 35;
export const FACES = 36;                 // how many different meanings there are

export const amKindOf = (uid: number): number => (uid < 136 ? uid >> 2 : uid < 144 ? 34 + (uid - 136) : JOKER_KIND);
// What a tile kind means to the card.
export const faceOf = (kind: number): number => (kind < 34 ? kind : kind < JOKER_KIND ? FLOWER : JOKER);
export const isJokerKind = (kind: number): boolean => kind === JOKER_KIND;

// Suits in engine order: dots, bams, craks. Each has its own dragon:
// dots go with the white dragon (the "soap"), bams with green, craks with red.
export const SUIT_LETTERS = ['dot', 'bam', 'crak'];
export const DRAGON_OF_SUIT = [33, 32, 31];
export const WHITE = 33;                 // also the zero in year hands

export function amKindName(kind: number): string {
  if (kind < 0) return 'Hidden tile';
  if (kind === JOKER_KIND) return 'Joker';
  if (kind >= 34) return 'Flower';
  if (kind < 27) return `${(kind % 9) + 1} ${SUIT_LETTERS[Math.floor(kind / 9)]}`;
  if (kind === WHITE) return 'Soap (white dragon)';
  return baseName(kind);
}

export function faceName(face: number): string {
  return face === JOKER ? 'Joker' : face === FLOWER ? 'Flower' : amKindName(face);
}
