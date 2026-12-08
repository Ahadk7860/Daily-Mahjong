// send-welcome: the welcome email (and, if the player asked for texts, the "reminders are on" text)
// for a brand-new account. The sign-up page calls it once the player is signed in
// (lib/notify/signup.js); it is safe to call again: each account gets the email once.
//
// Deploy: npx supabase functions deploy send-welcome   (JWT check stays on: only signed-in players)
// Secrets: see ../_shared/send.ts. Without NOTIFY_LIVE=on it only reports what it would send.

import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { welcomeEmail, SMS } from '../_shared/welcome-email.js';
import { nightlyIcs } from '../_shared/calendar.js';
import { sendEmail, sendSms, json, STOPPED } from '../_shared/send.ts';

const ORIGINS = ['https://cloudmahjong.com', 'https://www.cloudmahjong.com', 'https://mahjong.money', 'https://www.mahjong.money', 'https://dailymahjong.vercel.app',
  'https://mahjong8.vercel.app', 'http://localhost:8000', 'http://127.0.0.1:8000'];
const NEW_FOR_MS = 2 * 864e5;   // only accounts made in the last two days get a welcome

function cors(req: Request) {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

Deno.serve(async (req) => {
  const h = cors(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, h);

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: { user } = { user: null }, error: authError } = await admin.auth.getUser(jwt);
  if (authError || !user) return json({ error: 'sign_in_required' }, 401, h);
  if (user.is_anonymous || !user.email) return json({ error: 'full_account_required' }, 403, h);
  if (Date.now() - Date.parse(user.created_at) > NEW_FOR_MS) return json({ status: 'skipped', reason: 'not_a_new_account' }, 200, h);

  const body = await req.json().catch(() => ({}));
  const lang = ['en', 'zh-Hans', 'yue'].includes(body?.lang) ? body.lang : 'en';

  // A row for the account (the sign-up page may already have saved the choices), then the
  // once-only claim: of two calls at once, only one gets the row back.
  await admin.from('notification_prefs').upsert({ user_id: user.id, lang }, { onConflict: 'user_id', ignoreDuplicates: true });
  const { data: prefs } = await admin.from('notification_prefs')
    .update({ welcome_sent_at: new Date().toISOString() })
    .eq('user_id', user.id).is('welcome_sent_at', null).select().maybeSingle();
  if (!prefs) return json({ status: 'already_sent' }, 200, h);

  const { data: profile } = await admin.from('profiles').select('display_name').eq('id', user.id).maybeSingle();
  const mail = welcomeEmail({
    name: profile?.display_name, email: user.email, lang: prefs.lang,
    calendar: prefs.calendar_opt_in, phone: prefs.sms_opt_in ? prefs.phone_e164 : null,
  });
  const email = await sendEmail({
    to: user.email, subject: mail.subject, html: mail.html, text: mail.text,
    attachments: prefs.calendar_opt_in
      ? [{ filename: 'cloud-mahjong-nightly-7.ics', content: nightlyIcs(), contentType: 'text/calendar; charset=utf-8; method=PUBLISH' }]
      : [],
  });
  // Not sent (a dry run or an error): give the mark back so a later call can send it.
  if (!email.sent) await admin.from('notification_prefs').update({ welcome_sent_at: null }).eq('user_id', user.id);

  let sms = null;
  if (prefs.sms_opt_in && prefs.phone_e164 && !prefs.sms_confirmed_at) {
    sms = await sendSms(prefs.phone_e164, (SMS as Record<string, { confirm: string }>)[prefs.lang]?.confirm ?? SMS.en.confirm);
    if (sms.sent) await admin.from('notification_prefs').update({ sms_confirmed_at: new Date().toISOString() }).eq('user_id', user.id);
    if (sms.code === STOPPED) await admin.from('notification_prefs').update({ sms_opt_in: false, phone_e164: null, sms_consent_at: null, sms_consent_text: null }).eq('user_id', user.id);
  }
  return json({ status: email.sent ? 'sent' : email.dryRun ? 'dry_run' : 'failed', email, sms, subject: mail.subject }, 200, h);
});
