# Edge Functions

## meta-ads-sync

Copies Meta ad spend, impressions and clicks per ad per day into `public.ads_daily`, which the
team dashboard (dashboard.cloudmahjong.com) joins to the players each ad brought in.

One-time setup:

1. In Meta Business Settings, create a system user with **ads_read** on the ad account and
   generate a token for it.
2. Set the secrets and deploy:
   ```sh
   supabase secrets set META_ACCESS_TOKEN=... META_AD_ACCOUNT_ID=1234567890 SYNC_SECRET=$(openssl rand -hex 16)
   supabase functions deploy meta-ads-sync --no-verify-jwt
   ```
3. Run it hourly from the SQL editor (needs the pg_cron and pg_net extensions, both in the
   Supabase dashboard under Database > Extensions):
   ```sql
   select cron.schedule('meta-ads-sync', '7 * * * *', $$
     select net.http_post(
       url := 'https://jmrtabokpufywnqryojw.supabase.co/functions/v1/meta-ads-sync',
       headers := jsonb_build_object('x-sync-secret', '<the SYNC_SECRET value>'))
   $$);
   select cron.schedule('analytics-cleanup', '30 4 * * *', 'select app.analytics_cleanup()');
   ```
4. Tag every ad's website URL so sign-ups are credited to it:
   `utm_source=meta&utm_medium=paid&utm_campaign={{campaign.id}}&utm_content={{ad.id}}`

## dashboard-ask

The Ask section of the team dashboard: questions in plain words, answered by Claude from
read-only queries on the `ask.*` views (no emails, money or sign-in data). Migration
`20261214100100_analytics_dashboard_v2.sql` creates those views and the `dashboard_ask` database
role the function logs in as; its password is generated inside the database and never shown.

One-time setup:

