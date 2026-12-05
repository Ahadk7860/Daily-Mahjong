# Hand state diagram

One hand, from shuffle to result. Names in `code` are the engine's phases (`Game.phase`) and methods in `rules/engine.js`. Timers are held by the room; on expiry the room plays the default action shown. Rules and scoring are in [HOUSE_RULES.md](HOUSE_RULES.md).

```mermaid
stateDiagram-v2
    [*] --> deal: startHand() shuffle from seed, roll dice
    deal --> deal: dealStep() 4-4-4-1, dealer +1
    deal --> flowers: all 13/14 tiles dealt
    flowers --> flowers: flowerStep() bonus tile out, replacement from tail
    flowers --> discard: no bonus tiles left, dealer to act (first turn)

    draw --> exhausted: wall empty
    draw --> draw: drew a bonus tile, replace from tail
    draw --> discard: drew a tile (head, or tail after a kong/flower)

    state discard {
        [*] --> choose
        choose --> selfWin: declareSelfWin() complete and faan >= min
        choose --> concealedKong: declareKong() four in hand, wall not empty
        choose --> addedKong: declareKong() fourth tile onto own pung
        choose --> discarded: discard(tile)  [timeout: drawn tile]
    }
    selfWin --> over
    concealedKong --> draw: replacement from tail
    addedKong --> rob: someone can win on the tile
    addedKong --> draw: nobody can, replacement from tail
    discarded --> claim

    state claim {
        [*] --> window: options for the 3 other seats, at least 1.2 s
        window --> resolve: all answered or 8 s  [timeout: pass]
    }
    rob --> over: win (nearest seat)
    rob --> draw: all pass, kong stands, replacement from tail

    resolve --> over: win (nearest seat after discarder)
    resolve --> draw: kong, claimant draws replacement from tail
    resolve --> discard: pung or chow, claimant must discard (no win, no kong)
    resolve --> draw: no claim, next seat draws
    resolve --> exhausted: no claim on the last discard

    exhausted --> over: drawn hand, no payments
    over --> [*]: result, next dealer
```

## Transition rules

| From | Event | To | Rule |
| --- | --- | --- | --- |
| `deal` | 13 rounds of `dealStep()` | `flowers` | Dealer 14 tiles, others 13 |
| `flowers` | `flowerStep()` finds a bonus tile | `flowers` | Order: dealer first, then to the right. Replacement from the tail |
| `flowers` | no bonus tiles left | `discard` (dealer) | Heavenly hand possible now and only now |
| `draw` | wall empty | `over` (draw) | No payments, dealer keeps the deal |
| `draw` | bonus tile | `draw` | Tile laid out, next draw from the tail. An earlier kong still counts for "win on a kong replacement" |
| `draw` | ordinary tile | `discard` | Taking the last tile marks "last tile of the wall" |
| `discard` | self-drawn win | `over` | Faan at least the minimum; all three pay double |
| `discard` | concealed kong | `draw` (tail) | Wall must not be empty; never robbable |
| `discard` | added kong | `claim` (rob) or `draw` | Robbable by any seat with a legal win |
| `discard` | discard | `claim` | Every discard opens the window, even when nobody can claim |
| `claim` | resolve | see priority | Win > Kong = Pung > Chow; ties to the nearest seat after the discarder |
| `claim` | pung or chow | `discard` | Claimant may not win or kong this turn |
| `claim` | kong | `draw` (tail) | |
| `claim` | nothing, wall empty | `over` (draw) | |
| `claim` | nothing | `draw` (next seat) | |

## Timers and defaults

| State | Timer | Default on expiry |
| --- | --- | --- |
| `discard` after a draw | 20 s turn, then the 60 s hand bank | Discard the drawn tile |
| `discard` after a pung or chow | 20 s turn, then the bank | Discard the last tile in the sorted hand |
| `claim` | 8 s, minimum 1.2 s open | Pass |
| Disconnected seat (tournament) | none | Discard the drawn tile, pass every claim, never win |
| Disconnected seat (casual) | none | Lowest-strength bot plays |
