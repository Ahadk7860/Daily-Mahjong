// The coach's notebook on this device: the hands a player finished against the house, each with
// its log (seed, setup, every action) and a short summary of the review.
//
// Only the log and the summary are kept. The full review is worked out again from the log when a
// hand is opened (about 10 ms), so the notebook stays small and a better evaluator improves old
// hands too. Signed-in players' hands are also sent to the database (see sync in access.js), so
// the coach knows them on every device.

export const HANDS_KEY = 'cm:coach-hands';
export const MAX_HANDS = 60;

/** What each kind of slip is called, and the one line of advice that goes with it. */
export const TAGS = Object.freeze({
  'passed-win': ['Passed a win', 'When the Win button lights, take it. A small win now beats a bigger one that may never come.'],
  slower: ['Slow discards', 'Before you throw, count how many tiles you are from ready. Keep the discard that leaves you closest.'],
  'fewer-tiles': ['Narrow shapes', 'Between two discards that leave you equally close, keep the shape that more tiles can improve.'],
  'broke-ready': ['Broke a ready hand', 'When one discard leaves you ready to win, throw it. A ready hand wins on any player\'s tile.'],
  'weaker-wait': ['Weaker waits', 'When ready either way, count the unseen tiles each wait can win on, and what each win pays.'],
  'faan-route': ['Lost the faan route', 'Pick early how the hand will reach the faan minimum (a flush, all pungs, dragons or your winds) and keep that route open.'],
  danger: ['Dangerous discards', 'When an opponent shows two or three sets and you are far from ready, throw tiles they have already passed up.'],
  'missed-claim': ['Missed claims', 'A pung or chow that brings you a step closer is usually worth taking once your faan route is safe.'],
  'empty-claim': ['Claims that did not help', 'Only claim when it brings you closer to winning. Otherwise you show your hand for nothing.'],
  'opened-hand': ['Opened the hand early', 'A concealed hand is worth an extra faan, which doubles the payout. Stay closed unless a claim brings you close to ready.'],
  kong: ['Costly kongs', 'A kong takes four tiles out of your hand. Check they are not needed for a run first.'],
  // American hands (packages/engine/src/american/review.ts)
  'am-slower': ['Slow discards', 'Before you throw, pick the one or two card hands you are nearest to. Throw a tile neither of them uses.'],
  'am-fewer-hands': ['Closed off other hands', 'Early on, keep tiles that two or three nearby hands share. Throw the tile only one hand wants.'],
  'am-threw-joker': ['Threw a joker', 'A joker stands in for any tile in a pung, kong or quint. Keep it unless your hand is all pairs and singles.'],
  'am-danger': ['Dangerous discards', 'When a player shows two or more exposures and you are far from Mahjong, throw tiles their exposures do not point to.'],
  'am-missed-call': ['Missed calls', 'A call that brings an exposed hand closer is usually right once you have chosen your hand.'],
  'am-empty-call': ['Calls that did not help', 'A call locks you into hands with that exposure. Only call when it brings you closer to Mahjong.'],
  'am-joker-waste': ['Spent jokers early', 'Call with your natural tiles first. Each joker you hold back can finish another group later.'],
  'am-missed-joker': ['Missed joker trades', 'On your turn, check every exposure for a joker you can trade a matching tile for. It is a free joker.'],
  'am-bad-trade': ['Costly joker trades', 'Do not trade away a tile your hand needs as a pair or single. Jokers cannot stand in for those.'],
  'am-passed-needed': ['Passed tiles you needed', 'In the Charleston, find your nearest hands first, then pass tiles none of them use.'],
  'am-passed-useful': ['Passed the wrong tiles', 'Pass the tiles the fewest nearby hands want. Keep pairs and tiles that fit two or more hands.'],
  'am-broke-pair': ['Broke a pair', 'Jokers cannot make a pair. In the Charleston, keep pairs your nearest hands need.'],
  'am-second': ['The second Charleston', 'Vote for more passing when you are five or more tiles from any hand. Stop when your hand is already taking shape.'],
});

const SLIPS = ['inaccuracy', 'mistake', 'blunder'];

/** The few numbers kept with each hand, from a full review. */
export function summarize(review) {
  const tags = {};
  for (const d of review.decisions) {
    if (!SLIPS.includes(d.grade)) continue;
    for (const t of d.tags) if (TAGS[t]) tags[t] = (tags[t] ?? 0) + 1;
  }
  const sum = { accuracy: review.accuracy, n: review.decisions.length, counts: review.counts, result: review.result, away: review.tilesFromWin, summary: review.summary, tags };
  if (review.variant === 'american') sum.variant = 'american';
  return sum;
}

/** Whether a kept hand was an American game (its log says so). */
export const isAmerican = (entry) => entry?.log?.variant === 'american' || entry?.sum?.variant === 'american';

export const slipCount = (sum) => SLIPS.reduce((n, g) => n + (sum.counts?.[g] ?? 0), 0);

