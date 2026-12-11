// Pulls Meta ad spend and delivery into public.ads_daily for the team dashboard.
//
// Runs as a Supabase Edge Function, called hourly by pg_cron (see supabase/functions/README.md).
// It asks the Meta Marketing API for the last few days per ad per day (recent days still change as
// Meta finalises numbers) and upserts them. Secrets, set with `supabase secrets set`:
//   META_ACCESS_TOKEN   a system-user token with ads_read on the ad account
//   META_AD_ACCOUNT_ID  the ad account number, without "act_"
//   META_API_VERSION    optional, default v23.0
//   SYNC_SECRET         optional: when set, callers must send it as the x-sync-secret header
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): void };

const env = (name: string) => Deno.env.get(name) ?? '';
const DAYS_BACK = 7;

type Insight = {
  date_start: string; ad_id: string; ad_name?: string; adset_id?: string; adset_name?: string;
  campaign_id?: string; campaign_name?: string; spend?: string; impressions?: string; clicks?: string;
};

function hkDay(offset: number): string {
  const d = new Date(Date.now() + 8 * 3600_000 + offset * 86400_000);
  return d.toISOString().slice(0, 10);
}

async function fetchInsights(): Promise<Insight[]> {
  const version = env('META_API_VERSION') || 'v23.0';
  const params = new URLSearchParams({
    level: 'ad',
    time_increment: '1',
    time_range: JSON.stringify({ since: hkDay(-DAYS_BACK), until: hkDay(0) }),
    fields: 'ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,spend,impressions,clicks',
    limit: '500',
    access_token: env('META_ACCESS_TOKEN'),
  });
  let next: string | null = `https://graph.facebook.com/${version}/act_${env('META_AD_ACCOUNT_ID')}/insights?${params}`;
  const rows: Insight[] = [];
  while (next) {
    const r = await fetch(next);
    const body = await r.json();
    if (!r.ok) throw new Error(`Meta API ${r.status}: ${body?.error?.message ?? 'unknown error'}`);
    rows.push(...(body.data ?? []));
    next = body.paging?.next ?? null;
  }
  return rows;
}

Deno.serve(async (req) => {
  const secret = env('SYNC_SECRET');
  if (secret && req.headers.get('x-sync-secret') !== secret) return new Response('forbidden', { status: 403 });
  if (!env('META_ACCESS_TOKEN') || !env('META_AD_ACCOUNT_ID')) {
    return new Response(JSON.stringify({ error: 'META_ACCESS_TOKEN and META_AD_ACCOUNT_ID are not set' }), { status: 500 });
  }
  try {
    const insights = await fetchInsights();
    const now = new Date().toISOString();
    const rows = insights.map((i) => ({
      day: i.date_start, ad_id: i.ad_id, ad_name: i.ad_name ?? null, adset_id: i.adset_id ?? null,
      adset_name: i.adset_name ?? null, campaign_id: i.campaign_id ?? null, campaign_name: i.campaign_name ?? null,
      spend_cents: Math.round(Number(i.spend ?? 0) * 100), impressions: Number(i.impressions ?? 0),
      clicks: Number(i.clicks ?? 0), updated_at: now,
    }));
    if (rows.length) {
      const r = await fetch(`${env('SUPABASE_URL')}/rest/v1/ads_daily?on_conflict=day,ad_id`, {
        method: 'POST',
        headers: {
          apikey: env('SUPABASE_SERVICE_ROLE_KEY'), Authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`,
          'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(rows),
      });
      if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
    }
    return new Response(JSON.stringify({ ok: true, rows: rows.length }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    return new Response(JSON.stringify({ error: String((e as Error).message ?? e) }), { status: 502 });
  }
});
