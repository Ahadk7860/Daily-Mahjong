# Supabase: accounts, saved progress, tournaments and money records

Everything that must outlast a table lives here: sign-in, profiles, finished hands, stats,
tournaments, entries, the ledger and the audit log (build plan, Phase 1 and the Data model).
Live table state stays in the game server and Redis.

## Run it locally

```sh
cp supabase/.env.example supabase/.env      # Google keys optional for local work
npx supabase start                          # needs Docker
npx supabase db reset                       # applies migrations + seed.sql
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/tests/rls_test.sql
```

No Docker? `supabase/tests/run-local-pg.sh` runs every migration and the access tests against
any plain Postgres 15+ using a small stub of Supabase's `auth` schema.

Local auth: guests and email links work out of the box (emails land in Mailpit at
http://127.0.0.1:54324). Google needs real OAuth keys in `supabase/.env`. Captcha is off locally.
`seed.sql` turns off the staff two-factor rule locally and adds one open test tournament.

## Tables

| Table | Who reads | Who writes |
| --- | --- | --- |
| `profiles` (display name, avatar, guest flag) | everyone | owner: `display_name`, `avatar` only |
| `profiles_private` (Venmo, Zelle, birth date, country, state, settings) | owner, staff | owner (birth date once; staff after) |
| `user_roles` (`organizer`, `admin`) | owner, staff | `admin_set_role()` |
| `games`, `game_seats`, `hands` | players who sat in the game, staff | game server (`record_hand()`) |
| `player_stats` | owner, staff | `record_hand()` |
| `tournaments` | everyone (except drafts) | staff functions |
| `entries` | owner, staff | player and staff functions |
| `ledger`, `ledger_status_events` | owner, staff | staff functions; **append-only** |
| `payment_imports`, `flags` | staff | game server / staff functions |
| `audit_log` | admins | every staff function; **append-only** |
| `app.player_ratings` | nobody (internal) | game server |

Additions to the plan's 11 tables: `user_roles` (roles out of the profile so players can never
grant themselves one), `ledger_status_events` (so ledger rows are never updated, even to change
status) and the internal `app.*` tables.

### Rules the database enforces

* Browsers never write games, hands, entries, ledger or roles directly. Those go through
  `SECURITY DEFINER` functions that check the caller, or the game server's service key.
* `ledger`, `ledger_status_events` and `audit_log` reject UPDATE, DELETE and TRUNCATE from every
  role, including the table owner. Corrections are new `adjustment` rows with a note.
* Staff powers (reads and writes) need a two-factor (`aal2`) session. `app.config.require_staff_mfa`
  controls this; it is on in production and off in the local seed.
* Display names: 3–16 letters, digits or `_`, unique ignoring case, filtered against
  `app.blocked_name_fragments` (add words there).
* Venmo handle unique across accounts. 18+ checked from the birth date at tournament entry.
* `record_hand()` is idempotent on (game, hand number), requires deltas summing to zero, and
  requires `seed_hash = sha256(seed)`.
* Money is integer cents, signed the same way as `packages/payouts` (`ledger.ts`): money in to
  the event is positive (`entry`, `ticket`, `added`, `overlay`), money out is negative (`refund`,
  `prize`, `house_cut`), `adjustment` is either and needs a note. A settled event nets to zero.
  Status moves follow the package too: pending → confirmed | sent, sent → received.

## Functions

Game server (service role): `record_hand(...)`, plus direct inserts into `games`, `game_seats`,
`flags`, `payment_imports`. Result JSON for `record_hand`:
`{ "winner": 0-3|null, "self_draw": bool, "discarder": 0-3|null, "faan": int, ...anything else }`.

Players: `register_for_tournament`, `withdraw_from_tournament`, `check_in`, `mark_prize_received`,
`my_recent_hands`, `create_guest_merge_token`, `merge_guest_account`.

Public (anon): `tournament_field` (seat counts), `tournament_results` (completed events).

Staff (audited, aal2): `staff_create_tournament`, `staff_set_tournament_status`,
`staff_confirm_payment`, `staff_set_entry_status`, `staff_set_entry_result`, `staff_add_ledger`,
`staff_set_ledger_status`, `staff_review_flag`, `admin_set_role` (admin only).

