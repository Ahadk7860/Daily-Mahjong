// Replaying a finished hand from its stored log, one action at a time, with
// every hand face up. Used for dispute review and hand history: the stored seed
// and actions are run through the same engine that ran the hand, so what the
// replay shows is what happened.
import { Game } from './game.ts';
import { sha256Hex } from './rng.ts';
import type { Action, GameEvent, HandLog, PlayerView } from './protocol.ts';

export interface ReplayStep {
  index: number;                         // 0 = the deal; n = after the nth action
  by: number | null;                     // the seat that acted, null for the deal
  action: Action | null;
  events: GameEvent[];                   // what the action caused, unredacted
  view: PlayerView;                      // the table after it, all four hands shown
}

export interface Replay {
  steps: ReplayStep[];
  result: PlayerView['result'];
  scores: number[];
  commit: string | null;                 // SHA-256 of the seed, for hands dealt from a wide seed
}

// Throws if the log does not replay: an action the engine would not have
// allowed at that point means the log was altered or belongs to another engine version.
export function replayHand(log: HandLog): Replay {
  const g = new Game({ minFaan: log.setup.minFaan, dealer: log.setup.dealer });
  g.roundWind = log.setup.roundWind;
  g.dealerPasses = log.setup.dealerPasses;
  g.streak = log.setup.streak;
  g.scores = log.setup.scores.slice();
  g.handCount = log.setup.handCount;
  const steps: ReplayStep[] = [];
  const first = [g.startHand(log.seed), ...g.advance()];
  steps.push({ index: 0, by: null, action: null, events: first, view: g.view(-1, true) });
  log.actions.forEach(([p, action], i) => {
    const events = [...g.apply(p, action), ...g.advance()];
    steps.push({ index: i + 1, by: p, action, events, view: g.view(-1, true) });
  });
  return { steps, result: g.view(-1).result, scores: g.scores.slice(), commit: typeof log.seed === 'string' ? sha256Hex(log.seed) : null };
}
