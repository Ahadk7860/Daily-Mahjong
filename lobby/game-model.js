// Hong Kong or American: which game the Play page shows. Kept apart from the page for tests.

export const GAME_KEY = 'cm:game';

export const GAMES = {
  'hong-kong': { id: 'hong-kong', name: 'Hong Kong', line: 'Hong Kong rules, four to a table.' },
  american: {
    id: 'american', name: 'American', line: 'American rules from our own card, four to a table.',
    picture: '/assets/lobby/american-table-v2-1280.e7ac3c78.webp',
    pictureSet: '/assets/lobby/american-table-v2-720.c194f3e5.webp 720w, /assets/lobby/american-table-v2-1280.e7ac3c78.webp 1280w',
    pictureAvif: '/assets/lobby/american-table-v2-720.451822a4.avif 720w, /assets/lobby/american-table-v2-1280.8e0141c4.avif 1280w',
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
