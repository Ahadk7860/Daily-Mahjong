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
