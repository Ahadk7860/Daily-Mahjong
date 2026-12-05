# Engine check against the fixed hands

Checked `rules/engine.js` on branch `add-3d-table` (PR #3, commit at 5 Dec 2026) with `node tests/hands/run.mjs`.

**Result: 97 of 100 hands pass, 1 fails, 2 are pending (disconnected seats, Phase 2).** Update: since the TypeScript engine (PR #7) all 100 pass; items 1 and 3 below are fixed. The engine's own `rules/test/scoring.mjs` passes, and 3,000 simulated hands (`simulate.mjs`, minimum 3 and minimum 0) keep every invariant.

## Bug

**1. Stale draw flags leak into the next hand's heavenly hand (P24).**
`Game.drawCtx` (last tile, kong replacement) is set on each draw but never cleared in `startHand()`. The dealer's first-turn check in `selfOptions()` reads it, so a heavenly hand dealt right after a hand won on the last tile also lists "Last tile of the wall" (and would list "Win on a kong replacement" after a kong win). The faan is still 13 because of the cap, so no payment is wrong today, but the result screen and hand history show a line that did not happen.
Fix (for the engine owner): reset `this.drawCtx = null` in `startHand()`, or ignore `drawCtx` when `this.justDrew` is null.

## Decided

**2. Payments above 10 faan.** `PAY` used to stop at 128 from 10 faan, so 11-13 paid the same as 10. On 5 Dec 2026 the owner chose the most common Hong Kong table: the half-spicy scale continues to 192, 256 and 384 at 11, 12 and 13 faan. Engine, spec and fixed hands were updated together.

## Not built yet (planned)

**3. Disconnected seat in a tournament (P26, P27).** Confirmed rule, scheduled for Phase 2. The two hands expect a `Game.autoPlay()` (or equivalent) that discards the drawn tile and passes every claim, including a winning one, for seats listed in `game.disconnected`. They run as pending until it exists; rename the hook in the hands if the engine chooses a different name.

**4. Default action for timeouts** (Phase 0 item 5, `legalActions(p)`). The spec proposes discarding the drawn tile, or the last tile in the sorted hand after a pung or chow. No fixed hand covers it yet.

## Behaviour written into the spec as-is

These are choices the engine makes that the build plan does not mention. The spec documents them as the house rule, and the fixed hands lock them in:

- A concealed kong cannot be robbed, even for thirteen orphans.
- A win on a flower's replacement tile is a plain self-draw (no extra faan) unless it follows a kong.
- After a kong claimed from a discard, a win on the replacement is paid as a self-draw; the player who discarded the kong tile has no extra liability.
- The common hand allows any pair, including a dragon or wind pair.
- Small four winds still adds the seat and round wind pungs.
- No faan for earthly hand, nine gates, mixed terminals or kongs on their own.
- The dealer keeps the deal after a drawn hand.
