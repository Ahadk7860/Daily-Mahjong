# Build Plan — Daily Mahjong Online Tournament MVP (final)

Dec 5, 2026 · @BSG

## Goal and MVP scope

The MVP is a hostable online Hong Kong Mahjong tournament: players sign in, pay an entry by Venmo, play server-run tables against each other, and the organizer pays winners from a settlement sheet the app calculates. Players see a 2.5D table built from the Higgsfield render that runs smoothly on low-end laptops and Chromebooks, with the 3D table as an opt-in. It builds on the current `table3d/` client and `rules/` engine. Total estimate: about 13 weeks, including a 2-week buffer.

**In the MVP**

- Sign-in with Google, email link, or as a guest (Apple after the pilot); profile with display name, preset avatar and Venmo handle
- Saved progress: every hand, every session score and lifetime stats survive reloads and devices
- Server-run tables: the server deals, rules on claims and scores; each player only receives what they may see
- Rooms: invite link, up to 4 people, bots fill empty seats, reconnect after a drop
- Tournaments: registration, check-in, multi-table rounds with re-seating, live standings, final table
- Payouts: entry fees, house cut, added money, guarantee, payout tables, ties, rounding, ledger, settlement sheet with Venmo pay links
- Admin console: create and run tournaments, confirm payments, adjust results, mark payouts sent, audit log
- Integrity basics: seeded and logged deals, full hand history and replay, simple collusion and multi-account flags

**Not in the MVP**

- Automatic money movement (organizer pays by hand from the settlement sheet)
- Open matchmaking with strangers and skill ratings (V4)
- Native apps; the web app works on phones
- Other rulesets, chat, spectating, friends lists; after the pilot: a phone portrait layout (phones play in landscape for now), badges, limit-hand animations, voice call-outs and parlour music, high-contrast mode, drag-to-reorder

## Game rules and tournament scoring

The engine already plays Hong Kong rules; these are the house rules it uses, written down so players, the tests and any dispute all refer to the same thing. All rules below were confirmed on 5 Dec 2026.

| Rule | Default | Status |
| --- | --- | --- |
| Faan minimum to win | 3 (casual rooms can pick 0 or 1) | Built |
| Faan limit | 13 | Built |
| Payment on a discard win | Discarder pays all (4 units), the other two pay nothing | Built; decided 6 Dec 2026 |
| Payment on a self-draw | All three pay double | Built |
| Two or more players win on the same discard | Only the nearest seat after the discarder wins | Built; confirmed |
| Chow | Only from the player on your left | Built |
| Robbing a kong | Allowed, +1 faan | Built |
| End of the wall | Played to the last tile; no dead wall held back | Built; confirmed |
| Seven or eight flowers as a special win | Not used | Confirmed |
| Tournament standings | Placement points per table round (1st 4, 2nd 2, 3rd 1, 4th 0), raw points as tiebreak, so one huge hand cannot decide an event | Confirmed; build in Phase 4 |
| Player disconnected in a tournament | Their seat discards the tile it draws and passes every claim; it never wins, so no bot decides a result | Confirmed; build in Phase 2 |

**Written rules spec (Phase 0):** a state diagram of deal, flower replacement, draw, discard, claim window, resolution and replacement draw, with every timeout and priority; and 100 fixed test hands, each with its expected faan and payments, covering every scoring pattern and edge case (robbing a kong, win on a kong replacement, last tile, flower drawn as a replacement, two players claiming one discard). Any change that alters a fixed hand's result fails the build.

**Tutorial (Phase 1):** one guided hand with a fixed deal and scripted bots, in five steps (draw and discard, sort, claim a pung, win, read the faan), plus a rules card that opens during play. A “tiles that complete your hand” helper is on in casual play and off in tournaments.

**Skill rating:** tracked silently from the first hand so future matchmaking and seeding have history; not shown to players in the MVP.

## Architecture

The same rules engine that runs in the browser today moves into one Node.js game server on Railway, in a US region (Venmo players are US-only); Redis on Railway keeps live tables safe through restarts, Supabase handles sign-in and stores everything that must last, and Cloudflare caches the site and art in front.

&#91;embedded content: system architecture · browsers, Cloudflare, Supabase, manual payouts\]

Players sign in with Supabase in the browser, then open a WebSocket to the table; the game server checks their token. Money never passes through the system: the organizer pays winners in Venmo or Zelle and records it in the admin console.

## Architecture and product review

A senior architect and PM review found the design sound but flagged 18 changes: game traffic is tiny, so the real load and bandwidth risks are static assets, database reads from lobby and standings pages, and per-action writes. The changes below are already folded into the phase sections.

