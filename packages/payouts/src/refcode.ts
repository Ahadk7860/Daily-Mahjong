/**
 * Payment reference codes, e.g. `MJ-1042-K7Q`: event number plus three characters.
 * The alphabet leaves out 0/O, 1/I/L so codes survive being typed into a Venmo note.
 */
export const REF_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Returns a float in [0, 1). Pass crypto-backed randomness in production. */
export type Random = () => number;

export function makeRefCode(eventNo: number, random: Random, taken?: ReadonlySet<string>): string {
  if (!Number.isSafeInteger(eventNo) || eventNo < 0) throw new Error(`eventNo must be a non-negative integer, got ${eventNo}`);
  for (let attempt = 0; attempt < 1000; attempt++) {
    let suffix = '';
    for (let i = 0; i < 3; i++) suffix += REF_ALPHABET[Math.floor(random() * REF_ALPHABET.length)];
    const code = `MJ-${eventNo}-${suffix}`;
    if (!taken?.has(code)) return code;
  }
  throw new Error(`could not find a free reference code for event ${eventNo}`);
}

const REF_PATTERN = /(?<![A-Z0-9])MJ[\s_-]*(\d{1,9})[\s_-]*([A-Z0-9]{3})(?![A-Z0-9])/gi;

/**
 * Find every reference code in free text such as a Venmo note
 * ("mahjong mj-1042-k7q thanks!", "MJ 1042 K7Q"). Codes are returned normalized.
 */
export function findRefCodes(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(REF_PATTERN)) out.add(`MJ-${Number(m[1])}-${m[2]!.toUpperCase()}`);
  return [...out];
}

export function normalizeRefCode(code: string): string | null {
  const found = findRefCodes(code);
  return found.length === 1 ? found[0]! : null;
}
