// Secure random numbers from the Web Crypto API, which Node and browsers both have,
// so the lobby and the table can also run in a player's browser.
export function randomInt(n: number): number {
  const box = new Uint32Array(1);
  const limit = 0x100000000 - (0x100000000 % n);       // reject the uneven tail so every value is equally likely
  do { globalThis.crypto.getRandomValues(box); } while (box[0] >= limit);
  return box[0] % n;
}

export function randomHex(bytes: number): string {
  const buf = globalThis.crypto.getRandomValues(new Uint8Array(bytes));
  let out = '';
  for (const b of buf) out += b.toString(16).padStart(2, '0');
  return out;
}
