// billing: the Cloud Mahjong membership on Stripe (first week free, then monthly or yearly).
//
//   POST /functions/v1/billing            a signed-in player (Authorization: Bearer <their token>)
//        { action: 'checkout', plan: 'monthly' | 'yearly', returnTo, cancelTo }  -> { url } of Stripe Checkout
//        { action: 'portal', returnTo }                                           -> { url } of the billing portal
//        { action: 'sync' }                                                       -> { membership } fresh from Stripe
//   POST /functions/v1/billing/webhook     Stripe's webhook
//
// One file with no imports, so it can be deployed from the Supabase dashboard's editor as well as
// with `supabase functions deploy billing --no-verify-jwt` (the player's token is checked here,
// because Stripe's webhook calls carry none).
//
// Secrets: STRIPE_SECRET_KEY (sk_live_... once live), or STRIPE_SECRET_KEY_Sandbox (sk_test_...) when
// only the sandbox key is set; the live name wins when both are. SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY are provided by Supabase. No webhook signing secret is needed: a
// webhook call only names an event, and the event and the subscription are read back from Stripe
// with the secret key, so a forged call can change nothing.
//
// Prices are found by lookup key (the same keys in the sandbox and live), so no price ids live here.
// Stripe is used for this subscription only, never for paid entry with cash prizes.

export const TRIAL_DAYS = 7;
export const PRICE_KEYS: Record<string, string> = { monthly: 'cm_member_monthly', yearly: 'cm_member_yearly' };
const STRIPE = 'https://api.stripe.com/v1';
const SITE = 'https://cloudmahjong.com';
const ORIGINS = new Set([SITE, 'https://www.cloudmahjong.com', 'https://mahjong8.vercel.app', 'http://localhost:8000', 'http://127.0.0.1:8000']);
const ROW_STATES = new Set(['trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused']);

type Json = Record<string, any>;
type Env = (name: string) => string | undefined;
type Fetch = typeof fetch;

