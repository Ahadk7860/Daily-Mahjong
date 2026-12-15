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
# open http://localhost:8123/play/?server=ws://localhost:8787/ws&new  (a private table at once, as a guest; open the link it shows in other windows)
# (or a ready-made table with bots: node packages/server/scripts/dev-table.ts, then add &room=DEVTBL)

# Production (Railway start command):
node packages/server/src/main.ts
```

| Variable | Meaning |
| --- | --- |
| `PORT` | Port to listen on (Railway sets it) |
| `ALLOWED_ORIGINS` | Comma-separated site origins allowed to open a socket, e.g. `https://cloudmahjong.com,https://www.cloudmahjong.com` |
| `REDIS_URL` | Live table state. Without it tables live in memory and die with the process |
| `SUPABASE_URL` | The Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server only. Never ship it to a browser |
| `SUPABASE_JWT_SECRET` | Only for a project still on legacy shared-secret (HS256) tokens |
| `TRUST_PROXY=1` | The host's proxy sets `x-real-ip`. On by default on Railway. Used only to compare entrants' addresses |
| `GUEST_ROOMS=0` | Rooms with friends need an account. By default a visitor plays on a guest pass |
| `GUEST_SECRET` | Signs guest passes. Without it the server makes one and keeps it in Redis |
| `DEV_AUTH=1` | Local play without Supabase |
| `MAX_SOCKETS` | Connections open at once across everyone (default 6000). Further ones get `429` |
| `MAX_SOCKETS_PER_ADDRESS` | Connections open at once from one address (default 100 behind a proxy, otherwise no limit; `0` = no limit) |

`GET /healthz` reports rooms, sockets, hands waiting in the outbox and failed writes. Use it as the Railway health check.

## What it guarantees

- **Sign-in:** the token travels in the first `hello` message, never the URL. No valid hello within 5 s, a wrong
  origin, or no seat at that table: the socket is closed. An out-of-date client is told to reload.
- **Limits:** 20 messages a second and 2 KB a message per connection. At most 6000 connections in all and 100 from one
  address (`MAX_SOCKETS`, `MAX_SOCKETS_PER_ADDRESS`); `/healthz` counts the ones turned away as `refused`. A connection that stops reading is dropped once
  1 MB is waiting for it.
- **Dead connections:** every 25 s each connection is sent a WebSocket ping, which browsers answer by themselves. One
  that has not answered by the next check is dropped, so a phone that lost its signal shows as disconnected within
  a minute instead of holding the table for a full clock every turn.
- **Moves:** every action goes through the engine's `legalActions`; anything else gets an `error` and changes nothing.
- **Hidden tiles:** events carry only the change, redacted per seat. The tests check at the moment of sending that no
  message contains a tile still concealed in another hand.
- **Clocks:** 20 s turn, 8 s claim, 60 s time bank, and every discard holds a 1.2 s claim window whether or not
  anyone can claim. A seat whose player has gone plays the default move in tournaments and a gentle bot in rooms.
- **Restarts:** each action is appended to Redis as it happens. On `SIGTERM` the server pauses and saves every table and
  hangs up; clients reconnect and the new process rebuilds each table from the saved hand start plus its actions.
  After a crash the same rebuild happens once the dead process's 30 s lease on the table runs out. A lease per table
  stops two processes running the same table during a deploy overlap.
- **Provable deals:** each hand is dealt from a fresh 256-bit seed from the operating system. The deal is drawn from
  SHA-256(seed:0), SHA-256(seed:1), ... so nobody can work the wall out from the tiles they hold. Players get
  SHA-256(seed) in the `start` event before the deal and the seed in the `end` event; the client checks one against
  the other and shows the result on the hand's result sheet. The seed and hash are stored with the hand, and
  `Game.fromLog` rebuilds the hand from them.
- **Finished hands:** written to an outbox in Redis, then to Postgres through `record_hand`, retried every 30 s until
  confirmed. The write is keyed on (game, hand number), so a retry never counts twice.
- **Idle tables:** closed after 30 minutes without a move; finished tables are kept 10 minutes so players can read the result.

## Rooms with friends

The motion is the one Poker Now uses: one click makes a private table, the link is the invitation, and nobody signs up.

**Making a room.** `POST /rooms` returns `{ "code": "K7QF2M" }`. The body is JSON, `{ rules?, name?, token? }`. The page
sends it as `text/plain` with no `Authorization` header, so the browser asks no CORS preflight and the room exists after
one round trip. The link to share is `/play/?room=K7QF2M` (`/r/K7QF2M` on hosts that read `_redirects` or `vercel.json`),
and `/play/?new` (or `/new`) makes a room the moment the page opens.

