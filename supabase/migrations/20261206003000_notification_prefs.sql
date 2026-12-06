-- Cloud Mahjong · reminders chosen at sign-up, and the welcome email's once-only mark.
--
--   notification_prefs   one row per full account: text reminders (with the phone number and the
--                        exact consent wording the player agreed to), calendar invite, language
--                        for emails and texts, and when the welcome email went out.
--
-- Players read their own row and change it only through set_notification_prefs(). The send-welcome
-- and nightly-reminders functions (supabase/functions) use the service role.
-- Both choices start OFF: the sign-up page shows them unticked, and texts need an explicit yes.

create table public.notification_prefs (
  user_id          uuid primary key references public.profiles (id) on delete cascade,
  sms_opt_in       boolean not null default false,
  phone_e164       text,
  sms_consent_at   timestamptz,          -- when the player ticked the box for this number
  sms_consent_text text,                 -- the words shown next to the box at that moment
  sms_confirmed_at timestamptz,          -- the "reminders are on" text went out
  sms_last_sent_on date,                 -- Pacific date of the last nightly reminder (no doubles)
  calendar_opt_in  boolean not null default false,
  lang             text not null default 'en',
  welcome_sent_at  timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint np_phone_format check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  constraint np_sms_needs_phone check (not sms_opt_in or (phone_e164 is not null and sms_consent_at is not null)),
  constraint np_lang check (lang in ('en', 'zh-Hans', 'yue')),
  constraint np_consent_text_len check (char_length(sms_consent_text) <= 600)
);
create index notification_prefs_sms on public.notification_prefs (sms_last_sent_on) where sms_opt_in;

create trigger notification_prefs_touch before update on public.notification_prefs
  for each row execute function app.touch_updated_at();

alter table public.notification_prefs enable row level security;
revoke all on public.notification_prefs from anon, authenticated;
grant select on public.notification_prefs to authenticated;
grant all on public.notification_prefs to service_role;
create policy notification_prefs_own on public.notification_prefs
  for select to authenticated using (user_id = auth.uid());

-- Saves the player's choices. Turning texts on needs a phone number in +E.164 form and the consent
-- wording; turning them off forgets the number. A new number starts a new consent and a new
-- confirmation text.
create function public.set_notification_prefs(
  p_sms boolean,
  p_phone text default null,
  p_calendar boolean default false,
  p_lang text default null,
  p_consent_text text default null
) returns public.notification_prefs
language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := app.require_full_account();
  v_old  public.notification_prefs;
  v_row  public.notification_prefs;
  v_lang text := coalesce(p_lang, 'en');
  v_new_number boolean;
begin
  if coalesce(p_sms, false) then
    if p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$' then
      raise exception 'invalid phone number' using errcode = '22023', hint = 'use +E.164, e.g. +14155550123';
    end if;
    if nullif(btrim(coalesce(p_consent_text, '')), '') is null then
      raise exception 'consent wording required for text reminders' using errcode = '22023';
    end if;
  end if;
  if v_lang not in ('en', 'zh-Hans', 'yue') then v_lang := 'en'; end if;

  select * into v_old from public.notification_prefs where user_id = v_uid;
  v_new_number := coalesce(p_sms, false)
    and (v_old.user_id is null or not v_old.sms_opt_in or v_old.phone_e164 is distinct from p_phone);

  insert into public.notification_prefs as n
    (user_id, sms_opt_in, phone_e164, sms_consent_at, sms_consent_text, calendar_opt_in, lang)
  values
    (v_uid, coalesce(p_sms, false), case when p_sms then p_phone end,
     case when p_sms then now() end, case when p_sms then left(p_consent_text, 600) end,
     coalesce(p_calendar, false), v_lang)
  on conflict (user_id) do update set
    sms_opt_in       = excluded.sms_opt_in,
    phone_e164       = excluded.phone_e164,
    sms_consent_at   = case when v_new_number then now() when excluded.sms_opt_in then n.sms_consent_at end,
    sms_consent_text = case when v_new_number then excluded.sms_consent_text when excluded.sms_opt_in then n.sms_consent_text end,
    sms_confirmed_at = case when v_new_number or not excluded.sms_opt_in then null else n.sms_confirmed_at end,
    calendar_opt_in  = excluded.calendar_opt_in,
    lang             = excluded.lang
  returning * into v_row;
  return v_row;
end $$;
revoke all on function public.set_notification_prefs(boolean, text, boolean, text, text) from public, anon;
grant execute on function public.set_notification_prefs(boolean, text, boolean, text, text) to authenticated;

-- For the nightly-reminders function (service role): who gets tonight's text. Marks them as sent
-- in the same statement, so two runs at once cannot text anyone twice.
create function app.claim_sms_reminders(p_day date, p_limit int default 500)
returns table (user_id uuid, phone_e164 text, lang text)
language sql security definer set search_path = '' as $$
  update public.notification_prefs n set sms_last_sent_on = p_day
  where n.user_id in (
    select user_id from public.notification_prefs
    where sms_opt_in and phone_e164 is not null
      and (sms_last_sent_on is null or sms_last_sent_on < p_day)
    order by user_id limit p_limit
    for update skip locked)
  returning n.user_id, n.phone_e164, n.lang
$$;
revoke all on function app.claim_sms_reminders(date, int) from public, anon, authenticated;
grant usage on schema app to service_role;
grant execute on function app.claim_sms_reminders(date, int) to service_role;

-- A public wrapper so the function can reach it through PostgREST (only the service role may).
create function public.claim_sms_reminders(p_day date, p_limit int default 500)
returns table (user_id uuid, phone_e164 text, lang text)
language sql security definer set search_path = '' as $$
  select * from app.claim_sms_reminders(p_day, p_limit)
$$;
revoke all on function public.claim_sms_reminders(date, int) from public, anon, authenticated;
grant execute on function public.claim_sms_reminders(date, int) to service_role;
