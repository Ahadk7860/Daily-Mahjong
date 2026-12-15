-- New-user email digest for the team.
--
-- Every 4 hours pg_cron calls the Edge Function `new-user-digest`. The function asks
-- new_user_digest_peek() for the accounts created since the last digest, sends ONE email listing
-- them (nothing when there are none), then calls new_user_digest_commit() to move the high-water
-- mark. If the email fails the mark stays put, so those players are listed in the next digest.
-- House players are not auth accounts, and guest (anonymous) sessions are left out.

create extension if not exists pg_net;

create table if not exists app.new_user_digest_state (
  id         boolean primary key default true check (id),
  last_at    timestamptz not null,      -- every account created at or before this was reported
  updated_at timestamptz not null default now()
);
-- Start from now: accounts that already exist are not re-announced.
insert into app.new_user_digest_state (last_at) values (now()) on conflict (id) do nothing;

create table if not exists app.new_user_digest_log (
  id      bigserial primary key,
  sent_at timestamptz not null default now(),
  from_at timestamptz not null,
  to_at   timestamptz not null,
  players int not null,
  email_id text
);
alter table app.new_user_digest_state enable row level security;
alter table app.new_user_digest_log enable row level security;

-- Shared key between the cron job and the function, generated here and never shown.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'new_user_digest_key') then
    perform vault.create_secret(encode(gen_random_bytes(24), 'hex'), 'new_user_digest_key',
                                'pg_cron -> new-user-digest Edge Function');
  end if;
end $$;

create or replace function app.new_user_digest_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_key, '') <> '' and exists (
    select 1 from vault.decrypted_secrets where name = 'new_user_digest_key' and decrypted_secret = p_key);
$$;
revoke all on function app.new_user_digest_key_ok(text) from public, anon, authenticated;

-- Accounts created after the mark and up to now. Returns the cutoff to commit.
create or replace function public.new_user_digest_peek(p_key text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz;
  v_to   timestamptz := now();
begin
  if not app.new_user_digest_key_ok(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  select last_at into v_from from app.new_user_digest_state where id;
  return jsonb_build_object(
    'from', v_from,
    'to', v_to,
    'total_accounts', (select count(*) from auth.users u where not coalesce(u.is_anonymous, false)),
    'players', coalesce((
      select jsonb_agg(p order by p->>'joined_at')
      from (
        select jsonb_build_object(
          'joined_at', u.created_at,
          'username',  pr.display_name,
          'email',     u.email,
          'method',    coalesce(u.raw_app_meta_data->>'provider', 'email'),
          'heard_from', nullif(concat_ws(': ', to_jsonb(pp)->>'heard_from', to_jsonb(pp)->>'heard_from_detail'), ''),
          'channel',   v.channel,
          'source',    v.first_source,
          'medium',    v.first_medium,
          'campaign',  v.first_campaign,
          'referrer',  v.first_referrer,
          'landing',   v.first_path,
          'region',    v.region,
          'device',    v.device,
          'invited_by', coalesce(inv.display_name, vinv.display_name)
        ) as p
        from auth.users u
        left join public.profiles pr on pr.id = u.id
        left join public.profiles_private pp on pp.user_id = u.id
        left join lateral (
          select * from public.analytics_visitors av where av.user_id = u.id order by av.first_seen limit 1
        ) v on true
        left join lateral (
          select p2.display_name from public.invite_signups s join public.profiles p2 on p2.id = s.inviter_id
          where s.user_id = u.id order by s.at limit 1
        ) inv on true
        left join public.profiles vinv on vinv.id = v.invited_by
        where u.created_at > v_from and u.created_at <= v_to
          and not coalesce(u.is_anonymous, false)
      ) x
    ), '[]'::jsonb));
end $$;

create or replace function public.new_user_digest_commit(p_key text, p_from timestamptz, p_to timestamptz,
                                                         p_players int, p_email_id text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.new_user_digest_key_ok(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  update app.new_user_digest_state set last_at = greatest(last_at, p_to), updated_at = now() where id;
  if p_players > 0 then
    insert into app.new_user_digest_log (from_at, to_at, players, email_id) values (p_from, p_to, p_players, p_email_id);
  end if;
end $$;

revoke all on function public.new_user_digest_peek(text) from public, anon, authenticated;
revoke all on function public.new_user_digest_commit(text, timestamptz, timestamptz, int, text) from public, anon, authenticated;
grant execute on function public.new_user_digest_peek(text) to service_role;
grant execute on function public.new_user_digest_commit(text, timestamptz, timestamptz, int, text) to service_role;

-- Every 4 hours on the hour (UTC 00, 04, 08, 12, 16, 20 = 4 PM, 8 PM, 12 AM, 4 AM, 8 AM, 12 PM Pacific).
select cron.unschedule(jobid) from cron.job where jobname = 'new-user-digest';
select cron.schedule('new-user-digest', '0 */4 * * *', $cron$
  select net.http_post(
    url := 'https://jmrtabokpufywnqryojw.supabase.co/functions/v1/new-user-digest',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-digest-key', (select decrypted_secret from vault.decrypted_secrets where name = 'new_user_digest_key')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000)
$cron$);
