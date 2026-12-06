# Claude implementation brief — Cloud Mahjong

> Revision, 6 Dec 2026: the brand name is now **Cloud Mahjong**, replacing Mahjong.money everywhere the name appears (sign lettering, navbar label, wordmark, lockup, page metadata). The icon keeps the approved Lit Base tile (leaning ivory tile, dark jade thickness, lit green foot) with a jade auspicious-cloud (祥雲) motif in place of the ¥. The domain mahjong.money and the real-money positioning copy are unchanged. Everything else in this brief stands.

## Assignment

Implement the marketing-page redesign specified here in the existing website repository. This is an implementation handoff, not an invitation to invent a different visual direction. Preserve the approved logo and existing neon surround; generate the missing scene assets and replace the central English neon name. Finish with a responsive, locally verified marketing page and a clear deployment handoff.

Read this document and inspect the bundled references before editing the site. If newer repository work exists, preserve it. Do not replace the application with a starter or rewrite unrelated systems.

### Project locations

| Item | Location |
| --- | --- |
| Website repository | `/Users/skylerluk/Dev/Mahjong8/code/` |
| Current production | `https://mahjong8.vercel.app/` |
| GitHub | `https://github.com/Ahadk7860/Daily-Mahjong.git` |
| Full website plan | `../website-plan.md` |
| Identity guide | `../identity-and-brand.md` |
| This handoff's visual references | `references/` beside this file |
| Previous local marketing staging work | `/Users/skylerluk/Documents/Claude/Projects/Skyler Personal/Mahjong Kings/marketing-v2/` |

The repository is the source of current functionality. Earlier staging files are visual/context references, not a checkout to copy wholesale over newer code.

### Scope

Marketing page, brand assets, hero composition, section artwork/transitions, copy, colours and existing guide entry points. Preserve existing game/account/server/payment work. Connect marketing actions to actual existing destinations. Do not implement backend features just to make marketing copy sound complete.

The brand is **Cloud Mahjong**, not Mahjong.money, Daily Mahjong or Mahjong Kings. The site is served at the domain mahjong.money. Hero neon lettering reads **Cloud Mahjong**, with capital C and M; the reusable brand wordmark reads **Cloud Mahjong** with "Cloud" in action green and "Mahjong" in ivory.

## 1. Frozen requirements

- Navbar: approved Lit Base cloud tile **icon only** at top left; no adjacent wordmark. Accessible label: `Cloud Mahjong home`. Retain Log in and Sign up.
- Navbar/banner/buttons: green interface accent, replacing coral.
- Banner directly below navbar, exact copy: `Tournaments every day at 7PM Pacific Time. Log in to play`. Only `Log in to play` is the underlined login link.
- Hero: return to the believable Hong Kong storefront composition. The entire neon sign is physically mounted above the entrance.
- Only change the hero's middle English lettering to `Cloud Mahjong`. Reuse the existing dragon, green frame, `九龙`, `麻雀館`, and `欢迎` unchanged.
- Hero CTA: `Play for free`, without an arrow.
- Preserve the gentle **8,000 ms synchronized warm-up**, one shallow brightness dip, then a steady sign. No independent circuit flashes. The user reported eye discomfort with the previous flashing animation.
- Welcome section: exact copy in section 5, with a large custom table graphic that forms the transition to the next section.
- Three ways to play: practice, friends, tournament, matching the supplied card structure but recoloured into a coherent green family.
- Next: `New to Mahjong? Start here.` with Hong Kong and American guide entries, in a distinct lighter visual chapter.
- Keep heading text, controls, Chinese labels, schedules, status and countdowns as accessible HTML, not baked into generated images.

Do not reintroduce: `A seat at the table…`, `There's a seat for you`, `Scroll to enter the house`, the old hero `How to play` link, or `HONG KONG MAHJONG, AFTER DARK`.

## 2. How to use the visual references

