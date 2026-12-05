# Images

Reference art and source assets for Daily Mahjong / Mahjong Kings. The game itself still loads the smaller WebP tiles in `../tiles/`.

## renders/

| File | What it is |
| --- | --- |
| `hk-table-hero-render.png` | Photoreal Hong Kong mahjong table, 2688 × 1520, generated in Higgsfield (5 Dec 2026). Art-direction reference for the 3D table: felt, walnut rim, two-layer ivory/green tiles, warm pendant light, three dice. Note: its discards sit between the walls and the hands; per `docs/MAHJONG-3D-TABLE-PRD.md`, discards belong inside the wall square. |

## Tile sets

Two full Hong Kong tile sets. Each has 43 tiles (42 faces + `tile-back`), rendered from three angles, 480 × 600 PNG with transparency.

| Set | Folder | Look |
| --- | --- | --- |
| Neon | `tiles/neon/` | Ivory faces, dark teal back, pink-red and cyan neon edge glow (the art in `../tiles/` is this set, downsized) |
| After Dark | `tiles/after-dark/` | Ivory faces, deep red lacquered sides, red felt-textured back |

Each set has the same three angle folders:

| Folder | View | Use it for |
| --- | --- | --- |
| `front/` | Straight on | Your hand, discards, UI |
| `left/` | Turned to show the left side | Tiles seen at an angle on the left of the table |
| `right/` | Turned to show the right side | Tiles seen at an angle on the right of the table |

File names match `../tiles/` and `table/game.js` ids:

- Suits: `dots-1` … `dots-9`, `bamboo-1` … `bamboo-9`, `characters-1` … `characters-9`
- Winds: `winds-east`, `winds-south`, `winds-west`, `winds-north`
- Dragons: `dragons-red`, `dragons-green`, `dragons-white`
- Flowers: `flowers-plum`, `flowers-orchid`, `flowers-chrysanthemum`, `flowers-bamboo`
- Seasons: `seasons-spring`, `seasons-summer`, `seasons-autumn`, `seasons-winter`
- Back: `tile-back`

Examples: `images/tiles/neon/front/dragons-red.png`, `images/tiles/after-dark/left/winds-east.png`.