**Capacity at pilot scale** (200 players online, 50 tables; estimates, to confirm in the week-10 load test)

| Load | Estimate | Verdict |
| --- | --- | --- |
| Game messages | \~150 events per hand × 4 players, \~100 bytes each, one hand per \~4 min → about 125 messages/s and 15 KB/s across all tables | Negligible |
| Database writes | One transaction per finished hand → about 0.2 per second | Negligible |
| Database reads | Lobby and standings polled by every open browser would be hundreds per second | Risk: serve from the tournament coordinator and the edge cache, not Postgres |
| Asset downloads | Under 1 MB per new visitor with the 2.5D table (2–3 MB if they opt into 3D) → under 1 GB per 1,000 visitors | Main egress cost: serve from Cloudflare's cache or R2, never from Supabase or the game server |
| Game server memory and CPU | 50 tables and 200 sockets in one Node.js process | Low; well within one small instance. Confirm in the load test and scale the instance up if needed |

**Scalability and load**

| # | Risk found | Change |
| --- | --- | --- |
| 1 | Every server event carried the full player view, multiplying bandwidth \~10× | Events carry only the change; full snapshot only on join or after a missed `seq` (Phase 2) |
| 2 | Postgres written on every action would create thousands of tiny writes | Actions are stored in Redis; Postgres gets one transaction per finished hand (Phase 2) |
| 3 | A Supabase outage would lose finished hands | Outbox: each table keeps unsent hand results in Redis and retries every 30 seconds until Postgres confirms; writes are idempotent on (game, hand number) so retries never double-count (Phase 2) |
| 4 | The game server opening a Postgres connection per request can exhaust the connection limit | All writes go through a few Postgres functions called over HTTPS (Supabase RPC) or a pooled connection; no direct connections from tables (Phase 1) |
| 5 | Lobby, standings and results pages polling the database | Live standings broadcast from the tournament coordinator over WebSocket; public lobby and results cached at the edge for 10 seconds (Phase 4) |
| 6 | The tournament coordinator receiving every hand from every table could become a bottleneck | Tables send one small summary per finished hand; standings recompute in memory; capped at 64 tables per event for the MVP (Phase 4) |
| 7 | A deploy or crash of the single game server would drop every live table at once | Action logs in Redis, graceful drain on deploy, automatic reconnect, and no deploys while a tournament is live (Phase 2) |
| 8 | 88 separate tile image requests per set | One texture atlas per tile set (2 files instead of 88), content-hashed names, one-year cache headers, second set loaded only when chosen (Phase 0) |
| 9 | One server region adds latency for distant players | One US region, matching Venmo's US-only players; static files served worldwide from Cloudflare's cache (Phase 2) |

**Security**

| # | Risk found | Change |
| --- | --- | --- |
| 10 | Session token in the WebSocket URL ends up in logs | Token sent in the first `hello` message; connection closed if it is missing or invalid within 5 seconds; origin checked (Phase 2) |
| 11 | Claim prompts reveal information: if only one player is asked, the others can see the pause and infer someone can pung | Every discard opens a claim window of the same minimum length (1.2 s) whether or not anyone can claim (Phase 2) |
| 12 | Browser writes to the database could forge entries, payments or results | Browsers can read their own rows only; every write to entries, ledger, hands and roles goes through the game server or a Postgres function that checks the role; the ledger and audit log have no update or delete permission at all (Phase 1, 5) |
| 13 | Admin accounts are the highest-value target | Two-factor sign-in required for admin and organizer roles; admin actions re-check the role on the server every time (Phase 6) |
| 14 | Personal data exposure (birth date, Venmo handle) | Stored in a private table only the player and admins can read; public profiles show display name and avatar only (Phase 1) |
| 15 | Guest-account and room spam from scripts | Cloudflare Turnstile on guest creation and sign-up; per-account and per-IP limits on rooms, registrations and messages (20 messages/s, 2 KB per message) (Phase 1, 2) |
| 16 | Uploaded Venmo CSVs and exported settlement sheets are untrusted text | CSV parsed on the server with a 1 MB limit; exported cells starting with = + - @ are escaped to stop spreadsheet formula injection (Phase 5) |

**Product scope and speed**

| # | Finding | Change |
| --- | --- | --- |
| 17 | Avatar uploads and Apple sign-in add storage, moderation and Apple developer setup for little MVP value | Preset avatars only; Google, email link and guests at launch; Apple sign-in after the pilot (Phase 1) |
| 18 | No measurement of whether people play, return or enter tournaments | Product analytics (PostHog or similar) from Phase 1: guest play → sign-up → room created → tournament entered → paid → returned within 7 days; server dashboards for tables live, message latency and failed writes |

