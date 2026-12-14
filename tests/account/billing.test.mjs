// The billing Edge Function against a stand-in Stripe and database: checkout with a free week
// (once), the webhook reading events back from Stripe, sync, and the safety checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBilling, form, safePath, rowFromSubscription, pickSubscription } from '../../supabase/functions/billing/index.ts';

const SITE = 'https://cloudmahjong.com';
const USER = { id: '00000000-0000-0000-0000-0000000000e1', email: 'p@example.test', is_anonymous: false };

function world({ events = {}, subs = {} } = {}) {
  const rows = new Map();          // user_id -> membership row
  const calls = [];
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  async function fakeFetch(url, init = {}) {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    const body = init.body;
    calls.push({ method, url: u.pathname + u.search, body });
    if (u.host === 'db.test') {
      if (u.pathname === '/auth/v1/user') return init.headers.authorization === 'Bearer good' ? json(200, USER) : json(401, {});
      const q = u.searchParams;
      if (method === 'GET') {
        const [col, val] = [...q.entries()].find(([k]) => k !== 'select').map((x, i) => (i ? x.slice(3) : x));
        return json(200, [...rows.values()].filter((r) => r[col] === val));
      }
      const row = JSON.parse(body);
      const merged = { status: 'none', trial_used: false, ...rows.get(row.user_id), ...row };
      rows.set(row.user_id, merged);
      return json(201, [merged]);
    }
    assert.equal(init.headers.authorization, 'Bearer sk_test_x');
    if (u.pathname === '/v1/customers') return json(200, { id: 'cus_NEW1' });
    if (u.pathname === '/v1/prices') return json(200, { data: [{ id: u.searchParams.get('lookup_keys[]') === 'cm_member_monthly' ? 'price_M' : 'price_Y' }] });
    if (u.pathname === '/v1/checkout/sessions') return json(200, { url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
    if (u.pathname === '/v1/billing_portal/sessions') return json(200, { url: 'https://billing.stripe.com/p/session/1' });
    if (u.pathname.startsWith('/v1/events/')) { const e = events[u.pathname.slice(11)]; return e ? json(200, e) : json(404, { error: { message: 'No such event' } }); }
    if (u.pathname.startsWith('/v1/subscriptions/')) return json(200, subs[u.pathname.slice(18)]);
    if (u.pathname === '/v1/subscriptions') return json(200, { data: Object.values(subs) });
    return json(404, {});
  }
  const env = { STRIPE_SECRET_KEY: 'sk_test_x', SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'service' };
  const handle = createBilling((k) => env[k], fakeFetch);
  const post = (path, body, auth = 'Bearer good') => handle(new Request(`https://fn.test/billing${path}`, {
    method: 'POST', headers: { origin: SITE, authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  return { rows, calls, post, handle };
}

const trialSub = { id: 'sub_A1', customer: 'cus_NEW1', status: 'trialing', created: 2, trial_start: 1765000000, trial_end: 1765604800,
  cancel_at_period_end: false, metadata: { user_id: USER.id },
  items: { data: [{ current_period_end: 1765604800, price: { lookup_key: 'cm_member_yearly', recurring: { interval: 'year' } } }] } };

test('form encodes nested Stripe parameters', () => {
  assert.equal(decodeURIComponent(form({ a: { b: 1 }, c: [{ d: 'x' }], skip: undefined }).toString()), 'a[b]=1&c[0][d]=x');
});

test('only our own paths are accepted as return addresses', () => {
  assert.equal(safePath('/tournaments/?join', '/x/'), '/tournaments/?join');
  for (const bad of ['//evil.test', 'https://evil.test', '/\\evil', 'x', 42]) assert.equal(safePath(bad, '/x/'), '/x/');
});

test('checkout makes a customer once and gives a free week only the first time', async () => {
  const w = world();
  const res = await w.post('', { action: 'checkout', plan: 'monthly', returnTo: '/welcome/?next=%2Ftournaments%2F', cancelTo: '/welcome/?step=offer' });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), SITE);
  const out = await res.json();
  assert.match(out.url, /^https:\/\/checkout\.stripe\.com\//);
  assert.equal(out.trial, true);
  const session = new URLSearchParams(w.calls.find((c) => c.url === '/v1/checkout/sessions').body);
  assert.equal(session.get('mode'), 'subscription');
  assert.equal(session.get('customer'), 'cus_NEW1');
  assert.equal(session.get('line_items[0][price]'), 'price_M');
  assert.equal(session.get('subscription_data[trial_period_days]'), '7');
  assert.equal(session.get('subscription_data[metadata][user_id]'), USER.id);
  assert.equal(session.get('success_url'), `${SITE}/welcome/?next=%2Ftournaments%2F&checkout=done`);
  assert.equal(session.get('cancel_url'), `${SITE}/welcome/?step=offer&checkout=cancelled`);
  assert.equal(w.rows.get(USER.id).stripe_customer_id, 'cus_NEW1');

  // After a trial was used (and ended), checkout again: same customer, no free week.
  w.rows.get(USER.id).trial_used = true;
  w.calls.length = 0;
  const again = await (await w.post('', { action: 'checkout', plan: 'yearly' })).json();
  assert.equal(again.trial, false);
  assert.ok(!w.calls.some((c) => c.url === '/v1/customers'));
  const s2 = new URLSearchParams(w.calls.find((c) => c.url === '/v1/checkout/sessions').body);
  assert.equal(s2.get('subscription_data[trial_period_days]'), null);
  assert.equal(s2.get('line_items[0][price]'), 'price_Y');
});

test('a member going to checkout is sent straight back', async () => {
  const w = world();
  w.rows.set(USER.id, { user_id: USER.id, stripe_customer_id: 'cus_NEW1', status: 'active' });
  const out = await (await w.post('', { action: 'checkout', returnTo: '/lobby/' })).json();
  assert.deepEqual(out, { url: `${SITE}/lobby/`, already: true });
});

test('signed-out callers are refused', async () => {
  const w = world();
  assert.equal((await w.post('', { action: 'checkout' }, 'Bearer bad')).status, 401);
  assert.equal((await w.post('', { action: 'checkout' }, '')).status, 401);
});

test('the webhook reads the event and subscription back from Stripe', async () => {
  const w = world({ events: { evt_1: { id: 'evt_1', type: 'customer.subscription.created', data: { object: { id: 'sub_A1' } } } }, subs: { sub_A1: trialSub } });
  w.rows.set(USER.id, { user_id: USER.id, stripe_customer_id: 'cus_NEW1', status: 'none' });
  // A forged body claiming an active subscription changes nothing but the lookup by id.
  const res = await w.post('/webhook', { id: 'evt_1', data: { object: { id: 'sub_A1', status: 'active' } } }, '');
  assert.equal(res.status, 200);
  const row = w.rows.get(USER.id);
  assert.equal(row.status, 'trialing');
  assert.equal(row.plan, 'yearly');
  assert.equal(row.trial_used, true);
  assert.equal(row.trial_end, new Date(1765604800e3).toISOString());
  assert.equal(row.current_period_end, new Date(1765604800e3).toISOString());
  // An event Stripe does not know is refused.
  assert.equal((await w.post('/webhook', { id: 'evt_nope' }, '')).status, 400);
  assert.equal((await w.post('/webhook', { id: 'not-an-event' }, '')).status, 400);
});

test('sync picks the live subscription', async () => {
  const w = world({ subs: { sub_old: { ...trialSub, id: 'sub_old', status: 'canceled', created: 9 }, sub_A1: trialSub } });
  w.rows.set(USER.id, { user_id: USER.id, stripe_customer_id: 'cus_NEW1', status: 'none' });
  const out = await (await w.post('', { action: 'sync' })).json();
  assert.equal(out.membership.status, 'trialing');
  assert.equal(out.membership.stripe_subscription_id, 'sub_A1');
});

test('rowFromSubscription and pickSubscription', () => {
  const row = rowFromSubscription({ id: 'sub_X', customer: { id: 'cus_X' }, status: 'active', cancel_at_period_end: true,
    current_period_end: 1765604800, items: { data: [{ price: { recurring: { interval: 'month' } } }] } });
  assert.deepEqual(row, { stripe_customer_id: 'cus_X', stripe_subscription_id: 'sub_X', status: 'active', plan: 'monthly',
    trial_end: null, current_period_end: new Date(1765604800e3).toISOString(), cancel_at_period_end: true });
  assert.equal(pickSubscription([{ id: 'a', status: 'canceled', created: 5 }, { id: 'b', status: 'past_due', created: 1 }]).id, 'b');
  assert.equal(pickSubscription([]), null);
});

test('reads the sandbox key name when the live one is not set', async () => {
  const seen = [];
  const handle = createBilling((n) => ({ STRIPE_SECRET_KEY_Sandbox: 'sk_test_sb', SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'service' })[n],
    async (url, init) => { seen.push(init?.headers?.authorization); return new Response(JSON.stringify({ id: 'evt_1', type: 'ping', data: { object: {} } }), { status: 200 }); });
  const res = await handle(new Request('https://f.test/billing/webhook', { method: 'POST', body: JSON.stringify({ id: 'evt_1' }) }));
  assert.equal(res.status, 200);
  assert.equal(seen[0], 'Bearer sk_test_sb');
});