| File | Use it for | Do not copy |
| --- | --- | --- |
| `references/approved-lit-base-yuan-lockup.png` | Approved identity: leaning ivory tile, dark jade thickness, ¥, lit green foot; friendly wordmark (shape reference only: the face now carries the cloud motif, not ¥) | Its dark background is not transparency; export genuinely clean separate assets |
| `references/preserve-surround-on.webp` | Authoritative existing dragon/frame/Chinese artwork | Do not regenerate, redraw or recolour these components |
| `references/preserve-surround-off-reference.webp` | Unlit material reference | Do not assume generated off geometry is perfectly registered |
| `references/storefront-composition-reference.png` | Sign over entrance, warm interior and welcoming Hong Kong frontage | Old English copy, old side-sign words, old welcome plaque wording, old nav or bright section rules |
| `references/current-welcome-to-replace.png` | Existing section being replaced | Do not retain its three isolated tiles and old Daily Mahjong copy |
| `references/crypto-object-edge-transition.png` | A foreground object's actual contour cuts into the next section | Device imagery, blue palette, stock market UI |
| `references/crypto-editorial-scale.png` | Headline scale, hierarchy, generous composition | Crypto claims, dashboard content or blue brand identity |
| `references/approved-three-route-structure.png` | Three peer route cards with distinct graphics and aligned actions | Pink/cyan/amber colour scheme, decorative fake LIVE state or unsupported feature claims |

Inspect the files visually. Filenames are not a substitute for inspection. This brief's text wins wherever an older reference contains obsolete wording.

## 3. Exact colour and type system

Use semantic variables rather than scattering literals:

```css
:root {
  --brand-ink: #06110E;
  --welcome-emerald: #0B2B20;
  --table-ink: #091713;
  --brand-action: #4BE653;
  --brand-action-hover: #70F276;
  --neon-green: #39FF35;
  --brand-jade: #2DAB78;
  --pale-jade: #A7DAB8;
  --tile-ivory: #F3EEDC;
  --reading-ink: #14291E;
}
```

Primary buttons and signup: Action Green with Reading Ink text. Outline actions: jade/green border and a readable pale-green label on dark surfaces. Banner: Action Green with dark text and an underlined dark login link. Focus must remain visible on both light and dark sections.

Remove coral from interface accents, button fills, banner, focus treatment and reusable wordmark separator dot. **Keep warm red/coral illumination in the existing physical sign artwork.** Green complements that sign; it does not replace every light in the photograph.

Use the existing Instrument Serif font for large editorial headings, and the site's established readable sans-serif for body/navigation. The approved brand wordmark is its own graphic and should not be retyped with Instrument Serif. Typical body size: 18px desktop, at least 16px mobile; line height around 1.55. Large welcome headline: roughly 64–84px on roomy desktop and 38–46px on mobile, adjusted to fit without awkward one-word lines. Chinese welcome remains legible at about 16–20px, not a tiny ornament.

Keep one coherent type hierarchy across the page. Do not give every section an unrelated font.

## 4. Brand assets and modular hero

### Separate brand deliverables

Create the following in `assets/branding/cloud-mahjong/`:

- `icon.png`: approved Lit Base cloud tile on true alpha, no wordmark.
- `wordmark.png`: Cloud Mahjong on true alpha, no tile. Green "Cloud", ivory "Mahjong".
- `lockup.png`: icon beside full wordmark, true alpha.
- Appropriate small web exports and larger master files, explicitly named.
- A simple asset manifest recording dimensions and source/provenance.

Preserve the approved shape and proportions. The tile face carries one bold jade auspicious-cloud (祥雲) motif: three soft lobes and one curling spiral tail. No ¥, $, 元, 東 or letters on the face.

The bundled logo is an approved generated concept. Separate it carefully or regenerate isolated components against that reference if needed. Inspect alpha on dark, light and checkerboard test backgrounds. Reject noisy cutout edges, holes in letters, stray pixels and dark fringes. Do not promise vector masters unless actual validated vector paths exist.

### Central lettering

Generate only `Cloud Mahjong` as a separate high-resolution glass-neon image. Match the existing warm-white/red glass character, tube thickness and standoff realism. Fit the whole phrase into the actual empty frame. Do not squeeze/stretch the raster to fit; adjust the generated lettering composition instead.

