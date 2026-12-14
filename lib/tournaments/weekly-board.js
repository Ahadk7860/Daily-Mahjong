// The weekly leaderboard's house-player (bot) points.
//
// House players' arena results are not stored in the database, so their weekly points are worked
// out here from each night's date: the same night always gives the same field and the same scores,
// on every visit and every device. Each bot has a fixed strength, so the stronger names tend to
// stay near the top over a week, the way regulars do. Scoring follows the Nightly 7 rules:
// 4 / 2 / 1 / 0 per match, and after two 1sts in a row, further 1sts are worth 8.
import { HOUSE_NAMES, HOUSE_RATINGS } from './house-names.js';

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 0..1 from the player's rating (380 to 1,880 on the roster today), so stronger players tend to finish higher.
const LOW = Math.min(...HOUSE_RATINGS.values()), HIGH = Math.max(...HOUSE_RATINGS.values());
export function strength(name) {
  const r = HOUSE_RATINGS.get(name);
  return r === undefined ? 0.5 : (r - LOW) / (HIGH - LOW || 1);
}

// One night's house results: [{ name, points, matches }], best first. `night` is the Los Angeles date, YYYY-MM-DD.
// `salt` names the event series, so each game's nightly event has its own field and scores.
export function houseNight(night, salt = 'nightly7') {
  const rand = rng(hash(`${salt}:${night}`));
  const field = 10 + Math.floor(rand() * 21);
  const names = HOUSE_NAMES.slice();
  for (let i = names.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [names[i], names[j]] = [names[j], names[i]]; }
  const out = names.slice(0, field).map((name) => {
    const s = strength(name);
    const matches = 4 + Math.floor(rand() * 5);
    const p1 = 0.14 + 0.22 * s, p2 = 0.25, p3 = 0.26;
    let points = 0, streak = 0;
    for (let m = 0; m < matches; m++) {
      const r = rand();
      if (r < p1) { streak++; points += streak > 2 ? 8 : 4; }
      else { streak = 0; points += r < p1 + p2 ? 2 : r < p1 + p2 + p3 ? 1 : 0; }
    }
    return { name, points, matches };
  });
  return out.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
}

// Weekly totals over the given nights: [{ name, points, wins, house: true }], best first.
// A "win" is finishing a night top of the house field.
export function houseWeek(nights, salt = 'nightly7') {
  const totals = new Map();
  for (const night of nights) {
    const rows = houseNight(night, salt);
    rows.forEach((r, i) => {
      const t = totals.get(r.name) ?? { name: r.name, points: 0, wins: 0, house: true };
      t.points += r.points;
      if (i === 0) t.wins++;
      totals.set(r.name, t);
    });
  }
  return [...totals.values()].sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name));
}
