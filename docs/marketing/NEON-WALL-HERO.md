# Centered neon wall hero

Current direction: a cropped jade tile wall with the neon sign centered. No doorway, windows, shop interior or pavement appears in the hero.

Background is a literal crop of the Higgsfield Sunburst fascia master (3504x2336), box (360,130,3150,1280), exported at 2790x1150 in quality-94 WebP. Compact dragon surround and separate Daily Mahjong neon lettering stay modular. The removed HONG KONG MAHJONG, AFTER DARK line does not appear in the markup.

The original perfectly registered dark-state approach is retained: identical source raster for the dim base and powered overlay, 8000ms synchronized warm-up with one shallow brightness dip (no independent circuit flashes), steady final state, reduced-motion bypass and replay.

## Navbar
Separate transparent white PNG wordmark and icon. Only the icon appears in the navbar; the wordmark is retained as a reusable download. Higgsfield Sunburst vector generation is exported to PNG to avoid the noisy edges of the initial raster generations. Keep SVG sources and large PNG exports available for reuse; navbar uses smaller PNG exports.

## Colours
- Signature / primary button / banner: #F28C82 (soft coral)
- Hover: #F7A59D
- Pressed: #E77B71
- Button/banner ink: #23110E
- Background: #06110E
- Body text: #F1EBD8

The green dragon and wall lighting remain part of the artwork. Soft coral is the interface accent. CSS variables in marketing.css centralise the signature colours.

## Tournament banner
A full-width soft coral banner appears directly below the homepage navbar with the exact supplied copy: “Tournaments every day at 7PM Pacific Time. Log in to play”. The underlined “Log in to play” anchor opens the same login dialog as the navbar. Authentication remains a marketing placeholder, per scope; no backend changes were made.

## Responsive layout
Centered sign at 65% desktop width, up to 1100px. Mobile sign at 92%. Wall background covers the hero and fades to the welcome section. Primary CTA directly under the sign. White navbar artwork is separate from neon lettering; rename both wordmark assets while preserving the dragon and wall.

Final white vector jobs: wordmark e969f5dc-4e46-4099-810a-529369840b1b; icon 157fd733-b54f-44b5-ba39-88a4c19038f7. Exported transparent PNG masters: wordmark 3097x765, icon 1084x1478. Navbar PNG icon is 117x160 pixels for crisp small rendering.