Keep assets under `assets/hero/cloud-mahjong/` with stable names such as `wordmark-on.webp`, `storefront-desktop.webp`, and mobile equivalents where required. Reuse the existing surround source; references may be copied to the new directory without modification or resolved through a manifest.

Update `brand.config.js` (or the current equivalent) for the name, image paths and artwork version. Preserve semantic H1, document title, description, footer and accessible brand labels. Future renames must require changing only the English wordmark/nav brand assets, not the dragon, Chinese lettering or background.

### Storefront composition: prevent the previous failures

There have already been two rejected approaches:

1. Sign over the doorway because its overlay and background scaled independently.
2. A huge blank upper wall generated merely to accommodate an oversized sign.

Do not repeat either. Define the full sign's measured bounds first, including dragon and 欢迎 plaque. Compose a natural frontage with an appropriate physical mounting area above the lintel. The entrance must be substantial and recognisable, not a small door beneath an enormous signboard. Use the supplied accepted storefront reference for the relationship between sign, doorway and atmosphere.

Create one shared scene wrapper with a known aspect ratio. Background and sign layers use its coordinate system. Do not apply independent `cover` cropping to the photograph and unrelated viewport positioning to the sign. If the scene must be cropped, apply the same transform to the assembled scene or use an explicitly art-directed mobile layout.

Use small contact shadows behind standoffs and restrained spill onto tile glaze. These should make the sign appear attached, rather than floating. Keep the door head clear of all lettering, side signs and welcome plaque. No stretching the building or sign.

Check the whole composition at **1440x900** and **1920x1080**, including navbar and banner. Keep the name, complete sign and primary action comfortably visible, and enough entrance visible to establish the shop. Where a complete facade cannot fit without unnatural proportions, recompose the image framing rather than inflating the fascia or shrinking the door.

Hero-to-welcome transition: wet-pavement reflections taper into deep emerald shadow. No hard green rule or generic decorative wave.

### On/off registration and motion

The current site uses `exactGeometryOff: true`: the same raster is dimmed for the unpowered base and overlaid with its lit version. This guarantees no movement during warm-up. The independently generated off images are material references, not guaranteed pixel-exact alternates. Retain this registered approach unless replacement assets are proven aligned; do not claim generated edits are identical without checking.

Use the existing eight-second synchronized warm-up. It has one shallow dip and all lit components share the same timing. Preserve reduced-motion bypass, session handling, optional replay, failed-image fallback and visibility interruption. Never restore independent irregular fast flashing or extend motion to the whole page. Navigation and CTAs remain usable while the sign warms up.

## 5. Welcome — The Opening Hand

### Exact copy

Eyebrow:

> Welcome 欢迎

Headline:

> Play Online Mahjong Tournaments for Real Money

Subtext:

> A familiar game. A new way to compete. Join our nightly Mahjong tournament at 7 PM Pacific, or warm up with a free practice hand.

Primary CTA: **View tonight’s tournament**

Secondary CTA: **Play free**

The real-money statement is intended launch positioning. Inspect the current product before connecting a live entry action. If unavailable, retain the requested positioning in the reviewable design with a clear launch-state label and an information destination; do not invent working registration, payments or prizes. This is not a request to build those systems.

### Visual and layout

Base: Emerald Stage. Large editorial text with a clear quiet reading area. A custom generated table scene fills the lower/right area and extends beyond the text column. It must not resemble the old three-floating-tiles layout.

Generate **The Opening Hand**: low three-quarter camera, green felt, a shallow arc of warm-ivory/jade-backed tiles, dark timber rail, warm lamp light balanced by controlled green edge illumination. A subtle approved Lit Base tile cameo may appear. Do not use money showers, crypto coins, a trophy explosion or casino chips as shorthand for prizes.

Desktop layout is asymmetric: the text and artwork belong to one composed scene. Do not put a rectangular image card beside a paragraph and call it complete. Keep faces/markings away from text-safe negative space.

### Signature transition into the play section

The foreground table rail physically sweeps across the bottom of the welcome scene and overlaps the next section. Its natural contour creates the cut, inspired by the supplied Crypto.com foreground-device edge.

