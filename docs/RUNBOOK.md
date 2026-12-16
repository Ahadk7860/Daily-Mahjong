# Cloud Mahjong runbook

What to set up once, what to watch on a tournament night, and what to do when something breaks.
Written after the 14 December 2026 audit. Keep it current: a runbook that is wrong is worse than none.

## The parts

| Part | Where | What it does | How to tell it is healthy |
| --- | --- | --- | --- |
| Website | Vercel, project `mahjong8` | Static pages and scripts | `https://cloudmahjong.com/` answers 200 |
| Database, sign-in, chat feed | Supabase, project "Daily Mahjong" (US East) | Everything permanent | Supabase dashboard > Reports; the Tournaments page lists events |
| Game server | Railway, project `daily-mahjong` | Live tables and tournaments | `https://daily-mahjong-production.up.railway.app/healthz` says `"ok":true` |
| Live table state | Redis on Railway | Games in progress only | `/healthz` answers at all (it reads Redis) |
| Domain | Cloudflare | DNS only | The site loads |

`/healthz` fields: `rooms` and `sockets` (how busy), `outbox` (finished hands waiting to be saved: should fall back
to 0 within a minute), `writeFailures` (database writes that failed: should stay 0), `refused` (connections turned
away by the limits: a few is noise, a climb is an attack or a limit set too low).

## Set up once

Each of these is a dashboard setting. None is in the code.

1. **Supabase plan.** Organization > Billing: move to Pro. Then Database > Backups: confirm a daily backup exists.
   After the move, raise the analytics size limit: `update app.analytics_caps set max_db_bytes = 6000000000;`
2. **Railway watch paths.** Game server service > Settings > Build > Watch Paths: `packages/**`, `package.json`,
   `package-lock.json`. Website-only merges then stop restarting live games.
3. **Railway health check.** Service > Settings > Deploy: Healthcheck Path `/healthz`, Restart Policy "On failure".
   A deploy that does not come up healthy never replaces the running one.
4. **Redis keeps its data.** Redis service > confirm a volume is attached. Without one a Redis restart loses every
   game in progress.
5. **Uptime monitor.** Built in since 16 December 2026: the `status-check` Edge Function runs every minute (pg_cron
   job `status-check`) from Supabase, outside the game server and outside Vercel. It checks the website
   (`/tournaments/` answers 200), the game server (`/healthz` answers `"ok":true` and not `"outbox":-1`), Supabase
   sign-in and a database read, and the tournaments (next Nightly 7 scheduled; nothing still waiting 15 minutes
   after its start). Two failed checks in a row = down: one email, then one more when it recovers. Public page:
   `https://cloudmahjong.com/status/`. Alerts go to the `STATUS_TO` Edge Function secret.
   - Optional, covers Supabase itself being down: one free outside monitor (UptimeRobot or Better Stack) on
     `https://jmrtabokpufywnqryojw.supabase.co/functions/v1/status-check?heartbeat`, expecting 200. It answers 503
     when checks stopped running or something is down.
   - Send a test email: `select net.http_post(url := 'https://jmrtabokpufywnqryojw.supabase.co/functions/v1/status-check',
     headers := jsonb_build_object('content-type','application/json','x-status-key',
     (select decrypted_secret from vault.decrypted_secrets where name = 'status_check_key')), body := '{"test":true}');`
   - Crash reports: the game server reports its own crashes and unhandled rejections, and the next server reports
     one that died without shutting down (memory, killed). Website errors come from the `js_error` analytics
     events. Each crash is emailed the first time, then at most once a day while it keeps happening. All are in
     `app.crash_reports`; outages in `app.status_incidents`.
6. **Railway log alerts.** The server logs one JSON line per event. Alert on `"level":"error"`. The lines that matter
   most (crashes are already emailed, see 5): `hand lost`, `uncaught exception, restarting`, `unhandled rejection`, `redis`.
7. **Budget alerts** on Supabase, Railway and Vercel. Use alerts, not hard spending limits: a hard limit turns the
   service off in the middle of an event.
8. **Dashboard password.** Change it from the dashboard's Security section. The old one's hash is in the
   repository history.

## Changing the database

Until there is a pipeline, changes are pasted into the Supabase SQL editor. Every time:

