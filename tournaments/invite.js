// "Bring your table": the share panel shown right after a player joins a Nightly 7.
//
// It reads "You're in for Monday 7 PM PT. Bring your table." and offers WhatsApp, Messages (SMS),
// Messenger (Facebook on a computer), Copy link and, where the browser has one, the phone's own
// share sheet. The message carries a link with the player's username:
//   https://cloudmahjong.com/tournaments/?ref=<username>
// analytics.js remembers that ref on the friend's browser (through sign-up too) and the database
// credits the inviter (see supabase/migrations/*_invites.sql). Events: invite_shown,
// invite_shared {channel}; the friend's side sends invite_link_visit and the server writes
// invite_signup.
//
// No prize or money wording here: these messages go out on Meta's apps.

const ZONE = 'America/Los_Angeles';
const SITE = 'https://cloudmahjong.com';
const USERNAME_RE = /^[A-Za-z0-9-]{1,16}$/;

const laDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const laWeekday = (d) => new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'long' }).format(d);
const laTime = (d) => new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', minute: '2-digit' })
  .format(d).replace(':00', '').replace(/\s/g, ' ');

/** "tonight", "tomorrow" or the weekday ("Monday"), by the Pacific calendar. */
export function dayWord(start, now = new Date()) {
  const day = laDay(start);
  if (day === laDay(now)) return 'tonight';
  if (day === laDay(new Date(now.getTime() + 24 * 3600e3))) return 'tomorrow';
  return laWeekday(start);
}

export function inviteLink(username, game = 'hong-kong') {
  const q = [USERNAME_RE.test(username ?? '') ? `ref=${encodeURIComponent(username)}` : '', game === 'american' ? 'game=american' : ''].filter(Boolean).join('&');
  return `${SITE}/tournaments/${q ? `?${q}` : ''}`;
}

/**
 * The message friends get: about Cloud Mahjong in general, never a dated event, so it stays true
 * whenever it is opened. e.g. "Join my table at Cloud Mahjong! Hong Kong and American Mahjong
 * online, free to play. Need 3 more, you in? https://cloudmahjong.com/tournaments/?ref=..."
 * (start and now are kept in the signature for callers; the text no longer uses them.)
 */
export function inviteMessage(start, username, now = new Date(), game = 'hong-kong') {
  const what = game === 'american' ? 'American Mahjong' : 'Hong Kong and American Mahjong';
  return `Join my table at Cloud Mahjong! ${what} online, free to play. Need 3 more, you in? ${inviteLink(username, game)}`;
}

/** The panel's heading: "You're in for Monday 7 PM PT." */
export function inviteHeading(start, now = new Date()) {
  const w = dayWord(start, now);
  return w === 'tonight' || w === 'tomorrow' ? `You're in for ${w} at ${laTime(start)} PT.` : `You're in for ${w} ${laTime(start)} PT.`;
}

const touch = () => matchMedia?.('(pointer: coarse)').matches;

