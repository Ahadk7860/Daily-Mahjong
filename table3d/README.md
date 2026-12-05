# 3D table

A playable Hong Kong Mahjong hand on a 3D table, built to follow the reference render in
`images/renders/hk-table-hero-render.png`. You sit South against three bots.

## Run it

From the repo root:

    python3 -m http.server 8000

Then open http://localhost:8000/table3d/ (it must be served over http; opening the file directly will not load the modules).
Nothing is fetched from the internet: three.js is vendored in `vendor/`.

## What is here

| Path | What it does |
| --- | --- |
| `index.html` | Page, HUD and dialogs |
| `main.js` | Runs a hand: asks the bots or the player for each decision and tells the view what changed |
| `scene.js` | The table, lamp, dice and 144 tile meshes; lays tiles out from the game state and animates them |
| `assets/tiles/<set>/` | Tile textures built from `images/tiles/<set>/front/` by `tools/make_textures.py` |
| `vendor/` | three.js r170 (MIT) |
| `../rules/engine.js` | Rules: wall and dice break, deal, flowers, draws, pung / kong / chow / win claims, robbing a kong, faan, payments, dealer rotation |
| `../rules/bot.js` | Bots: shanten-based discards and claims aimed at the table's faan minimum |
| `../rules/test/` | `node rules/test/scoring.mjs` (fixed hands) and `node rules/test/simulate.mjs 1000 3` (bot-vs-bot hands with invariant checks) |

## Layouts

- **Render** (default) follows the reference render: after the deal the live wall closes into a compact
  square in the middle, each player's discards sit in rows of six outside their wall, your hand is
  enlarged along the near edge, melds lie to the right of each hand, flowers to the left, and the dice
  rest by the dealer's right hand.
- **Classic** keeps every tile one size with discards inside the wall square (the layout in section 5 of
  `docs/MAHJONG-3D-TABLE-PRD.md`).

Tile sets (Neon, After Dark) and layouts switch live from the top bar.

## Test switches

Add to the URL: `?auto=1` (a bot plays your seat), `?speed=0` (no pauses), `?seed=7` (repeatable deal),
`?hands=5` (stop after five hands), `?stopAt=30` (freeze after 30 discards), `?layout=classic`,
`?tiles=after-dark`, `?faan=1`, `?skill=0`. `window.__audit` reports hands played and any errors.

## Not in this version

Play with friends, a server-side engine, cash play, and the Higgsfield table mesh (the table here is
built in code). Flowers beyond the first few stack on top of each other to save room.
