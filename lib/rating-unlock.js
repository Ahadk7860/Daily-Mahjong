// A new player's rating is provisional ("992?") until it settles (rd under 110, about 7 rated matches;
// see packages/server/src/rating.ts). Two things for the player themselves, never for anyone else:
//  - gamesToUnlock(): how many more rated games before it settles, for "Play 3 more games to unlock".
//  - checkRatingUnlock(): once it has settled in a game type, a one-time celebration: the white rating
//    tile, big, with the number on it. Shown once per player and game type on this browser.
// House players never get here: they have no account.

// From a new player's rd (350) against settled opponents it takes 7 rated matches (the database works the
// real count out from rd: profile_rating().to_unlock). Used when the database does not say.
export const GAMES_TO_UNLOCK = 7;
const SEEN = (user, variant) => `cm:rating-unlocked:${user}:${variant}`;
// Someone who settled long before this celebration existed is not shown it now.
const FRESH_MATCHES = 25;

export function gamesToUnlock(r) {
  if (!r) return GAMES_TO_UNLOCK;
  if (Number.isFinite(r.to_unlock) && r.to_unlock > 0) return r.to_unlock;
  return Math.max(1, GAMES_TO_UNLOCK - (Number(r.matches) || 0));
}

// "Play 3 more games to unlock" (or "Play 7 games to unlock" before the first one).
export function unlockText(n, started = true) {
  return `Play ${n}${started ? ' more' : ''} game${n === 1 ? '' : 's'} to unlock`;
}

const seen = (user, variant) => { try { return !!localStorage.getItem(SEEN(user, variant)); } catch { return true; } };
const markSeen = (user, variant) => { try { localStorage.setItem(SEEN(user, variant), String(Date.now())); } catch { /* no storage */ } };

// Settled ratings this player has not been shown the celebration for yet. Marks them as shown.
export function newlyUnlocked(user, rows) {
  if (!user || !Array.isArray(rows)) return [];
  const out = rows.filter((r) => r && r.provisional === false && r.matches > 0 && r.matches <= FRESH_MATCHES && !seen(user, r.variant));
  for (const r of rows) if (r && r.provisional === false) markSeen(user, r.variant);
  return out;
}

let checking = null;
// After a rated game: asks the database for this player's ratings and celebrates any that have just
// settled. getAccount() resolves to the signed-in account (lib/account). Quiet on any failure.
export function checkRatingUnlock(getAccount, { delays = [2500, 9000] } = {}) {
  if (checking) return checking;
  checking = (async () => {
    try {
      const account = await getAccount();
      const user = account?.auth?.state?.()?.user;
      if (!user?.id || account.auth.state().isGuest || !account.stats?.getProfileRating) return;
      // The game server saves ratings a moment after the game ends: look again once if nothing yet.
      for (const ms of delays) {
        await new Promise((r) => setTimeout(r, ms));
        const rows = await account.stats.getProfileRating(user.id).catch(() => null);
        const fresh = newlyUnlocked(user.id, rows);
        if (fresh.length) { for (const r of fresh) await celebrate(r); return; }
        if (Array.isArray(rows) && !rows.some((r) => r.provisional)) return;
      }
    } catch (error) { console.warn('[rating]', error); }
    finally { checking = null; }
  })();
  return checking;
}

// ---- The celebration ------------------------------------------------------------------------

