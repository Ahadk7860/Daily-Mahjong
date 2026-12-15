// Who shows the gold member check, and what the database tells other players.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { showsBadge } from '../../lib/member-badge.js';

const now = Date.parse('2026-12-15T12:00:00Z');
const day = 86400e3;

test('trialing and active members show the badge; cancelled, expired and unpaid do not', () => {
  assert.equal(showsBadge({ status: 'trialing' }, now), true);
  assert.equal(showsBadge({ status: 'active' }, now), true);
  for (const status of ['none', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused']) {
    assert.equal(showsBadge({ status, periodEnd: new Date(now + 10 * day).toISOString() }, now), false, status);
  }
  assert.equal(showsBadge(null, now), false);
});

test('a past-due card keeps the badge for the same three days the membership does', () => {
  assert.equal(showsBadge({ status: 'past_due', periodEnd: new Date(now - 2 * day).toISOString() }, now), true);
  assert.equal(showsBadge({ status: 'past_due', periodEnd: new Date(now - 4 * day).toISOString() }, now), false);
  assert.equal(showsBadge({ status: 'past_due', periodEnd: null }, now), false);
});

test('member_names shares a yes or no only, and never for guests or house players', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261215200000_member_badges.sql', import.meta.url), 'utf8');
  assert.match(sql, /returns setof text/);
  assert.match(sql, /not p\.is_guest/);
  assert.match(sql, /app\.reserved_names/);
  assert.match(sql, /grant execute on function public\.member_names\(text\[\]\) to anon, authenticated/);
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ''), /stripe_|plan|trial_end|cancel_at/);
});
