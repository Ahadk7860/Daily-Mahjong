# American mahjong (test build at /american/)

American mahjong runs on the same tables, rooms, bots and arena as the Hong Kong game. Nothing
in the Hong Kong engine changed: `rules/engine.js` is byte-for-byte the same.

## Where things live

| What | Where |
| --- | --- |
| Engine (tiles, card, game, bot, table, client view) | `packages/engine/src/american/` |
| Server hook (registers the American table) | `packages/server/src/american.ts`, chosen through `ENGINES` in `room.ts` |
| Pages | `american/` (home, `play/`, `card/`, `rules/`, `tournaments/`) |
| Tile art and the script that makes it | `american/tiles/`, `american/tools/make_tiles.py` |
| Generated bundles (`npm run build`) | `american/rules/engine.js`, `american/play/host.js` |
| Tests | `packages/engine/test/american.test.ts`, `packages/server/test/american.test.ts`, `packages/engine/test/american-simulate.ts` |
| Nightly events (American Arena, 7 PM Pacific) | `supabase/migrations/20261215100000_american_arena.sql`, moved to 7 PM by `20261215300000_american_arena_7pm.sql` |

A room or a tournament is American when its rules or format carry `variant: "american"`. It is
fixed when the room is made.

## The card is our own

American mahjong is played from a card of hands. The well-known cards are written and sold each
year by the leagues, so we do not copy any of them. `card.ts` holds the Cloud Mahjong Card (2026
test edition): 43 hands in ten families, written for this site in the grammar every American
card shares. Values are ours too. The comment at the top of `card.ts` explains the notation.

## House rulings

- 152 tiles: 108 suit tiles, 16 winds, 12 dragons, 8 flowers (all alike), 8 jokers.
- East is dealt 14 and throws first. East moves one seat after every hand, win or draw.
- First Charleston (right, across, left) is always played. The second (left, across, right)
  needs a yes from all four players. Then a courtesy pass of up to three across, the lower offer
  deciding. Blind pass on the last pass of each Charleston. Jokers are never passed.
- No chows. Calls of 3 to 6 tiles, offered only while the exposures still fit a hand on the card.
  A pair or single is called only for Mahjong. Concealed (C) hands take only the winning tile.
- Mahjong beats a call; otherwise the nearest seat after the thrower takes the tile.
- Jokers fill groups of three or more. Joker exchange on your own turn. A thrown joker is dead.
- Payment: on a thrown tile the thrower pays double the card value and the others single;
  self-picked, everyone pays double. Jokerless doubles again, except hands that could never
  hold a joker. Wall game: no payment.
- Not played: dead hands (the table prevents the errors that cause them), hot wall, picking ahead.

## Tiles

Made from our neon set by `make_tiles.py`: a corner index in the suit colour, a recoloured rim,
the soap as white dragon and zero, and a cloud-and-star joker. No league or manufacturer art is
used.
