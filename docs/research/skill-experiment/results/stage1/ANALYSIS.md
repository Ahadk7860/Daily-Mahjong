# Skill experiment analysis

Baseline (today's rules): skill share 5.4% per hand, 63.4% per 32-hand night (95% 62.2-64.3). Target gain: +18.3 points per night (half the gap to 100%).

## Every configuration, ranked by skill gain per night

| Configuration | Gain per night (pts, 95%) | Gain per hand | Master vs Beginner edge | Master vs Medium edge | Rule cost | Drift | Hand length | Upset (match) | Passes guardrails |
|---|---|---|---|---|---|---|---|---|---|
| Combo: flat + no flowers + draw 2 | +15.4 (+14.3 to +16.5) | +5.9 | 0.44 (base 0.37) | 0.08 (base 0.08) | 4.25 | 0.38 | -11.1% | 2.2% | yes |
| C+ Flat pay (faan, cap 8) | +10.6 (+9.5 to +11.7) | +3.3 | 0.34 (base 0.37) | 0.04 (base 0.08) | 1 | 0.00 | -0.0% | 3.0% | no |
| Combo: flat pay + no flowers | +8.0 (+6.8 to +9.1) | +2.3 | 0.31 (base 0.37) | 0.06 (base 0.08) | 2.25 | 0.32 | +10.2% | 3.6% | no |
| All compatible rules (triple Charleston) | +7.7 (+6.4 to +8.9) | +2.2 | 0.74 (base 0.37) | 0.38 (base 0.08) | 17 | 1.17 | -52.3% | 1.5% | no |
| All compatible rules (double Charleston) | +7.2 (+5.9 to +8.4) | +2.1 | 0.79 (base 0.37) | 0.30 (base 0.08) | 17.5 | 1.28 | -57.6% | 1.7% | no |
| Pair: Double Charleston (6 passes) + No random bonuses (no flowers, no last-tile faan) | +5.3 (+3.9 to +6.7) | +1.4 | 0.65 (base 0.37) | 0.43 (base 0.08) | 4 | 0.72 | -28.6% | 1.8% | no |
| Pair: Double Charleston (6 passes) + Equal start (East draws first) | +5.1 (+3.8 to +6.4) | +1.3 | 0.67 (base 0.37) | 0.36 (base 0.08) | 3 | 0.73 | -33.6% | 2.1% | no |
| Pair: Triple Charleston + No random bonuses (no flowers, no last-tile faan) | +5.1 (+3.6 to +6.5) | +1.3 | 0.59 (base 0.37) | 0.46 (base 0.08) | 3.5 | 0.52 | -17.9% | 2.0% | yes |
| Pair: Triple Charleston + Equal start (East draws first) | +4.8 (+3.5 to +6.1) | +1.2 | 0.60 (base 0.37) | 0.37 (base 0.08) | 2.5 | 0.56 | -24.7% | 2.2% | no |
| Combo: Same Wall + flat + no flowers | +4.6 (+3.4 to +5.8) | +1.4 | 0.31 (base 0.37) | 0.06 (base 0.08) | 3.25 | 0.32 | +10.0% | 5.1% | no |
| Pair: Public tile market + No random bonuses (no flowers, no last-tile faan) | +4.6 (+3.2 to +6.0) | +1.2 | 0.47 (base 0.37) | 0.16 (base 0.08) | 4.5 | 0.51 | -17.4% | 2.2% | yes |
| C+ Draw 2 keep 1 | +4.5 (+3.0 to +5.9) | +1.1 | 0.47 (base 0.37) | 0.10 (base 0.08) | 2 | 0.50 | -20.8% | 2.4% | no |
| Pair: Public tile market + Equal start (East draws first) | +4.5 (+3.1 to +5.8) | +1.2 | 0.44 (base 0.37) | 0.11 (base 0.08) | 3.5 | 0.67 | -30.8% | 2.4% | no |
| Pair: Public tile market + Visible draw wall | +4.0 (+2.6 to +5.3) | +1.1 | 0.48 (base 0.37) | 0.14 (base 0.08) | 6 | 0.72 | -33.0% | 2.4% | no |
| Pair: Opening draft (10 dealt + 3 drafted) + Visible draw wall | +3.9 (+2.5 to +5.3) | +0.9 | 0.54 (base 0.37) | 0.15 (base 0.08) | 7 | 0.33 | -15.1% | 2.2% | yes |
| Pair: Draw tokens (2 a hand, see 3 take 1) + Opening draft (10 dealt + 3 drafted) | +3.8 (+2.3 to +5.3) | +0.9 | 0.48 (base 0.37) | 0.12 (base 0.08) | 7 | 0.34 | -17.4% | 2.6% | yes |
| Pair: Public tile market + Opening draft (10 dealt + 3 drafted) | +3.6 (+2.2 to +4.9) | +0.9 | 0.45 (base 0.37) | 0.13 (base 0.08) | 7 | 0.78 | -38.4% | 2.4% | no |
| C+ Public pick (3 face-up tiles) | +3.6 (+2.1 to +5.0) | +0.9 | 0.43 (base 0.37) | 0.13 (base 0.08) | 3 | 0.66 | -30.1% | 2.4% | no |
| Pair: Double Charleston (6 passes) + Opening draft (10 dealt + 3 drafted) | +3.4 (+2.0 to +4.8) | +0.8 | 0.70 (base 0.37) | 0.32 (base 0.08) | 6.5 | 0.80 | -38.1% | 1.8% | no |
| Pair: Draw tokens (2 a hand, see 3 take 1) + Visible draw wall | +3.3 (+1.8 to +4.7) | +0.8 | 0.47 (base 0.37) | 0.10 (base 0.08) | 6 | 0.28 | -12.2% | 2.4% | yes |
| Pair: Triple Charleston + Opening draft (10 dealt + 3 drafted) | +3.2 (+1.8 to +4.7) | +0.8 | 0.64 (base 0.37) | 0.31 (base 0.08) | 6 | 0.67 | -31.1% | 1.9% | no |
| Pair: Equal start (East draws first) + Visible draw wall | +3.1 (+1.7 to +4.4) | +0.7 | 0.46 (base 0.37) | 0.13 (base 0.08) | 3.5 | 0.15 | -5.7% | 2.4% | yes |
| R Visible draw wall | +3.0 (+1.7 to +4.3) | +0.7 | 0.45 (base 0.37) | 0.12 (base 0.08) | 3 | 0.15 | -5.7% | 2.4% | yes |
| R Opening draft (10 dealt + 3 drafted) | +2.6 (+1.1 to +4.2) | +0.6 | 0.46 (base 0.37) | 0.15 (base 0.08) | 4 | 0.21 | -9.4% | 2.5% | yes |
| Pair: Public tile market + Draw tokens (2 a hand, see 3 take 1) | +2.5 (+1.1 to +3.9) | +0.7 | 0.42 (base 0.37) | 0.12 (base 0.08) | 6 | 0.76 | -34.9% | 2.5% | no |
| Pair: Triple Charleston + Visible draw wall | +2.3 (+0.8 to +3.9) | +0.5 | 0.65 (base 0.37) | 0.33 (base 0.08) | 5 | 0.63 | -30.4% | 2.0% | no |
| Pair: Triple Charleston + Draw tokens (2 a hand, see 3 take 1) | +2.0 (+0.5 to +3.4) | +0.4 | 0.61 (base 0.37) | 0.31 (base 0.08) | 5 | 0.64 | -33.6% | 2.2% | no |
| Pair: Opening draft (10 dealt + 3 drafted) + Equal start (East draws first) | +1.9 (+0.5 to +3.3) | +0.4 | 0.46 (base 0.37) | 0.15 (base 0.08) | 4.5 | 0.21 | -9.2% | 2.6% | yes |
| C+ Pass 3 after deal | +1.8 (+0.3 to +3.3) | +0.4 | 0.47 (base 0.37) | 0.17 (base 0.08) | 1.5 | 0.25 | -10.0% | 2.7% | yes |
| Pair: Draw tokens (2 a hand, see 3 take 1) + Equal start (East draws first) | +1.8 (+0.3 to +3.2) | +0.4 | 0.39 (base 0.37) | 0.08 (base 0.08) | 3.5 | 0.17 | -7.3% | 2.7% | no |
| R Draw tokens (2 a hand, see 3 take 1) | +1.5 (+0.1 to +3.0) | +0.3 | 0.39 (base 0.37) | 0.07 (base 0.08) | 3 | 0.17 | -7.3% | 2.8% | no |
| C+ Open top wall tile | +1.4 (+0.1 to +2.8) | +0.3 | 0.40 (base 0.37) | 0.10 (base 0.08) | 2 | 0.03 | -0.9% | 2.9% | yes |
| R Double Charleston (6 passes) | +1.4 (-0.0 to +2.9) | +0.3 | 0.66 (base 0.37) | 0.33 (base 0.08) | 2.5 | 0.74 | -35.0% | 2.0% | no |
| C+ Charleston (3 passes: right, across, left) | +1.4 (-0.1 to +2.8) | +0.3 | 0.58 (base 0.37) | 0.34 (base 0.08) | 2 | 0.56 | -25.4% | 2.2% | no |
| Pair: Double Charleston (6 passes) + Visible draw wall | +1.3 (-0.1 to +2.6) | +0.3 | 0.69 (base 0.37) | 0.34 (base 0.08) | 5.5 | 0.79 | -39.6% | 2.0% | no |
| B1. Duplicate, seats rotated | +1.2 (-0.2 to +2.6) | +1.9 | 0.37 (base 0.37) | 0.08 (base 0.08) | 1 | 0.00 | -0.1% | 3.2% | no |
| Pair: Double Charleston (6 passes) + Draw tokens (2 a hand, see 3 take 1) | +1.0 (-0.3 to +2.4) | +0.2 | 0.65 (base 0.37) | 0.31 (base 0.08) | 5.5 | 0.79 | -42.9% | 2.2% | no |
| Pair: Opening draft (10 dealt + 3 drafted) + No random bonuses (no flowers, no last-tile faan) | +0.6 (-1.0 to +2.1) | +0.1 | 0.41 (base 0.37) | 0.14 (base 0.08) | 5.5 | 0.20 | +2.3% | 2.8% | no |
| Pair: No random bonuses (no flowers, no last-tile faan) + Visible draw wall | +0.4 (-0.9 to +1.7) | +0.0 | 0.37 (base 0.37) | 0.13 (base 0.08) | 4.5 | 0.19 | +4.5% | 2.8% | no |
| R Equal start (East draws first) | +0.1 (-1.3 to +1.5) | +0.0 | 0.37 (base 0.37) | 0.09 (base 0.08) | 0.5 | 0.00 | +0.0% | 3.1% | no |
| Combo: Charleston + public pick | -0.1 (-1.6 to +1.3) | +0.0 | 0.54 (base 0.37) | 0.29 (base 0.08) | 5 | 0.99 | -50.8% | 2.5% | no |
| C- Big flowers | -0.3 (-1.7 to +1.1) | -0.1 | 0.41 (base 0.37) | 0.03 (base 0.08) | 1 | 0.68 | -19.0% | 3.0% | luck check |
| Pair: Double Charleston (6 passes) + Public tile market | -0.7 (-2.0 to +0.7) | -0.1 | 0.63 (base 0.37) | 0.28 (base 0.08) | 5.5 | 1.10 | -57.6% | 2.4% | no |
| B3. Seat-locked draws (claims never shift draws) | -2.0 (-3.4 to -0.5) | -0.5 | 0.37 (base 0.37) | 0.07 (base 0.08) | 0.5 | 0.06 | -1.5% | 3.1% | no |
| Pair: Draw tokens (2 a hand, see 3 take 1) + No random bonuses (no flowers, no last-tile faan) | -2.4 (-3.9 to -0.9) | -0.6 | 0.36 (base 0.37) | 0.11 (base 0.08) | 4.5 | 0.22 | +4.1% | 3.0% | no |
| B4. Same Wall + seat-locked draws | -2.7 (-4.1 to -1.4) | -0.5 | 0.37 (base 0.37) | 0.07 (base 0.08) | 1.5 | 0.07 | -1.4% | 5.8% | no |
| B2. Duplicate, Same Wall (field) | -4.0 (-5.5 to -2.5) | -0.7 | 0.37 (base 0.37) | 0.08 (base 0.08) | 1 | 0.01 | -0.0% | 5.4% | no |
| C+ No flowers | -4.1 (-5.7 to -2.6) | -0.9 | 0.32 (base 0.37) | 0.09 (base 0.08) | 1.25 | 0.32 | +10.2% | 3.6% | no |
| Pair: Equal start (East draws first) + No random bonuses (no flowers, no last-tile faan) | -4.4 (-5.9 to -2.8) | -0.9 | 0.32 (base 0.37) | 0.09 (base 0.08) | 2 | 0.33 | +10.2% | 3.7% | no |
| R No random bonuses (no flowers, no last-tile faan) | -4.4 (-5.9 to -2.8) | -0.9 | 0.32 (base 0.37) | 0.09 (base 0.08) | 1.5 | 0.33 | +10.2% | 3.7% | no |
| C+ 1-faan minimum | -9.1 (-11.2 to -6.9) | -1.6 | 0.52 (base 0.37) | 0.06 (base 0.08) | 0.5 | 1.48 | -29.3% | 3.1% | no |
| C- Lucky hand (1 in 10 pays 5x) | -11.4 (-13.1 to -9.6) | -2.0 | 0.37 (base 0.37) | 0.07 (base 0.08) | 1 | 0.00 | +0.0% | 3.3% | luck check |
| C- Uncapped doubling | -49.0 (-52.3 to -45.7) | -4.8 | 0.40 (base 0.37) | 0.14 (base 0.08) | 1 | 0.00 | +0.0% | 3.1% | luck check |

## Pareto frontier (simulated configurations that pass the guardrails)

| Configuration | Gain per night | Change cost | Reaches target |
|---|---|---|---|
| C+ Open top wall tile | +1.4 | 2.13 | no |
| C+ Pass 3 after deal | +1.8 | 2.75 | no |
| R Visible draw wall | +3.0 | 3.75 | no |
| Pair: Equal start (East draws first) + Visible draw wall | +3.1 | 4.26 | no |
| Pair: Triple Charleston + No random bonuses (no flowers, no last-tile faan) | +5.1 | 6.11 | no |
| Combo: flat + no flowers + draw 2 | +15.4 | 6.13 | no |

## Pair interactions (gain of the pair minus the two singles; positive = they reinforce)

| Pair | Interaction (pts) |
|---|---|
| doubleCharleston + noBonus | +8.2 |
| charleston + noBonus | +8.1 |
| publicPick + noBonus | +5.4 |
| doubleCharleston + equalStart | +3.6 |
| charleston + equalStart | +3.4 |
| draft + noBonus | +2.3 |
| noBonus + visibleWall | +1.8 |
| publicPick + equalStart | +0.8 |
| tokens + noBonus | +0.4 |
| tokens + equalStart | +0.1 |
| equalStart + visibleWall | -0.0 |
| equalStart + noBonus | -0.1 |
| tokens + draft | -0.4 |
| doubleCharleston + draft | -0.7 |
| charleston + draft | -0.8 |
| draft + equalStart | -0.9 |
| charleston + tokens | -0.9 |
| tokens + visibleWall | -1.2 |
| draft + visibleWall | -1.7 |
| doubleCharleston + tokens | -1.9 |
| charleston + visibleWall | -2.0 |
| publicPick + tokens | -2.6 |
| publicPick + visibleWall | -2.6 |
| publicPick + draft | -2.6 |
| doubleCharleston + visibleWall | -3.1 |
| charleston + publicPick | -5.1 |
| doubleCharleston + publicPick | -5.7 |

## Predicted frontier over all 8-rule subsets (estimate: singles + pair interactions, not simulated)

| Rules | Predicted gain | Rule cost |
|---|---|---|
| equalStart | +0.1 | 0.5 |
| charleston | +1.4 | 2 |
| charleston + equalStart | +4.8 | 2.5 |
| doubleCharleston + equalStart | +5.1 | 3 |
| charleston + equalStart + noBonus | +8.4 | 4 |
| doubleCharleston + equalStart + noBonus | +8.9 | 4.5 |
| charleston + publicPick + noBonus | +8.9 | 6.5 |
| charleston + publicPick + equalStart + noBonus | +13.1 | 7 |
| charleston + publicPick + equalStart + noBonus + visibleWall | +13.2 | 10 |
| charleston + publicPick + draft + equalStart + noBonus | +13.8 | 11 |

## Sanity checks

- Every level beats the one below in today's rules: yes
- C- Uncapped doubling lowers skill: yes (-49.0)
- C- Big flowers lowers skill: yes (-0.3)
- C- Lucky hand (1 in 10 pays 5x) lowers skill: yes (-11.4)