function read(storage) {
  try {
    const list = JSON.parse(storage.getItem(HANDS_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((h) => h && h.id && h.log && h.sum) : [];
  } catch { return []; }
}

/** Saved hands, newest first. */
export function loadHands(storage = globalThis.localStorage) {
  return read(storage).sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

export const MAX_SAVED = 100;

// Saved replays are kept until the player removes them; the rest make room for newer hands.
function trim(list) {
  const sorted = list.slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
  let room = MAX_HANDS;
  return sorted.filter((h) => h.saved || room-- > 0);
}

function write(list, storage) {
  const kept = trim(list);
  const saved = kept.filter((h) => h.saved), rest = kept.filter((h) => !h.saved);
  for (let keep = rest.length; ; keep = Math.floor(keep / 2)) {
    try { storage.setItem(HANDS_KEY, JSON.stringify([...saved, ...rest.slice(0, keep)])); return true; } catch { /* full: keep fewer */ }
    if (keep === 0) return false;
  }
}

/** Adds or replaces one hand and drops the oldest unsaved ones past MAX_HANDS. Returns false when storage refuses. */
export function saveHand(entry, storage = globalThis.localStorage) {
  const old = read(storage);
  const was = old.find((h) => h.id === entry.id);
  return write([was?.saved && !('saved' in entry) ? { ...entry, saved: true } : entry, ...old.filter((h) => h.id !== entry.id)], storage);
}

/**
 * Marks a hand as a saved replay (or takes the mark off). `entry` is added when this device does
 * not hold it yet. Returns 'ok', 'full' (MAX_SAVED reached) or 'failed'.
 */
export function setSaved(entry, saved, storage = globalThis.localStorage) {
  const old = read(storage);
  if (saved && !old.find((h) => h.id === entry.id)?.saved && old.filter((h) => h.saved).length >= MAX_SAVED) return 'full';
  const next = { ...(old.find((h) => h.id === entry.id) ?? entry), saved: !!saved };
  if (!saved) delete next.saved;
  return write([next, ...old.filter((h) => h.id !== entry.id)], storage) ? 'ok' : 'failed';
}

/** Hands from another device (database rows) folded into the local list, newest first. */
export function mergeHands(local, remote) {
  const byId = new Map(remote.map((h) => [h.id, h]));
  for (const h of local) byId.set(h.id, byId.get(h.id)?.saved && !h.saved ? { ...h, saved: true } : h);
  return [...byId.values()].sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

export function newHandId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const hex = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

/** The picture across hands: accuracy, results, and the habits that cost most often. */
export function overview(hands) {
  const n = hands.length;
  if (!n) return { hands: 0, accuracy: null, wins: 0, dealIns: 0, decisions: 0, slips: 0, habits: [], trend: null };
  const tags = {};
  let acc = 0, wins = 0, dealIns = 0, decisions = 0, slips = 0;
  for (const h of hands) {
    acc += h.sum.accuracy;
    decisions += h.sum.n ?? 0;
    slips += slipCount(h.sum);
    if (h.sum.result?.won) wins++;
    if (h.sum.result?.dealtIn) dealIns++;
    for (const [t, c] of Object.entries(h.sum.tags ?? {})) if (TAGS[t]) tags[t] = (tags[t] ?? 0) + c;
  }
  const habits = Object.entries(tags).sort((a, b) => b[1] - a[1])
    .map(([tag, count]) => ({ tag, count, label: TAGS[tag][0], advice: TAGS[tag][1] }));
  // Newest five against the five before them, once there are ten hands.
  let trend = null;
  if (n >= 10) {
    const mean = (list) => list.reduce((s, h) => s + h.sum.accuracy, 0) / list.length;
    trend = Math.round(mean(hands.slice(0, 5)) - mean(hands.slice(5, 10)));
  }
  return { hands: n, accuracy: Math.round(acc / n), wins, dealIns, decisions, slips, habits, trend };
}

/** "Today, 4:12 PM", "Yesterday", "12 Dec". */
export function whenText(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 86400000);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (days <= 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

/** At most this many tiles from winning counts as close enough to say so. */
export const CLOSE_TILES = 3;

/**
 * The hook shown when a hand ends: how close the player came, then what the review holds.
 * @returns {{ title: string, line: string }}
 */
export function hookText(sum) {
  const slips = slipCount(sum), r = sum.result ?? {}, n = sum.away;
  const moves = `${slips} move${slips === 1 ? '' : 's'}`;
  if (r.won) {
    return { title: sum.variant === 'american' ? 'You made Mahjong. Could it have come sooner?' : `You won with ${r.faan} faan. Could it have been bigger?`,
      line: slips ? `Would you like to learn more? Your coach found ${moves} you could have played better.` : 'Would you like to learn more? See why each of your moves was right.' };
  }
  // "Only X tiles from winning" is a hook when X is small. Further away, lead with what the coach found.
  const close = n >= 1 && n <= CLOSE_TILES;
  const title = close ? `You were only ${n} tile${n === 1 ? '' : 's'} from winning.`
    : slips ? `Your coach spotted ${moves} that cost you this hand.` : 'This hand got away from you.';
  const line = slips ? (close ? `Would you like to learn more? Here's what you could have done better: ${moves} to look at.` : 'Would you like to learn more? See what you could have done better.')
    : 'Would you like to learn more? You played it well: see why it still got away.';
  return { title, line };
}

/** One line for a hand in a list: "Won, 4 faan", "Dealt in to May", "Leon won", "Drawn hand". */
export function resultText(entry) {
  const r = entry.sum.result ?? {};
  const name = (p) => entry.names?.[p] ?? 'An opponent';
  if (isAmerican(entry)) {
    if (r.won) return `Mahjong, ${r.hand ?? 'card hand'}${r.jokerless ? ', no jokers' : ''}`;
    if (r.type === 'draw') return 'Wall game';
    if (r.dealtIn) return `Threw ${name(r.winner)}'s Mahjong tile`;
    return `${name(r.winner)} made Mahjong`;
  }
  if (r.won) return `Won, ${r.faan} faan`;
  if (r.type === 'draw') return 'Drawn hand';
  if (r.dealtIn) return `Dealt in to ${name(r.winner)}`;
  return `${name(r.winner)} won`;
}
