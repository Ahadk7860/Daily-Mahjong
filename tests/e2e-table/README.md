# Table play-through tests

Browser tests for the table page (`/play/`), in the standard (2.5D) view and the Enhanced (3D) view.
They play the human seat through the page's real controls (clicking and tapping tiles, the Discard
button, arrow keys, claim buttons) and read the game back from `window.__mj` and `window.__audit`.

    node tests/e2e-table/run.mjs                 # everything, about 20 to 30 minutes
    node tests/e2e-table/run.mjs --quick         # one hand per play-through, three screen sizes
    node tests/e2e-table/run.mjs --only=play2d,switch
    node tests/e2e-table/run.mjs --hands=5 --port=4210 --wsport=8810

Needs Playwright with Chromium on the machine (`require('playwright')`), which CI does not have, so
this suite is **not** part of `npm test`. The online scenario needs `npm ci` first (the game server
uses the `ws` package). Nothing here needs the internet: the suite serves the repo itself
(`server.mjs`, which also applies `/_redirects`) and answers any other host with an empty stub.

Results go to `results/report.json` (a run with `--only` updates just those scenarios in it), with
screenshots beside it. The exit code is 1 if any scenario fails. "Findings" are things a player
would notice that do not fail a scenario by themselves (for example tiles under a name plate).

## Scenarios

| Name | What it checks |
| --- | --- |
| `play2d`, `play3d` | Three full hands each, every discard made by a click, the Discard button or the keyboard in turn; claims taken or passed; each hand must end on the result sheet; no stall, no console or page errors, no click that fails to register |
| `switch` | Starts in 3D and switches view mid-hand five ways (on the player's turn both directions, rapid repeated clicks, during bot play). The hand, discards, melds, scores, wall and turn must be identical before and after, the new view must show the right number of clickable tiles, and it records whether the page reloaded |
| `switch-from-2d` | First visit in 2.5D, first-ever switch to 3D (code and art fetched then), back and forth, and the choice remembered on reload |
| `enhanced-offer` | Whether the Enhanced table button is offered on this machine and which renderer the browser reports |
| `controls2d` | New game sheet with each setting (minimum faan 3/1/0, bot skill, tile set), Tiles button, Large tiles, Sound, Guide, tap a discard to see it large, New game mid-hand |
| `controls3d` | Top view / Seat view, Layout, Tiles, dragging the felt; the hand must stay clickable in each |
| `tile-hit-areas` | 2.5D: a click anywhere on a tile's visible face must pick that tile, not its neighbour (scans the face, then proves it with a real click) |
| `viewports` | 390x844, 844x390, 932x430 (touch), 768x1024, 1440x900, 1920x1080: rotate prompt upright, every hand tile on screen and tappable, tap-target sizes, tiles hidden under bars and name plates in mid-hand, buttons off-screen, tiles really played by touch; 3D on the touch sizes |
| `load` | Time until the loading screen is gone and until the player's first turn, requests and bytes, at 10 Mbps/120 ms (with and without gzip), unthrottled, and on a slow phone (1.6 Mbps, 150 ms, CPU 4x slower); counts the idle-time prefetch apart |
| `late-art` | Every picture held back 4 s: the table must still work |
| `repeat` | Second visit from the browser cache, the service worker (`?sw=1`, since the page skips it on localhost), offline open, and a reload in the middle of a solo hand |
| `perf2d`, `perf3d` | 15 s of bot play: frames, long frames, CPU seconds, DOM nodes; CPU while idle; JS heap after 1, 8 and 16 hands (1, 4, 8 in 3D) |
| `online` | Starts `packages/server/scripts/dev-table.ts`, joins with a dev token, reloads mid-hand (same table must come back), plays a hand over the WebSocket and times each action's round trip; then two browsers at one table |
| `old-table` | `/table/` and `/table/sounds.html` either still serve a page or redirect to `/play/` |

## Reading the numbers

Headless Chromium draws 3D in software (SwiftShader), so 3D frame rates and 3D load times here are
far below a real graphics card; compare them only with other runs of this suite. The 2.5D numbers,
byte counts and request counts are representative.

## Hooks the tests lean on

`window.__mj` (`game`, `view`, `ui`, `driver`), `window.__audit`, the element ids in
`play/index.html` (`#actions`, `#discard`, `#enhanced`, `#result`, `#again`, `#start`, `#rack`,
`#loading`), `data-view` on `<html>`, `.t.pick[data-uid]` tiles in 2.5D and `view.pickAt(x, y)` in 3D,
and the URL switches `?seed`, `?speed`, `?auto`, `?stopAt`, `?view`, `?sw`.
