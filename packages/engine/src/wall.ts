// The wall as a list of positions. Position k (0-143) counts tiles clockwise
// from the break: k >> 1 is the stack, even k is the top tile of its stack.
// Both the engine and the client model use these so they always agree on
// which physical tile leaves the wall.

export function takeHead(wall: number[]): number {
  return wall.shift()!;
}

// Replacement tiles come off the far end, top tile of the last stack first.
export function takeTail(wall: number[], positionOf: (entry: number) => number): number {
  const n = wall.length;
  if (n >= 2 && positionOf(wall[n - 2]) >> 1 === positionOf(wall[n - 1]) >> 1) return wall.splice(n - 2, 1)[0];
  return wall.pop()!;
}

export interface WallSlot { player: number; stack: number; layer: number }

// Where position k sits in the square of walls: whose wall, which stack from
// that player's right (0-17), and which layer (1 = top).
export function wallSlot(k: number, diceTotal: number, breakWall: number): WallSlot {
  const pos = diceTotal + (k >> 1);
  const wallNo = Math.floor(pos / 18) % 4;
  return { player: (breakWall - wallNo + 4) % 4, stack: pos % 18, layer: k & 1 ? 0 : 1 };
}

// Count the dice total counter-clockwise from the dealer to find the wall to break.
export const breakWallFor = (dealer: number, diceTotal: number): number => (dealer + diceTotal - 1) % 4;
