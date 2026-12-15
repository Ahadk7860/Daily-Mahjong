// Which game's rating a profile shows. Hong Kong and American ratings are kept apart; each player picks
// which to show in Edit profile (profiles.rating_display):
//   'auto'      the default: the game they have a settled rating in; if both or neither, the one they have
//               played more rated games of; level, the one that settled first; then Hong Kong.
//   'hk', 'american', 'both'
// House players have no account: most show Hong Kong, about one in five American (fixed per name).

export const DISPLAY_CHOICES = ['auto', 'hk', 'american', 'both'];
const ORDER = ['hk', 'american'];

const time = (t) => (t ? Date.parse(t) : Infinity);

// The variant 'auto' picks from the rows the player has ({ variant, provisional, matches, settled_at }).
export function autoVariant(rows) {
  const list = (rows ?? []).filter((r) => r && ORDER.includes(r.variant));
  if (!list.length) return 'hk';
  const settled = list.filter((r) => r.provisional === false);
  const pool = settled.length === 1 ? settled : list;
  return pool.slice().sort((a, b) => (b.matches ?? 0) - (a.matches ?? 0)
    || time(a.settled_at) - time(b.settled_at) || ORDER.indexOf(a.variant) - ORDER.indexOf(b.variant))[0].variant;
}

// The variants to show for a display choice. When the chosen game has no rating yet, others see the one
// there is (so a rating never disappears), while the player themselves sees the chosen game still to unlock.
export function variantsToShow(rows, choice = 'auto', { own = false } = {}) {
  const have = new Set((rows ?? []).map((r) => r?.variant));
  if (choice === 'both') return own ? ORDER.slice() : ORDER.filter((v) => have.has(v));
  if (choice === 'hk' || choice === 'american') return own || have.has(choice) || !have.size ? [choice] : [autoVariant(rows)];
  return [autoVariant(rows)];
}

// Rows to draw, in order, with a placeholder ({ variant, provisional, matches: 0 }) for a game the player
// chose but has not played rated yet (only for their own page).
export function ratingsToShow(rows, choice, { own = false } = {}) {
  const want = variantsToShow(rows, DISPLAY_CHOICES.includes(choice) ? choice : 'auto', { own });
  return want.map((v) => (rows ?? []).find((r) => r?.variant === v) ?? (own ? { variant: v, provisional: true, matches: 0, placeholder: true } : null))
    .filter(Boolean);
}

// A house player's shown game: Hong Kong for most, American for about one in five, fixed by their name.
export function houseVariant(name) {
  let h = 2166136261;
  for (const ch of String(name).toLowerCase()) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
  return h % 5 === 0 ? 'american' : 'hk';
}