Build layers:

1. Welcome background / backplate.
2. Table-and-tile scene.
3. Matching foreground rail with true alpha and a clean contact-shadow layer if necessary.
4. The play section beneath, visible behind the foreground silhouette.

Use isolation and explicit stacking contexts. Clip artwork where needed while allowing the intended overlap; do not cover links or text. Match edge blend colours so no dark rectangular fringe or horizontal seam appears. The overlap must still work with static images and reduced motion.

On mobile, text comes first, artwork second. Use a tighter composition retaining the rail contour. Reduce overlap depth; preserve CTA visibility. Do not shrink the full desktop artboard into a tiny unreadable illustration.

## 6. Pick your table — three options

Heading:

> Pick your table.

Supporting copy:

> Practise a hand, bring your friends, or join the nightly competition.

Dark Table Ink background, visually calmer than welcome. Three equally structured desktop cards, stacked naturally on mobile. Reuse the supplied screenshot's structure: small label, title, concise copy, distinctive artwork and an aligned action near the bottom. The tournament is emphasised by colour and composition, not by making other actions hard to find.

| Element | Practice | Friends | Tournament |
| --- | --- | --- | --- |
| Label | READY WHEN YOU ARE | BETTER WITH FRIENDS | EVERY NIGHT · 7 PM PT |
| Chinese identifier | 練 | 友 | 賽 |
| Heading | Play against bots. | Your friends. Your table. | The nightly tournament. |
| Description | A quick practice hand, at your own pace. | Create a private room and share the code. | Join the competition at 7 PM Pacific. |
| CTA | Play free | Open a room | View tournament |
| Artwork | Accurate small tile group on a quiet felt inset | Four accurate wind tiles around a table-corner composition | Illuminated tournament nameplate/plinth with approved Lit Base tile |
| Accent | Pale jade | Jade | Action Green |

Chinese identifiers and times are HTML, not generated text. Use narrow jade borders, restrained surface differences and local artwork light. Remove the reference's pink, cyan and amber card accents. No blurred glowing body copy.

Inspect routes before wiring actions. Map free play to the actual current game entry, friends to the real room route if available, and tournament to existing information/registration. The repository contains multiple game entry points; do not assume the historical `table/` link is still the default. Preserve correct existing routing.

Do not show LIVE, a countdown, a reserved seat, bot filling, no-account entry or a specific tournament structure unless verified in the current product. When unavailable, keep the same finished card layout and a clear coming-soon/information state. Do not use fake working forms.

Hover: restrained elevation or a small decorative tile tilt; no full-card flipping or ongoing particles.

## 7. New to Mahjong? Start here.

Headline:

> New to Mahjong? Start here.

Subtext:

> Get to know the tiles, learn the rhythm, and find your way to your first hand.

Make this a distinct **warm ivory / pale celadon chapter**, with Reading Ink typography. The material should suggest an illustrated guide placed beside a table. Keep card hierarchy editorial and readable rather than reusing the three dark route cards.

Two guide entries:

| Entry | Description | CTA | Visual |
| --- | --- | --- | --- |
| Hong Kong Mahjong | Meet the tiles, make your sets, and learn the rhythm of the table. | Explore Hong Kong Mahjong | A clean chow/pung/pair teaching arrangement using accurate existing tile faces |
| American Mahjong | Get to know the card, the Charleston, and the basics of American play. | Explore American Mahjong | Rack, selected tiles and a blank ivory reference card; explanatory labels added in HTML |

Preserve the existing guide pages where possible and update branding/entry styling without breaking links. Do not imply American gameplay is available merely because a guide exists. Never generate or reproduce an annual NMJL card as decorative artwork. Use accurate actual tile faces for teaching diagrams; AI-generated incidental tiles are atmosphere only.

### Transition from play to guides

A short row of jade-backed tiles overlaps the top of the ivory surface. One tile turns its warm ivory face toward the reader, visually bridging the dark and light sections. This is a quiet horizontal silhouette, intentionally different from the larger table-rail sweep above. No animation is required to communicate the idea.

