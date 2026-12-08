# Site tests in a real browser

These scripts open every page of the site in Chromium and check it. They are not part of `npm test`
or CI, because they need a browser. Run them by hand before and after a change to the site.

## What you need

Node 22 and Playwright with its Chromium (`npm i -g playwright && npx playwright install chromium`,
or any environment where `require('playwright')` already works). Nothing is added to `package.json`.

## Run the checks

```
node tests/e2e/run.mjs                 # everything, about 4 minutes
node tests/e2e/run.mjs links pages     # only some checks: links, pages, slow, down, repeat
```

It exits with code 1 when a check fails and writes `tests/e2e/results/suite-latest.json`.
A failing page also gets a screenshot `tests/e2e/results/fail-<page>-<size>.png` (not committed).

| Check | What it does |
|---|---|
| `links` | Follows every link from every page, and every script, stylesheet, image and font a page names or loads. Fails on anything that answers with an error, and on `#anchor` links that point at nothing. Lists links that only work through a redirect. |
| `pages` | Opens each page at 390x844, 844x390, 768x1024 and 1440x900. Fails on console errors, uncaught errors, failed requests, broken images, a page wider than the screen, or a button or link partly off the screen. |
| `slow` | Loads each page at about 1.6 Mbps with 150 ms delay and a CPU four times slower, and fails if the page ends up broken. |
| `down` | Loads each page with every outside host unreachable (the sign-in library and the human check), and fails on an uncaught error or a page stuck on "Loading…". |
| `repeat` | Visits each page twice. Fails if a file marked as never changing is fetched again, if the page itself is not re-checked with the server, or if the second visit breaks. Also opens the table from its service worker with the network off. |

## Tab switching speed

`node tests/e2e/tabs.mjs <label>` signs a returning player in (fake Supabase answering after 800 ms,
the site after 150 ms), opens Home, then clicks through the side rail and reports click-to-content
time per tab. Results: `results/tabs-<label>.json` (`tabs-before.json` and `tabs-after.json` are the
8 Dec 2026 numbers for the page cache, prefetch and rail work).

Playing hands at the table is covered by a separate suite, not here.

## Record load numbers

```
node tests/e2e/metrics.mjs <label>     # about 8 minutes; writes tests/e2e/results/metrics-<label>.json
PAGES=home,play-3d node tests/e2e/metrics.mjs try   # only some pages (names from lib.mjs)
```

For each page it records requests, bytes sent and uncompressed bytes by type, time to first paint,
largest paint, load, blocked main-thread time, and the ten heaviest files, for:

- a first visit on a desktop, unthrottled;
- a first visit on a phone-sized screen on the slow profile;
- a second visit, with the host's default headers and with the rules in `_headers`;
- a second visit to the table with its service worker on.

Keep the label of a run you want to compare against, for example `baseline-<commit>`.

## How it works, and its limits

- `server.mjs` serves the repo like a static host: brotli for text, `ETag` and "not changed" answers,
  the redirects in `_redirects`, and the header rules in `_headers`. Files with no rule get
  `public, max-age=0, must-revalidate`, which is Vercel's default. It does not read `vercel.json`,
  so keep the two files saying the same thing. `node tests/e2e/server.mjs` runs it on port 4100.
- Outside hosts (the supabase-js CDN, Turnstile, Supabase) are answered by small stand-ins in
  `lib.mjs`, or fail to resolve in the checks that need the browser's cache. Their real size and
  speed are never measured, and real sign-in is not tested.
- The numbers come from one machine and a local server. Compare runs with each other, not with a
  real visitor's experience. The 3D table is drawn in software here, so its timings are pessimistic.
- Set `PORT` if ports 4110, 4111 or 4120 are taken.
