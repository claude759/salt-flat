-- Timesheets inside the Cultivation app, on that app's own sign-in (Gianni, 2026-12-03: asked whether the Timesheet app should
-- keep its Google-only sign-in on a Timesheets page in the Cultivation app, "so raul doesn't have to log into a separate app
-- just to check/fix the timesheets", he answered "Use app sign-in"). Apply after ts-ca-timesheets.sql, ts-view-grants.sql and
-- crew-hours.sql (this file replaces their ts_my_email, ts_is_admin, ts_me and crew_me).
--
-- Two identities from here on:
--   ts_google_email()  the rule before this file: the sync account, or a Google sign-in (a Google OAuth session with a Google
--                      identity in the wizardtrees.com Workspace). Admin rights (Admin: who sees what) and Crew hours (enter,
--                      submit, approve, reopen) keep it: a password sign-in never manages access or approves crew pay.
--   ts_my_email()      that, or a password sign-in when the person's ts_access row is marked app_signin and the Cultivation app
--                      counts the session: cult_can_view() (a Wizard Trees login whose session is still open, so Sign out
--                      everywhere on that app's People page ends it, not removed there, and allowed to open that app). It opens
--                      the person's views and grants, and fixing those hours, as their Google sign-in does.
-- The trade-off he chose: a BA-app admin can set any login's password, so a sign-in marked app_signin is only as safe as its
-- password (the Cultivation app's own Reset password refuses such a login: supabase/functions/cult-account). Nobody unmarked
-- changes: without app_signin a password session still gets null.
--
-- Applied from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs supabase/ts-app-signin.sql. Who has app_signin is set there too
-- (ts_access rows are email addresses, which never go in this repo). Safe to run again.

alter table public.ts_access add column if not exists app_signin boolean not null default false;

create or replace function public.ts_google_email()
returns text language sql stable security definer set search_path = public as $$
  select lower(u.email)::text from auth.users u
   where u.id = auth.uid() and u.email_confirmed_at is not null
     and (lower(u.email) = 'automation@wizardtrees.com'
          or ((coalesce(u.raw_app_meta_data->'providers', '[]'::jsonb) @> '["google"]'::jsonb
               or u.raw_app_meta_data->>'provider' = 'google')
              and coalesce(auth.jwt()->'amr', '[]'::jsonb) @> '[{"method": "oauth"}]'::jsonb
              and exists (select 1 from auth.identities i
                           where i.user_id = u.id and i.provider = 'google'
                             and lower(i.identity_data->>'email') = lower(u.email)
                             and lower(i.identity_data->'custom_claims'->>'hd') = 'wizardtrees.com')))
   limit 1
$$;
revoke all on function public.ts_google_email() from public, anon, authenticated;
grant execute on function public.ts_google_email() to authenticated;

create or replace function public.ts_my_email()
returns text language sql stable security definer set search_path = public as $$
  select coalesce(public.ts_google_email(),
    -- the Cultivation app's sign-in, for a sign-in marked app_signin, while that app counts the session
    (select lower(u.email)::text from auth.users u
      where u.id = auth.uid() and u.email_confirmed_at is not null
        and exists (select 1 from public.ts_access a where a.email = lower(u.email) and a.active and a.app_signin)
        and public.cult_can_view()
      limit 1))
$$;
revoke all on function public.ts_my_email() from public, anon, authenticated;
grant execute on function public.ts_my_email() to authenticated;   -- needed by the RLS policies

-- Admin (who sees what, every company) only with Google: a password someone set never manages access
create or replace function public.ts_is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.ts_access a
                  where a.email = public.ts_google_email() and a.active and a.is_admin)
$$;
revoke all on function public.ts_is_admin() from public, anon, authenticated;
grant execute on function public.ts_is_admin() to authenticated;

-- the page's own picture of the sign-in: is_admin follows ts_is_admin (Google only), the rest as before
create or replace function public.ts_me()
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (select public.ts_my_email() as email),
       acc as (select a.active, a.is_admin from public.ts_access a, me where a.email = me.email)
  select jsonb_build_object(
    'email',    (select email from me),
    'active',   coalesce((select active from acc), false),
    'is_admin', public.ts_is_admin(),
    'grants',   case when coalesce((select active from acc), false) then
                  coalesce((select jsonb_agg(jsonb_build_object('company', g.company, 'department', g.department)
                                             order by g.company, g.department)
                              from public.ts_grants g, me where g.email = me.email), '[]'::jsonb)
                else '[]'::jsonb end,
    'views',    case when coalesce((select active from acc), false) then
                  coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label, 'sort', v.sort)
                                             order by v.sort, v.label, v.id)
                              from public.ts_view_grants vg
                              join public.ts_views v on v.id = vg.view_id
                              join me on vg.email = me.email), '[]'::jsonb)
                else '[]'::jsonb end)
$$;
revoke all on function public.ts_me() from public, anon, authenticated;
grant execute on function public.ts_me() to authenticated;

-- Crew hours (enter, submit, approve, reopen: crew_board's Fix too) only with Google, as before
create or replace function public.crew_me()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('can_enter', a.can_enter, 'can_approve', a.can_approve, 'email', a.email)
       from crew_hours_access a
      -- a Google sign-in only (ts_google_email): a password someone set never opens these pages
      where a.email = public.ts_google_email() and a.active and is_staff()),
    jsonb_build_object('can_enter', false, 'can_approve', false));
$$;
revoke all on function public.crew_me() from public, anon;
grant execute on function public.crew_me() to authenticated;

notify pgrst, 'reload schema';
