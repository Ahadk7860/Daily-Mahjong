# The table (`/play/`)

One page, two views of the same table:

- **Standard table (2.5D, the default).** Built for older laptops and Chromebooks with built-in graphics.
  The background is one picture of the empty table; each tile is an HTML element (a pre-rendered body
  with the face art laid over it) moved with CSS transforms. Nothing redraws while the table is still.
  First load is about 300 KB before compression, with one tile set.
- **Enhanced table (3D).** Opt-in, offered only with hardware graphics. See `table3d/README.md`.

## Run it

From the repo root:

    python3 -m http.server 8000

Then open http://localhost:8000/play/ (it must be served over http).

## What is here

| Path | What it does |
| --- | --- |
| `index.html` | Page, HUD and dialogs |
| `main.js` | Plays back what the table sends (deal, draws, discards, claims), shows prompts and sends the player's choices. It talks to a driver, never to the rules engine. |
| `view2d.js` | The 2.5D view: projects the shared layout (`table3d/layout.js`) through the camera the art was rendered with |
| `assets/` | Generated art with content-hashed names, and `manifest.js` (file names, sprite rectangles, camera matrix) |

## Drivers

- **LocalDriver** (default): runs the same table controller the game server uses, in the page, with bots in the other three seats. Works offline.
- **NetDriver** (`?room=CODE`, optional `&server=wss://host/ws`): a WebSocket to a room on the game server. It sends the session token in its first message, reconnects with backoff, and asks for a fresh snapshot after any missed message.

## Rooms with friends

"Play with friends" (or opening `/play/?new`) makes a private table in one request and walks into it without a page
load; the link is copied for the host. Friends open the link and are seated, with no account: the page plays on a
guest pass the game server hands out (kept in `localStorage` as `mahjong-guest`), and the account library is loaded
only for someone already signed in on this browser, or for a tournament. `lobby.js` is the room panel: share link,
your name, seats, requests to join, rules, and the host's controls (approve, remove, make host, pause, end game).
During a game the panel is behind the "Invite" button. See `packages/server/README.md` for the server side.

## Rebuilding the art

The background and the twelve tile-body poses are rendered from the 3D scene, so every tile sits exactly
on the table. After changing the scene, the layout's `flat` camera or the tile textures:

    python3 -m http.server 8123 &
    node tools/render-sprites.cjs        # headless Chromium renders into /tmp/mj-sprites
    python3 tools/pack_sprites.py        # packs play/assets and table3d/assets, rewrites manifest.js

Commit the results. `npm test` checks that every tile placement lands on the table picture.
The background is the raw 3D render for now; a repainted version can replace `table.png` in the
scratch folder before packing, as long as the table's geometry is unchanged.

## Readability and access

Large tiles (your own hand), a gold outline on the newest discard that pulses when you can claim it,
point at or tap any face-up tile to see it large, keyboard play (arrows, Enter, Escape), and a button
for every tile in your hand that screen readers can name. Phones play in landscape; upright shows a
rotate prompt.

## Sound

`play/sound.js` makes every table sound in the browser (nothing to download, no licences): a woody
thud for each discard, tile clacks for pung, chow and kong, the hand toppling flat on a win, the
shuffle and wall building, dice, deals and draws. Each sound is heard from the seat that made it
(left, right, across) and is timed to the moment the tile lands in either view (`landsIn(uid)` on
both views). Try them one by one with `archive/flat-table/sounds.html` on a local server. The Sound button mutes and is remembered.

## Test switches

Add to the URL: `?auto=1` (a bot plays your seat), `?speed=0` (no pauses), `?seed=7` (repeatable deal),
`?hands=5` (stop after five hands), `?stopAt=30` (freeze after 30 discards), `?view=3d` or `?view=2d`,
`?tiles=after-dark`, `?faan=1`, `?skill=0`, and for the 3D view `?layout=classic`.
`window.__audit` reports hands played and any errors.
