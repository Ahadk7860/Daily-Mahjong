// Hong Kong or American: which game the Play page shows. Kept apart from the page for tests.

export const GAME_KEY = 'cm:game';

export const GAMES = {
  'hong-kong': { id: 'hong-kong', name: 'Hong Kong', line: 'Hong Kong rules, four to a table.' },
  american: {
    id: 'american', name: 'American', line: 'American rules from our own card, four to a table.',
    picture: '/assets/lobby/american-table-1280.1727e9b6.webp',
    alt: 'Our American table mid-game: discards in the middle, exposed sets with jokers, and your tiles at the front',
  },
};

/** The game a visit should show: ?game= wins, then the device's last choice, then Hong Kong. */
export function pickGame(search, stored) {
  const asked = new URLSearchParams(search ?? '').get('game');
  if (asked && GAMES[asked]) return asked;
  if (asked === 'hk') return 'hong-kong';
  if (stored && GAMES[stored]) return stored;
  return 'hong-kong';
}
