-- Free-week reminder email.
--
-- Two days before a member's free week ends, the Edge Function `trial-reminders` sends them one
-- email saying when the plan starts, what it costs and how to cancel. pg_cron calls the function
-- every hour; trial_reminder_batch() lists who is due and trial_reminder_mark() records each email
-- once Resend has accepted it, so nobody is written to twice and a failed send is tried again.
-- Members who have already cancelled (cancel_at_period_end) are not written to.

create extension if not exists pg_net;

alter table public.memberships add column if not exists trial_reminded_at timestamptz;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'trial_reminder_key') then
    perform vault.create_secret(encode(gen_random_bytes(24), 'hex'), 'trial_reminder_key',
                                'pg_cron -> trial-reminders Edge Function');
  end if;
end $$;

create or replace function app.trial_reminder_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_key, '') <> '' and exists (
    select 1 from vault.decrypted_secrets where name = 'trial_reminder_key' and decrypted_secret = p_key);
$$;
revoke all on function app.trial_reminder_key_ok(text) from public, anon, authenticated;

-- Members on their free week whose week ends within the next 48 hours and who have not been written to.
create or replace function public.trial_reminder_batch(p_key text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.trial_reminder_key_ok(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', u.email, 'name', p.display_name,
                                        'plan', m.plan, 'trial_end', m.trial_end) order by m.trial_end)
    from public.memberships m
    join auth.users u on u.id = m.user_id
    left join public.profiles p on p.id = m.user_id
    where m.status = 'trialing' and m.trial_reminded_at is null and not m.cancel_at_period_end
      and m.trial_end > now() and m.trial_end <= now() + interval '48 hours'
      and u.email is not null
    limit 200), '[]'::jsonb);
end $$;

create or replace function public.trial_reminder_mark(p_key text, p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.trial_reminder_key_ok(p_key) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.memberships set trial_reminded_at = now() where user_id = p_user_id and trial_reminded_at is null;
end $$;

revoke all on function public.trial_reminder_batch(text) from public, anon, authenticated;
revoke all on function public.trial_reminder_mark(text, uuid) from public, anon, authenticated;
grant execute on function public.trial_reminder_batch(text) to service_role;
grant execute on function public.trial_reminder_mark(text, uuid) to service_role;

-- Every hour, at ten past.
select cron.unschedule(jobid) from cron.job where jobname = 'trial-reminders';
select cron.schedule('trial-reminders', '10 * * * *', $cron$
  select net.http_post(
    url := 'https://jmrtabokpufywnqryojw.supabase.co/functions/v1/trial-reminders',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-reminder-key', (select decrypted_secret from vault.decrypted_secrets where name = 'trial_reminder_key')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000)
$cron$);
