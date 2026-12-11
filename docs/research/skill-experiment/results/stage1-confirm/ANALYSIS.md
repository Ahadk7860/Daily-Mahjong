# Skill experiment analysis

Baseline (today's rules): skill share 5.0% per hand, 61.6% per 32-hand night (95% 60.6-62.8). Target gain: +19.2 points per night (half the gap to 100%).

## Every configuration, ranked by skill gain per night

| Configuration | Gain per night (pts, 95%) | Gain per hand | Master vs Beginner edge | Master vs Medium edge | Rule cost | Drift | Hand length | Upset (match) | Passes guardrails |
|---|---|---|---|---|---|---|---|---|---|
| All compatible rules (triple Charleston) | +10.3 (+9.1 to +11.6) | +2.9 | 0.77 (base 0.39) | 0.40 (base 0.08) | 17 | 1.18 | -52.1% | 1.6% | no |
| Pair: Double Charleston (6 passes) + No random bonuses (no flowers, no last-tile faan) | +7.9 (+6.4 to +9.4) | +2.0 | 0.68 (base 0.39) | 0.45 (base 0.08) | 4 | 0.72 | -28.4% | 1.8% | no |
| Pair: Triple Charleston + No random bonuses (no flowers, no last-tile faan) | +7.3 (+5.8 to +8.9) | +1.9 | 0.58 (base 0.39) | 0.44 (base 0.08) | 3.5 | 0.52 | -17.8% | 1.8% | yes |
| C+ Charleston (3 passes: right, across, left) | +4.7 (+3.3 to +6.2) | +1.1 | 0.63 (base 0.39) | 0.35 (base 0.08) | 2 | 0.56 | -25.5% | 2.1% | no |
| R Opening draft (10 dealt + 3 drafted) | +3.1 (+1.5 to +4.7) | +0.7 | 0.45 (base 0.39) | 0.13 (base 0.08) | 4 | 0.20 | -9.2% | 2.5% | yes |
| C+ Pass 3 after deal | +3.0 (+1.5 to +4.5) | +0.6 | 0.46 (base 0.39) | 0.17 (base 0.08) | 1.5 | 0.25 | -9.6% | 2.7% | yes |

## Pareto frontier (simulated configurations that pass the guardrails)

| Configuration | Gain per night | Change cost | Reaches target |
|---|---|---|---|
| C+ Pass 3 after deal | +3.0 | 2.73 | no |
| R Opening draft (10 dealt + 3 drafted) | +3.1 | 5.01 | no |
| Pair: Triple Charleston + No random bonuses (no flowers, no last-tile faan) | +7.3 | 6.10 | no |

## Pair interactions (gain of the pair minus the two singles; positive = they reinforce)

| Pair | Interaction (pts) |
|---|---|

## Predicted frontier over all 8-rule subsets (estimate: singles + pair interactions, not simulated)

| Rules | Predicted gain | Rule cost |
|---|---|---|
| charleston | +4.7 | 2 |
| charleston + draft | +7.8 | 6 |

## Sanity checks

- Every level beats the one below in today's rules: yes
