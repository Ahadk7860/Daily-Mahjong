// The illustrated icon set (Play and Home redesign, step 2): ivory tiles, jade and a touch of
// neon. 128 px WebP, a few KB each, drawn once with Higgsfield and cut from one sheet so the
// style matches. File names carry a content hash; change the hash here when an icon changes.
export const ICON_ART = {
  bell: '/assets/icons/bell.e7af8942.webp',
  bots: '/assets/icons/bots.69814603.webp',
  calendar: '/assets/icons/calendar.4b3f3cc7.webp',
  friends: '/assets/icons/friends.3be18b8e.webp',
  home: '/assets/icons/home.65b099ff.webp',
  learn: '/assets/icons/learn.30a31808.webp',
  online: '/assets/icons/online.796fc809.webp',
  results: '/assets/icons/results.0969193f.webp',
  settings: '/assets/icons/settings.b65ef509.webp',
  streak: '/assets/icons/streak.d67355c8.webp',
  tiles: '/assets/icons/tiles.2a93319e.webp',
  tournaments: '/assets/icons/tournaments.9997f67e.webp',
};

/** An <img> for one icon. Decorative: the text beside it carries the meaning. */
export function artIcon(name, size = 28, className = 'art-icon') {
  const img = document.createElement('img');
  img.src = ICON_ART[name];
  img.alt = '';
  img.width = size;
  img.height = size;
  img.decoding = 'async';
  img.className = className;
  img.setAttribute('aria-hidden', 'true');
  return img;
}
