# Hong Kong After Dark — Sunburst marketing page

## Artwork provenance
All newly generated artwork uses the connected Higgsfield account, GPT Image 2.6 Sunburst (`gpt_image_2_6`), quality `max`, resolution `4k`.
Native environment and surround: 3840 × 2160. Wordmark: 3840 × 1648.
Background prompt: `higgsfield-background-prompt.txt` (8,127 characters).

Completed jobs:
- Background: 2c862241-9882-4c76-a52c-6332502fa961
- Surround on: 32bc19b7-e2d2-4cce-b84c-f7629b6b429c
- Wordmark on: aac59433-8aa9-40ec-bccd-86d2af5fa3a0
- Surround off (reference edit): 3427ff59-80da-471d-8947-a88f09fec5d4
- Wordmark off (reference edit): 30cb29ba-2a1e-421f-863d-3022ac538d26

On/off edits share canvas dimensions. Alpha-edge correlation detected a small shift (roughly four native pixels vertically), and image editing cannot promise pixel-identical geometry. The deployed `exactGeometryOff` setting therefore uses the identical powered raster for the dark base with CSS brightness/saturation. This preserves tube/mount placement exactly. Generated unlit edits remain available through `generatedOffReferences` for art review; they are not requested on initial page load. Set `exactGeometryOff: false` to preview them in the hero. This is a conscious geometry-versus-unlit-material tradeoff, not a claim that generative edits are pixel identical.

Neon files are lossless WebP exports. Responsive 1920px exports avoid loading the full 4K file on small screens; full 3840px exports remain available for higher density rendering. The photographic background uses quality-90 WebP. Original PNG masters are retained in the local art-direction folder, not committed to Git.

## Rename and swap assets
Change `name` in `/brand.config.js` and replace only `wordmarkOn` (and the generated off reference if desired). Dragon/frame, Chinese side signs, welcome plaque, and background do not contain the English name. The surround is one group; its side signs can be split in a later art pass if independent editing is needed.

Increment `artworkVersion` to show the boot on a new artwork release. Update responsive exports with each asset replacement. Names, page title and guide brand labels read the config. Marketing prose and document metadata should be reviewed as part of a rename.

## Motion
5.8-second irregular, asynchronous transformer ignition, then static layers. Replay control. Session guard; reduced-motion skips ignition. Missing assets show a semantic text fallback. Tab hiding cancels active motion. No video, render loop, or sound.

## Marketing scope
Log in / Sign up and private-room controls open clear coming-soon dialogs. Guest practice links preserve the existing `/table/` destination; `/table3d/` remains discoverable. No auth, rooms, gameplay, database, payouts or platform modules changed. American Mahjong has an educational guide only, not a playable engine.

Chinese: 九龙 (Kowloon), 麻雀館 (Mahjong house), 欢迎 (Welcome), 開枱喇 (let’s open the table), 打牌，飲茶，慢慢嚟。 (play Mahjong, drink tea, take your time).

## Verification
Node lifecycle tests cover reduced motion, session revisit, failed assets, 5800ms duration and completion, replay/tab interruption, live preference change. Desktop and mobile browser checks cover layout, dialogs, navigation, guide diagrams and overflow. Static link/image checks cover all marketing and guide pages.
