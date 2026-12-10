-- Reset password on an admin's row of People, for the owner only (Gianni, 2026-12-10, after an admin was locked out and his
-- row had no Reset password: "yes" to "Reset password on admin rows of People, for you only? You can already do this in the
-- BA app"). Applied from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs <this file>; never by the Pipeline deploy.
-- The owner list holds addresses set from his Mac, never in this repo. A listed address counts only while its login is the BA
-- app's admin of every region (profiles.role 'admin', no region, active), who can already set any password there
-- (admin-reset-ba-password), so this adds no power. cult-account's Reset password then skips the guard that keeps admins' and
-- timesheet logins' passwords out of this app's hands (keepPassword) and the People listing; never the owner's own login.
create table if not exists public.cult_pw_owners (
  email text primary key check (email = lower(email) and email ~ '^[a-z0-9._%+-]+@wizardtrees\.com$'),
  added_at timestamptz not null default now()
);
alter table public.cult_pw_owners enable row level security;
revoke all on public.cult_pw_owners from public, anon, authenticated;

-- service-only: cult-account asks it about the caller
create or replace function public.cult_pw_owner_of(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from auth.users u
      join public.profiles p on p.id = u.id
      join public.cult_pw_owners o on o.email = lower(u.email)
    where u.id = p_user and p.role = 'admin' and coalesce(p.region, '') = '' and p.active is distinct from false)
$$;
revoke all on function public.cult_pw_owner_of(uuid) from public, anon, authenticated;
grant execute on function public.cult_pw_owner_of(uuid) to service_role;

-- the page: whether the person signed in is the owner (People then shows Reset password on admin rows too)
create or replace function public.cult_pw_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.cult_is_admin() and public.cult_pw_owner_of(auth.uid())
$$;
revoke all on function public.cult_pw_owner() from public, anon;
grant execute on function public.cult_pw_owner() to authenticated;
