# Game server

One Node.js process that runs every live table. Browsers send intentions over a WebSocket; the server owns the
game, checks every move against the rules engine, runs the clocks and the bots, and sends each seat only what
that seat may see.

```
browser ── wss://…/ws ──> GameServer ── TableRoom (engine Table + seats + connections)
                              │                │
                              │                ├─ Redis: room record + the current hand's actions
                              │                └─ outbox (Redis) ──> Supabase record_hand(), one call per hand
                              └─ Supabase public keys: session token check on hello
```

## Run it

```
# Local play, no accounts or Redis (tokens are "dev:<id>:<name>"):
node packages/server/scripts/dev-table.ts
python3 -m http.server 8123
# open http://localhost:8123/play/?room=DEVTBL&server=ws://localhost:8787/ws&token=dev:you:You

# Production (Railway start command):
node packages/server/src/main.ts
```

| Variable | Meaning |
| --- | --- |
| `PORT` | Port to listen on (Railway sets it) |
| `ALLOWED_ORIGINS` | Comma-separated site origins allowed to open a socket, e.g. `https://mahjong8.com` |
| `REDIS_URL` | Live table state. Without it tables live in memory and die with the process |
| `SUPABASE_URL` | The Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only. Never ship it to a browser |
| `SUPABASE_JWT_SECRET` | Only for a project still on legacy shared-secret (HS256) tokens |
| `DEV_AUTH=1` | Local play without Supabase |

`GET /healthz` reports rooms, sockets, hands waiting in the outbox and failed writes. Use it as the Railway health check.

## What it guarantees

- **Sign-in:** the token travels in the first `hello` message, never the URL. No valid hello within 5 s, a wrong
  origin, or no seat at that table: the socket is closed. An out-of-date client is told to reload.
- **Limits:** 20 messages a second and 2 KB a message per connection.
- **Moves:** every action goes through the engine's `legalActions`; anything else gets an `error` and changes nothing.
- **Hidden tiles:** events carry only the change, redacted per seat. The tests check at the moment of sending that no
  message contains a tile still concealed in another hand.
- **Clocks:** 20 s turn, 8 s claim, 60 s time bank, and every discard holds a 1.2 s claim window whether or not
  anyone can claim. A seat whose player has gone plays the default move in tournaments and a gentle bot in rooms.
- **Restarts:** each action is appended to Redis as it happens. On `SIGTERM` the server pauses and saves every table and
  hangs up; clients reconnect and the new process rebuilds each table from the saved hand start plus its actions.
  After a crash the same rebuild happens once the dead process's 30 s lease on the table runs out. A lease per table
  stops two processes running the same table during a deploy overlap.
- **Finished hands:** written to an outbox in Redis, then to Postgres through `record_hand`, retried every 30 s until
  confirmed. The write is keyed on (game, hand number), so a retry never counts twice.
- **Idle tables:** closed after 30 minutes without a move; finished tables are kept 10 minutes so players can read the result.

## Deploys

Do not deploy while a tournament is live. A deploy mid-hand is safe (see the tests) but every player sees a short reconnect.

## Tests

`npm test` runs everything against real sockets on a spare port: four players through 20 hands, a cheating client, a
dropped browser, an absent player, a deploy, a crash, a database outage, and the Supabase calls against a stand-in for
its HTTP API. The Redis tests use `REDIS_URL` if set (CI), else a local `redis-server`, else they are skipped.

## Known limits

- Seeds are 32 bits (the engine's generator). Before real-money tournaments this should move to a wider seed, so a
  player cannot search for the seed that matches their own tiles.
- Rooms are created by code (`GameServer.createRoom`); the lobby and room codes arrive in Phase 3.
