import { Game, botAction, isBonus, kindOf, mulberry32 } from '../src/index.ts';
import type { Action, GameEvent } from '../src/index.ts';

export const assert = (ok: unknown, msg: string): void => { if (!ok) throw new Error(msg); };

// The engine's own bookkeeping must hold after every step.
export function checkInvariants(g: Game): void {
  const all = [...g.wall];
  for (let p = 0; p < 4; p++) {
    all.push(...g.hands[p], ...g.flowers[p], ...g.discards[p]);
    for (const m of g.melds[p]) {
      all.push(...m.tiles);
      assert(m.tiles.length === (m.type === 'kong' ? 4 : 3), 'meld size');
      const ks = m.tiles.map(kindOf).sort((a, b) => a - b);
      if (m.type === 'chow') assert(ks[0] < 27 && ks[1] === ks[0] + 1 && ks[2] === ks[0] + 2 && ks[0] % 9 <= 6, 'bad chow');
      else assert(ks.every(k => k === m.kind), 'bad pung/kong');
    }
    assert(g.flowers[p].every(u => isBonus(kindOf(u))), 'non-flower in flowers');
    if (g.phase !== 'deal' && g.phase !== 'flowers') {
      assert(g.hands[p].every(u => !isBonus(kindOf(u))), 'flower in hand');
      const n = g.hands[p].length + 3 * g.melds[p].length;
      const expect = (g.phase === 'discard' && g.turn === p) || (g.phase === 'over' && g.result!.type === 'win' && g.result!.winner === p) ? 14 : 13;
      assert(n === expect, `hand size ${n} != ${expect} (phase ${g.phase}, p${p}, turn ${g.turn})`);
    }
  }
  assert(all.length === 144 && new Set(all).size === 144, `tile conservation: ${all.length}`);
  assert(g.headTaken + g.tailTaken + g.wall.length === 144, 'wall counters');
  assert(new Set(g.pid).size === 144, 'public ids are a permutation');
}

export interface Hooks {
  onEvents?: (g: Game, events: GameEvent[]) => void;
  onAction?: (g: Game, p: number, a: Action) => void;
  beforeAct?: (g: Game) => void;
}

// Play the current hand to its end with four bots, through apply() and advance() only.
export function playHand(g: Game, rand: () => number, hooks: Hooks = {}, skills = [1, 1, 1, 1]): void {
  const emit = (ev: GameEvent[]) => { checkInvariants(g); hooks.onEvents?.(g, ev); };
  emit(g.advance());
  let guard = 0;
  while (g.phase !== 'over') {
    assert(++guard < 3000, 'hand did not finish');
    hooks.beforeAct?.(g);
    for (const p of g.waitingOn()) {
      const a = botAction(g, p, skills[p], rand)!;
      hooks.onAction?.(g, p, a);
      emit(g.apply(p, a));
    }
    emit(g.advance());
  }
}

export function newGame(seed: number, minFaan = 3): { g: Game; rand: () => number } {
  return { g: new Game({ seed, minFaan }), rand: mulberry32(seed ^ 0x9e3779b9) };
}