Two more changes affect the schedule: rooms with friends open as a public beta at the end of week 6 to get real usage before tournaments, and the timeline carries a 2-week buffer (13 weeks total), since realtime systems usually overrun.

After this review, two decisions changed the plan: the 2.5D table became the default view because target players mostly use low-powered computers, and the game server moved from Cloudflare to Railway because Venmo limits play to US players, so one US region is enough and a plain Node.js server is simpler to build and debug.

## Phase 0 — Engine ready for the server, and the 2.5D table (weeks 1–3)

`rules/engine.js` already has no display code and runs in Node. Five changes let one engine run every table on the server and stay auditable.

1. **Replay from seed plus actions.** A hand becomes `seed` + an ordered list of player actions (discard, claim, pass, kong, win). `Game.fromLog(seed, actions)` rebuilds the exact state. This gives saving, crash recovery, hand history and dispute replay from one mechanism.
2. **Serializable random generator.** Replace the closure in `mulberry32` with a generator whose internal state is a number stored on the game, so a snapshot can resume mid-hand.
3. **Per-player views.** `game.view(p)` returns only what seat `p` may see: own hand, all discards, melds, flowers, wall count, scores, whose turn, legal actions. Opponents' concealed tiles are counts only.
4. **Hidden tile ids.** Today a tile's id reveals its face (`kindOf(uid) = uid >> 2`). Each hand gets a random public id per tile; the client only learns a tile's face when that tile becomes visible to it. The 3D scene keys meshes by public id and sets the face texture on reveal.
5. **Turn and claim deadlines.** The engine exposes `legalActions(p)` and a default action for timeouts (discard the drawn tile, pass on claims). Timers live in the room, not the engine.