const NAME = { hk: 'Hong Kong', american: 'American' };
const CSS = `
.ru{position:fixed;inset:0;margin:auto;padding:0;border:0;background:transparent;color:#f3eedc;max-width:min(440px,calc(100vw - 24px));width:100%;overflow:visible;--ru-font:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-family:var(--ru-font)}
.ru::backdrop{background:radial-gradient(ellipse at 50% 40%,#0b2b20cc,#06110ef2 70%);backdrop-filter:blur(3px)}
.ru-card{position:relative;overflow:hidden;border-radius:22px;padding:30px 24px 22px;text-align:center;background:linear-gradient(165deg,#14291e,#091713 60%,#06110e);border:1px solid #2dab7866;box-shadow:0 0 0 1px #06110e,0 0 40px #39ff3522,0 24px 60px #000a}
.ru-rays{position:absolute;left:50%;top:150px;width:620px;height:620px;margin:-310px 0 0 -310px;border-radius:50%;pointer-events:none;opacity:.55;
  background:repeating-conic-gradient(from 0deg,#2dab7833 0 7deg,transparent 7deg 18deg);-webkit-mask:radial-gradient(circle,#000 18%,transparent 62%);mask:radial-gradient(circle,#000 18%,transparent 62%);animation:ru-spin 26s linear infinite}
.ru-glow{position:absolute;left:50%;top:150px;width:260px;height:260px;margin:-130px 0 0 -130px;border-radius:50%;background:radial-gradient(circle,#39ff3530,transparent 65%);pointer-events:none}
.ru-kicker{position:relative;margin:0 0 6px;font:800 12px/1 var(--ru-font);letter-spacing:.22em;text-transform:uppercase;color:#4be653;text-shadow:0 0 10px #39ff3566}
.ru-stage{position:relative;height:200px;display:grid;place-items:center;margin:4px 0 8px}
.ru-pill{display:inline-flex;align-items:center;gap:18px;padding:12px 30px 12px 12px;border-radius:999px;background:#0e1b15;border:2px solid #2dab78aa;box-shadow:0 0 0 6px #06110e,0 0 28px #39ff3544,inset 0 0 18px #39ff3514;animation:ru-pop .7s cubic-bezier(.2,1.6,.4,1) both .15s}
.ru-tile{position:relative;display:grid;place-items:center;width:96px;height:126px;border-radius:14px;background:linear-gradient(#fdf9ec,#efe5c7 70%,#e3d6b2);box-shadow:0 7px 0 #2c7a46,0 9px 0 #1d5a33,0 16px 26px #0009;color:#c0392b;font:700 64px/1 "Noto Serif TC","Songti TC","PMingLiU",serif;transform:rotate(-6deg);animation:ru-tile 1s cubic-bezier(.2,1.5,.4,1) both}
.ru-tile.joker{color:#1d5fb8;font:900 15px/1 var(--ru-font);letter-spacing:.06em;align-content:end;padding-bottom:22px;background:radial-gradient(circle at 50% 38%,#4be653 0 14px,#2dab78 15px 18px,transparent 19px),linear-gradient(#fdf9ec,#efe5c7 70%,#e3d6b2)}
.ru-tile::after{content:"";position:absolute;inset:0;border-radius:inherit;background:linear-gradient(115deg,transparent 35%,#ffffffd0 48%,transparent 60%);background-size:260% 100%;background-position:120% 0;animation:ru-shine 1.4s ease-out .9s both;pointer-events:none}
.ru-num{font:800 56px/1 var(--ru-font);letter-spacing:-.01em;font-variant-numeric:tabular-nums;color:#f3eedc;text-shadow:0 0 18px #4be65355}
.ru-spark{position:absolute;width:12px;height:16px;border-radius:3px;background:linear-gradient(#fdf9ec,#e3d6b2);box-shadow:0 2px 0 #2c7a46;opacity:0;animation:ru-fly 1.6s ease-out both}
.ru-star{position:absolute;width:10px;height:10px;background:#4be653;clip-path:polygon(50% 0,62% 38%,100% 50%,62% 62%,50% 100%,38% 62%,0 50%,38% 38%);filter:drop-shadow(0 0 4px #39ff35);opacity:0;animation:ru-twinkle 2.4s ease-in-out infinite}
.ru h2{position:relative;margin:4px 0 8px;font:800 26px/1.2 var(--ru-font);letter-spacing:-.01em}
.ru h2 b{color:#4be653;text-shadow:0 0 14px #39ff3555}
.ru p.ru-sub{position:relative;margin:0 auto 20px;max-width:32ch;color:#c5d1c6;font-size:15px;line-height:1.45}
.ru-actions{position:relative;display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
.ru-actions a,.ru-actions button{appearance:none;border-radius:999px;padding:12px 20px;font:700 15px/1 var(--ru-font);cursor:pointer;text-decoration:none;white-space:nowrap}
.ru-go{background:#4be653;color:#14291e;border:0;box-shadow:0 0 18px #39ff3544}
.ru-go:hover{background:#70f276}
.ru-close{background:transparent;color:#a7dab8;border:1px solid #2dab78}
.ru-actions :focus-visible{outline:3px solid #f3eedc;outline-offset:2px}
@keyframes ru-spin{to{transform:rotate(360deg)}}
@keyframes ru-pop{from{transform:scale(.6);opacity:0}}
@keyframes ru-tile{from{transform:translateY(-60px) rotate(-30deg) scale(.7);opacity:0}}
@keyframes ru-shine{to{background-position:-60% 0}}
@keyframes ru-fly{0%{opacity:0;transform:translate(0,0) rotate(0)}15%{opacity:1}100%{opacity:0;transform:translate(var(--dx),var(--dy)) rotate(var(--r))}}
@keyframes ru-twinkle{0%,100%{opacity:0;transform:scale(.4)}50%{opacity:1;transform:scale(1)}}
@media (max-width:420px){.ru-card{padding:26px 16px 18px}.ru-tile{width:78px;height:102px;font-size:52px}.ru-num{font-size:44px}.ru h2{font-size:22px}.ru-pill{gap:14px;padding:10px 22px 10px 10px}}
@media (prefers-reduced-motion:reduce){.ru *,.ru-rays{animation:none!important}.ru-spark{display:none}.ru-star{opacity:.8}}
`;