1. In the Claude Console, create an API key, and set a monthly spend limit (we use $40).
2. Save it as a secret and deploy:
   ```sh
   supabase secrets set ANTHROPIC_API_KEY=...        # optional: ASK_MONTHLY_CAP_USD=40
   supabase functions deploy dashboard-ask --no-verify-jwt
   ```
   (The dashboard's own login token is checked inside the function, so the Supabase JWT check is off.)

Limits: 30 questions an hour per login, 6 query rounds per question, 500 rows and 5 seconds per
query, and the monthly cap above. Each question and its cost is logged in `app.dashboard_ask_log`.

## coach

The AI coach's voice (Ask the coach on `/coach/` and in the review after a practice hand). The page
sends the player's question with fact sheets the game engine wrote about their recent hands; Claude
explains those facts and is told never to work out tiles itself. Reviews themselves need no
function: they are worked out in the browser by `rules/review.js`.

Migration `20261215020000_coach.sql` adds `public.coach_hands` (practice hands, per player) and
`app.coach_usage` (questions and their cost).

One-time setup, after the migration is applied:

```sh
supabase secrets set OPENROUTER_API_KEY=...    # the coach answers with DeepSeek V4 Pro through OpenRouter
supabase functions deploy coach --no-verify-jwt
```

(The player's own token is checked inside the function. Or paste `coach/index.ts` into the dashboard
editor as a function named `coach`, with "Verify JWT" off.)

Limits: sign-in required; membership required only while `app.config.membership_required` is on;
40 questions a day per player (`COACH_DAILY_QUESTIONS`); a monthly spend cap of $100
(`COACH_MONTHLY_CAP_USD`). With `OPENROUTER_API_KEY` set the model is `deepseek/deepseek-v4-pro`
unless `COACH_MODEL` names another id from openrouter.ai/models; the cost of each answer is read
from OpenRouter's reply. Without an OpenRouter key the function uses `ANTHROPIC_API_KEY` and Claude
(`claude-opus-5-5`, or `COACH_MODEL`).

## billing

The Cloud Mahjong membership (AI coach + tournaments, first week free, then monthly or yearly) on
Stripe. The welcome page (`/welcome/`) and Settings > Account call it; Stripe's webhook calls
`/functions/v1/billing/webhook`. Players' status lives in `public.memberships`
(migration `20261215000000_memberships.sql`). Stripe is used for this subscription only, never for
paid entry with cash prizes.

One-time setup (per Stripe mode; the sandbox first, then live):

1. In Stripe, the product "Cloud Mahjong Membership" has two prices with the lookup keys
   `cm_member_monthly` and `cm_member_yearly`. The function finds prices by these keys, so a price
   change is: add a new price in Stripe, move the lookup key to it (and update `PLANS` in
   `lib/account/membership.js`, which is only what the page shows).
2. Save the Stripe secret key and deploy (or paste `billing/index.ts` into the dashboard editor as a
   function named `billing`, with "Verify JWT" off):
   ```sh
   supabase secrets set STRIPE_SECRET_KEY=sk_test_...
   supabase functions deploy billing --no-verify-jwt
   ```
   (The player's own token is checked inside the function; Stripe's webhook calls carry none.)
3. In Stripe > Developers > Webhooks, add the endpoint
   `https://jmrtabokpufywnqryojw.supabase.co/functions/v1/billing/webhook` with the events
   `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`,
   `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. No signing secret is
   needed: the function reads every event back from Stripe with the secret key.
4. In Stripe > Settings > Billing > Customer portal, turn the portal on (cancel, switch plan,
   update card) so "Manage billing" works.
5. When checkout works end to end, require membership for tournament entry:
   `update app.config set membership_required = true;` (set it back to `false` to open entry to all).

Going live: repeat 2 to 4 with the live secret key in Stripe's live mode (copy the product and
prices to live and give them the same lookup keys).

## new-user-digest

Emails Ahad and Skyler one list of the players who made an account in the last 4 hours (username,
email, time, sign-in method, "how did you hear" answer, channel/UTM/referrer, invited by). Nothing
is sent when nobody joined. House players and guest sessions are never listed.

Migration `20261215600000_new_user_digest.sql` turns on pg_net, keeps the high-water mark in
`app.new_user_digest_state` (and each sent digest in `app.new_user_digest_log`), stores a random
key in Vault, and schedules the cron job `new-user-digest` at `0 */4 * * *` UTC. The mark only moves
after an email is sent, so if Resend fails the same players come in the next digest.

One-time setup:

1. In Resend, add and verify the domain `cloudmahjong.com` (Resend can add the DNS records in
   Cloudflare for you), then create an API key with "Sending access".
2. Supabase > Edge Functions > Secrets: add `RESEND_API_KEY`. Optional: `DIGEST_TO` (comma-separated
   addresses) and `DIGEST_FROM` (default `Cloud Mahjong <alerts@cloudmahjong.com>`).
3. Deploy with Verify JWT off (the function checks the Vault key itself):
   `supabase functions deploy new-user-digest --no-verify-jwt`

Check it from the SQL editor: `select * from app.new_user_digest_log order by id desc;` and
`select * from net._http_response order by id desc limit 5;`. To send a test copy without moving the
mark, call it with body `{"test": true}` and the Vault key in `x-digest-key`.

## trial-reminders

Emails each member once, two days before their free week ends: when the plan starts, what it costs
and how to cancel. Members who already cancelled are not written to.

Migration `20261215800000_trial_reminders.sql` adds `memberships.trial_reminded_at`, stores a random
key in Vault and schedules the cron job `trial-reminders` every hour. A member is marked only after
Resend accepts the email.

Setup: `RESEND_API_KEY` as for new-user-digest (optional `TRIAL_FROM`, default
`Cloud Mahjong <hello@cloudmahjong.com>`), then `supabase functions deploy trial-reminders --no-verify-jwt`.
To see the email without sending, call it with body `{"preview": true}`; `{"test": "you@example.com"}`
sends one sample. Once it is sending, set `REMINDER_EMAIL = true` in `coach/locked.js` so the members
page mentions the reminder.
