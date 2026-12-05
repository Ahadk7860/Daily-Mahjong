# Mahjong Kings — Progress Summary and Direction

*As of 5 Dec 2026*

## 1. What we're building

**Mahjong Kings** (earlier working names: *Mahjong Arcade*, *Daily Mahjong*) is an Asian take on Arcade by Triumph: a platform where people play competitive skill games for real money. Mahjong is the first game. The long-term vision is a wider "Asian Arcade" with more games from the region under the same model.

It was chosen in early Dec 2026 from a November shortlist of startup ideas (Godpack, WhatsApp real estate tool, GEO for Dubai, invoice chasing, Tash and others).

## 2. Direction and key decisions

| Area | Decision |
| --- | --- |
| Launch surface | **Web first** (online Mahjong tournaments), native apps later |
| iMessage | **On hold.** If it returns, only as an opt-in at onboarding for tournament notifications and messages. Not a place to play. |
| First ruleset | **Hong Kong Mahjong**, 4 players, 144 tiles incl. 8 flowers/seasons, 3-faan minimum (configurable) |
| 3D approach | **Real-time 3D in the browser** (Three.js), not pre-rendered angles. AI renders are for art direction and marketing only. |
| Assets | Table and tile are **separate models**; tiles must move, flip and reorder at runtime |
| Discards | Face-up rows of 6 per player, **inside the wall square** (readable at a glance for a skill/cash game) |
| Game logic | **Server-authoritative rules** before any cash play; the browser only draws and sends moves |

### Roadmap

| Version | Scope |
| --- | --- |
| **V1** | Free play against bots and with friends |
| **V2** | Cash version with daily tournaments |
| **V3** | More daily tournaments |
| **V4** | Live matching against other players |

## 3. What's been done

### Product and strategy
- Concept, name, roadmap and web-first launch plan set.
- **Mahjong Kings Overview** doc written (project doc).
- **3D Table PRD** written (project doc, plus a copy in the repo at `docs/MAHJONG-3D-TABLE-PRD.md`). It covers the real-life table and tile spec, layout, art direction, architecture, photorealism spec, V1 gameplay scope, performance targets, an 8-week plan, acceptance criteria and starter Three.js code.

### Cash tournaments and payments
- **Meeting held with Lucra** (real-money tournament SDK). Lucra is pitching one integration covering both Mahjong Kings and Jolt Rips.
- **Lucra build-vs-buy estimate** (written for Jolt Rips, applies to the same decision):
  - Building paid-entry tournaments in-house: about **$706K in year one** at 2M games/month. 87% of that is fraud controls, player verification, legal and compliance.
  - Free play with rewards: about **$150K in year one**.
  - Neither figure includes prize funding, hosting, transaction fees or development.
  - With Lucra: Lucra runs the wallet, payments, contest rules and eligibility (IDComply for ID/age, location checks), and indemnifies us for covered compliance claims. Paid entry is U.S.-only for now; Canada is under review.
- Started working through a **payment processor's skill-vs-chance onboarding questions**.

### Code: GitHub repo `Ahadk7860/daily-mahjong` (private, `main` @ `4a35ac0`)
A static website with bot play in the browser and no server.

| Path | What it is |
| --- | --- |
| `index.html`, `hero.webp` | Landing page |
| `table/` | Top-down practice table (`index.html`), game logic (`game.js`), synthesised wooden click sounds (`sound.js`) |
| `room/` | Seated view with a photographic backdrop; reuses `table/game.js` |
| `tiles/*.webp` | In-game tile art: 42 faces + tile back |
| `instrument-serif.ttf` | Brand font |
| `images/tiles/neon/`, `images/tiles/after-dark/` | Two full source tile sets (43 tiles each, front/left/right angles, 480 × 600 PNG). "Neon" is the set used in play; "After Dark" (red lacquer) was added via PR #2. |
| `images/renders/hk-table-hero-render.png` | Photoreal hero render of the table (art-direction reference) |
| `docs/MAHJONG-3D-TABLE-PRD.md` | The 3D table PRD |

`game.js` already handles the deal, flowers replaced from the wall's end, turn order E → S → W → N, and finding winning hands.

### Audit of the current table
Compared with a real Hong Kong table, the current one gets these wrong:
- **East and West are on the wrong sides.** With you as South, East should be on your left and West on your right. It's a small CSS swap in `table/index.html`, `room/room.css` and `room/index.html`.
- Walls are thin strips instead of four 18 × 2 walls forming a closed square.
- Hands are flat strips instead of tiles standing on edge.
- Discards sit in loose clusters instead of rows inside the walls.
- Tiles are flat images with no thickness.
- Dice, the dealer marker and chips are missing.

### AI-generated 3D assets (Higgsfield, ~82 credits)
- Hero render, empty-table image and single-tile image.
- 3D models (GLB) of the table (~30k triangles) and the tile (~3k triangles), made from those images.
- **None have been reviewed yet.** The hero render puts the discards in the wrong place and needs one re-run (~2 credits) with the corrected prompt in the PRD.

## 4. Deployment status

**Not live yet. There is no public link.**
- No Vercel project exists for the site.
- An attempt to deploy on 5 Dec 2026 failed. The connected Vercel team ("Sky's projects") can't see the private repo because its Vercel GitHub app doesn't have access to `Ahadk7860/daily-mahjong`.
- **To unblock:** in the Vercel team go to *Add New → Project → Import Git Repository → Adjust GitHub App Permissions*, sign in as Ahadk7860 and grant access to `daily-mahjong`. After that the project can be created, and every push to `main` deploys automatically. Alternatively, run `npx vercel --prod` in the repo folder on Ahad's machine.
- Only the site itself needs to deploy (about 1 MB). The 90 MB `images/` folder isn't used by the pages.

## 5. Next steps

1. **Get the site live on Vercel** (needs the GitHub permission above).
2. **Fix the East/West seat swap** in both table views.
3. **Decide between Lucra and an in-house build** for the cash layer (V2).
4. **Re-run the hero render** with the corrected discard prompt, then review it and the two GLB models.
5. **Pull the game rules out of `table/game.js`** into a separate `rules/engine.js` so the 2D, room and 3D views share one engine, ready to move server-side later.
6. **Build the 3D table prototype** (`table3d/`, week 1 of the 8-week plan) from the PRD starter code using the existing tiles, then swap in the cleaned-up table model.

### 8-week plan for the playable 3D table (1 front-end 3D engineer + 1 game/back-end engineer)

| Weeks | Milestone |
| --- | --- |
| 1 | Prototype: 3D table with real tiles, walls, hands, discards; draw/discard against existing bots |
| 2–3 | Real assets: cleaned table model, final tile model, tile atlas, lighting, quality tiers |
| 3–5 | Full Hong Kong rules engine on the server: claims, flowers, faan scoring, 3 bot levels |
| 5–6 | Play with friends: rooms, invite links, live sync, reconnect |
| 6–8 | Polish and launch: animation, sound, onboarding, mobile tuning, analytics |

## 6. Open questions

- Which rulesets come after Hong Kong (Riichi, Chinese Official, American)?
- Which launch markets, and the real-money skill-gaming rules in each?
- Tournament format, entry fees, prize pools and our cut (rake)?
- Lucra or another payments/compliance provider?
- How do we get the first V1 players?
- When do we move from web to native apps?
