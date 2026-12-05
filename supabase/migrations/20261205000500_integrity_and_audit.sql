-- Mahjong8 · Integrity review queue and the append-only audit log.

create table public.flags (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind ~ '^[a-z_]{3,40}$'),  -- e.g. seating_pattern, shared_ip
  user_ids      uuid[] not null check (cardinality(user_ids) >= 1),
  tournament_id uuid references public.tournaments (id) on delete set null,
  evidence      jsonb not null default '{}',
  status        text not null default 'open' check (status in ('open', 'dismissed', 'actioned')),
  created_at    timestamptz not null default now(),
  reviewed_by   uuid references auth.users (id) on delete set null,
  reviewed_at   timestamptz,
  review_note   text check (char_length(review_note) <= 1000)
);
create index flags_open_idx on public.flags (created_at) where status = 'open';
create index flags_users_idx on public.flags using gin (user_ids);

create table public.audit_log (
  id       bigint generated always as identity primary key,
  actor_id uuid references auth.users (id) on delete set null,
  action   text not null check (action ~ '^[a-z_.]{3,60}$'),
  target   text,                 -- e.g. 'entry:<uuid>', 'ledger:42', 'user:<uuid>'
  before   jsonb,
  after    jsonb,
  at       timestamptz not null default now()
);
create index audit_log_at_idx on public.audit_log (at desc);
create index audit_log_target_idx on public.audit_log (target);

create trigger audit_log_no_update before update or delete on public.audit_log
  for each row execute function app.forbid_change();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function app.forbid_change();

-- Every staff function calls this. Also callable by the game server (service role) for
-- automated actions such as auto-confirmed CSV matches.
create function app.audit(p_action text, p_target text, p_before jsonb, p_after jsonb)
returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_id, action, target, before, after)
  values (auth.uid(), p_action, p_target, p_before, p_after)
$$;
revoke execute on function app.audit(text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function app.audit(text, text, jsonb, jsonb) to service_role;

alter table public.flags enable row level security;
alter table public.audit_log enable row level security;

create policy flags_select on public.flags for select to authenticated
  using ((select app.is_staff()));
create policy audit_log_select on public.audit_log for select to authenticated
  using ((select app.is_admin()));

revoke all on public.flags, public.audit_log from anon, authenticated;
grant select on public.flags, public.audit_log to authenticated;
revoke update, delete, truncate on public.audit_log from service_role;