Keep overlap away from the heading and guide actions. Mobile uses a shallow decorative strip, not a giant object that pushes useful content offscreen.

## 8. Higgsfield generation workflow

Use **Higgsfield** for the new photographic hero/section/transition assets, as requested in the latest plan. Use **GPT Image 2.6 Sunburst** at the highest supported native resolution/quality, checking the connector's actual schema. Record returned dimensions; a 4K tier label is not proof of a 3840px output. The approved logo source was made with ChatGPT; preserve that identity rather than letting new scene generations redesign it.

Before any generation, inspect and attach the relevant source/reference. Specify camera, artboard ratio, object bounds, text-safe region, lighting direction, edge blend colour and intended alpha layer. Background prompt must be at least **3,000 characters**, as the user previously required. Save prompts and output/job provenance beside the masters.

| Asset | Required output |
| --- | --- |
| Storefront | Sign-free architectural master, believable mounting fascia, no UI or baked English/Chinese sign text |
| New middle lettering | Separate Cloud Mahjong physical neon, clean counterspaces, crisp glass at 100% |
| Opening Hand | Composed table scene with a large quiet text area and foreground rail designed to cross the section boundary |
| Foreground rail | Matching camera and exact contour, true alpha, no lighting/position change that creates a seam |
| Route artwork | Three related scenes/plinth elements; accurate game tile faces composited where readable; no baked status text |
| Learning assets | Two guide compositions plus a short tile-strip transition; no invented rules card |

Keep clean source PNG masters. Produce responsive AVIF/WebP for photography; retain lossless WebP/PNG for lettering where compression would blur glass edges. Do not serve all full-resolution masters to mobile. Inspect 100% and 2x rendering, especially lettering and alpha boundaries.

Do not generate a single flat screenshot of the entire website and ship it as the page. An overall concept image can serve as a storyboard, but final copy, navigation and cards are native responsive elements.

If Higgsfield is unavailable in the implementation environment, complete the existing-asset inventory, exact layout and prompt pack, then report the specific missing generation capability. Do not silently substitute generic stock photography, handcrafted CSS illustrations or a different image provider. Routine crop/export/compositing work is not a request to regenerate approved assets.

### Suggested asset layout

```text
assets/
  branding/cloud-mahjong/
    icon.png
    wordmark.png
    lockup.png
    manifest.json
    masters/
  hero/cloud-mahjong/
    storefront-desktop.webp
    storefront-mobile.webp          # only if a separate art-directed image is needed
    wordmark-on.webp
    masters/
    prompts/
  scenes/
    welcome/
      opening-hand-desktop.webp
      opening-hand-mobile.webp
      foreground-rail.png
      rail-shadow.webp
      masters/
      prompts/
    play/
      practice.webp
      friends.webp
      tournament.webp
    learn/
      hong-kong.webp
      american.webp
      transition-tiles.png
```

Use the actual project naming conventions if they already provide the same separation; keep the manifest and modularity. Preserve original files non-destructively.

## 9. Existing code and engineering guardrails

At handoff, the marketing implementation uses root `index.html`, `marketing.css`, `storefront.css`, `marketing.js`, `neon.js` and `brand.config.js`, with guide entries under `learn/`. Inspect the current checkout before editing; these names describe the existing structure, not permission to overwrite newer work.

- No new framework migration or starter.
- No changes to game rules, payouts, Supabase, account internals, WebSocket rooms or engine code for this task.
- Reuse current semantic navigation, native dialog behaviour, FAQ disclosures and guide routes where appropriate.
- Where login currently opens an accounts-coming-soon dialog, report that fact; linking to it does not mean authentication works. If another branch has shipped a real login route, use that current route.
- Maintain `lang` attributes for Chinese text, clear focus, keyboard access and logical reading order.
- Artwork must not intercept CTA hit targets. Decorative images get empty alt or are hidden appropriately; meaningful teaching diagrams get useful alt/captions.
- Reserve image dimensions/aspect ratio to avoid layout jumps; lazy-load lower scene layers; keep text and controls usable if an image fails.
- No autoplay trailer, runtime WebGL scene, scroll hijacking or forced loader needed for these visuals.
- Do not make the navigation or primary action wait eight seconds for the neon animation.

