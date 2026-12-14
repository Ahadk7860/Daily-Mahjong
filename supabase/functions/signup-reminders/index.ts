// signup-reminders: one "finish signing up" email to each person who started signing up 3 hours
// to 7 days ago and never finished (never typed their code, or never picked a username).
// signup_reminder_batch() picks them and marks them reminded in one step, so nobody gets two.
//
// Run hourly by pg_cron (see ../README.md). Deploy with --no-verify-jwt; the x-sync-secret header
// (secret SYNC_SECRET, shared with meta-ads-sync) keeps everyone else out.
// Secrets: see ../_shared/send.ts. Without NOTIFY_LIVE=on it only reports what it would send
// (and still marks people as reminded, so switch it on before scheduling it).

import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { reminderEmail } from '../_shared/emails.js';
import { sendEmail, json } from '../_shared/send.ts';

Deno.serve(async (req) => {
  const secret = Deno.env.get('SYNC_SECRET');
  if (!secret || req.headers.get('x-sync-secret') !== secret) return json({ error: 'forbidden' }, 403);
  if (Deno.env.get('NOTIFY_LIVE') !== 'on') return json({ status: 'off', reason: 'NOTIFY_LIVE is not on' });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: due, error } = await admin.rpc('signup_reminder_batch', { p_limit: 50 });
  if (error) return json({ error: 'database', detail: error.message }, 500);

  const results = [];
  for (const person of due ?? []) {
    const mail = reminderEmail({ email: person.email, lang: person.lang, confirmed: person.confirmed });
    const sent = await sendEmail({ to: person.email, subject: mail.subject, html: mail.html, text: mail.text });
    results.push({ user: person.user_id, sent: sent.sent, error: sent.error ?? null });
  }
  return json({ status: 'done', due: results.length, sent: results.filter((r) => r.sent).length, results });
});
