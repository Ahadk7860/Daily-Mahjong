// nightly-reminders: one text to every player who asked for reminders, shortly before the
// Nightly 7 (7 PM Pacific). Called every hour at :45 by pg_cron (see supabase/README.md,
// "Reminders"); it only sends in the 6 PM Pacific hour, so daylight saving needs no change.
// Each number gets at most one text per Pacific date (claim_sms_reminders marks it).
//
// Deploy: npx supabase functions deploy nightly-reminders --no-verify-jwt
// Secrets: CRON_SECRET (the same value pg_cron sends) plus ../_shared/send.ts.
// Without NOTIFY_LIVE=on it only counts who would get a text, and marks nobody.

import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { SMS } from '../_shared/welcome-email.js';
import { pacificDate } from '../_shared/calendar.js';
import { sendSms, json, STOPPED } from '../_shared/send.ts';

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) return json({ error: 'forbidden' }, 403);

  const body = await req.json().catch(() => ({}));
  const { day, hour } = pacificDate();
  if (hour !== 18 && !body?.force) return json({ status: 'not_now', pacificHour: hour });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } });

  if (Deno.env.get('NOTIFY_LIVE') !== 'on') {
    const { count } = await admin.from('notification_prefs').select('user_id', { count: 'exact', head: true })
      .eq('sms_opt_in', true).or(`sms_last_sent_on.is.null,sms_last_sent_on.lt.${day}`);
    return json({ status: 'dry_run', day, wouldText: count ?? 0 });
  }

  let sent = 0, failed = 0, stopped = 0;
  for (;;) {
    const { data: batch, error } = await admin.rpc('claim_sms_reminders', { p_day: day, p_limit: 200 });
    if (error) return json({ status: 'error', error: error.message, sent, failed }, 500);
    if (!batch?.length) break;
    for (const r of batch as { user_id: string; phone_e164: string; lang: string }[]) {
      const res = await sendSms(r.phone_e164, (SMS as Record<string, { nightly: string }>)[r.lang]?.nightly ?? SMS.en.nightly);
      if (res.sent) sent++;
      else if (res.code === STOPPED) {
        stopped++;
        await admin.from('notification_prefs').update({ sms_opt_in: false, phone_e164: null, sms_consent_at: null, sms_consent_text: null }).eq('user_id', r.user_id);
      } else if (!res.dryRun) failed++;
    }
  }
  return json({ status: 'done', day, sent, failed, stopped });
});
