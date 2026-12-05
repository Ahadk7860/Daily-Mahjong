-- Local development seed (runs on `supabase db reset`, never on the hosted project).

-- Staff can use admin functions without enrolling a TOTP factor locally.
update app.config set require_staff_mfa = false;

-- One open tournament so the lobby and registration flow have something to show.
insert into public.tournaments (name, status, start_at, reg_opens_at, entry_cents, cut_bps,
                                min_players, max_players)
values ('Local Test Night', 'registration', now() + interval '2 days', now() - interval '1 hour',
        2000, 1000, 4, 64);

-- To make yourself admin locally after signing in once:
--   insert into public.user_roles (user_id, role)
--   select id, 'admin' from auth.users where email = 'you@example.com';