1. The change is a file in `supabase/migrations/`, merged to main, with the database job green in CI.
2. Check `select version from supabase_migrations.schema_migrations order by 1 desc limit 5;` so nothing is skipped
   or applied twice.
3. Paste the file from GitHub (raw view). When the editor asks about row-level security on `app.*` tables, choose
   "Run without RLS": the `app` schema is not reachable from browsers.
4. Record it: `insert into supabase_migrations.schema_migrations (version, name) values ('<number>', '<name>');`
5. Never on an event night between 5 PM and 10 PM Pacific.

## Tournament night

The Nightly 7 starts at 7:00 PM Pacific.

**From 5 PM: freeze.** No merges to main, no database changes, no Railway or Supabase setting changes until the
event has settled. If a fix cannot wait, one person makes it and says so first.

**6:30 PM checks** (five minutes):

- [ ] `/healthz` is `ok`, `outbox` is 0, `writeFailures` is not climbing.
- [ ] The Tournaments page shows tonight's event with a player count.
- [ ] Sign in on a phone and a laptop; join the event on one of them.
- [ ] Post one line in the tournament chat and see it on the other device.
- [ ] Railway memory is well under the plan's limit. Supabase database size is under 70% of the plan.
- [ ] Someone is named as on watch, with the monitor's alerts on their phone.

**During play.** Watch `/healthz` (`rooms` should match the tables in play) and the chat. Expect a short pause of a
few seconds if the server restarts: tables are rebuilt from Redis and players reconnect by themselves.

**After.** Confirm the event shows as completed with results, and that `outbox` returned to 0. Then lift the freeze.

## When something breaks

| What you see | Likely cause | Do this |
| --- | --- | --- |
| Tables freeze for everyone, `/healthz` does not answer | Game server down | Railway > service > Deployments. If it is restarting, wait one minute: tables come back. If the newest deploy is failing, press Redeploy on the last good one |
| Tables froze right after a merge | A bad deploy | Railway > Deployments > last good one > Redeploy. Then revert the merge on GitHub |
| `/healthz` shows `outbox` climbing or `writeFailures` rising | Database unreachable or refusing writes | Play continues and hands wait in Redis. Check Supabase status and database size. Do not restart Redis: the waiting hands are in it |
| `"outbox":-1`, or new rooms cannot be made | Redis down | Railway > Redis > restart. Games in progress are lost if Redis had no volume |
| Pages load but show no events or sign-in fails | Supabase down or paused | status.supabase.com, then the project's dashboard. Tell players (below) |
| Website does not load at all | Vercel or DNS | Vercel > Deployments > promote the previous deployment. Check Cloudflare DNS has not changed |
| Analytics stopped recording | The size guard paused it, or a flood hit the limits | `select * from app.analytics_caps;` and `select * from app.analytics_counters where kind = 'day' order by bucket desc limit 3;` Free space or raise the limit, then `update app.analytics_caps set paused = false;` |
| Dashboard says locked | Five wrong passwords from your address, or 200 from everywhere | Wait 15 minutes, or `delete from app.dashboard_login_failures;` in the SQL editor |
| Many connections refused (`refused` climbing) | A flood, or many real players behind one address | Raise `MAX_SOCKETS_PER_ADDRESS` or `MAX_SOCKETS` in Railway variables (this restarts the server) |
| Abuse in chat | | `delete from public.tournament_chat where id = <id>;` in the SQL editor |

**Stopping an event.** If play cannot continue fairly, an organizer sets the event to cancelled in the admin console
(`/admin/`). Entries stay on record. Decide in advance who may make that call.

**Telling players.** Say what happened, what happens to tonight's results, and when the next event is, in the
tournament chat and on the social accounts. Do it within ten minutes; silence costs more than the outage.

## Restoring the database

Practise this once before it is needed, and time it.

1. Supabase > Database > Backups > pick the backup > Restore. The project is offline while it restores, and
   everything after the backup is gone.
2. Stop the game server first (Railway > service > remove the deployment or scale to zero), so it does not write
   stale results into the restored database. Start it again after.
3. Check the newest rows in `public.ledger`, `public.entries` and `public.hands` against what you expect, and that
   `supabase_migrations.schema_migrations` matches the repository.
4. Finished hands that were still in the Redis outbox are written again when the server starts; each is keyed on game
   and hand number, so none is counted twice.