function addStyles() {
  if (document.getElementById('ru-css')) return;
  const s = document.createElement('style');
  s.id = 'ru-css';
  s.textContent = CSS;
  document.head.append(s);
}

function h(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'style') n.style.cssText = v; else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat().filter((k) => k != null));
  return n;
}

// Shows the celebration for one settled rating ({ variant, rating, matches }). Resolves when it is closed.
export function celebrate(r) {
  addStyles();
  const variant = r.variant === 'american' ? 'american' : 'hk';
  const rating = Number(r.rating).toLocaleString('en-US');
  const tile = variant === 'american' ? h('span', { class: 'ru-tile joker', 'aria-hidden': 'true' }, 'JOKER') : h('span', { class: 'ru-tile', 'aria-hidden': 'true' }, '東');
  // Small ivory tiles burst out from the pill, and a few green sparks twinkle around it.
  const sparks = Array.from({ length: 14 }, (_, i) => {
    const a = (i / 14) * Math.PI * 2 + Math.random() * 0.4, d = 110 + Math.random() * 90;
    return h('span', { class: 'ru-spark', 'aria-hidden': 'true',
      style: `left:calc(50% - 6px);top:calc(50% - 8px);--dx:${Math.round(Math.cos(a) * d)}px;--dy:${Math.round(Math.sin(a) * d * 0.75)}px;--r:${Math.round(Math.random() * 540 - 270)}deg;animation-delay:${0.35 + Math.random() * 0.25}s` });
  });
  const stars = [[8, 18], [88, 14], [16, 78], [84, 74], [50, 2], [70, 92]].map(([x, y], i) =>
    h('span', { class: 'ru-star', 'aria-hidden': 'true', style: `left:${x}%;top:${y}%;animation-delay:${(i * 0.37).toFixed(2)}s` }));
  const profile = h('a', { class: 'ru-go', href: '/profile/' }, 'See my profile');
  const close = h('button', { class: 'ru-close', type: 'button' }, 'Keep playing');
  const dlg = h('dialog', { class: 'ru', 'aria-labelledby': 'ru-title', 'aria-describedby': 'ru-sub' },
    h('div', { class: 'ru-card' },
      h('div', { class: 'ru-rays', 'aria-hidden': 'true' }), h('div', { class: 'ru-glow', 'aria-hidden': 'true' }),
      h('p', { class: 'ru-kicker' }, `${NAME[variant]} rating unlocked`),
      h('div', { class: 'ru-stage' }, stars, sparks, h('span', { class: 'ru-pill' }, tile, h('span', { class: 'ru-num' }, rating))),
      h('h2', { id: 'ru-title' }, 'Congrats, your rating is ', h('b', {}, rating)),
      h('p', { class: 'ru-sub', id: 'ru-sub' }, `Your ${NAME[variant]} rating has settled. It goes up and down with every rated game from here, and now shows on your profile without the "?".`),
      h('div', { class: 'ru-actions' }, profile, close)));
  document.body.append(dlg);
  globalThis.cmTrack?.('rating_unlocked', { variant, rating: Number(r.rating) });
  return new Promise((resolve) => {
    const done = () => { dlg.remove(); resolve(); };
    close.addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', done, { once: true });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
    close.focus();
  });
}
