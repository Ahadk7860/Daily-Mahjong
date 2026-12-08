// Sending email (Resend) and texts (Twilio) from the Supabase functions.
//
// Nothing goes out unless NOTIFY_LIVE=on. With NOTIFY_ALLOWLIST set (comma-separated emails and
// +E.164 numbers), only those addresses get anything, even when live: use it for a first test.
// Everything else is a dry run that reports what would have been sent.
//
// Secrets (Supabase dashboard > Edge Functions > Secrets):
//   RESEND_API_KEY        from resend.com, with cloudmahjong.com verified as a sending domain
//   WELCOME_FROM          optional, default "Cloud Mahjong <hello@cloudmahjong.com>"
//   WELCOME_REPLY_TO      optional, where replies go
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN
//   TWILIO_MESSAGING_SERVICE_SID  (or TWILIO_FROM, a verified toll-free number in +E.164)
//   NOTIFY_LIVE           "on" to really send
//   NOTIFY_ALLOWLIST      optional test list

const env = (k: string) => Deno.env.get(k) ?? '';

export type SendResult = { sent: boolean; dryRun?: boolean; id?: string; error?: string; code?: number | string };

function allowed(to: string): boolean {
  if (env('NOTIFY_LIVE') !== 'on') return false;
  const list = env('NOTIFY_ALLOWLIST').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.length === 0 || list.includes(to.toLowerCase());
}

const b64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

export async function sendEmail(msg: { to: string; subject: string; html: string; text: string;
  attachments?: { filename: string; content: string; contentType?: string }[] }): Promise<SendResult> {
  if (!allowed(msg.to)) return { sent: false, dryRun: true };
  const key = env('RESEND_API_KEY');
  if (!key) return { sent: false, error: 'RESEND_API_KEY is not set' };
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env('WELCOME_FROM') || 'Cloud Mahjong <hello@cloudmahjong.com>',
      to: [msg.to],
      ...(env('WELCOME_REPLY_TO') ? { reply_to: env('WELCOME_REPLY_TO') } : {}),
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      attachments: (msg.attachments ?? []).map((a) => ({ filename: a.filename, content: b64(a.content),
        ...(a.contentType ? { content_type: a.contentType } : {}) })),
    }),
  });
  const body = await res.json().catch(() => ({}));
  return res.ok ? { sent: true, id: body.id } : { sent: false, error: body.message ?? `Resend ${res.status}`, code: res.status };
}

export async function sendSms(to: string, text: string): Promise<SendResult> {
  if (!allowed(to)) return { sent: false, dryRun: true };
  const sid = env('TWILIO_ACCOUNT_SID'), token = env('TWILIO_AUTH_TOKEN');
  if (!sid || !token) return { sent: false, error: 'Twilio is not set up' };
  const form = new URLSearchParams({ To: to, Body: text });
  if (env('TWILIO_MESSAGING_SERVICE_SID')) form.set('MessagingServiceSid', env('TWILIO_MESSAGING_SERVICE_SID'));
  else form.set('From', env('TWILIO_FROM'));
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${sid}:${token}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  const body = await res.json().catch(() => ({}));
  // 21610: the number replied STOP. The caller turns reminders off for it.
  return res.ok ? { sent: true, id: body.sid } : { sent: false, error: body.message ?? `Twilio ${res.status}`, code: body.code ?? res.status };
}

export const STOPPED = 21610;

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}
