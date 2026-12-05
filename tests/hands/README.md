# Fixed test hands

100 hands with their expected faan and payments, written from [docs/rules/HOUSE_RULES.md](../../docs/rules/HOUSE_RULES.md). Any engine change that alters a result here fails the run. If a rule really changes, update the spec and the hand in the same pull request.

```
node tests/hands/run.mjs                      # uses rules/engine.js
node tests/hands/run.mjs path/to/engine.js    # any other engine build
node tests/hands/run.mjs --only S26,P01 --verbose
```

Exit code 1 if any hand fails. Hands with a `pending` reason are listed but do not fail the run.

## What is covered

| Ids | Kind | Covers |
| --- | --- | --- |
| S01-S15 | score | Bonus faan, flowers and seasons, minimum faan (3, 1, 0), chicken hand |
| S16-S29 | score | Dragons and winds, small and big three dragons, small and big four winds, all honors |
| S30-S39 | score | All pungs, four concealed pungs (incl. a pung finished by a discard), all terminals |
| S40-S45 | score | Half and full flush, choosing the best split |
| S46-S50 | score | Seat and round winds, seat flowers for each seat |
| S51-S56 | score | Thirteen orphans, heavenly hand, all kongs, the 13-faan limit |
| S57-S62 | score | Last tile, last discard, kong replacement, robbing a kong |
| M01-M11 | payment | The payment table at 3-13 faan, discard and self-draw |
| P01-P05 | play | Robbing a kong (one and two robbers, passed, concealed kong, under the minimum) |
| P06-P09 | play | Win on a kong replacement (concealed, claimed, flower as replacement), flower drawn in play |
| P10-P13 | play | Last tile, last discard (win only), exhausted wall |
| P14-P18 | play | Two players winning on one discard, win beats pung, pung beats chow, chow only from the left |
| P19-P21 | play | Minimum faan on claims, passing a win |
| P22-P25 | play | Heavenly hand, flower replaced in the deal, stale flags after a hand, dealer and round wind rotation |
| P26-P27 | play | Disconnected seat in a tournament (pending, Phase 2) |

## Format

Tile codes: `1d`-`9d` dots, `1b`-`9b` bamboo, `1c`-`9c` characters, `ew sw ww nw` winds, `rd gd wd` red, green and white dragons, `f1`-`f4` flowers (plum, orchid, bamboo, chrysanthemum), `s1`-`s4` seasons. Seats `E S W N` are 0-3 with East as dealer unless a rig says otherwise.

- **score**: `hand` is the concealed tiles including the winning tile `winTile`; `melds` are `pung X`, `kong X` (exposed), `ckong X` (concealed), `chow X` (X is the lowest tile). `expect` gives `complete`, capped `faan`, the scoring `parts` (order does not matter), whether it is a `legal` win at `minFaan`, and the payment `deltas` per seat. The winner is the seat; for a discard win `from` is the discarder.
- **payment**: one winner and faan, checking the payment table.
- **play**: `rig` fixes the four hands, melds, flowers, the wall (`wall` drawn from the front in order, `tail` drawn from the back in order), whose `turn` it is and the `phase`. `steps` drive the engine (`draw`, `discard`, `kong`, `claims`, `selfWin`, `flowers`, `nextHand`) and check claim options and state along the way; `expect` checks the final result and the next dealer.

Filler hands in play scenarios are 13 unconnected tiles so that only the seats under test can claim.
