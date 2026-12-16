// Uptime checks, outage emails and crash-report emails for Cloud Mahjong.
//
// Called every minute by pg_cron (job `status-check`, migration 20261216100100_status_monitor.sql),
// which sends the shared key from Vault as the x-status-key header. Each run:
//   1. checks the website, the game server's /healthz and Supabase sign-in, from here (outside the
//      game server and outside Vercel);
//   2. hands the results to status_record(), which keeps state, opens/closes incidents, checks the
//      tournaments and folds new website errors into crash reports, and returns what needs an email;
//   3. sends ONE email for everything due, through Resend, then calls status_mark_sent(). If the
//      email fails nothing is marked, so the next run tries again.
//
// GET ?heartbeat returns 200 while checks are running and nothing is down, 503 otherwise. Point an
// outside monitor (UptimeRobot, Better Stack) at it to be told if Supabase itself, and so these
// checks, stop. No key needed; it shows only part names.
//
// Secrets (Supabase > Edge Functions > Secrets):
//   RESEND_API_KEY  required to send (already set for the new-user digest)
//   STATUS_TO       required: who gets the alerts, comma-separated
//   STATUS_FROM     optional; default "Cloud Mahjong Status <alerts@cloudmahjong.com>"
//   SITE_URL        optional; default https://cloudmahjong.com
//   GAME_SERVER_URL optional; default https://daily-mahjong-production.up.railway.app
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// Body options (POST JSON): {"test": true} sends a test alert email and changes nothing.
declare const Deno: { env: { get(name: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): void };

const env = (name: string) => Deno.env.get(name) ?? '';
const TZ = 'America/Los_Angeles';
const STATUS_PAGE = 'https://cloudmahjong.com/status/';

type Result = { id: string; ok: boolean; ms: number; detail: string | null };
type Down = { id: number; component: string; started_at: string; detail: string | null };
type Up = { id: number; component: string; started_at: string; ended_at: string };
type Crash = {
  fingerprint: string; source: 'game_server' | 'website'; message: string; detail: string | null; where: string | null;
  count: number; new_count: number; first_at: string; last_at: string; first_time: boolean;
};
export type Pending = { down: Down[]; up: Up[]; crashes: Crash[] };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function rpc<T>(fn: string, args: Record<string, unknown>, key = env('SUPABASE_SERVICE_ROLE_KEY')): Promise<T> {
  const r = await fetch(`${env('SUPABASE_URL')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${fn}: ${r.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : null) as T;
}

// One HTTP check with a time limit. `test` decides whether the answer is healthy.
async function probe(id: string, url: string, init: RequestInit, test: (r: Response, body: string) => string | null,
                     timeoutMs = 10000): Promise<Result> {
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal, redirect: 'follow' });
    const body = await r.text();
    const problem = test(r, body);
    return { id, ok: !problem, ms: Date.now() - t0, detail: problem };
  } catch (e) {
    const timedOut = (e as Error).name === 'AbortError';
    return { id, ok: false, ms: Date.now() - t0, detail: timedOut ? `No answer within ${timeoutMs / 1000} s (${url})` : `${(e as Error).message} (${url})` };
  } finally {
    clearTimeout(timer);
  }
}

export async function runChecks(): Promise<Result[]> {
  const site = (env('SITE_URL') || 'https://cloudmahjong.com').replace(/\/$/, '');
  const game = (env('GAME_SERVER_URL') || 'https://daily-mahjong-production.up.railway.app').replace(/\/$/, '');
  const anon = env('SUPABASE_ANON_KEY');
  const ua = { 'user-agent': 'CloudMahjongStatus/1.0 (uptime check)' };
  return Promise.all([
    probe('website', `${site}/tournaments/`, { headers: ua }, (r, body) =>
      r.status !== 200 ? `Website answered ${r.status} (${site}/tournaments/)`
        : body.length < 500 ? `Website page came back nearly empty (${body.length} bytes)` : null),
    probe('game_server', `${game}/healthz`, { headers: ua }, (r, body) => {
      if (r.status !== 200) return `Game server answered ${r.status} (${game}/healthz)`;
      let h: { ok?: boolean; outbox?: number };
      try { h = JSON.parse(body); } catch { return 'Game server health page is not JSON'; }
      if (h.ok !== true) return `Game server says it is not ok: ${body.slice(0, 200)}`;
      if (h.outbox === -1) return 'Game server cannot reach Redis (outbox -1): games in progress are not being saved';
      return null;
    }),
    // Sign-in service, then a real database read through the public API (the same path the site uses).
    probe('accounts', `${env('SUPABASE_URL')}/auth/v1/health`, { headers: { apikey: anon } }, (r) =>
      r.status !== 200 ? `Supabase sign-in answered ${r.status}` : null)
      .then(async (auth) => {
        if (!auth.ok) return auth;
        const db = await probe('accounts', `${env('SUPABASE_URL')}/rest/v1/rpc/status_heartbeat`,
          { method: 'POST', headers: { apikey: anon, authorization: `Bearer ${anon}`, 'content-type': 'application/json' }, body: '{}' },
          (r) => r.status !== 200 ? `Supabase database answered ${r.status}` : null);
        return { ...db, ms: auth.ms + db.ms };
      }),
  ]);
}

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function when(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(iso));
}

export function lasted(fromIso: string, toIso: string): string {
  const m = Math.max(1, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60000));
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.floor(m / 60), r = m % 60;
  return `${h} hour${h === 1 ? '' : 's'}${r ? ` ${r} minute${r === 1 ? '' : 's'}` : ''}`;
}

const SOURCE: Record<Crash['source'], string> = { game_server: 'Game server', website: 'Website (a player\'s browser)' };

export function buildEmail(p: Pending, test = false): { subject: string; html: string; text: string } | null {
  if (!test && !p.down.length && !p.up.length && !p.crashes.length) return null;
  const parts: string[] = [];
  if (p.down.length) parts.push(`DOWN: ${p.down.map((d) => d.component).join(', ')}`);
  if (p.up.length) parts.push(`Back up: ${p.up.map((u) => u.component).join(', ')}`);
  if (p.crashes.length) parts.push(`${p.crashes.length} crash report${p.crashes.length === 1 ? '' : 's'}`);
  const subject = test ? '[Test] Cloud Mahjong alerts are working' : `Cloud Mahjong: ${parts.join(' · ')}`;

  const block = (title: string, color: string, inner: string) =>
    `<div style="margin:0 0 16px;background:#fff;border:1px solid #e6e1d6;border-left:4px solid ${color};border-radius:6px;padding:12px 14px">
      <div style="font-weight:600;font-size:15px;margin:0 0 6px">${title}</div>${inner}</div>`;
  const html: string[] = [];
  const text: string[] = [];

  if (test) {
    html.push(block('This is a test', '#1d4d3a',
      `<p style="margin:0;font-size:14px">Uptime alerts and crash reports for Cloud Mahjong will come to this address.
       You will get an email when the website, game tables, sign-in or tournaments stop working, another when they
       recover, and one when the game server or a player's browser hits an error.</p>`));
    text.push('This is a test. Uptime alerts and crash reports for Cloud Mahjong will come to this address.');
  }
  for (const d of p.down) {
    html.push(block(`DOWN: ${esc(d.component)}`, '#b3261e',
      `<p style="margin:0 0 4px;font-size:14px">Since ${esc(when(d.started_at))}.</p>
       <p style="margin:0;font-size:13px;color:#6b6458">What failed: ${esc(d.detail || 'no detail')}</p>`));
    text.push(`DOWN: ${d.component}, since ${when(d.started_at)}. What failed: ${d.detail || 'no detail'}`);
  }
  for (const u of p.up) {
    html.push(block(`Working again: ${esc(u.component)}`, '#1e7d3a',
      `<p style="margin:0;font-size:14px">Recovered ${esc(when(u.ended_at))}, after ${esc(lasted(u.started_at, u.ended_at))}.</p>`));
    text.push(`Working again: ${u.component} (${when(u.ended_at)}), after ${lasted(u.started_at, u.ended_at)}.`);
  }
  for (const c of p.crashes) {
    const times = c.first_time
      ? (c.count > 1 ? `${c.count} times since ${when(c.first_at)}` : `at ${when(c.first_at)}`)
      : `${c.new_count} more time${c.new_count === 1 ? '' : 's'} (${c.count} in total since ${when(c.first_at)})`;
    html.push(block(`${c.first_time ? 'New crash' : 'Crash again'}: ${esc(SOURCE[c.source])}`, '#c77700',
      `<p style="margin:0 0 4px;font-size:14px"><b>${esc(c.message)}</b></p>
       <p style="margin:0 0 4px;font-size:13px;color:#6b6458">Happened ${esc(times)}. Last ${esc(when(c.last_at))}.${
         c.where ? ` Where: ${esc(c.where)}.` : ''}</p>
       ${c.detail ? `<pre style="margin:6px 0 0;font-size:11px;white-space:pre-wrap;background:#f6f3ec;padding:8px;border-radius:4px">${esc(c.detail.slice(0, 1500))}</pre>` : ''}`));
    text.push(`${c.first_time ? 'New crash' : 'Crash again'} (${SOURCE[c.source]}): ${c.message}. Happened ${times}.${
      c.where ? ` Where: ${c.where}.` : ''}${c.detail ? `\n${c.detail.slice(0, 1500)}` : ''}`);
  }
  const foot = `Live status: ${STATUS_PAGE} · What to do: docs/RUNBOOK.md in the repository. A crash is emailed the first time, then at most once a day while it keeps happening.`;
  return {
    subject,
    html: `<!doctype html><html><body style="margin:0;background:#f6f3ec;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1f1c17">
      <div style="max-width:640px;margin:0 auto;padding:24px 16px">${html.join('')}
      <p style="margin:8px 0 0;color:#8a8273;font-size:12px">Live status: <a href="${STATUS_PAGE}">${STATUS_PAGE}</a>. What to do: docs/RUNBOOK.md in the repository.
      A crash is emailed the first time, then at most once a day while it keeps happening.</p></div></body></html>`,
    text: [...text, '', foot].join('\n\n'),
  };
}

const recipients = () => env('STATUS_TO').split(',').map((s) => s.trim()).filter(Boolean);

async function send(mail: { subject: string; html: string; text: string }): Promise<string> {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env('RESEND_API_KEY')}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env('STATUS_FROM') || 'Cloud Mahjong Status <alerts@cloudmahjong.com>', to: recipients(), ...mail }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Resend ${r.status}: ${body?.message ?? 'unknown error'}`);
  return body.id ?? '';
}

// Why an email cannot go out right now, or null when it can. Nothing is marked sent, so it waits.
const cannotSend = () =>
  !env('RESEND_API_KEY') ? 'RESEND_API_KEY is not set' : !recipients().length ? 'STATUS_TO is not set' : null;

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET' && url.searchParams.has('heartbeat')) {
    try {
      const h = await rpc<{ checks_running: boolean; last_checked: string | null; down: string[] }>('status_heartbeat', {});
      const ok = h.checks_running && h.down.length === 0;
      return json({ ok, ...h }, ok ? 200 : 503);
    } catch {
      return json({ ok: false, error: 'database not answering' }, 503);
    }
  }
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  const key = req.headers.get('x-status-key') ?? '';
  const opts = await req.json().catch(() => ({})) as { test?: boolean };

  if (opts.test) {
    // Same key check as a real run, without recording anything.
    try { await rpc('status_mark_sent', { p_key: key, p_down: [], p_up: [], p_crashes: [] }); }
    catch (e) { return json({ error: String((e as Error).message).includes('forbidden') ? 'forbidden' : 'database error' }, 403); }
    const why = cannotSend();
    if (why) return json({ sent: false, error: why }, 503);
    try { return json({ sent: true, test: true, id: await send(buildEmail({ down: [], up: [], crashes: [] }, true)!) }); }
    catch (e) { return json({ sent: false, error: String((e as Error).message) }, 502); }
  }

  const results = await runChecks();
  let pending: Pending;
  try {
    pending = await rpc<Pending>('status_record', { p_key: key, p_results: results });
  } catch (e) {
    const forbidden = String((e as Error).message).includes('forbidden');
    return json({ error: forbidden ? 'forbidden' : String((e as Error).message) }, forbidden ? 403 : 500);
  }
  const mail = buildEmail(pending);
  if (!mail) return json({ results, sent: false });
  const why = cannotSend();
  if (why) return json({ results, sent: false, error: `${why}; will retry next run` }, 503);
  try {
    const id = await send(mail);
    await rpc('status_mark_sent', {
      p_key: key, p_down: pending.down.map((d) => d.id), p_up: pending.up.map((u) => u.id),
      p_crashes: pending.crashes.map((c) => c.fingerprint),
    });
    return json({ results, sent: true, id });
  } catch (e) {
    return json({ results, sent: false, error: String((e as Error).message) }, 502);
  }
});
