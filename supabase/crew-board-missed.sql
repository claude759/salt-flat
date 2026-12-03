-- crew-board-missed.sql: days Gusto paid outside its time tracking, on the Timesheet app (Gianni 2026-12-02: "make sure it
-- shows up on the timsheet app too"). Such a day is a line on the CA labor board (distro_shifts) whose source_id starts
-- 'gusto-missed:' (one per roster person and day): a day someone worked that no payroll paid, entered on the board and paid
-- later on a Gusto off-cycle payroll. Gusto's time tracking never gets that day, so ts_days never has it.
--
-- crew_board_missed(p_from, p_to) returns each such line as the Gusto person it belongs to, to whoever may see that person's
-- Gusto days:
--   - the person: the one California Gusto person (ts_people, active or not) whose name is the name or an alias of the line's
--     roster person, by crew_view_autofill's rule (supabase/crew-view-auto.sql: crew_name_key; an alias of one word is that
--     first name with the roster's last name; more words after the name in Gusto are allowed). None, or more than one (a
--     namesake who has left counts): the line has no company, and only a Timesheet admin gets it.
--   - who: ts_can_view(company, department, employee_uuid), the ts_days rule (supabase/ts-view-grants.sql): an admin, a
--     company or department grant, or a view given to them that holds the person or their department. A Google sign-in with
--     an active ts_access row only, like the Timesheet app; is_staff alone is never enough.
--   - what: hours only. Never rate, total, roster_id, source_id, photo_path or who entered it, and a note that names a
--     dollar figure ($ then a digit) comes back null. period: the pay period it was paid with (the line's pay_period, else
--     the one its day falls in: crew_row_period), so the page can give that payroll's check date. on_gusto: Gusto's time
--     tracking has a day for that person on that date too (it may be paid twice).
-- These lines are never crew lines (crew_row_is_crew refuses a 'gusto-' source_id): crew_board, the lock and the crew pay
-- totals don't see them, and this file leaves all of those as they are.
--
-- No names, emails or ids in this file: the repo is public.
-- Not a pipeline_* file: apply from Gianni's Mac with node ~/claude-sql/run-sql-ca.mjs supabase/crew-board-missed.sql
-- (it runs as postgres, so the definer reads past row security, like crew_board). Safe to run again. Then run
-- supabase/crew-board-missed-verify.sql the same way (it rolls itself back) and check every row says pass.

do $$ begin
  if to_regclass('public.distro_shifts') is null or to_regclass('public.distro_roster') is null
     or to_regclass('public.ts_people') is null or to_regclass('public.ts_days') is null
     or to_regclass('public.ts_access') is null or to_regclass('public.ts_companies') is null
     or to_regprocedure('public.ts_my_email()') is null or to_regprocedure('public.ts_can_view(text,text,text)') is null
     or to_regprocedure('public.crew_name_key(text)') is null
     or to_regprocedure('public.crew_row_period(public.distro_shifts)') is null then
    raise exception 'Apply supabase/ts-view-grants.sql, crew-hours.sql and crew-view-auto.sql first';
  end if;
end $$;

create or replace function public.crew_board_missed(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $fn$
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception 'bad_range: from % to %', p_from, p_to;
  end if;
  -- a Timesheet sign-in (an active ts_access row for ts_my_email: a Google sign-in, or one marked app_signin), else nothing
  if not exists (select 1 from ts_access a where a.email = public.ts_my_email() and a.active) then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', s.id, 'kind', 'gusto_missed', 'work_date', s.work_date,
             'region', g.region, 'company', g.company, 'employee_uuid', g.employee_uuid, 'department', g.department,
             'employee_name', coalesce(g.name, nullif(btrim(concat_ws(' ', s.first, s.last)), '')),
             'board_name', nullif(btrim(concat_ws(' ', s.first, s.last)), ''),
             'site', s.company, 'category', s.category,
             'clock_in', to_char(s.clock_in, 'HH24:MI'), 'clock_out', to_char(s.clock_out, 'HH24:MI'),
             'break_minutes', s.break_minutes, 'hours', s.hours, 'people', s.people,
             'period', public.crew_row_period(s),
             'note', case when s.note ~ '[$][[:space:]]*[0-9]' then null else nullif(btrim(s.note), '') end,
             'on_gusto', g.company is not null and exists (select 1 from ts_days d
                                                            where d.company = g.company and d.employee_uuid = g.employee_uuid
                                                              and d.work_date = s.work_date))
           order by s.work_date, coalesce(g.name, s.last, s.first), s.clock_in, s.id)
      from distro_shifts s
      left join lateral (
        select m.company, m.employee_uuid, m.department, m.name, m.region
          from (select x.*, count(*) over () as n
                  from (
                    -- the California Gusto people named like the line's roster person (crew_view_autofill's keys)
                    select distinct p.company, p.employee_uuid, p.department, p.name, c.region
                      from distro_roster r
                      cross join lateral (
                        select public.crew_name_key(r.first || ' ' || r.last) as key
                         where public.crew_name_key(r.first) is not null and public.crew_name_key(r.last) is not null
                        union
                        select public.crew_name_key(case when public.crew_name_key(a) like '% %' then a else a || ' ' || coalesce(r.last, '') end)
                          from unnest(coalesce(r.aliases, '{}'::text[])) a
                         where public.crew_name_key(a) is not null
                           and (public.crew_name_key(a) like '% %' or public.crew_name_key(r.last) is not null)) k
                      join ts_people p on public.crew_name_key(p.name) = k.key
                                       or left(public.crew_name_key(p.name), length(k.key) + 1) = k.key || ' '
                      join ts_companies c on c.key = p.company and c.region = 'CA'
                     where r.id = s.roster_id and k.key is not null
                       and coalesce(btrim(p.employee_uuid), '') <> '') x) m
         -- exactly one match, active or not; none or several: no person (admins only)
         where m.n = 1) g on true
     where s.work_date between p_from and p_to
       and s.source_id like 'gusto-missed:%'
       and coalesce(s.company, '') <> 'WTNY'
       and public.ts_can_view(g.company, coalesce(g.department, 'No department'), g.employee_uuid)), '[]'::jsonb);
end $fn$;
revoke all on function public.crew_board_missed(date, date) from public, anon;
grant execute on function public.crew_board_missed(date, date) to authenticated;

notify pgrst, 'reload schema';

-- Post-apply checks (all read-only):
--   select p.oid::regprocedure, p.prosecdef, pg_get_userbyid(p.proowner), p.proconfig, p.proacl
--     from pg_proc p where p.proname = 'crew_board_missed';
--   -- definer, owned by postgres, search_path=public, EXECUTE for authenticated and not anon
--   then run supabase/crew-board-missed-verify.sql: every row pass = true, and it rolls back.