// Stripe takes form data with nested keys: { a: { b: 1 }, c: [{ d: 2 }] } -> a[b]=1&c[0][d]=2.
export function form(obj: Json, prefix = '', out = new URLSearchParams()): URLSearchParams {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

// Only a path on our own site: never another host, so a link cannot send players elsewhere.
export function safePath(p: unknown, fallback: string): string {
  return typeof p === 'string' && /^\/(?![/\\])[^\s]*$/.test(p) && p.length <= 300 ? p : fallback;
}

export function withQuery(path: string, extra: string): string {
  return path + (path.includes('?') ? '&' : '?') + extra;
}

const ts = (s: unknown) => (typeof s === 'number' && s > 0 ? new Date(s * 1000).toISOString() : null);

export function planOf(sub: Json): 'monthly' | 'yearly' | null {
  const price = sub?.items?.data?.[0]?.price;
  if (price?.lookup_key === PRICE_KEYS.yearly || price?.recurring?.interval === 'year') return 'yearly';
  if (price?.lookup_key === PRICE_KEYS.monthly || price?.recurring?.interval === 'month') return 'monthly';
  return null;
}

// The memberships row for a Stripe subscription. trial_used is only ever turned on.
export function rowFromSubscription(sub: Json): Json {
  const item = sub?.items?.data?.[0];
  const row: Json = {
    stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id,
    stripe_subscription_id: sub.id,
    status: ROW_STATES.has(sub.status) ? sub.status : 'none',
    plan: planOf(sub),
    trial_end: ts(sub.trial_end),
    current_period_end: ts(sub.current_period_end ?? item?.current_period_end),
    cancel_at_period_end: !!sub.cancel_at_period_end || !!sub.cancel_at,
  };
  if (sub.trial_start || sub.trial_end) row.trial_used = true;
  return row;
}

// Of a customer's subscriptions, the one that matters: a live one first, then the newest.
export function pickSubscription(subs: Json[]): Json | null {
  const rank = (s: Json) => (['trialing', 'active'].includes(s.status) ? 2 : s.status === 'past_due' ? 1 : 0);
  return [...subs].sort((a, b) => rank(b) - rank(a) || (b.created ?? 0) - (a.created ?? 0))[0] ?? null;
}

export function createBilling(env: Env, fetchImpl: Fetch = fetch) {
  const secret = env('STRIPE_SECRET_KEY') || env('STRIPE_SECRET_KEY_Sandbox') || '';
  const dbUrl = (env('SUPABASE_URL') ?? '').replace(/\/$/, '');
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  async function stripe(method: string, path: string, body?: Json): Promise<Json> {
    const res = await fetchImpl(`${STRIPE}${path}`, {
      method,
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/x-www-form-urlencoded', 'stripe-version': '2024-06-20' },
      body: body ? form(body).toString() : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data?.error?.message ?? `Stripe ${res.status}`), { status: res.status });
    return data;
  }

  async function db(method: string, path: string, body?: unknown, prefer?: string): Promise<any> {
    const res = await fetchImpl(`${dbUrl}/rest/v1/${path}`, {
      method,
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json', ...(prefer ? { prefer } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`database ${res.status}: ${await res.text()}`);
    return res.status === 204 ? null : res.json();
  }

  const membershipOf = async (userId: string): Promise<Json | null> =>
    (await db('GET', `memberships?user_id=eq.${encodeURIComponent(userId)}&select=*`))?.[0] ?? null;

  async function save(row: Json): Promise<Json> {
    const out = await db('POST', 'memberships?on_conflict=user_id', row, 'resolution=merge-duplicates,return=representation');
    return out?.[0] ?? row;
  }

  // Writes what Stripe says about a subscription onto the player it belongs to.
  async function saveSubscription(sub: Json): Promise<Json | null> {
    const row = rowFromSubscription(sub);
    let userId = sub.metadata?.user_id as string | undefined;
    if (row.stripe_customer_id) {
      const found = (await db('GET', `memberships?stripe_customer_id=eq.${encodeURIComponent(row.stripe_customer_id)}&select=user_id`))?.[0];
      if (found) userId = found.user_id;
    }
    if (!userId) return null;
    return save({ user_id: userId, ...row });
  }

  const freshSubscription = (id: string) => stripe('GET', `/subscriptions/${encodeURIComponent(id)}?expand[]=items.data.price`);

  async function priceFor(plan: string): Promise<string> {
    const key = PRICE_KEYS[plan];
    if (!key) throw Object.assign(new Error('Unknown plan'), { status: 400 });
    const list = await stripe('GET', `/prices?active=true&lookup_keys[]=${encodeURIComponent(key)}`);
    const id = list?.data?.[0]?.id;
    if (!id) throw new Error(`No active price with lookup key ${key}`);
    return id;
  }

  async function userFrom(req: Request): Promise<Json | null> {
    const token = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1];
    if (!token) return null;
    const res = await fetchImpl(`${dbUrl}/auth/v1/user`, { headers: { apikey: serviceKey, authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    const user = await res.json();
    return user?.id && !user.is_anonymous ? user : null;
  }

  async function checkout(user: Json, body: Json, origin: string): Promise<Json> {
    const plan = body.plan === 'monthly' ? 'monthly' : 'yearly';
    const returnTo = safePath(body.returnTo, '/welcome/');
    const cancelTo = safePath(body.cancelTo, returnTo);
    let m = await membershipOf(user.id);
    if (m && ['trialing', 'active'].includes(m.status)) return { url: origin + returnTo, already: true };
    let customer = m?.stripe_customer_id as string | undefined;
    if (!customer) {
      customer = (await stripe('POST', '/customers', { email: user.email, metadata: { user_id: user.id } })).id as string;
      m = await save({ user_id: user.id, stripe_customer_id: customer });
    }
    const trial = !m?.trial_used;
    const session = await stripe('POST', '/checkout/sessions', {
      mode: 'subscription',
      customer,
      client_reference_id: user.id,
      line_items: [{ price: await priceFor(plan), quantity: 1 }],
      subscription_data: { metadata: { user_id: user.id }, ...(trial ? { trial_period_days: TRIAL_DAYS } : {}) },
      allow_promotion_codes: true,
      success_url: origin + withQuery(returnTo, 'checkout=done'),
      cancel_url: origin + withQuery(cancelTo, 'checkout=cancelled'),
    });
    return { url: session.url, trial };
  }

  async function portal(user: Json, body: Json, origin: string): Promise<Json> {
    const m = await membershipOf(user.id);
    if (!m?.stripe_customer_id) throw Object.assign(new Error('No billing yet'), { status: 404 });
    const s = await stripe('POST', '/billing_portal/sessions', { customer: m.stripe_customer_id, return_url: origin + safePath(body.returnTo, '/account/') });
    return { url: s.url };
  }

  // Reads the player's subscription straight from Stripe (used on the way back from Checkout, so
  // the page does not wait for the webhook).
  async function sync(user: Json): Promise<Json> {
    const m = await membershipOf(user.id);
    if (!m?.stripe_customer_id) return { membership: m };
    const list = await stripe('GET', `/subscriptions?customer=${encodeURIComponent(m.stripe_customer_id)}&status=all&limit=10&expand[]=data.items.data.price`);
    const sub = pickSubscription(list?.data ?? []);
    return { membership: sub ? await save({ user_id: user.id, ...rowFromSubscription(sub) }) : m };
  }

  async function webhook(req: Request): Promise<Json> {
    const claimed = await req.json().catch(() => null);
    if (typeof claimed?.id !== 'string' || !/^evt_[A-Za-z0-9]+$/.test(claimed.id)) throw Object.assign(new Error('Not an event'), { status: 400 });
    // Read the event back from Stripe: only a real event of this account gets this far.
    const event = await stripe('GET', `/events/${claimed.id}`).catch((e) => { throw Object.assign(e, { status: 400 }); });
    const obj = event?.data?.object ?? {};
    let subId: string | null = null;
    if (String(event.type).startsWith('customer.subscription.')) subId = obj.id;
    else if (event.type === 'checkout.session.completed' || String(event.type).startsWith('invoice.')) subId = typeof obj.subscription === 'string' ? obj.subscription : obj.subscription?.id ?? null;
    if (!subId) return { ok: true, ignored: event.type };
    const saved = await saveSubscription(await freshSubscription(subId));
    return { ok: true, saved: !!saved };
  }

  return async function handle(req: Request): Promise<Response> {
    const origin = req.headers.get('origin') ?? '';
    const cors: Record<string, string> = ORIGINS.has(origin)
      ? { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
          'access-control-allow-methods': 'POST, OPTIONS', 'access-control-max-age': '600', vary: 'origin' }
      : {};
    const reply = (status: number, body: Json) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return reply(405, { error: 'method' });
    if (!secret || !dbUrl || !serviceKey) return reply(503, { error: 'not_configured', message: 'Membership is not set up yet.' });
    try {
      if (new URL(req.url).pathname.endsWith('/webhook')) return reply(200, await webhook(req));
      const user = await userFrom(req);
      if (!user) return reply(401, { error: 'signed_out', message: 'Please sign in again.' });
      const body = await req.json().catch(() => ({}));
      const site = ORIGINS.has(origin) ? origin : SITE;
      if (body.action === 'checkout') return reply(200, await checkout(user, body, site));
      if (body.action === 'portal') return reply(200, await portal(user, body, site));
      if (body.action === 'sync') return reply(200, await sync(user));
      return reply(400, { error: 'action', message: 'Unknown action' });
    } catch (err) {
      const status = (err as any)?.status;
      console.error('[billing]', String((err as Error)?.message ?? err));
      return reply(status >= 400 && status < 500 ? status : 502, { error: 'billing', message: status === 404 ? (err as Error).message : 'Billing is not reachable right now. Try again in a moment.' });
    }
  };
}

const deno = (globalThis as any).Deno;
if (deno?.serve) deno.serve(createBilling((name: string) => deno.env.get(name)));
