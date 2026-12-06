# Mahjong8 house rules: written spec

This is the single written reference for how a Mahjong8 hand is played and scored. Players, the tests in `tests/hands/` and any dispute all refer to it. The confirmed house rules come from `docs/BUILD_PLAN.md` (Game rules, confirmed 5 Dec 2026). Everything else describes what `rules/engine.js` does today, so the spec and the engine agree; where the engine and this spec differ, it is listed in [ENGINE_FINDINGS.md](ENGINE_FINDINGS.md). The turn-by-turn flow, timeouts and priorities are in [STATE_DIAGRAM.md](STATE_DIAGRAM.md).

Any change to this file that alters a fixed hand's result must change `tests/hands/hands.json` in the same pull request.

## 1. Tiles and seats

- 144 tiles: four copies of 34 kinds (dots, bamboo and characters 1-9; East, South, West, North winds; red, green and white dragons) plus 8 bonus tiles: flowers plum, orchid, bamboo, chrysanthemum and seasons spring, summer, autumn, winter.
- Flower and season number 1-4 belong to seats East, South, West, North.
- Four seats. The dealer is East; seat winds follow counter-clockwise (South is the dealer's right, the next to play).
- The round wind starts at East and moves on after the deal has passed four times.

## 2. The deal

1. The wall is shuffled from the hand's seed. Three dice choose where the wall is broken.
2. Each player takes 4 tiles three times, then 1 each, then the dealer takes one more: the dealer holds 14, the others 13.
3. Flower replacement, starting with the dealer and going round: each bonus tile in a hand is laid out and replaced from the far end of the wall (the tail). A replacement that is itself a bonus tile is replaced again.
4. The dealer then has the first turn without drawing.

## 3. A turn

1. **Draw** from the front of the wall. A bonus tile is laid out and replaced from the tail, repeatedly if needed.
2. **Self options** after a draw (or on the dealer's first turn): declare a self-drawn win, declare a concealed kong (four in hand), or add a fourth tile to an exposed pung (added kong). After any kong the player draws a replacement from the tail. Kongs may not be declared once the wall is empty.
3. **Discard** one tile. This opens the claim window (section 4).
4. If nobody claims, the next player (to the right) draws.

After claiming a pung or chow the player must discard straight away; they cannot win or declare a kong on that turn.

## 4. Claims

Every discard opens a claim window for the three other players.

| Claim | Who may make it | Notes |
| --- | --- | --- |
| Win | Anyone whose hand is complete with the tile and reaches the faan minimum | Allowed on the last discard |
| Kong | Anyone holding three of the tile | Not on the last discard. Then draws a replacement from the tail |
| Pung | Anyone holding two of the tile | Not on the last discard |
| Chow | Only the player to the discarder's right (the next to play) | Not on the last discard |

**Priority:** Win > Kong = Pung > Chow. Among equal claims the nearest seat after the discarder wins. **Two or more players win on the same discard: only the nearest seat after the discarder wins** (confirmed). There is no double or triple win.

**Robbing a kong** (confirmed, +1 faan): when a player adds a fourth tile to an exposed pung, anyone who can win on that tile (at the minimum) may take it. Nearest seat wins if several can. A concealed kong cannot be robbed, even for thirteen orphans. If nobody robs, the kong stands and the player draws a replacement.

A claim that the player is not entitled to (for example a win below the minimum, a chow from the wrong seat) is ignored as a pass.

## 5. End of a hand

- **Win**: the hand ends at once.
- **Played to the last tile** (confirmed): no dead wall is held back. When the last tile is drawn, that player may win on it ("last tile of the wall") or discard. The last discard may only be claimed for a win ("last discard"). If nobody wins, the hand is a draw with no payments.
- **Dealer**: keeps the deal after winning or after a drawn hand; otherwise the deal passes to the right. After four passes the round wind moves on.

## 6. Scoring

A winning hand is four sets (pungs, kongs or chows) plus a pair, or thirteen orphans. The engine tries every way to split the hand and keeps the highest-scoring one. Faan from every line that applies are added, then capped at the limit.

- **Faan minimum to win: 3** (confirmed). Casual rooms may choose 0 or 1.
- **Limit: 13** (confirmed).
- **Seven or eight flowers as a special win: not used** (confirmed). They score only as listed below.

### Bonus faan

| Line | Faan |
| --- | --- |
| Self-draw | 1 |
| Concealed hand (no exposed melds; concealed kongs are fine), on any win | 1 |
| No flowers or seasons | 1 |
| Seat flower (the flower with your seat's number) | 1 |
| Seat season | 1 |
| All four flowers (replaces seat flower) | 2 |
| All four seasons (replaces seat season) | 2 |
| Last tile of the wall (self-drawn) | 1 |
| Last discard | 1 |
| Win on a kong replacement | 1 |
| Robbing the kong | 1 |

### Hand patterns

| Line | Faan | Notes |
| --- | --- | --- |
| Common hand (all chows) | 1 | Any pair, including a dragon or wind pair |
| Dragon pung (each) | 1 | Not added when small or big three dragons applies |
| Seat wind pung | 1 | |
| Round wind pung | 1 | Adds to the seat wind pung when they are the same wind |
| All pungs | 3 | |
| Four concealed pungs | 8 | Replaces all pungs. A pung finished by someone else's discard is exposed |
| All terminals (only 1s and 9s) | 10 | Replaces all pungs |
| Half flush (one suit plus honors) | 3 | |
| Full flush (one suit, no honors) | 7 | |
| All honors | 10 | |
| Small three dragons (two dragon pungs, dragon pair) | 5 | |
| Big three dragons | 8 | |
| Small four winds (three wind pungs, wind pair) | 6 | Seat and round wind pungs still add |
| Big four winds | 13 | |
| All kongs | 13 | |
| Thirteen orphans | 13 | Scored alone, no other lines |
| Heavenly hand (dealer complete before the first discard) | 13 | |

Kongs carry no faan of their own. Patterns some tables use and Mahjong8 does not: earthly hand, nine gates, mixed terminals, seven pairs, "flower on flower" bonuses.

### Payments

Points per winning hand, by faan (the engine's `PAY` table):

| Faan | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Points (unit) | 1 | 2 | 4 | 8 | 16 | 24 | 32 | 48 | 64 | 96 | 128 | 192 | 256 | 384 |

This is the Hong Kong "half-spicy" (半辣) scale, the best-known table: it doubles up to 4 faan, then each odd faan is 1.5 times the one before and each even faan doubles the one two below. It runs all the way to the 13-faan limit, so a limit hand pays three times a 10-faan hand (decided 5 Dec 2026).

- **Discard win** (decided 6 Dec 2026, "discarder pays all"): the discarder pays four times the unit and the other two pay nothing. The winner collects the same 4 units as under the old split rule; the whole cost now falls on the player who dealt in.
- **Self-drawn win**: all three pay double the unit. A win on a kong replacement is a self-draw, including after a kong claimed from a discard (the discarder of that tile has no extra liability).
- **Robbing a kong**: the player whose kong was robbed pays as the discarder (all 4 units).

## 7. Timeouts and disconnects

Timers live in the room, not the engine (Build plan, Phase 2): turn 20 s, claim 8 s, plus a 60 s time bank per player per hand. Every discard holds the claim window open for at least 1.2 s, whether or not anyone can claim.

| Timeout or state | Default action |
| --- | --- |
| Turn timer and time bank run out after a draw | Discard the drawn tile |
| Turn timer runs out after a pung or chow claim (no drawn tile) | Discard the last tile in the sorted hand (proposed; engine `legalActions` default, Phase 0 item 5) |
| Claim timer runs out | Pass |
| Self-drawn win or kong available at timeout | Not taken |

**Player disconnected in a tournament** (confirmed, build in Phase 2): the seat discards the tile it draws and passes every claim. It never wins, so no bot decides a result. In casual rooms a lowest-strength bot plays the seat instead.

## 8. Tournament standings

Placement points per table round: 1st 4, 2nd 2, 3rd 1, 4th 0 (confirmed). Ties broken by total raw points, then fewest points lost, then largest single hand in faan, then earliest registration. Built in Phase 4; not covered by the fixed hands.

### The Nightly 7 (arena format, decided 6 Dec 2026)

The nightly tournament runs as a one-hour arena, not fixed rounds. Players are shown the rules at `/tournaments/rules/`; this is the same thing in brief.

- 7:00 to 8:00 PM Pacific every night. Free entry, accounts only (no guests), 18+.
- A match is 4 hands at one table; the deal passes as in section 5. When a match ends, the player rejoins the queue and is seated with the next three waiting, avoiding the same three opponents as the last match where possible. After 30 seconds with fewer than four waiting, house bots fill the seats; bots never place.
- Points per match: 4 / 2 / 1 / 0 by match score, ties to the seat nearer the first dealer. Hot streak: after two 1st places in a row, each further 1st scores 8 until the player places lower.
- Late join until 7:40 PM. No new matches start after 7:40; matches in play finish and count.
- Standings: points, then raw points, then fewest points lost, then largest hand in faan, then earliest registration. Prizes need at least 3 finished matches; players with fewer are ranked after those with 3 or more.
- Disconnects follow section 7: the seat discards its draw and passes, and never wins. A player who is not connected between matches is not seated again until they return.

