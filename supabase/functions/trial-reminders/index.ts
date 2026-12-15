// Emails each member once, two days before their free week ends: when the plan starts, what it
// costs, and how to cancel. Called every hour by pg_cron (job `trial-reminders`, migration
// 20261215800000_trial_reminders.sql), which sends the shared key from Vault as x-reminder-key.
// trial_reminder_batch() lists who is due; each member is marked only after Resend accepts the
// email, so a failed send is tried again next hour and nobody is written to twice.
//
// Secrets (Supabase > Edge Functions > Secrets):
//   RESEND_API_KEY  required to send (cloudmahjong.com must be a verified domain in Resend)
//   TRIAL_FROM      optional; default "Cloud Mahjong <hello@cloudmahjong.com>"
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// Body options (POST JSON): {"preview": true} returns who is due and the first email without
// sending; {"test": "you@example.com"} sends one sample email to that address and marks nobody.
declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): void };

const env = (name: string) => Deno.env.get(name) ?? '';
const SITE = 'https://cloudmahjong.com';
// Keep in step with PLANS in lib/account/membership.js; Stripe charges whatever its prices hold.
const PLANS: Record<string, string> = { yearly: '$79.99 a year', monthly: '$9.99 a month' };

type Due = { user_id: string; email: string; name: string | null; plan: string | null; trial_end: string };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${env('SUPABASE_URL')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${fn}: ${r.status} ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// The day is given in UTC with the zone named, since the member's own time zone is not stored.
const day = (iso: string) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
}).format(new Date(iso));

export function buildEmail(d: Due) {
  const cost = PLANS[d.plan ?? ''] ?? 'your plan price';
  const ends = day(d.trial_end);
  const hello = d.name ? `Hi ${d.name},` : 'Hi,';
  const subject = 'Your free week at Cloud Mahjong ends in 2 days';
  const text = [hello, '',
    `Your free week ends on ${ends}. If you stay, your membership starts then at ${cost}.`, '',
    'Staying keeps your coach, replay mode, saved replays and every tournament.', '',
    `Not for you? Cancel before then and you pay nothing: ${SITE}/settings/#account (Membership, then Manage billing).`, '',
    'Cloud Mahjong'].join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#06110e;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#eef3ea">
  <div style="max-width:560px;margin:0 auto;padding:32px 20px">
    <p style="margin:0 0 20px;font-weight:800;font-size:18px;color:#ffffff">Cloud Mahjong</p>
    <div style="background:#0d1c15;border:1px solid #29463a;border-radius:16px;padding:28px">
      <h1 style="margin:0 0 14px;font-size:24px;line-height:1.2;color:#ffffff">Your free week ends in 2 days</h1>
      <p style="margin:0 0 14px;font-size:16px;line-height:1.55">${esc(hello)}</p>
      <p style="margin:0 0 14px;font-size:16px;line-height:1.55">Your free week ends on <b style="color:#ffffff">${esc(ends)}</b>. If you stay, your membership starts then at <b style="color:#ffffff">${esc(cost)}</b>.</p>
      <p style="margin:0 0 22px;font-size:16px;line-height:1.55;color:#c3d1c6">Staying keeps your coach, replay mode, saved replays and every tournament.</p>
      <a href="${SITE}/coach/" style="display:inline-block;background:#4be653;color:#06110e;font-weight:800;font-size:16px;text-decoration:none;padding:14px 26px;border-radius:12px">Open your coach</a>
      <p style="margin:22px 0 0;font-size:14px;line-height:1.55;color:#a9baad">Not for you? Cancel before then and you pay nothing. Go to <a href="${SITE}/settings/#account" style="color:#f0cf7a">Settings</a>, then Membership, then Manage billing.</p>
    </div>
    <p style="margin:18px 0 0;font-size:12px;color:#7d9084">You are getting this because you started a free week of the Cloud Mahjong membership.</p>
  </div></body></html>`;
  return { subject, html, text };
}

async function send(to: string, mail: { subject: string; html: string; text: string }): Promise<string> {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env('RESEND_API_KEY')}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env('TRIAL_FROM') || 'Cloud Mahjong <hello@cloudmahjong.com>', to: [to], ...mail }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Resend ${r.status}: ${body?.message ?? 'unknown error'}`);
  return body.id ?? '';
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const key = req.headers.get('x-reminder-key') ?? '';
  const opts = await req.json().catch(() => ({})) as { preview?: boolean; test?: string };
  let due: Due[];
  try {
    due = await rpc<Due[]>('trial_reminder_batch', { p_key: key });
  } catch (e) {
    const forbidden = String((e as Error).message).includes('forbidden');
    return json({ error: forbidden ? 'forbidden' : String((e as Error).message) }, forbidden ? 403 : 500);
  }
  const sample: Due = due[0] ?? { user_id: '', email: '', name: null, plan: 'yearly', trial_end: new Date(Date.now() + 2 * 864e5).toISOString() };
  if (opts.preview) return json({ due: due.length, ...buildEmail(sample) });
  if (!env('RESEND_API_KEY')) return json({ sent: 0, due: due.length, error: 'RESEND_API_KEY is not set; will retry next run' }, due.length ? 503 : 200);
  if (opts.test) {
    try { return json({ test: true, id: await send(String(opts.test), buildEmail({ ...sample, user_id: '', email: '', name: null })) }); }
    catch (e) { return json({ test: true, error: String((e as Error).message) }, 502); }
  }
  let sent = 0;
  const errors: string[] = [];
  for (const d of due) {
    try {
      await send(d.email, buildEmail(d));
      await rpc('trial_reminder_mark', { p_key: key, p_user_id: d.user_id });
      sent++;
    } catch (e) { errors.push(String((e as Error).message).slice(0, 200)); }
  }
  return json({ sent, due: due.length, errors }, errors.length && !sent ? 502 : 200);
});