**Who a player is.** Someone signed in sends their session token (in the body, or `Authorization: Bearer`). Anyone else
is a **guest**: with no token the server replies with a guest pass, `guest.<id>.<signature>`, in the `POST /rooms` answer
or as a `guest` message after a `hello` whose token is `''`. The pass is an id signed with a secret the server keeps
(`GUEST_SECRET`, or one it makes and saves in Redis), so checking it needs no database. The browser keeps it, so a
refresh or a later visit is the same person in the same seat. Guests play under the name they type (`hello.name`, or the
`name` op), tidied to one line of 20 characters. Guest passes open rooms with friends only: tournaments need an account.
`GUEST_ROOMS=0` turns guests off. A guest's seat is stored in `game_seats` as a person with no profile (no `user_id`, no
`bot_level`), so the hands are recorded but count toward nobody's history.

**Limits.** Per account: five rooms a minute, three open at once. Per address: ten rooms a minute. A room nobody opens is
closed after two minutes, any other after 30 minutes without activity. At most 40 connections to one room.

A room is a **lobby** that outlives any one game. Saying hello with the room code seats the player in the first free
seat (a bot's seat if none is empty). Someone who arrives **during a game takes over a bot's seat**, hand and all; a
fifth person watches until a seat opens. The server sends the whole lobby as a `lobby` message whenever it changes.
Players send `{ t: 'lobby', op: … }`:

| op | Who | What |
| --- | --- | --- |
| `ready` | anyone seated | ready check |
| `sit` | anyone | move to an empty or bot seat; a newcomer mid-game takes a bot's seat; someone who needs the host's yes asks for it |
| `name` | guests | change the name you play under |
| `leave` | anyone | give up the seat (during a game a bot plays on) |
| `move`, `bot`, `rules` | host | swap two seats, add or remove a bot, change the rules |
| `start` | host | bots take empty seats and the table starts |
| `pause` | host | finish the hand in play, then hold until resumed |
| `stop` | host | end the game in play and return everyone to the lobby |
| `again` | host | after a session: back to the lobby with the same seats |
| `ask` | host | approve each newcomer before they sit (off by default: the link is the invitation) |
| `admit` | host | answer a request for a seat |
| `kick` | host | take a player out of a seat (a bot takes over mid-game); they need the host's yes to sit again |
| `host` | host | hand the room to another player |

During play a player who drops is shown as disconnected; after 60 s a bot covers the seat, and the player takes it
back the moment they return. In the lobby an absent player's seat is freed after 60 s. If the host stays away for 60 s
the room passes to someone still there. Each session is its own game in the database with all four seats, so it shows
in every signed-in player's history (a signed-in player who takes a bot's seat mid-game is not added to that game's
record). Lobbies are saved to Redis and survive deploys like tables do.

### Rooms without this server

`src/peer.ts` (`PeerServer`) runs the same `Lobby` and `TableRoom` inside the host's browser, for a site with no game
server deployed. It is bundled to `play/host.js`; `play/README.md` describes how friends reach it. `lobby.ts`, `room.ts`
and `peer.ts` must therefore stay free of Node-only imports.

## Tournaments

A `Tournament` coordinator runs each event unattended. Every 30 s the server asks the database for tournaments whose
start time has come (status `registration` or `check_in`); paid entries that did not check in become no-shows, and the
checked-in players are the field. Fewer than the event's minimum: the event is cancelled.

- **Tables of four.** House bots make the field up to a multiple of four; they sit at the last table, score, and never place.
- **Qualifying:** 3 rounds of 8 hands (per-event `format`), with an optional time cap that lets the hand in play finish.
  Round 1 is seated at random; later rounds by standings (top four together, next four together). Seats turn by one each
  round so winds rotate.
- **Standings:** 4, 2, 1, 0 placement points per table round. Ties: total raw points, fewest points lost, largest hand in
  faan, earliest registration. A tie on raw score at one table goes to the seat nearer the first dealer.
- **Final table:** the top four play 8 more hands and carry over 50% of their qualifying points (0 to 100%, per event).
  Places 1 to 4 come from the final, 5 and below from qualifying.
- **Small fields:** under 8 players there is one round of 16 hands and no final.
- **Cap:** 500 tables (2,000 players) per event.

Players connect with the event code (`EV` + the first 8 characters of the tournament id) as the room. The server seats
them at their table each round on the same connection and sends a `tournament` message (round, their table and seat,
the top 20 and their own line) at most every 5 s and at every round change. `GET /tournaments/<code>` returns the full
standings with a 10 s cache header for the public page. Results (place and points per entry) and the event status are
written back at the end. The coordinator is saved to Redis and survives a deploy or crash like tables do.

