// Seasonal touches (a Santa hat, a little snow). On from 1 December to 31 December, local time,
// then off by themselves: nobody has to remember to take the decorations down.

/** 'christmas' during December, otherwise null. */
export function season(now = new Date()) {
  return now.getMonth() === 11 ? 'christmas' : null;
}

/** Marks the page (<html data-season="christmas">) so CSS can show the seasonal pieces. */
export function markSeason(now = new Date()) {
  const s = season(now);
  if (s) document.documentElement.dataset.season = s;
  else delete document.documentElement.dataset.season;
  return s;
}
