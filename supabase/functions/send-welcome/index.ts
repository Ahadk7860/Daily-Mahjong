// send-welcome: the welcome email for a player who just finished sign-up. The sign-up page
// (/join/, lib/notify/signup.js) calls it right after complete_signup(); it is safe to call again,
// because each account gets the email once (claim_welcome_email marks it as it hands it out).
//
// Deploy: npx supabase functions deploy send-welcome   (JWT check stays on: only signed-in players)
// Secrets: see ../_shared/send.ts. Without NOTIFY_LIVE=on it only reports what it would send.

import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { welcomeEmail } from '../_shared/emails.js';
import { sendEmail, json } from '../_shared/send.ts';

const ORIGINS = ['https://cloudmahjong.com', 'https://www.cloudmahjong.com', 'https://dailymahjong.vercel.app',
  'https://mahjong8.vercel.app', 'http://localhost:8000', 'http://127.0.0.1:8000'];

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

  // Once only: of two calls at once, only one gets a row back. Nothing comes back before the
  // player has finished sign-up (complete_signup queues the email).
  const { data: rows, error } = await admin.rpc('claim_welcome_email', { p_user: user.id });
  if (error) return json({ error: 'database', detail: error.message }, 500, h);
  const row = rows?.[0];
  if (!row) return json({ status: 'already_sent_or_not_finished' }, 200, h);

  const mail = welcomeEmail({ name: row.display_name, email: row.email, lang: row.lang });
  const email = await sendEmail({ to: row.email, subject: mail.subject, html: mail.html, text: mail.text });
  // Not sent (a dry run or an error): give the mark back so a later call can send it.
  if (!email.sent) await admin.rpc('release_welcome_email', { p_user: user.id });
  return json({ status: email.sent ? 'sent' : email.dryRun ? 'dry_run' : 'failed', email, subject: mail.subject }, 200, h);
});
