# Skill experiment: how skill-based is our mahjong?

PRD (approved 8 Dec 2026): https://claude.ai/artifact/4yNSEN2oZ5CAh1mL5ENhaW

We measure how much of a player's result comes from skill and how much from the deal, under
normal rules, duplicate scoring and small rule tweaks, using the real engine and bots.

## Players: 10 calibrated levels (stage 1)

| Level | Bot | Mistake rate |
|---|---|---|
| L1 | Random (random discard, only claims wins) | 100% |
| L2 / L3 / L4 | Beginner | 50% / 25% / 0% |
| L5 / L6 / L7 | Medium | 20% / 8% / 0% |
| L8 / L9 / L10 | Master | 5% / 2% / 0% |

A mistake is a random discard among the tiles that keep the hand within one step of the bot's best plan.
Calibration (`results/calibration/`): each level against three of the level below, 3,000 deals each,
every deal played 4 times with seats rotated. Every step is ahead by at least 3.7 standard errors.
Round 1 showed that mistakes cost far more than the bot level: Master with 20% mistakes lost to plain Medium.

Stage 2 (Sensei-lite look-ahead and an Oracle that sees the wall) is not built yet.

## Arms

Rules flags live in `Game` (`variant` option, all off by default; live tables never set them):

| Arm | Flag |
|---|---|
| A. Normal | none |
| B1. Duplicate, seats rotated | each deal played 4 times, players rotate seats; a play scores points minus the average of everyone who held that seat on that deal |
| B2. Duplicate, Same Wall | 6 tables play the same deals; score = points minus the average of the other tables' players in the same seat |
| flatPay | `pay: 'flat'`: a win pays the faan itself, capped at 8 |
| noFlowers | `flowers: 'none'`: 136 tiles, no flower faan, no "No flowers" faan |
| drawTwo | `drawTwo`: each wall draw shows 2 tiles, keep 1, the other goes to the far end of the wall |
| pass3 | `pass3`: after the deal everyone passes 3 tiles to the next seat |
| openWallTop | `openWallTop`: next wall tile face up (bots use it only to skip a pung/chow when the known draw is as good) |
| minFaan1 | faan minimum 1 |
| spicyPay (luck) | `pay: 'spicy'`: doubling with no cap, up to 8,192 |
| bigFlowers (luck) | `flowers: 'big'`: each flower 1 faan, own flower 2, all eight a limit hand |
| luckyHand (luck) | `luckyHand`: 1 hand in 10, fixed by the seed, pays 5 times |
| 3 combos | flat + no flowers; + draw 2; Same Wall + flat + no flowers |

drawTwo and pass3 add decisions that the live action protocol does not have yet; the simulation answers them through `hooks`.

## Tests per arm

- **Mixed-table matches:** 24,000 four-hand matches, each table seating 4 different levels drawn at random
  (the same lineups and deals in every arm). Nights, the 10-player field and the 80-player population are built by
  resampling these matches, because all players of one level are the same bot.
- **Adjacent ladder:** 9 neighbouring pairs, 1,500 deals each, played 4 times with seats rotated.

All scores are divided by the arm's average win payout so arms with different payout tables compare fairly.
See `packages/engine/test/skill/stats.ts` for every metric.

## Running

```
npm run skill -- --arms all --matches 24000 --ladder 1500 --out docs/research/skill-experiment/results/stage1
npm run skill -- --arms normal,dup-field --matches 6000 --ladder 0          # quick look
npm run skill -- --arms normal --matches 0 --ladder 3000 --mistakes 1,0.5,0.25,0,0.2,0.08,0,0.05,0.02,0   # calibration
```

Uses every core (worker threads). About 10 ms per hand per core.
