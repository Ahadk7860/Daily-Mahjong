// The admin console's database calls, checked against the SQL they call: every
// staff function is called by its real name with its real argument names, and
// the console never writes a table directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createData } from '../../admin/data.js';

const dir = new URL('../../supabase/migrations/', import.meta.url);
const sql = readdirSync(dir).sort().map(f => readFileSync(new URL(f, dir), 'utf8')).join('\n');

// name -> argument names, for every function in the public schema.
const functions = new Map();
for (const m of sql.matchAll(/create function public\.(\w+)\s*\(([^)]*)\)/g)) {
  functions.set(m[1], [...m[2].matchAll(/(p_\w+)\s+[\w.]+/g)].map(a => a[1]));
}

function fakeSupabase() {
  const calls = { rpc: [], writes: [] };
  const query = table => {
    const q = { then: (ok, bad) => Promise.resolve({ data: [], error: null }).then(ok, bad) };
    for (const m of ['select', 'eq', 'in', 'lt', 'order', 'limit', 'ilike', 'contains']) q[m] = () => q;
    for (const m of ['insert', 'update', 'upsert', 'delete']) q[m] = () => { calls.writes.push(table + '.' + m); return q; };
    return q;
  };
  return { calls, from: query, rpc: (name, args) => { calls.rpc.push({ name, args }); return Promise.resolve({ data: {}, error: null }); },
    auth: { getSession: async () => ({ data: { session: null } }), mfa: {} } };
}

test('every change goes through a staff function that exists, with its own argument names', async () => {
  const supabase = fakeSupabase();
  const data = createData(supabase, {});
  const id = '00000000-0000-4000-8000-000000000001';
  await data.createEvent({ name: 'Nightly' });
  await data.setEventStatus(id, 'registration');
  await data.confirmPayment(id, 'venmo', 'venmo:1');
  await data.setEntryStatus(id, 'refunded', 'asked');
  await data.setEntryResult(id, 1, 12, 6480, 'settlement');
  await data.recordImport(id, 'statement.csv', [], 2, 1);
  await data.addLedger({ type: 'refund', amountCents: -1000, userId: id, tournamentId: id, entryId: id, note: 'asked', status: 'pending', key: 'refund:' + id });
  await data.setLedgerStatus(7, 'sent', 'venmo:2', null);
  await data.reviewFlag(id, 'dismissed', 'ordinary play');
  await data.setRole(id, 'organizer');
  assert.equal(supabase.calls.rpc.length, 10);
  for (const { name, args } of supabase.calls.rpc) {
    assert.ok(functions.has(name), `${name} is defined in the migrations`);
    assert.match(name, /^(staff|admin)_/, `${name} is a staff function, so it checks the role and two-factor and writes the audit log`);
    for (const key of Object.keys(args)) assert.ok(functions.get(name).includes(key), `${name} takes ${key}`);
  }
  assert.deepEqual(supabase.calls.writes, [], 'the console never writes a table directly');
});

test('every staff function checks the role (and with it two-factor) before doing anything', () => {
  for (const name of functions.keys()) {
    if (!/^(staff|admin)_/.test(name)) continue;
    const body = sql.slice(sql.indexOf(`create function public.${name}`));
    const end = body.indexOf('end $$');
    assert.match(body.slice(0, end), /app\.require_staff\(/, `${name} calls app.require_staff`);
  }
  assert.match(sql, /create function app\.require_staff[\s\S]*?staff_mfa_ok\(\)[\s\S]*?two-factor sign-in required/);
});

test('reading is left to row-level security: staff tables are only visible to staff', () => {
  for (const table of ['flags', 'payment_imports']) assert.match(sql, new RegExp(`create policy ${table}_select on public\\.${table}[\\s\\S]{0,120}app\\.is_staff\\(\\)`));
  assert.match(sql, /create policy audit_log_select on public\.audit_log[\s\S]{0,120}app\.is_admin\(\)/);
  assert.match(sql, /create function app\.is_staff\(\)[\s\S]{0,200}staff_mfa_ok\(\)/);
});

test('a refused change is reported in plain words', async () => {
  const supabase = fakeSupabase();
  supabase.rpc = async () => ({ data: null, error: { code: '42501', message: 'two-factor sign-in required' } });
  await assert.rejects(createData(supabase, {}).setEventStatus('x', 'registration'), /two-factor session/);
  supabase.rpc = async () => ({ data: null, error: { code: '42501', message: 'not allowed' } });
  await assert.rejects(createData(supabase, {}).setRole('x', 'admin'), /does not have the role/);
});