Views: `ledger_current` (each ledger row with its latest status) and `tournament_balances`
(per-type totals and `net_cents`, matching `eventBalance()` in the payouts package).

## Guests and upgrades

Every visitor gets a Supabase anonymous user on first visit; a profile, private row and stats row
are created automatically. Signing in with Google (`linkIdentity`) or an email link
(`updateUser({ email })`) upgrades the same user, so nothing moves. If that Google account or
email already has an account, the client saves a one-time merge token as the guest, signs in, and
calls `merge_guest_account(token)`, which moves seats, hosted games and stats.
`lib/account/auth.js` does all of this.

## Game server notes

* Verify the player's JWT from the `hello` message against the project's JWKS
  (`<SUPABASE_URL>/auth/v1/.well-known/jwks.json`, e.g. with `jose`), or call
  `supabase.auth.getClaims(token)`. Reject `is_anonymous: true` for tournament tables.
* Use the service-role key only on the server. Write over HTTPS RPC (`/rest/v1/rpc/record_hand`)
  or the pooled connection, never one connection per table.

## Going to production

1. Create the Supabase project (US region), then `npx supabase link --project-ref <ref>` and
   `npx supabase db push`. `seed.sql` is not pushed.
2. Dashboard → Authentication: enable Anonymous sign-ins and Manual linking; add the Google
   provider; set the Site URL and redirect URLs (production domain, Vercel/Cloudflare previews);
   turn on Turnstile under Attack Protection with the secret key; enable TOTP MFA.
3. Set custom SMTP for email links (Supabase's built-in sender is rate limited to a few per hour).
4. Make the first admin in the SQL editor:
   `insert into public.user_roles (user_id, role) select id, 'admin' from auth.users where email = '...';`

## Reminders and the welcome email

Sign-up (`/join/`) offers two reminders, both unticked until the player ticks them: the Nightly 7
on their calendar, and a text a little before 7 PM Pacific. They are saved with
`set_notification_prefs()` into `notification_prefs` (migration `20261206003000`), with the
phone number and the exact consent wording for texts.

Two functions in `supabase/functions` do the sending:

| Function | Called by | Does |
| --- | --- | --- |
| `send-welcome` | the browser, right after sign-up | the welcome email once per new account (Resend), with the repeating `.ics` invite attached if the player asked for the calendar; the "reminders are on" text if they asked for texts (Twilio) |
| `nightly-reminders` | pg_cron, hourly at :45 | in the 6 PM Pacific hour, one text to each opted-in number, at most once per night |

Nothing is sent until the secret `NOTIFY_LIVE` is `on`. With `NOTIFY_ALLOWLIST` set (comma-separated
emails and `+E.164` numbers), only those get anything: use it for the first real test. The email
template lives in `lib/notify/welcome-email.js`; `npm run build` copies it (and `lib/calendar.js`)
into `supabase/functions/_shared/`, and `node scripts/preview-welcome-email.mjs` renders previews.

Setup, once:

```sh
npx supabase functions deploy send-welcome
npx supabase functions deploy nightly-reminders --no-verify-jwt
npx supabase secrets set RESEND_API_KEY=… TWILIO_ACCOUNT_SID=… TWILIO_AUTH_TOKEN=… \
  TWILIO_MESSAGING_SERVICE_SID=… CRON_SECRET=<long random> NOTIFY_ALLOWLIST=you@example.com,+14155550123
# when the test looks right: npx supabase secrets set NOTIFY_LIVE=on, then unset NOTIFY_ALLOWLIST
```

Then in the SQL editor (needs the `pg_cron` and `pg_net` extensions, and the same CRON_SECRET in Vault):

```sql
select vault.create_secret('<the CRON_SECRET value>', 'cron_secret');
select cron.schedule('nightly-reminders', '45 * * * *', $$
  select net.http_post(
    url := 'https://jmrtabokpufywnqryojw.supabase.co/functions/v1/nightly-reminders',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb)
$$);
```

US texts need the sending number verified with carriers first (Twilio toll-free verification, or
A2P 10DLC for a local number); until it is approved, Twilio blocks the messages. Twilio handles
STOP and HELP replies itself; a number that replied STOP is turned off here at the next send.
