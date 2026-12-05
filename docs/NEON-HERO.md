# Daily Mahjong neon hero

## Behaviour

The existing street-and-tile hero is preserved. Its main live-text title is replaced visually by transparent photographic neon lettering; the semantic `h1` remains available to assistive technology and becomes visible if artwork fails to load. Instrument Serif remains the text fallback.

On the first visit in a browser tab session, the sign starts as unlit smoky glass. Two complementary image masks ignite the upper and lower lettering unevenly for **5.8 seconds**, with staggered brightness dips and local wall spill. The masks include a notch to retain the upper word's descender. They are complementary, so their settled composition matches the single illuminated image without doubling brightness. The unlit image fades out before the final handoff.

At completion, the animated layers are cancelled and hidden and a single finished image remains. Nothing loops. Session storage skips ignition on subsequent page loads. The visible “Relight the sign / 再開霓虹燈” button replays it by choice. Replay is hidden for reduced-motion users. An active animation settles immediately if reduced motion is enabled or the page is hidden.

Navigation, the rules dialog, the tournament concept dialog, and the existing play routes are retained. No game or payment behaviour changes.

## Implementation

- `neon.css`: logo footprint, image layers, circuit masks, ambient spill, replay, responsive and forced-colour behaviour.
- `neon.js`: asset decode gate, Web Animations timeline, session behaviour, interruption, reduced motion, and failure handling.
- `assets/daily-neon-on.webp`: finished illuminated logo.
- `assets/daily-neon-off.webp`: separately edited unlit glass counterpart, preserving the supplied geometry.
- `tests/neon.test.cjs`: zero-dependency lifecycle checks. Run `node tests/neon.test.cjs`.

No framework, animation dependency, WebGL, video, or continuously running animation is required. A 3.5-second asset-decode timeout returns to live text. Reduced motion shows the finished sign immediately. Forced-colour mode uses the readable live-text heading.

## Artwork provenance

Created with the built-in image generation tool, then saved as WebP web derivatives. Original PNGs remain in the working artifact directory outside the deployed checkout.

Illuminated prompt: Exact text “Daily” above “Mahjong”, aligned left. Premium photoreal Hong Kong neon lettering on a transparent background, tall elegant condensed serif-inspired single round glass tube strokes, warm ivory hot cores and restrained coral-red halo. Discreet ceramic mounts, electrode ends, tube breaks and dark wires. Front-on, 1536 × 1024, no rectangular backplate, no surrounding frame, no street, tiles, extra words, crown, or other decoration. Keep glow and lettering inside the canvas.

Unlit edit prompt: Preserve the exact supplied canvas, lettering geometry, layout, spelling, tube bends, mounts, and wires. Switch all light off, remove luminous cores and bloom, and show smoky clear glass with faint cool ambient specular edges and dark bronze clips. Keep the background transparent. Do not retype, redesign, move, or resize any part.

The sign is concept brand artwork and has not been commissioned from a physical sign maker. The HTML accessible name remains “Daily Mahjong”.

## Verification

Local browser review covered the settled desktop hero, visibly unlit ignition state, mobile composition, rules-dialog opening and Escape closing, replay, and absence of browser warning/error log entries. The mobile header has a separate narrow-screen layout. Lifecycle checks cover reduced motion, repeated visits, failed images, completion with 5,800 ms timings, replay/tab interruption, and a live motion-preference change. Final production verification is recorded with the deployment handoff.
