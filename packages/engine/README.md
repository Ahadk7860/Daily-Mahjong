# Engine

The Hong Kong Mahjong rules engine, the table controller and the client-side table model, in TypeScript.
The game server and the browser both run this code. `npm run build` bundles it to `rules/engine.js`, the
one file the static pages import; that file is committed because the site has no build step on its host,
and CI fails if it is stale.

| File | What it does |
| --- | --- |
| `src/game.ts` | `Game`: deal, flowers, draws, claims, scoring, payments. Players change it only through `apply(seat, action)`; `advance()` runs the automatic steps. |
| `src/scoring.ts` | Faan scoring and the payment table |
| `src/table.ts` | `Table`: one table's seats, bots, prompts and timers. No sockets or storage; the server and the offline table both wrap it. |
| `src/client.ts` | `ClientTable`: the table as one seat sees it, built from a snapshot and kept current by events |
| `src/bot.ts` | Bots |
| `src/protocol.ts` | Shared types: actions, events, views, messages, engine and protocol versions |

## What the server relies on

- **Replay.** A hand is its seed plus its ordered actions. `game.handLog()` returns both; `Game.fromLog(log)`
  rebuilds the exact state. Stored hands also record `ENGINE_VERSION`.
- **Saving mid-hand.** The random generator's state is a number on the game, so `game.snapshot()` is plain
  JSON and `Game.restore()` resumes it.
- **Per-player views.** `game.view(seat)` and `game.redact(event, seat)` contain only what that seat may
  see. Other hands and the wall are counts.
- **Hidden tile ids.** Each hand gives every tile a random public id. A client learns a tile's face only
  when the tile is revealed to it. The engine's own ids, which do encode the face, never leave it.
- **Legal actions and timeouts.** `legalActions(seat)` lists what a seat may do; anything else throws
  `IllegalAction`. `defaultAction(seat)` is the timeout move: discard the drawn tile, pass on claims.

## Commands (from the repo root)

    npm test                      # engine, table, payouts, the 100 fixed hands, landing page checks
    npm run simulate -- 10000     # bot-vs-bot hands, each replayed from its log
    npm run typecheck
    npm run build                 # rebuild rules/engine.js after changing packages/engine/src