/** Where each button goes. Messenger opens the app on a phone; on a computer it is Facebook's share page. */
export function shareTargets(message, link, phone = touch()) {
  const m = encodeURIComponent(message);
  const l = encodeURIComponent(link);
  return [
    { channel: 'whatsapp', label: 'WhatsApp', href: `https://wa.me/?text=${m}` },
    { channel: 'sms', label: 'Messages', href: `sms:?&body=${m}` },
    phone ? { channel: 'messenger', label: 'Messenger', href: `fb-messenger://share/?link=${l}` }
      : { channel: 'facebook', label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${l}` },
  ];
}

const ICONS = {
  whatsapp: '<path d="M12 3.2a8.7 8.7 0 0 0-7.5 13.2L3.3 20.8l4.5-1.2A8.7 8.7 0 1 0 12 3.2z"/><path d="M9 8.3c.3-.5.6-.5.9-.5h.4c.2 0 .4 0 .5.4l.7 1.6c.1.2 0 .4-.1.6l-.5.6c-.1.1-.2.3 0 .5a6 6 0 0 0 2.9 2.5c.2.1.4 0 .5-.1l.6-.8c.2-.2.4-.2.6-.1l1.6.8c.2.1.4.2.4.4 0 .4-.1 1.1-.6 1.5-.5.5-1.3.8-2.1.7-1-.1-2.6-.7-4-2.1-1.6-1.6-2.2-3-2.3-4 0-.8.3-1.5.5-1.8z"/>',
  sms: '<path d="M4 5.5A2 2 0 0 1 6 3.5h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10l-4.5 4v-4H6a2 2 0 0 1-2-2z"/>',
  messenger: '<path d="M12 3C7 3 3.2 6.6 3.2 11.3c0 2.6 1.2 4.9 3.1 6.4v3.3l3-1.7c.9.3 1.8.4 2.7.4 5 0 8.8-3.6 8.8-8.4S17 3 12 3z"/><path d="m7.5 13.8 3-3.2 2 2 3.9-2.2-3 3.2-2-2z"/>',
  facebook: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M15.5 8.5h-1.8c-1 0-1.7.8-1.7 1.8v10.2M9.5 13h5.5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
  share: '<path d="M12 15V3.5M7.5 8 12 3.5 16.5 8"/><path d="M5 12.5v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
};
const svg = (name) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let dialog = null;
function build() {
  dialog = document.createElement('dialog');
  dialog.id = 'invite-dialog';
  dialog.className = 'site-dialog tour-invite';
  dialog.setAttribute('aria-labelledby', 'invite-title');
  dialog.innerHTML = `<button class="dialog-close" type="button" aria-label="Close" data-close>×</button>
<p class="eyebrow" id="invite-eyebrow"></p>
<h2 id="invite-title"><span id="invite-when"></span> <span class="tour-invite-ask">Bring your table.</span></h2>
<p class="tour-invite-lede">Mahjong takes four. Send this to three friends and play the same night.</p>
<p class="tour-invite-msg" id="invite-msg"></p>
<div class="tour-invite-grid" id="invite-buttons"></div>
<p class="tour-invite-link"><span id="invite-link"></span></p>
<p class="tour-invite-done" id="invite-done" role="status" aria-live="polite"></p>`;
  document.body.append(dialog);
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
}

function done(text) {
  const n = dialog.querySelector('#invite-done');
  n.textContent = text;
  clearTimeout(done.t);
  done.t = setTimeout(() => { n.textContent = ''; }, 4000);
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* refused: fall back */ }
  try {
    const t = Object.assign(document.createElement('textarea'), { value: text });
    t.setAttribute('readonly', '');
    t.style.cssText = 'position:fixed;opacity:0';
    dialog.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  } catch { return false; }
}

/**
 * Opens the panel for an event the player has just joined.
 * @param {{ start: Date, username: string|null, name?: string, eventKind?: string, from?: string }} opts
 */
export function showInvite({ start, username, name = 'Nightly 7', eventKind = 'nightly', from = 'join', game = 'hong-kong' }) {
  if (!dialog) build();
  const message = inviteMessage(start, username, new Date(), game);
  const link = inviteLink(username, game);
  const track = (name, props = {}) => globalThis.cmTrack?.(name, { event_kind: eventKind, from, has_ref: !!username, ...props });
  dialog.querySelector('#invite-eyebrow').textContent = name.toUpperCase();
  dialog.querySelector('#invite-when').textContent = inviteHeading(start);
  dialog.querySelector('#invite-msg').textContent = message;
  dialog.querySelector('#invite-link').textContent = link.replace(/^https:\/\//, '');
  const box = dialog.querySelector('#invite-buttons');
  const items = [];
  if (typeof navigator.share === 'function' && touch()) items.push(`<button type="button" class="tour-invite-btn is-main" data-channel="native" data-track="invite_share_native">${svg('share')}<span>Share…</span></button>`);
  for (const t of shareTargets(message, link)) {
    items.push(`<a class="tour-invite-btn" data-channel="${t.channel}" data-track="invite_${t.channel}" href="${esc(t.href)}"${t.href.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}>${svg(t.channel)}<span>${t.label}</span></a>`);
  }
  items.push(`<button type="button" class="tour-invite-btn" data-channel="copy" data-track="invite_copy">${svg('copy')}<span>Copy link</span></button>`);
  box.innerHTML = items.join('');
  box.onclick = async (e) => {
    const b = e.target.closest('[data-channel]');
    if (!b) return;
    const channel = b.dataset.channel;
    if (channel === 'native') {
      e.preventDefault();
      try {
        await navigator.share({ text: message });
        track('invite_shared', { channel: 'native' });
      } catch (err) { if (err?.name !== 'AbortError') done('Sharing did not open. Try another button.'); }
      return;
    }
    if (channel === 'copy') {
      e.preventDefault();
      const ok = await copy(link);
      done(ok ? 'Link copied. Paste it into any chat.' : `Copy this link: ${link}`);
      if (ok) track('invite_shared', { channel: 'copy' });
      return;
    }
    track('invite_shared', { channel });
  };
  if (!dialog.open) dialog.showModal();
  track('invite_shown');
}
