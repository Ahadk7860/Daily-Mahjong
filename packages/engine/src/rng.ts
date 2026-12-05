// mulberry32 with its state held as one number, so a game can be saved and
// resumed mid-hand. `step` returns the next state and the value drawn from it.

export function step(state: number): { state: number; value: number } {
  const a = (state + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { state: a, value: ((t ^ (t >>> 14)) >>> 0) / 4294967296 };
}

// Closure form, for callers that only need a stream of numbers (bots, tests).
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => { const r = step(s); s = r.state; return r.value; };
}
