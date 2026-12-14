// Words and decisions for the Friends and Mailbox pages, kept apart from the pages so they can
// be tested without a browser.

export const FRIEND_MESSAGES = Object.freeze({
  player_not_found: 'No player has that username. Check the spelling.',
  own_username: 'That is your own username.',
  you_blocked_them: 'You have blocked this player. Unblock them first.',
  too_many_requests: 'You have 20 requests waiting for an answer. Cancel one, or wait for a reply.',
  friends_full: 'A friends list holds 200 players. Remove someone to add another.',
  not_accepting: 'This player is not taking friend requests.',
  request_closed: 'That request is no longer open.',
  not_friends: 'You can only invite friends to a table.',
  too_many_invites: 'You have sent a lot of invites. Try again in an hour.',
  guest_not_allowed: 'Friends need an account. Sign up free in a few seconds.',
  signed_out: 'You have been signed out. Log in again.',
});
export const friendMessage = (error) => FRIEND_MESSAGES[error?.code]
  ?? (/fetch|network/i.test(error?.message ?? '') ? 'You seem to be offline. Try again.' : 'That did not work. Try again.');

/** What to tell the player after asking someone to be friends. */
export function requestOutcome(result, name) {
  if (result === 'accepted') return `You and ${name} are now friends. They had already asked you.`;
  if (result === 'already_friends') return `You and ${name} are already friends.`;
  return `Request sent to ${name}. You will get a note in your mailbox when they answer.`;
}

/** Cleans what was typed or pasted into the Add friend box: a username, an @name or a friend link. */
export function usernameFrom(text) {
  let t = String(text ?? '').trim();
  const link = /\/u\/([^/?#\s]+)/.exec(t) ?? /[?&](?:add|u)=([^&#\s]+)/.exec(t);
  if (link) { try { t = decodeURIComponent(link[1]); } catch { t = link[1]; } }
  return t.replace(/^@/, '').trim();
}

export const friendLink = (name, origin = 'https://cloudmahjong.com') => `${origin}/u/${encodeURIComponent(name)}`;

/** "just now", "5 min ago", "3 h ago", "2 days ago", then a date. */
export function ago(when, now = new Date(), locale) {
  const ms = now.getTime() - new Date(when).getTime();
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return d === 1 ? 'yesterday' : `${d} days ago`;
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(new Date(when));
}

// Only links to pages on this site are ever followed from mail.
const safePath = (url) => (typeof url === 'string' && /^\/[A-Za-z0-9/_?=&.#-]*$/.test(url) && !url.startsWith('//') ? url : '/tournaments/');

/**
 * How one letter is shown. `actions` are buttons: { kind: 'accept' | 'decline' } act on a friend
 * request, { href } is a link.
 * @param {{kind: string, data: object, from: {displayName: string}|null, readAt: string|null,
 *          doneAt: string|null, expiresAt: string|null}} m
 */
export function mailView(m, now = new Date()) {
  const who = m.from?.displayName ?? 'A player';
  const expired = Boolean(m.expiresAt) && new Date(m.expiresAt).getTime() <= now.getTime();
  const base = { unread: !m.readAt, tag: 'Friends', actions: [], note: null, body: null };
  switch (m.kind) {
    case 'friend_request':
      if (m.doneAt) return { ...base, title: `${who} asked to be friends`, note: 'Answered.' };
      return { ...base, title: `${who} wants to be friends`,
        actions: [{ kind: 'accept', text: 'Accept', primary: true }, { kind: 'decline', text: 'Decline' }] };
    case 'friend_accepted':
      return { ...base, title: `${who} accepted your friend request`, actions: [{ href: '/friends/', text: 'See friends' }] };
    case 'table_invite': {
      const room = /^[A-Z0-9]{4,12}$/.test(m.data?.room ?? '') ? m.data.room : null;
      if (expired || !room) return { ...base, tag: 'Invite', title: `${who} invited you to a table`, note: 'This table has closed.' };
      return { ...base, tag: 'Invite', title: `${who} invited you to a table`,
        actions: [{ href: `/play/?room=${room}`, text: 'Join table', primary: true }] };
    }
    case 'event':
      return { ...base, tag: 'Event', title: String(m.data?.title ?? 'A special event'), body: m.data?.body ? String(m.data.body) : null,
        note: expired ? 'This event has ended.' : null,
        actions: expired ? [] : [{ href: safePath(m.data?.url), text: 'See the event', primary: true }] };
    case 'result':
      return { ...base, tag: 'Result', title: String(m.data?.title ?? 'Your result is in'), body: m.data?.body ? String(m.data.body) : null,
        actions: [{ href: safePath(m.data?.url ?? '/tournaments/'), text: 'View result' }] };
    default:
      return { ...base, tag: 'Note', title: 'A note from the house' };
  }
}
