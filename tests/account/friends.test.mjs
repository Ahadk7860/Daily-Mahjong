// Words and decisions behind the Friends and Mailbox pages, and the client that calls the
// database functions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { usernameFrom, friendLink, requestOutcome, friendMessage, ago, mailView } from '../../friends/model.js';
import { createFriends } from '../../lib/account/friends.js';

test('usernameFrom reads a name, an @name and a friend link', () => {
  assert.equal(usernameFrom('  Mei-Wong '), 'Mei-Wong');
  assert.equal(usernameFrom('@Mei-Wong'), 'Mei-Wong');
  assert.equal(usernameFrom('https://cloudmahjong.com/u/Mei-Wong'), 'Mei-Wong');
  assert.equal(usernameFrom('https://cloudmahjong.com/friends/?add=Mei-Wong&x=1'), 'Mei-Wong');
  assert.equal(usernameFrom(null), '');
});

test('friendLink round-trips through usernameFrom', () => {
  assert.equal(friendLink('Mei-Wong'), 'https://cloudmahjong.com/u/Mei-Wong');
  assert.equal(usernameFrom(friendLink('East-7', 'http://localhost:8765')), 'East-7');
});

test('requestOutcome and friendMessage say what happened', () => {
  assert.match(requestOutcome('sent', 'Kit'), /Request sent to Kit/);
  assert.match(requestOutcome('accepted', 'Kit'), /now friends/);
  assert.match(requestOutcome('already_friends', 'Kit'), /already friends/);
  assert.match(friendMessage({ code: 'player_not_found' }), /No player has that username/);
  assert.match(friendMessage({ message: 'Failed to fetch' }), /offline/);
  assert.match(friendMessage({}), /did not work/);
});

test('ago counts minutes, hours and days', () => {
  const now = new Date('2026-12-06T12:00:00Z');
  assert.equal(ago('2026-12-06T11:59:40Z', now), 'just now');
  assert.equal(ago('2026-12-06T11:55:00Z', now), '5 min ago');
  assert.equal(ago('2026-12-06T09:00:00Z', now), '3 h ago');
  assert.equal(ago('2026-12-05T11:00:00Z', now), 'yesterday');
  assert.equal(ago('2026-12-03T11:00:00Z', now), '3 days ago');
  assert.match(ago('2026-11-01T11:00:00Z', now, 'en-US'), /Nov 1/);
});

test('mailView: a friend request offers Accept and Decline until it is answered', () => {
  const m = { kind: 'friend_request', data: { request_id: 4 }, from: { displayName: 'Kit' }, readAt: null, doneAt: null, expiresAt: null };
  const open = mailView(m);
  assert.equal(open.unread, true);
  assert.deepEqual(open.actions.map((a) => a.kind), ['accept', 'decline']);
  const done = mailView({ ...m, doneAt: '2026-12-06T00:00:00Z', readAt: '2026-12-06T00:00:00Z' });
  assert.equal(done.actions.length, 0);
  assert.equal(done.unread, false);
});

test('mailView: a table invite links to the table, and closes when it expires or has a bad code', () => {
  const now = new Date('2026-12-06T12:00:00Z');
  const m = { kind: 'table_invite', data: { room: 'ABCD12' }, from: { displayName: 'Kit' }, readAt: null, doneAt: null, expiresAt: '2026-12-06T13:00:00Z' };
  assert.equal(mailView(m, now).actions[0].href, '/play/?room=ABCD12');
  assert.equal(mailView({ ...m, expiresAt: '2026-12-06T11:00:00Z' }, now).actions.length, 0);
  assert.equal(mailView({ ...m, data: { room: 'x" onclick=' } }, now).actions.length, 0);
});

test('mailView: event links never leave the site', () => {
  const base = { kind: 'event', from: null, readAt: null, doneAt: null, expiresAt: null };
  assert.equal(mailView({ ...base, data: { title: 'Lunar New Year', url: '/tournaments/?x=1' } }).actions[0].href, '/tournaments/?x=1');
  for (const url of ['https://evil.example/', '//evil.example', 'javascript:alert(1)', undefined]) {
    assert.equal(mailView({ ...base, data: { title: 'T', url } }).actions[0].href, '/tournaments/');
  }
  assert.equal(mailView({ kind: 'mystery', data: {}, from: null, readAt: 'x' }).title, 'A note from the house');
});