### Settlement

When an event finishes, the server settles it with `packages/payouts` (`src/settle.ts`): it reads the event's money
settings and ledger, counts paid entries (a paid no-show stays in the pool, a ticket counts as paid), takes the house
cut, applies the guarantee, and splits the pool by the payout table. It then calls `record_settlement`, which writes
the `house_cut`, `added`, `overlay` and pending `prize` ledger rows and each entry's `prize_cents` in one transaction
and refuses to commit unless the event's ledger nets to zero. Every row has an idempotency key, so a repeat writes
nothing twice. Players see their prize on the standings sheet.

The app never moves money: a prize row means "owed". The organizer pays from the settlement sheet and marks it sent.
If the ledger and the result disagree (for example a finisher with no paid entry) nothing is written, the placings
are still saved, and the organizer settles from the admin console once the ledger is put right. A free event with no
added money has nothing to settle.

### Integrity flags

While an event runs the coordinator keeps a small tally (`src/integrity.ts`) and, at the finish, writes anything
unusual to the `flags` table for a person to review. Nothing is ever banned or changed automatically.

| Flag | Raised when |
| --- | --- |
| `deal_in_pattern` | A player dealt in to the same opponent 3+ times, and chance explains it less than 1% of the time |
| `passed_win` | A player declined a win on the same opponent's discard twice or more (found by replaying each hand) |
| `shared_ip` | Two or more entrants connected from the same address. Only a salted fingerprint is kept, never the address |
| `timing_pattern` | 30+ decisions with almost no variation in response time, or nearly all under a quarter of a second |
| `seating_pattern` | Two players drawn to the same first-round table across the last 90 days far more often than chance |

Each flag has a key, so the same finding is stored once.

## Deploys

Do not deploy while a tournament is live. A deploy mid-hand is safe (see the tests) but every player sees a short reconnect.

## Load test

`node packages/server/scripts/load-test.ts` runs many tables of simulated players against a real server in its own
process, with the trouble a live night brings: players who think, connections that drop, a player who lets the clock
run out, and the server restarting or being killed mid-hand.

```sh
TABLES=50 MINUTES=60 FLAKY=0.1 RESTARTS=2 CRASHES=1 node packages/server/scripts/load-test.ts
```

It uses `REDIS_URL` if set, else starts a local `redis-server`, else runs in memory and skips the restarts. It prints
hands played, decision latency, rejoin times, server memory and event-loop lag, and exits 1 if anything a player
would notice went wrong: a table that stopped, a message lost or out of order, a legal move refused, points that do
not sum to zero, or slow answers. `REPORT=file.json` saves the result.

## Latency bench

`node packages/server/scripts/bench.ts` times what a player feels and what a table costs: the round trip of a move
(sent to first answer, p50/p95/p99), joining and rejoining, `POST /rooms`, bytes and messages per move by message
type, and the server's CPU, memory, event-loop delay and store calls per move.

```sh
TABLES=200 SECONDS=30 REDIS_URL=redis://127.0.0.1:6379 node packages/server/scripts/bench.ts   # the live clocks, players who think
MODE=stress TABLES=50 node packages/server/scripts/bench.ts                                     # no clocks, no thinking: the server's own limit
```

`STORE=memory|redis` picks the store (Redis when `REDIS_URL` is set), `REPORT=file.json` saves the result. On one
machine the round trip is well under a millisecond, so what players feel in production is the network between them
and the server; the bench is for catching a change that makes the server itself slower.

## Tests

`npm test` runs everything against real sockets on a spare port: four players through 20 hands, a cheating client, a
dropped browser, an absent player, a deploy, a crash, a database outage, and the Supabase calls against a stand-in for
its HTTP API. `test/stress.test.ts` adds the crowd: 240 players arriving, dropping and returning at once, a client that
stops reading, clients that send rubbish, sockets that never sign in, a 256-player tournament, and a backlog of
finished hands after an outage. The Redis tests use `REDIS_URL` if set (CI), else a local `redis-server`, else they are skipped.

## Arena events (the Nightly 7)

A tournament whose `format.kind` is `arena` has no rounds. From its start time the coordinator seats
connected players at 4-hand matches, re-seats each player when their match ends, fills tables with
house bots after 30 seconds, and lets players who enter late in until `join_minutes` (40) after the
start. No new match starts after that; the event finishes when the last table does. Points are
4 / 2 / 1 / 0 per match, doubled for a first place on a streak of two or more. The server asks the
database every hour to keep a week of Nightly 7 events on the schedule
(`ensure_nightly_tournaments`, migration `20261206001000`). Player rules: `/tournaments/rules/`.
