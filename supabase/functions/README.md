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
