// Friends, blocks and the mailbox. Every write is a database function that checks the caller;
// the tables themselves are read-only to players.

import { unwrap } from './errors.js';
import { HOUSE_NAMES, HOUSE_PICTURES } from '../tournaments/house-names.js';

const HINTS = {
  'no player has that username': 'player_not_found',
  'your own username': 'own_username',
  'you have blocked this player': 'you_blocked_them',
  'too many requests waiting': 'too_many_requests',
  'friends list is full': 'friends_full',
  'not taking friend requests': 'not_accepting',
  'no longer open': 'request_closed',
  'only invite friends': 'not_friends',
  'too many invites': 'too_many_invites',
  'not a table code': 'bad_room',
  'guest accounts cannot': 'guest_not_allowed',
};
const houseDisplay = (lower) => HOUSE_NAMES.find((n) => n.toLowerCase() === lower) ?? lower;
const person = (r) => ({ id: r.user_id, displayName: r.display_name, avatar: r.avatar });

/** @param {import('@supabase/supabase-js').SupabaseClient} supabase */
export function createFriends(supabase) {
  const rpc = async (name, args) => unwrap(await supabase.rpc(name, args), HINTS);
  return {
    /** 'ok' | 'taken' | 'invalid' | 'not_allowed' */
    async usernameAvailable(name) { return rpc('username_available', { p_name: name }); },

    async list() {
      return ((await rpc('my_friends')) ?? []).map((r) => ({ ...person(r), since: r.since }));
    },
    /** Open requests: `incoming` ones wait for this player, the others were sent by them. */
    async requests() {
      const real = ((await rpc('my_friend_requests')) ?? []).map((r) => ({ ...person(r), requestId: r.id, incoming: r.incoming, createdAt: r.created_at }));
      // Requests to house players wait for ever; they are listed like any request you sent.
      const house = ((await rpc('my_house_friend_requests').catch(() => [])) ?? []).map((r) => {
        const name = houseDisplay(r.name);
        return { id: `house:${name}`, displayName: name, avatar: HOUSE_PICTURES.get(name) ?? null, requestId: `house:${name}`,
          incoming: false, createdAt: r.created_at, house: true };
      });
      return [...real, ...house].sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
    },
    async blocked() { return ((await rpc('my_blocks')) ?? []).map(person); },

    /** Returns 'sent' | 'accepted' | 'already_friends'. */
    async request(username) {
      const name = String(username ?? '').trim();
      // A house player's name: kept as a request that waits.
      if (HOUSE_NAMES.some((n) => n.toLowerCase() === name.toLowerCase())) return rpc('send_house_friend_request', { p_name: name });
      return rpc('send_friend_request', { p_username: name });
    },
    async answer(requestId, accept) { return rpc('answer_friend_request', { p_request_id: requestId, p_accept: Boolean(accept) }); },
    async requestHouse(name) { return rpc('send_house_friend_request', { p_name: String(name ?? '').trim() }); },
    async cancel(requestId) {
      if (String(requestId).startsWith('house:')) return rpc('cancel_house_friend_request', { p_name: String(requestId).slice(6) });
      return rpc('cancel_friend_request', { p_request_id: requestId });
    },
    async remove(userId) { return rpc('remove_friend', { p_user: userId }); },
    async block(userId) { return rpc('block_player', { p_user: userId }); },
    async unblock(userId) { return rpc('unblock_player', { p_user: userId }); },
    async inviteToTable(userId, room) { return rpc('invite_friend_to_table', { p_user: userId, p_room: String(room ?? '').toUpperCase() }); },

    /** Who may send this player requests: 'everyone' | 'nobody'. */
    async setWhoCanAsk(choice) {
      const session = unwrap(await supabase.auth.getSession())?.session;
      unwrap(await supabase.from('profiles_private').update({ friend_requests: choice })
        .eq('user_id', session?.user?.id).select('friend_requests').single());
      return choice;
    },

    async mail(limit = 50) {
      return ((await rpc('my_mail', { p_limit: limit })) ?? []).map((m) => ({
        id: m.id, kind: m.kind, data: m.data ?? {}, createdAt: m.created_at, readAt: m.read_at, doneAt: m.done_at,
        expiresAt: m.expires_at, from: m.from_user ? { id: m.from_user, displayName: m.from_name, avatar: m.from_avatar } : null,
      }));
    },
    async unreadCount() { return (await rpc('mail_unread_count')) ?? 0; },
    /** Marks the given letters read, or all of them when no ids are passed. */
    async markRead(ids = null) { return rpc('mark_mail_read', { p_ids: ids }); },
  };
}
