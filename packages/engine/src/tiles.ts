// Tile kinds and names. No DOM, no rendering.

export const SUITS = ['dots', 'bamboo', 'characters'];
export const KINDS: string[] = [];
for (const s of SUITS) for (let n = 1; n <= 9; n++) KINDS.push(`${s}-${n}`);
KINDS.push('winds-east', 'winds-south', 'winds-west', 'winds-north', 'dragons-red', 'dragons-green', 'dragons-white');
// Flower and season numbers 1-4 (as printed on the tile art) match seats East, South, West, North.
export const BONUS = ['flowers-plum', 'flowers-orchid', 'flowers-bamboo', 'flowers-chrysanthemum',
  'seasons-spring', 'seasons-summer', 'seasons-autumn', 'seasons-winter'];
export const ALL_KINDS = [...KINDS, ...BONUS];
export const WINDS = ['East', 'South', 'West', 'North'];
export const WIND_CHARS = ['東', '南', '西', '北'];

// 144 physical tiles: uid 0-135 are four copies of the 34 suit and honor kinds,
// uid 136-143 are the eight flowers and seasons. A uid reveals its face, so uids
// never leave the engine: players only ever see the per-hand public ids.
export const kindOf = (uid: number): number => (uid < 136 ? uid >> 2 : 34 + (uid - 136));
export const isBonus = (k: number): boolean => k >= 34;
export const isSuited = (k: number): boolean => k < 27;
export const isHonor = (k: number): boolean => k >= 27 && k < 34;
export const isWind = (k: number): boolean => k >= 27 && k <= 30;
export const isDragon = (k: number): boolean => k >= 31 && k <= 33;
export const suitOf = (k: number): number => (k < 27 ? Math.floor(k / 9) : -1);

const SUIT_NAMES = ['dots', 'bamboo', 'characters'];
export const DRAGON_NAMES = ['Red dragon', 'Green dragon', 'White dragon'];
const BONUS_NAMES = ['Plum', 'Orchid', 'Bamboo', 'Chrysanthemum', 'Spring', 'Summer', 'Autumn', 'Winter'];
export function kindName(k: number): string {
  if (k < 0) return 'Hidden tile';
  if (k < 27) return `${(k % 9) + 1} of ${SUIT_NAMES[Math.floor(k / 9)]}`;
  if (k < 31) return `${WINDS[k - 27]} wind`;
  if (k < 34) return DRAGON_NAMES[k - 31];
  return BONUS_NAMES[k - 34];
}

export function countKinds(uids: Iterable<number>): number[] {
  const c = new Array<number>(34).fill(0);
  for (const u of uids) { const k = kindOf(u); if (k < 34) c[k]++; }
  return c;
}