## 10. Implementation order

1. Inventory current assets/routes and preserve concurrent repository changes. Create the separate brand deliverables and central-lettering specification.
2. Assemble the storefront still proof and a full-page desktop storyboard showing all four sections and transition contours together. Check proportions at the actual target viewport; correct bad architecture before code layout.
3. Produce modular scene assets in Higgsfield with saved prompts and provenance. Match rail foreground to the approved backplate. Prepare mobile crops.
4. Implement the existing marketing page using the fixed copy, green tokens and section structure in this brief. Wire existing destinations and honest availability states.
5. Verify rendered desktop/mobile and interaction/motion states. Fix visible issues. Deliver the page and, when executing the user's existing publish request, deploy the verified marketing update to the existing Vercel project. Do not change DNS or assume the purchased domain is already connected.

The visual proof is a work checkpoint, not a reason to ask again about already specified routine decisions. Ask only if a material ambiguity or unavailable required asset prevents faithful implementation.

## 11. Acceptance checklist

### Brand and copy

- [ ] All current marketing brand labels, page metadata and accessible names use Cloud Mahjong.
- [ ] Navbar contains only the approved Lit Base cloud tile icon; Log in and Sign up remain.
- [ ] Banner copy matches exactly; its link reaches the real existing login destination/state.
- [ ] Green replaces coral in UI accents; the physical sign's warm red/coral remains.
- [ ] Hero reads Cloud Mahjong; all existing dragon/Chinese surround components remain unchanged.
- [ ] Hero CTA reads Play for free and has no arrow.
- [ ] Welcome, route-card and guide copy match this document, subject only to truthful availability labels.
- [ ] Removed phrases do not reappear from older reference images.

### Visual composition

- [ ] Sign fits the actual wall above the lintel, with no overlap into the doorway.
- [ ] Upper facade does not become an oversized blank slab.
- [ ] Foreground rail physically defines the welcome-to-play boundary.
- [ ] There is no rectangular alpha fringe, horizontal seam, arbitrary wave or bright divider substituting for the transition.
- [ ] The three play routes have distinct relevant graphics within one green system.
- [ ] The guide section is visibly lighter and editorial, with a different tile-strip transition.
- [ ] All image layers remain sharp enough at actual display size; no obvious upscaled logo blur or noisy alpha edge.

### Responsive and behaviour

- [ ] Inspect 1440x900, 1920x1080, 1280x800, 390x844 and 320px-width layouts.
- [ ] No horizontal overflow, clipped sign, obscured heading, overlapping actions or tiny forced desktop crop.
- [ ] Readability holds at enlarged text/zoom; Chinese is not decorative microtype.
- [ ] Primary routes, guide links, login/banner actions, dialogs, FAQ and keyboard focus work.
- [ ] Neon warm-up lasts 8,000ms, all parts synchronize, only one shallow dip, then static light.
- [ ] Reduced motion bypasses the warm-up; replay and failed-image handling work.
- [ ] Available tests/checks appropriate to changed files pass; retain the neon lifecycle test and update it only if behaviour intentionally changes.

### Handoff and deployment

- [ ] Save original masters, web exports, prompts, dimensions and asset provenance.
- [ ] Return desktop/mobile screenshots showing the actual rendered page and section transitions.
- [ ] Explain any remaining placeholder product states accurately.
- [ ] Preserve unrelated Git changes; never force-push to replace concurrent work.
- [ ] Current Vercel project is `mahjong8`; inspect its existing configuration. Root output directory configuration already exists because this static site previously failed when Vercel expected `public/`.
- [ ] When publishing, verify the live production URL and artwork/links after the deployment reaches READY. Domain connection/DNS is outside this brief.

## Completion report

Return the preview/live URL as applicable; name the concrete changes; report checks performed; identify any functional destinations still unavailable; and list where the icon, wordmark, hero masters and new scene layers were saved. Do not claim a static mockup is working registration or multiplayer.
