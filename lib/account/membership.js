// The Cloud Mahjong membership (AI coach + tournaments; first week free) for the signed-in player.
// Status comes from the database (my_membership); checkout, the billing portal and a fresh read
// from Stripe go through the `billing` Edge Function.

import { AccountError, unwrap } from './errors.js';

// What the offer screen shows. Keep in step with the prices in Stripe (lookup keys
// cm_member_monthly and cm_member_yearly; the function charges whatever Stripe holds).
export const PLANS = Object.freeze({
  yearly: { label: 'Yearly', cents: 7999, per: 'year' },
  monthly: { label: 'Monthly', cents: 999, per: 'month' },
});
export const TRIAL_DAYS = 7;

export const price = (cents) => `$${(cents / 100).toFixed(2)}`;
/** Yearly against twelve months, rounded down to a whole percent. */
export const yearlySaving = () => Math.floor(100 - (PLANS.yearly.cents / (PLANS.monthly.cents * 12)) * 100);

const empty = { status: 'none', plan: null, isMember: false, trialAvailable: true, trialEnd: null,
  periodEnd: null, cancelAtPeriodEnd: false, hasBilling: false, required: false };

function fromRow(r) {
  if (!r) return { ...empty };
  return { status: r.status, plan: r.plan, isMember: !!r.is_member, trialAvailable: !!r.trial_available,
    trialEnd: r.trial_end, periodEnd: r.current_period_end, cancelAtPeriodEnd: !!r.cancel_at_period_end,
    hasBilling: !!r.has_billing, required: !!r.membership_required };
}

/**
 * @param {import('@supabase/supabase-js').SupabaseClient} supabase
 * @param {{ url: string, key: string, fetch?: typeof fetch }} api the project URL and publishable key
 */
export function createMembership(supabase, api) {
  const doFetch = api.fetch ?? ((...a) => fetch(...a));

  async function call(body) {
    const session = unwrap(await supabase.auth.getSession())?.session;
    if (!session || session.user?.is_anonymous) throw new AccountError('signed_out', 'Sign in first');
    let res;
    try {
      res = await doFetch(`${api.url.replace(/\/$/, '')}/functions/v1/billing`, {
        method: 'POST',
        headers: { authorization: `Bearer ${session.access_token}`, apikey: api.key, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (cause) {
      throw new AccountError('network', 'Could not reach billing. Check your connection and try again.', cause);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new AccountError(data.error ?? 'billing', data.message ?? 'Billing is not reachable right now. Try again in a moment.');
    return data;
  }

  return {
    /** Status, plan, dates and whether the free week is still available. */
    async get() {
      const rows = unwrap(await supabase.rpc('my_membership'));
      return fromRow(Array.isArray(rows) ? rows[0] : rows);
    },
    /** Starts Stripe Checkout. Resolves to { url, trial }; the caller goes to url. */
    checkout({ plan, returnTo, cancelTo }) {
      return call({ action: 'checkout', plan, returnTo, cancelTo });
    },
    /** Stripe's billing page (change card, switch plan, cancel). Resolves to { url }. */
    portal({ returnTo } = {}) {
      return call({ action: 'portal', returnTo });
    },
    /** Reads the subscription from Stripe now (on the way back from Checkout), then the status. */
    async sync() {
      await call({ action: 'sync' });
      return this.get();
    },
  };
}
