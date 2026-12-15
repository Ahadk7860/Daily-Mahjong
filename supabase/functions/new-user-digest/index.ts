// Emails the team one digest of new Cloud Mahjong accounts, every 4 hours, only when there are any.
//
// Called by pg_cron (job `new-user-digest`, migration 20261215600000_new_user_digest.sql), which sends
// the shared key from Vault as the x-digest-key header. Flow: new_user_digest_peek() lists accounts
// created since the last digest; if there are none nothing is sent; otherwise one email goes out
// through Resend and new_user_digest_commit() moves the high-water mark. If sending fails the mark
// stays, so nobody is skipped.
//
// Secrets (Supabase > Edge Functions > Secrets):
//   RESEND_API_KEY  required to send (cloudmahjong.com must be a verified domain in Resend)
//   DIGEST_TO       optional, comma-separated; default the two founders below
//   DIGEST_FROM     optional; default "Cloud Mahjong <alerts@cloudmahjong.com>"
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// Body options (POST JSON): {"preview": true} returns the email it would send without sending or
// moving the mark; {"test": true} sends it with "[Test]" in the subject without moving the mark.
declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): void };

const env = (name: string) => Deno.env.get(name) ?? '';
const DEFAULT_TO = ['Ahad.khot@berkeley.edu', 'skylerluk@berkeley.edu'];
const TZ = 'America/Los_Angeles';

type Player = {
  joined_at: string; username: string | null; email: string | null; method: string;
  heard_from: string | null; channel: string | null; source: string | null; medium: string | null;
  campaign: string | null; referrer: string | null; landing: string | null; region: string | null;
  device: string | null; invited_by: string | null;
};
type Peek = { from: string; to: string; total_accounts: number; players: Player[] };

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
  if (!r.ok) throw Object.assign(new Error(`${fn}: ${r.status} ${text}`), { status: r.status });
  return (text ? JSON.parse(text) : null) as T;
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function when(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(iso));
}

const METHOD: Record<string, string> = { google: 'Google', apple: 'Apple', email: 'Email' };

function source(p: Player): string {
  const parts: string[] = [];
  if (p.invited_by) parts.push(`invited by ${p.invited_by}`);
  const utm = [p.source, p.medium, p.campaign].filter(Boolean).join(' / ');
  if (p.channel) parts.push(p.channel);
  if (utm) parts.push(`utm: ${utm}`);
  if (p.referrer && !utm) parts.push(`from ${p.referrer.replace(/^https?:\/\//, '').replace(/\/$/, '')}`);
  return parts.join(', ') || 'direct / unknown';
}

export function buildEmail(d: Peek, test = false) {
  const n = d.players.length;
  const names = d.players.map((p) => p.username || p.email || 'no username yet');
  const subject = `${test ? '[Test] ' : ''}${n} new player${n === 1 ? '' : 's'} on Cloud Mahjong: ${
    names.slice(0, 3).join(', ')}${n > 3 ? ` and ${n - 3} more` : ''}`;
  const rows = d.players.map((p) => {
    const where = [p.region, p.device].filter(Boolean).join(', ');
    return `<tr>
      <td style="padding:10px 12px;border-bottom:1px solid #e6e1d6;vertical-align:top">
        <div style="font-weight:600;font-size:15px">${esc(p.username || 'no username yet')}</div>
        <div style="color:#6b6458;font-size:13px">${esc(p.email)}</div>
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e6e1d6;vertical-align:top;font-size:13px">
        <div>${esc(when(p.joined_at))}</div>
        <div style="color:#6b6458">${esc(METHOD[p.method] ?? p.method)}${where ? ` &middot; ${esc(where)}` : ''}</div>
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e6e1d6;vertical-align:top;font-size:13px">
        <div><b>Heard:</b> ${esc(p.heard_from || 'not answered')}</div>
        <div style="color:#6b6458"><b>Source:</b> ${esc(source(p))}</div>
        ${p.landing ? `<div style="color:#6b6458"><b>First page:</b> ${esc(p.landing)}</div>` : ''}
      </td></tr>`;
  }).join('');
  const html = `<!doctype html><html><body style="margin:0;background:#f6f3ec;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1f1c17">
  <div style="max-width:720px;margin:0 auto;padding:24px 16px">
    <h1 style="font-size:20px;margin:0 0 4px">${n} new player${n === 1 ? '' : 's'} joined Cloud Mahjong</h1>
    <p style="margin:0 0 16px;color:#6b6458;font-size:14px">${esc(when(d.from))} to ${esc(when(d.to))} &middot; ${d.total_accounts} accounts in total</p>
    <table style="width:100%;border-collapse:collapse;background:#fff;border:1px solid #e6e1d6;border-radius:8px">
      <tr style="background:#1d4d3a;color:#fff;font-size:12px;text-align:left;text-transform:uppercase;letter-spacing:.04em">
        <th style="padding:8px 12px">Player</th><th style="padding:8px 12px">Joined</th><th style="padding:8px 12px">How they found us</th></tr>
      ${rows}
    </table>
    <p style="margin:16px 0 0;color:#8a8273;font-size:12px">Sent every 4 hours, only when someone new joins. Full list: <a href="https://dashboard.cloudmahjong.com/">dashboard.cloudmahjong.com</a></p>
  </div></body></html>`;
  const text = [`${n} new player${n === 1 ? '' : 's'} joined Cloud Mahjong (${when(d.from)} to ${when(d.to)})`, '',
    ...d.players.map((p) => `- ${p.username || 'no username yet'} <${p.email ?? ''}>, ${when(p.joined_at)}, ${
      METHOD[p.method] ?? p.method}. Heard: ${p.heard_from || 'not answered'}. Source: ${source(p)}`),
    '', `${d.total_accounts} accounts in total. https://dashboard.cloudmahjong.com/`].join('\n');
  return { subject, html, text };
}

async function send(mail: { subject: string; html: string; text: string }): Promise<string> {
  const to = (env('DIGEST_TO') || DEFAULT_TO.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env('RESEND_API_KEY')}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env('DIGEST_FROM') || 'Cloud Mahjong <alerts@cloudmahjong.com>', to, ...mail }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Resend ${r.status}: ${body?.message ?? 'unknown error'}`);
  return body.id ?? '';
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const key = req.headers.get('x-digest-key') ?? '';
  const opts = await req.json().catch(() => ({})) as { preview?: boolean; test?: boolean };
  let d: Peek;
  try {
    d = await rpc<Peek>('new_user_digest_peek', { p_key: key });
  } catch (e) {
    const forbidden = String((e as Error).message).includes('forbidden');
    return json({ error: forbidden ? 'forbidden' : String((e as Error).message) }, forbidden ? 403 : 500);
  }
  const n = d.players.length;
  if (opts.preview) return json({ players: n, ...(n ? buildEmail(d) : {}) });
  if (n === 0) {
    await rpc('new_user_digest_commit', { p_key: key, p_from: d.from, p_to: d.to, p_players: 0, p_email_id: null });
    return json({ sent: false, players: 0 });
  }
  if (!env('RESEND_API_KEY')) return json({ sent: false, players: n, error: 'RESEND_API_KEY is not set; will retry next run' }, 503);
  try {
    const id = await send(buildEmail(d, !!opts.test));
    if (!opts.test) await rpc('new_user_digest_commit', { p_key: key, p_from: d.from, p_to: d.to, p_players: n, p_email_id: id });
    return json({ sent: true, players: n, id, test: !!opts.test });
  } catch (e) {
    return json({ sent: false, players: n, error: String((e as Error).message) }, 502);
  }
});
