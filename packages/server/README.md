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
DEV_AUTH=1 node packages/server/src/main.ts
python3 -m http.server 8123
# open http://localhost:8123/play/?server=ws://localhost:8787/ws&token=dev:you:You and press "Play with friends"
# (or a ready-made table with bots: node packages/server/scripts/dev-table.ts, then add &room=DEVTBL)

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

## Rooms with friends

`POST /rooms` (header `Authorization: Bearer <session token>`, body = rules) makes a room and returns `{ "code": "K7QF2M" }`.
Limits per account: five rooms a minute, three open at once. The link to share is `/play/?room=K7QF2M`.

A room is a **lobby** that outlives any one game. Saying hello with the room code seats the player in the first free
seat (a bot's seat if none is empty; a fifth person waits). The server sends the whole lobby as a `lobby` message
whenever it changes. Players send `{ t: 'lobby', op: … }`:

| op | Who | What |
| --- | --- | --- |
| `ready` | anyone seated | ready check |
| `sit` | anyone | move to an empty or bot seat |
| `move`, `bot`, `rules` | host | swap two seats, add or remove a bot, change the rules |
| `start` | host | bots take empty seats and the table starts |
| `pause` | host | finish the hand in play, then hold until resumed |
| `again` | host | after a session: back to the lobby with the same seats |
| `leave` | anyone, in the lobby | give up the seat |

During play a player who drops is shown as disconnected; after 60 s a bot covers the seat, and the player takes it
back the moment they return. In the lobby an absent player's seat is freed after 60 s and the room passes to someone
still there if the host has gone. Each session is its own game in the database with all four seats, so it shows in
every player's history. Lobbies are saved to Redis and survive deploys like tables do.

## Deploys

Do not deploy while a tournament is live. A deploy mid-hand is safe (see the tests) but every player sees a short reconnect.

## Tests

`npm test` runs everything against real sockets on a spare port: four players through 20 hands, a cheating client, a
dropped browser, an absent player, a deploy, a crash, a database outage, and the Supabase calls against a stand-in for
its HTTP API. The Redis tests use `REDIS_URL` if set (CI), else a local `redis-server`, else they are skipped.

## Known limits

- Seeds are 32 bits (the engine's generator). Before real-money tournaments this should move to a wider seed, so a
  player cannot search for the seed that matches their own tiles.
