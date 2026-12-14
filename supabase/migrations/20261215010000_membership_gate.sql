-- membership_gate(): one small public answer for pages that are members-only (Learn and practice
-- against bots). It says whether the members-only switch is on and whether the caller is a member.
-- Signed-out visitors may call it too: they get member = false. It reveals nothing about anyone else.

create function public.membership_gate()
returns table (required boolean, member boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select c.membership_required from app.config c limit 1), false),
         (select auth.uid()) is not null and app.is_member((select auth.uid()));
$$;

revoke all on function public.membership_gate() from public;
grant execute on function public.membership_gate() to anon, authenticated;