test('createFriends calls the database functions and turns their errors into codes', async () => {
  const calls = [];
  const supabase = {
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'send_friend_request' && args.p_username === 'Nobody') return { data: null, error: { message: 'no player has that username' } };
      if (name === 'my_friends') return { data: [{ user_id: 'u2', display_name: 'Kit', avatar: 'bamboo-1', since: '2026-12-01' }], error: null };
      if (name === 'mail_unread_count') return { data: 3, error: null };
      return { data: 'sent', error: null };
    },
  };
  const friends = createFriends(supabase);
  assert.equal(await friends.request('  Kit '), 'sent');
  assert.deepEqual(calls[0], ['send_friend_request', { p_username: 'Kit' }]);
  await assert.rejects(friends.request('Nobody'), (e) => e.code === 'player_not_found');
  assert.deepEqual(await friends.list(), [{ id: 'u2', displayName: 'Kit', avatar: 'bamboo-1', since: '2026-12-01' }]);
  assert.equal(await friends.unreadCount(), 3);
  await friends.inviteToTable('u2', 'abcd12');
  assert.deepEqual(calls.at(-1), ['invite_friend_to_table', { p_user: 'u2', p_room: 'ABCD12' }]);
});

// ---- The public profile page ----
import { wantedName, profileLink, sinceText, relation, statTiles } from '../../profile/model.js';

test('profile: the link names a possible username or nothing', () => {
  assert.equal(wantedName('?u=Mei-Wong'), 'Mei-Wong');
  assert.equal(wantedName('?u=%40Mei-Wong'), 'Mei-Wong');
  assert.equal(wantedName('?u=K'), 'K', 'one-character names have profiles');
  assert.equal(wantedName('?u=gwen.green'), 'gwen.green', 'house players keep their dots');
  assert.equal(profileLink('K'), 'https://cloudmahjong.com/u/K');
  for (const bad of ['', '?u=', '?u=-', '?u=bad_name', '?u=a--b', '?u=-abc', '?u=%25', '?u=abc*', '?u=' + 'a'.repeat(17)]) {
    assert.equal(wantedName(bad), '', bad);
  }
  assert.equal(profileLink('Mei-Wong'), 'https://cloudmahjong.com/u/Mei-Wong');
  assert.equal(usernameFrom('https://cloudmahjong.com/profile/?u=Mei-Wong'), 'Mei-Wong');
  assert.equal(sinceText('2026-12-05T00:00:00Z', 'en-US'), 'Playing since December 2026');
  assert.equal(sinceText('nonsense'), '');
});

test('profile: how the viewer stands to the player', () => {
  const target = { id: 'u2' };
  assert.equal(relation({ viewerId: null, target }).kind, 'visitor');
  assert.equal(relation({ viewerId: 'u2', target }).kind, 'self');
  assert.equal(relation({ viewerId: 'u1', target }).kind, 'none');
  assert.deepEqual(relation({ viewerId: 'u1', target, friends: [{ id: 'u2', since: 'x' }] }), { kind: 'friends', since: 'x' });
  assert.deepEqual(relation({ viewerId: 'u1', target, requests: [{ id: 'u2', incoming: true, requestId: 7 }] }), { kind: 'incoming', requestId: 7 });
  assert.equal(relation({ viewerId: 'u1', target, requests: [{ id: 'u2', incoming: false, requestId: 8 }] }).kind, 'outgoing');
  assert.equal(relation({ viewerId: 'u1', target, blocked: [{ id: 'u2' }], friends: [{ id: 'u2' }] }).kind, 'blocked');
});

test('profile: own figures', () => {
  const tiles = statTiles({ hands: 40, wins: 10, winRate: 0.25, bestStreak: 3, biggestFaan: 8 });
  assert.deepEqual(tiles.map((t) => t.value), ['40', '10', '25%', '3', '8 faan']);
  assert.deepEqual(statTiles(null).map((t) => t.value), ['0', '0', '0%', '0', '0 faan']);
});