Also in this phase: split `table3d/main.js` into a **driver** interface with two implementations, `LocalDriver` (today's in-browser bots, kept for offline practice) and `NetDriver` (WebSocket to a room). The scene code does not change.

**Asset delivery:** pack each tile set into one texture atlas (2 files per set instead of 44), give every asset a content-hashed file name with a one-year cache header, serve from Cloudflare's cache or R2, and load the second tile set only when a player switches to it.

**2.5D table (the default view).** Most players use older laptops, Chromebooks and budget Windows machines with built-in graphics, so the main table must not depend on 3D graphics.

- **Background:** the empty table rendered from the existing 3D scene at the chosen camera, then repainted in Higgsfield for richness while keeping its geometry, at 1600 and 2560 px wide. Landscape only; a phone held upright shows a rotate prompt.
- **Tile sprites:** rendered from the same 3D scene with the face art from `images/tiles/<set>/`, in every pose a tile takes: standing toward you (your hand), lying face-up as seen from each of the four seats (discards, melds, flowers), lying face-down (walls), and standing backs seen from the left, right and across (other hands). Real thickness and the table's own lighting mean every tile sits exactly on the background. A long camera lens keeps perspective mild, so one sprite per pose works anywhere on the table with scaling only.
- **Size:** WebP sprite sheets at 1× and 2×, smaller sprites for far poses, and only the chosen tile set loads.
- **Layout map:** every slot on the table (wall stacks, hand positions, discard rows, meld spots) has a screen position and scale matching the background, so far tiles are smaller, as in the render.
- **Drawing:** tiles are HTML elements moved with CSS transforms, so the browser's compositor animates them cheaply; nothing redraws while the table is still. The whole table scales to fit the window.
- **Readability on 1366×768 laptops:** a “large tiles” setting, the newest discard highlighted, hover or tap to zoom any discard, text never smaller than 16 px.
- **Interaction:** auto-sorted hand, discards you can claim highlighted, your discard animates at once before the server confirms it, keyboard play as now, and screen readers can name every tile in your hand.
- **Budget:** first load under 1 MB for one tile set; a full hand at 60 fps and near-zero CPU while idle on a four-year-old Chromebook.

**3D table (opt-in “Enhanced table”).** Offered only when the browser has hardware graphics. Its code loads only when chosen. It redraws only while something moves, caps resolution at the screen's own, uses plain tile surfaces and painted shadows, and switches back to 2.5D if the first seconds run slowly.

**Code foundations:** the rules engine, game server and protocol move to TypeScript with shared types, in one repository with the client; continuous integration runs every test on each push. Every stored hand records the engine version it was played under, so a disputed hand replays with the exact rules of the day. The client sends its protocol version on connect and is told to reload if it is out of date.

**Done when:** 10,000 simulated hands replay from their logs to identical results; no `view(p)` ever contains another player's concealed tile (property test); the 3D table plays offline through `LocalDriver` exactly as now; the 2.5D table plays a full hand at 60 fps on a budget laptop with built-in graphics and loads in under 1 MB.

## Phase 1 — Accounts, sign-in and saved progress (weeks 1–2)

Supabase Auth handles sign-in so no passwords are stored by us; every finished hand is written to Postgres so progress follows the player across devices.

**Sign-in**

- Methods at launch: Google and email magic link; Apple sign-in after the pilot. Guests get a Supabase anonymous account on first visit and play immediately.
- Guest upgrade: signing in later links the anonymous account, so hands, scores and stats carry over.
- Session: the browser holds the Supabase session; the game server checks its JWT against Supabase's public keys on every WebSocket connect.
- Tournament entry and payouts require a full account (not a guest).

**Profile**

- Display name (unique, 3–16 characters, filtered), avatar (chosen from a preset set), Venmo handle, optional Zelle email or phone, country and state, date of birth for the 18+ check. Venmo handle, Zelle contact and birth date live in a private table that only the player and admins can read.
- Settings move from browser storage to the profile: tile set, layout, sound, faan minimum, bot level.

**Saved progress**

- Every completed hand is stored with its seed, action log, result and score changes.
- A session (a run of hands at one table) keeps running scores; leaving and returning resumes it. Solo games against bots save the same way.
- Stats page: hands played, wins, win rate, self-draw rate, average faan, biggest hand, best streak, recent hands with replay.

**Client work**

- Sign-in sheet on the start screen, account menu in the top bar, profile and stats pages.
- Row-level security in Postgres: a player reads only their own private profile, ledger and history. Browsers never write to entries, ledger, hands or roles; those writes go through the game server's API or Postgres functions that check the caller's role, over Supabase's HTTPS API or a pooled connection.

**Abuse and measurement:** Cloudflare Turnstile on guest creation and sign-up; product analytics for guest play, sign-up, room created, tournament entered, paid and return within 7 days.

**First-time experience:** the guided tutorial hand (see Game rules) starts on a player's first visit and can be skipped; the rules card is always one tap away.

**Done when:** a guest plays 3 hands, signs in with Google on another device, and sees the same scores and history; settings follow the account.

## Phase 2 — Server-run games and the realtime protocol (weeks 3–5)

Each table is one in-memory room in the Node.js game server on Railway (`TableRoom`) that owns the game, the four seats, the WebSocket connections and the timers. The browser only sends intentions and draws what it is sent.

**TableRoom responsibilities**

- Create the hand with a server-side seed from a secure random source; append each action to the table's log in Redis (safe through crashes and deploys).
- Validate every action against `legalActions(p)`; reject anything else with an error, never trust the client.
- Collect claims for a discard from all seats, wait until everyone has answered or the claim timer ends, then resolve by priority (Win > Pung/Kong > Chow, nearest seat first). Every discard holds a claim window of at least 1.2 s even when nobody can claim, so a pause never reveals someone's hand.
- Run bots for empty seats on the server, with a thinking time that varies between 0.8 and 2.5 s so they feel human and their timing reveals nothing.
- Timers in the server, restored from Redis after a restart: turn 20 s, claim 8 s, plus a 60 s time bank per player per hand. Rooms idle for 30 minutes are closed and removed from memory. Timeout plays the default action.
- Actions are stored in Redis only. On hand end, write the hand, seats, score changes and stats in one Postgres transaction through a function keyed on (game, hand number), so a retry never double-counts; unsent results wait in an outbox and retry every 30 seconds until Postgres confirms. Then start the next hand after everyone clicks Next or 15 s.

**Messages** (JSON over WebSocket, every server message has an increasing `seq`)

| Direction | Message | Contents |
| --- | --- | --- |
| Client → server | `hello` | First message after connecting: Supabase token, room id, last `seq` seen |
| Client → server | `act` | `discard {tile}`, `claim {type, tiles}`, `pass`, `kong {kind}`, `win`, `next` |
| Client → server | `ping` | keep-alive every 15 s |
| Server → client | `snapshot` | full `view(p)` for this player; sent on join and on any gap in `seq` |
| Server → client | `event` | one change (draw, discard, claim, kong, flower, reveal of a tile's face) only, about 100 bytes; never the full view |
| Server → client | `prompt` | legal actions for this player and the deadline |
| Server → client | `result` | winner, faan breakdown, score changes, all hands revealed |
| Server → client | `error` | code and message |

**Reconnect:** the client reconnects with backoff (1, 2, 4, 8 s, then every 10 s), sends its last `seq`, and gets a fresh snapshot. While a player is away, their seat discards the tile it draws and passes every claim in tournaments (a lowest-strength bot plays it in casual rooms) and the seat plate shows "Reconnecting".

**Limits and placement:** a socket without a valid `hello` within 5 seconds is closed; the origin is checked; each connection may send at most 20 messages a second of up to 2 KB. WebSocket connections pass through Cloudflare's proxy, which absorbs attacks and hides the server's address. One US region keeps moves under 150 ms for US players. Deploys drain gracefully: the old process stops starting new hands, clients reconnect to the new one and every table resumes from Redis; no deploys while a tournament is live.

**Done when:** four browsers on four accounts finish 20 hands together; killing a browser mid-turn and reopening it resumes the same seat; a modified client that sends illegal moves is rejected every time; network inspection never shows an opponent's concealed tile.

## Phase 3 — Rooms and play with friends (weeks 5–6)

A host creates a room, shares a link, friends take seats, and bots fill whatever is left.

- **Create:** the host picks rules (faan minimum 0/1/3, number of hands or rounds, turn speed, bot level, tile set default) and gets a 6-letter code and a link like `/play/K7QF2M`.
- **Lobby:** four seats with names and avatars, ready check, host can move players between seats, add or remove bots, and start when at least one human is ready.
- **Join:** opening the link prompts sign-in (guests allowed for casual rooms), then puts the player in the first free seat. A full room offers to watch (MVP: a simple waiting screen, no spectating).
- **During play:** seat plates show connection status; the host can pause between hands. A player who leaves is replaced by a bot after 60 s and can reclaim the seat when they return.
- **Session end:** final standings for the room, saved to every player's history, with "Play again" keeping the same seats.
- **Room lifetime:** idle rooms close after 30 minutes; finished sessions stay readable in history.

**Done when:** a host on desktop and three friends on phones, each from a link, finish a 4-hand session; one friend drops mid-hand and rejoins; the session shows in all four histories.

## Phase 4 — Tournament engine (weeks 7–8)

A `Tournament` coordinator inside the game server runs each event: it takes registrations, seats players, starts a `TableRoom` per table, collects results and keeps standings.

**Lifecycle**

1. **Draft:** admin sets name, start time, entry fee, house cut, added money, guarantee, payout table, field limits, format.
2. **Registration open:** players register, see payment instructions (Phase 5), status `registered`.
3. **Payment confirmed:** admin or reconciliation marks the entry `paid`.
4. **Check-in:** opens 30 minutes before start, closes at start. Paid players who do not check in are `no-show` and refunded or kept per the event's rules.
5. **Running:** rounds play; standings update after every hand.
6. **Final table and finish:** places are fixed, the payout sheet is produced, status `completed`.
7. **Cancelled:** if the field is below the minimum at start, every paid entry is refunded.

**Format (default, adjustable per event)**

- **Tables of 4.** If checked-in players are not a multiple of 4, house bots fill the last table; bots score but never place or win prizes.
- **Qualifying rounds:** 3 rounds of 8 hands each (or a 25-minute cap, finishing the hand in progress). Round 1 seats randomly; later rounds seat by standings (top 4 together, next 4 together) so strong players meet.
- **Seat fairness:** players rotate seat winds across rounds; the dealer rule stays standard within a round.
- **Standings:** placement points per table round (1st 4, 2nd 2, 3rd 1, 4th 0). Ties broken by: (1) total raw points, (2) fewest points lost, (3) largest single hand in faan, (4) earliest registration.
- **Final table:** the top 4 after qualifying play 8 more hands; carry-over of 50% of qualifying points (configurable, 0–100%). Places 1–4 come from the final; places 5+ from qualifying standings.
- **Small fields:** 4–7 players skip qualifying and play one table of 16 hands.

**Player experience**

- Tournament lobby: upcoming events, entry fee, prize pool so far, seats left, countdown.
- My registration: status (registered, paid, checked in), payment instructions, withdraw before start.
- Between rounds: standings, next table and seat, a 2-minute break timer.
- Results page: final places, points and prizes, shareable link.
- Email reminders 24 hours and 15 minutes before start; browser notification when your table is ready.

**Load:** tables send the tournament coordinator one small summary per finished hand; standings are recomputed in memory and pushed to players over WebSocket; the public lobby and results pages are cached at the edge for 10 seconds, so no page polls Postgres. MVP cap: 64 tables (256 players) per event.

**Done when:** a 16-player test event (4 humans plus 12 bot accounts acting as players) runs 3 rounds and a final unattended, with correct re-seating, standings and tiebreaks.

## Phase 5 — Payouts, ledger and the Venmo flow (weeks 8–9)

The app never moves money. It tells players what to send, records what was received, calculates every prize, and gives the organizer a settlement sheet with a pay link per winner. All amounts are stored as integer cents.

**Prize pool**

```latex
\text{gross} = \text{entries} \times \text{fee} + \text{added}
```

```latex
\text{house cut} = \text{entries} \times \text{fee} \times \text{rate} \;\; (\text{or a flat amount per entry})
```

```latex
\text{prize pool} = \max(\text{gross} - \text{house cut},\; \text{guarantee})
```

If the guarantee is larger, the difference (the overlay) is recorded as a house cost.

**Default payout tables** (percent of prize pool, chosen by field size; editable per event)

| Players | Paid places | Split |
| --- | --- | --- |
| 4–7 | 2 | 70 / 30 |
| 8–15 | 3 | 50 / 30 / 20 |
| 16–31 | 4 | 45 / 27 / 18 / 10 |
| 32–63 | 6 | 38 / 22 / 14 / 10 / 8 / 8 |
| 64+ | top 15% | custom table set by admin |

**Rounding and ties**

- Each prize is rounded down to the event's unit (1 cent or $1); the leftover goes to 1st place, so prizes always add up to the pool exactly.
- Players still tied after every tiebreak share the prizes for the places they cover, split evenly, rounded the same way.

**Worked example:** 24 players × $20 = $480; 10% house cut = $48; prize pool $432; 16–31 table pays $194.40 / $116.64 / $77.76 / $43.20 (sums to $432.00).

**Collecting entry fees**

1. On registering, each player gets a reference code (for example `MJ-1042-K7Q`).
2. The page shows: "Send $20 to @OrganizerHandle with note MJ-1042-K7Q", a button that opens Venmo prefilled where supported, and a Zelle fallback (recipient email or phone, amount, note).
3. The organizer confirms receipt in the admin console, either one by one or by uploading the Venmo statement CSV (parsed on the server, up to 1 MB); the app matches rows by reference code and amount and shows any mismatches.
4. Confirmed entries move to `paid` and a ledger line is written.

**Paying winners**

- When the event completes, the settlement sheet lists each winner: place, amount, Venmo handle (or Zelle contact), and an "Open in Venmo" button prefilled with recipient, amount and a note like `Daily Mahjong – Dec 14 – 2nd place`.
- The organizer pays, then marks the line `sent` and pastes the Venmo transaction ID. Winners see "Prize sent" on their results page and can mark it received.
- Missing Venmo handle: the winner is prompted to add one; the line waits as `awaiting details`.
- Export: the settlement sheet downloads as CSV for the organizer's records; cells starting with = + - @ are escaped so spreadsheets cannot run them as formulas.

**Ledger rules**

- Every money event is one row: `entry`, `refund`, `prize`, `adjustment`, `house_cut`, `overlay`. Rows are never edited or deleted; corrections are new `adjustment` rows with a reason.
- Per-event check: entries received − refunds = prizes + house cut − overlay. The admin console shows red if this does not balance.
- Per-player view: every entry, prize and refund with status and date; yearly winnings total for tax records.

**Refund rules (defaults)**

- Withdraw before check-in closes: full refund. No-show: no refund unless the admin grants one. Event cancelled: full refund to everyone paid.

**Free-entry tickets:** an admin can grant a player a ticket worth one entry (first event free, referrals, make-goods). A redeemed ticket counts as a paid entry in the prize pool and is recorded in the ledger as a `ticket` row funded by the house, so the event still balances to the cent.

**Done when:** 50 randomized events (field sizes 4–120, ties forced, guarantees on and off) all balance to the cent in automated tests; a test event goes from registration through CSV reconciliation to a completed settlement sheet.

## Phase 6 — Admin console and integrity (weeks 9–10)

The organizer runs an event end to end from `/admin`, and every result can be replayed and defended.

**Admin console**

- **Events:** create, duplicate, edit, open registration, start, pause all tables, cancel. Live view of every table with its hand count and any stalled seats.
- **Entries:** list with status filters; confirm payment, mark refund, withdraw, add a player manually, upload the Venmo CSV for matching.
- **Results:** standings with drill-down to every hand; adjust a score with a required reason (written to the ledger and audit log).
- **Settlement:** the payout sheet, Open-in-Venmo buttons, mark sent with transaction ID, CSV export, balance check.
- **Players:** profile, history, ledger, flags; suspend or ban.
- **Roles:** `admin` and `organizer` (can run events, cannot change roles). Both roles must use two-factor sign-in, and the server re-checks the role on every admin action. Every admin action goes to an append-only audit log with who, what, when and the before/after values.

**Integrity**

- **Provable deals:** the server commits to each hand's seed by publishing its hash at the start of the hand and the seed at the end, so any player can check the deal was not changed mid-hand.
- **Hand replay:** any hand in history replays in the 3D table from its log, with all four hands visible to admins (and to players after the event).
- **Collusion flags (reviewed by a person, never automatic bans):** two players seated together more than chance would suggest across events; a player repeatedly discarding tiles a specific opponent wins on; one player's claims passing up an obvious win for another; shared IP address or device fingerprint between entrants.
- **Account rules:** one account per person, Venmo handle unique across accounts, 18+ date of birth confirmed at first tournament entry.
- **Bot detection basics:** response-time patterns too consistent to be human are flagged for review.
- **Rate limits** on sign-up, room creation and WebSocket messages.

**Done when:** an organizer with no developer help creates an event, confirms 16 payments from a CSV, runs it, resolves one disputed hand by replay, and completes the settlement sheet; every one of those actions appears in the audit log.

## Data model

Postgres in Supabase holds everything durable; live table state lives in the game server's memory and Redis until each hand ends. Money is integer cents; times are UTC.

| Table | Key fields | Notes |
| --- | --- | --- |
| `profiles` | id (auth user), display\_name, avatar, venmo\_handle, zelle\_contact, country, state, birth\_date, role, settings jsonb, created\_at | Unique display\_name; Venmo handle, Zelle contact and birth date sit in a private profiles\_private table readable only by the player and admins |
| `games` | id, kind (`solo` / `room` / `tournament`), room\_code, rules jsonb, status, host\_id, tournament\_id, round, table\_no, created\_at, ended\_at | One per session or tournament table |
| `game_seats` | game\_id, seat (0–3), user\_id or bot level, final\_points | Bots have no user\_id |
| `hands` | id, game\_id, hand\_no, seed, seed\_hash, engine\_version, dealer, round\_wind, actions jsonb, result jsonb, deltas int\[4\], started\_at, ended\_at | Enough to replay any hand; unique on (game\_id, hand\_no) so a retried write cannot duplicate it |
| `player_stats` | user\_id, hands, wins, self\_draws, total\_faan, biggest\_faan, points | Updated on each hand end |
| `tournaments` | id, name, status, start\_at, reg\_opens\_at, entry\_cents, cut\_bps, cut\_flat\_cents, added\_cents, guarantee\_cents, payout\_table jsonb, min\_players, max\_players, format jsonb, unit\_cents | `format` holds rounds, hands per round, carry-over |
| `entries` | tournament\_id, user\_id, ref\_code, status (`registered` / `paid` / `checked_in` / `withdrawn` / `refunded` / `no_show`), paid\_ref, place, points, prize\_cents | One per player per event |
| `ledger` | id, user\_id, tournament\_id, type, amount\_cents (signed), status (`pending` / `confirmed` / `sent` / `received`), external\_ref, note, created\_by, created\_at | Append-only |
| `payment_imports` | id, tournament\_id, file\_name, rows jsonb, matched, unmatched, imported\_by, created\_at | Venmo CSV uploads |
| `flags` | id, kind, user\_ids, tournament\_id, evidence jsonb, status, reviewed\_by | Integrity review queue |
| `audit_log` | id, actor\_id, action, target, before jsonb, after jsonb, at | Append-only |

**Access rules:** players read their own profile, entries, ledger and hands they played; standings and results of completed events are public; only `admin` and `organizer` roles write to tournaments, entries status, ledger and flags. The game server writes with a service key that never reaches the browser.

## Testing and launch checklist (week 11)

Each phase ships with its own automated tests; week 10 adds load, failure and real-device testing, then a live pilot.

**Automated tests**

- Engine: existing 23 scoring checks and bot simulations, plus replay-from-log and hidden-information property tests.
- Payouts: randomized events balancing to the cent; golden tests for each payout table and tie case.
- Protocol: a Node harness that drives four simulated clients through full hands, including illegal moves, late claims and disconnects.
- End to end: Playwright with four browser contexts on four accounts playing a room and a small tournament.

**Load and failure**

- 50 concurrent tables (200 simulated players) for an hour: no dropped hands, server response under 150 ms.
- Restart the game server mid-hand: every table resumes from Redis and every player reconnects.
- Throttle a client to 3G and drop it every few minutes: it rejoins and keeps playing.

**Real devices**

- A four-year-old Chromebook and a budget Windows laptop with built-in graphics (the target player's computer), plus iPhone (Safari), Android (Chrome), Mac and Windows (Chrome, Safari, Edge): 60 fps target on recent phones, readable tiles, tappable buttons.

**Launch checklist**

- [ ] Terms, official tournament rules and privacy policy pages live
- [ ] 18+ confirmation at first tournament entry
- [ ] Error tracking (Sentry) and uptime alerts on the game server
- [ ] Daily database backups and a tested restore
- [ ] Admin and organizer accounts set up; audit log checked
- [ ] Dry run: internal 8-player event with real Venmo payments of $1
- [ ] Pilot: first public event, small field, organizer on call throughout

**Playtests and usability:** five target players on their own older laptops try the 2.5D table and the tutorial in week 4 and again in week 10; three full playtest events with real players run before the pilot.

**Operations**

- Staging environment that mirrors production; every deploy goes to staging first.
- Release rule: any bug that can change a score, a payout or the ledger blocks a release.
- Outage rule for live tournaments: all tables pause and resume from Redis; a round that cannot resume within 15 minutes is voided and replayed or refunded, as stated in the official rules.
- One named person on call for every live event, with a one-page runbook (restart, pause, void, refund).
- Scale-up trigger: CPU above 70% sustained or about 2,000 players online, first a bigger instance, then a second server with table routing.

## Timeline

About 13 weeks from start to a first public event (11 of build, 2 of buffer), assuming one engineer working with Claude full time and decisions made by the week they are needed.

&#91;embedded content: build roadmap · 8 phases over 10 weeks\]

Server-run games is the riskiest phase; if it runs long, everything after it moves by the same amount. Free-play rooms with friends can go live at the end of week 6, before tournaments are ready.

## Launch metrics and pilot go/no-go

The pilot is judged on whether events run cleanly and players come back. Targets are starting guesses, to reset after the first events.

| Metric | Target |
| --- | --- |
| Guest → sign-up | 25% |
| Tutorial completed | 70% of new players |
| Sign-up → first tournament entry | 30% |
| Day-1 / Day-7 / Day-30 return | 40% / 20% / 10% |
| Tournament seats filled | 80% |
| Entrants who finish every round | 90% |
| Median time from event end to payout | Under 24 hours |
| Events with a dispute | Under 2% |

**Tracking plan:** one list of analytics events and their fields (tutorial step, game start and end, claim, disconnect, registration, payment confirmed, payout sent), kept in the repo; dashboards for the funnel, retention, events and payouts.

**Fairness checks:** win rate by seat wind and by bot level, reviewed after every event; a seat that wins noticeably more often points to a rules or shuffle bug.

**Go/no-go for the first public event:** three internal events with no lost hands, every settlement balancing to the cent, no open bug that can change a score or payout, and at least 7 of 10 playtesters saying they would play again.

## Open decisions

These need an answer before or during the phase shown; the plan uses the defaults until then.

| Decision | Default in this plan | Needed by |
| --- | --- | --- |
| Sign-in methods | Google, email link, guests; Apple after the pilot | Phase 1 |
| Hosting | Decided: Railway (Node.js game server and Redis, US region) for games; Supabase for auth and database; Cloudflare for caching, Turnstile and rate limits | Phase 1 |
| Domain name for the site and invite links | none yet | Phase 3 |
| Tournament scoring | Placement points per round (4/2/1/0), raw points as tiebreak; 3 rounds of 8 hands; top 4 final with 50% carry-over | Phase 4 |
| Faan minimum for tournaments | 3 | Phase 4 |
| House cut | 10% of entries | Phase 5 |
| Payout tables by field size | As in Phase 5 | Phase 5 |
| Organizer Venmo account and Zelle contact | none yet | Phase 5 |
| Refund and no-show policy | As in Phase 5 | Phase 5 |
| Who has admin and organizer roles | none yet | Phase 6 |

**Decided 5 Dec 2026:** the 2.5D table is the default view and 3D is an opt-in; games run on Railway; the house rules and tournament scoring in Game rules are confirmed. Revisit Cloudflare Durable Objects, which scale further, past about 2,000 players online at once or if the game opens outside the US.
