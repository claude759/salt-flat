-- Verification for supabase/crew-board-missed.sql (the Timesheet app's days paid by Gusto off-cycle: CA labor board lines
-- marked gusto-missed, read as the Gusto person they belong to; Gianni 2026-12-02).
--
-- One transaction that ROLLS BACK, in the harness of supabase/ts-view-grants-verify.sql: it writes throwaway rows (synthetic
-- Gusto people "Test Gm ...", uuids 'zz-gm-...', a temporary NY company 'zz_gm_ny', roster people on the team 'Zz Gm Team'
-- (never Norma's, so crew_view_autofill adds nobody), board lines dated January 2001 with ids 'e1e1e1e1-0001-...', views
-- 'zz-gm-...'), plays each identity, records what each one gets, returns one pass/fail table, and undoes everything. Run it
-- with write access as the project owner (node ~/claude-sql/run-sql-ca.mjs supabase/crew-board-missed-verify.sql, or the SQL
-- editor) after crew-board-missed.sql; the last result set is the pass/fail table. Every row must say pass = true.
--
-- Identities (real auth.users rows are needed only for gianni@ and automation@, looked up by email; each session carries a
-- JWT amr 'oauth' unless a check says otherwise, and automation@ always signs in with a password):
--   anon, a stranger (a signed-in sub with no auth.users and no ts_access row), automation@ (the sync account), the admin
--   (gianni@, Google, an active admin row), the same account demoted to a manager with views and grants (rolled back), its
--   password and OTP sessions, the account turned off, and a Google sign-in with no ts_access row at all.
--
-- The roster people, the Gusto people their names reach, and their board lines (L1 to L15; every L line is gusto-missed
-- unless it says otherwise):
--   R1  Test Gm Alpha     filifera zz-gm-1 (Zz Gm Crew)            L1 (a pay_period, an hours note), L2 (no pay_period, a $ note,
--                                                                   Gusto has that day too); L12 a Gusto copy line, L13 at WTNY,
--                                                                   L14 a plain board line: never returned
--   R2  Bravo Zzgm        slane zz-gm-2 (Zz Gm Pack), by its alias "Test Gm Bravo"                L3 ($ then a space then digits)
--   R3  Test Gm Charlie   imperial zz-gm-3 (Zz Gm Grow)                                           L4 (a $ sign, no figure: kept)
--   R4  Test Gm Delta     two active people: filifera zz-gm-4 and slane zz-gm-5                    L5: no person, admin only
--   R5  Test Gm Echo      active filifera zz-gm-6, and slane zz-gm-7 who has left                  L6: two matches: no person, admin only
--   R6  Test Gm Foxtrot   only filifera zz-gm-8, who has left                                      L7: that person
--   R7  Test Gm Golf      wafgus zz-gm-9 "Test Gm Golf Extra" (more words after the name)          L8
--   R8  Test Gm Hotel     nobody                                                                   L9: no person, admin only
--   R9  Juliet Gmtest     wafgus zz-gm-11 "Kílo Gmtest", by its one-word alias "Kilo" (an accent)  L11
--   R10 Test Gm Lima      only zz_gm_ny zz-gm-10 (a New York company)                              L10: no person, admin only
--   L15 a crew line (team "Norma zz gm", no roster person): crew_board's, never this read's

begin;

create temp table ts_v_results (
  seq serial primary key,
  test text not null,
  expected text not null,      -- a LIKE pattern (escape '!'); plain text means equal
  got text
) on commit drop;

-- Run p_sql as an identity and return its single value as text, or 'ERROR <sqlstate>: <message>' (the harness of
-- supabase/ts-view-grants-verify.sql). p_role null = as the script owner; 'anon' = no JWT; 'authenticated' + p_email = that
-- confirmed auth.users row; 'authenticated' + null email = a signed-in sub with no auth.users row. p_amr = the JWT's
-- sign-in method: null = 'password' for automation@, else 'oauth'; 'none' = no amr.
create function pg_temp.ts_v_as(p_role text, p_email text, p_sql text, p_amr text default null) returns text
language plpgsql as $f$
declare v_me text := current_user; v_sub text; v_claims text := ''; v_out text; v_amr text;
begin
  if p_role in ('authenticated', 'claims') then
    if p_email is null then
      v_sub := gen_random_uuid()::text;
    else
      select u.id::text into v_sub from auth.users u
       where lower(u.email) = lower(p_email) and u.email_confirmed_at is not null limit 1;
      if v_sub is null then raise exception 'verify needs a confirmed auth.users row for %', p_email; end if;
    end if;
    v_amr := coalesce(p_amr, case when lower(p_email) = 'automation@wizardtrees.com' then 'password' else 'oauth' end);
    v_claims := (jsonb_build_object('sub', v_sub, 'role', 'authenticated', 'aal', 'aal1')
                 || case when v_amr = 'none' then '{}'::jsonb
                         else jsonb_build_object('amr', jsonb_build_array(jsonb_build_object(
                                'method', v_amr, 'timestamp', extract(epoch from now())::bigint))) end)::text;
  end if;
  begin
    if p_role is not null then
      perform set_config('request.jwt.claims', v_claims, true);
      perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
      if p_role <> 'claims' then perform set_config('role', p_role, true); end if;
    end if;
    execute p_sql into v_out;
  exception when others then
    v_out := 'ERROR ' || sqlstate || ': ' || sqlerrm;   -- the failed statement's writes roll back
  end;
  perform set_config('role', v_me, true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return coalesce(v_out, '(null)');
end $f$;

create function pg_temp.ts_v(p_test text, p_role text, p_email text, p_sql text, p_expected text,
                             p_amr text default null) returns void
language sql as $f$
  insert into pg_temp.ts_v_results (test, expected, got)
  values (p_test, coalesce(p_expected, '(null)'), pg_temp.ts_v_as(p_role, p_email, p_sql, p_amr));
$f$;

-- A literal as a LIKE pattern (escape '!'), for expected values that contain _ or %.
create function pg_temp.ts_v_lit(p text) returns text
language sql immutable as $f$ select replace(replace(replace(p, '!', '!!'), '%', '!%'), '_', '!_') $f$;

-- As the owner: set gianni@'s own allowlist row and grants (rolled back with everything else).
create function pg_temp.ts_v_gianni(p_is_admin boolean, p_active boolean, p_grants jsonb) returns void
language plpgsql as $f$
begin
  insert into public.ts_access (email, is_admin, active, note)
  values ('gianni@wizardtrees.com', p_is_admin, p_active, 'owner')
  on conflict (email) do update set is_admin = excluded.is_admin, active = excluded.active;
  delete from public.ts_grants where email = 'gianni@wizardtrees.com';
  insert into public.ts_grants (email, company, department)
  select 'gianni@wizardtrees.com', g->>'company', g->>'department' from jsonb_array_elements(p_grants) g;
end $f$;

-- As the owner: REPLACE gianni@'s view grants with this list of view ids.
create function pg_temp.ts_v_gianni_views(p_views jsonb) returns void
language plpgsql as $f$
begin
  delete from public.ts_view_grants where email = 'gianni@wizardtrees.com';
  insert into public.ts_view_grants (email, view_id, updated_by)
  select 'gianni@wizardtrees.com', v, 'verify' from jsonb_array_elements_text(p_views) v;
end $f$;

-- As the owner: the synthetic board lines, gusto-missed and not (L1 to L14; L15, the crew line, is in the setup)
create function pg_temp.gm_lines() returns void
language plpgsql as $f$
declare
  r constant text := 'e1e1e1e1-0002-4000-8000-0000000000';   -- roster ids: r || '01' .. r || '10'
  l constant text := 'e1e1e1e1-0001-4000-8000-0000000000';   -- line ids: l || '01' .. l || '15'
begin
  insert into public.distro_shifts (id, category, work_date, company, team, roster_id, first, last, clock_in, clock_out,
                                    break_minutes, rate, people, source, source_id, pay_period, note)
  values
    ((l || '01')::uuid, 'harvest', '2001-01-08', 'Olympic', 'Zz Gm Team', (r || '01')::uuid, 'Test', 'Gm Alpha', '08:00', '17:15', 30, 20, 1,
     'manual', 'gusto-missed:zz-gm-01:2001-01-08', public.ca_period_start(date '2001-01-20'), 'Gusto pays 8 h regular + 0.75 h overtime'),
    ((l || '02')::uuid, 'harvest', '2001-01-09', 'Olympic', 'Zz Gm Team', (r || '01')::uuid, 'Test', 'Gm Alpha', '08:30', '17:10', 30, 20, 1,
     'manual', 'gusto-missed:zz-gm-01:2001-01-09', null, 'Paid at $25 an hour'),
    ((l || '03')::uuid, 'distro',  '2001-01-08', 'Filifera', 'Zz Gm Team', (r || '02')::uuid, 'Bravo', 'Zzgm', '07:00', '15:30', 30, 20, 1,
     'manual', 'gusto-missed:zz-gm-02:2001-01-08', null, 'About $ 300 in all'),
    ((l || '04')::uuid, 'harvest', '2001-01-08', 'Slane', 'Zz Gm Team', (r || '03')::uuid, 'Test', 'Gm Charlie', '08:00', '16:30', 30, 20, 1,
     'manual', 'gusto-missed:zz-gm-03:2001-01-08', null, 'No figure here, just a $ sign'),
    ((l || '05')::uuid, 'harvest', '2001-01-08', 'Olympic', 'Zz Gm Team', (r || '04')::uuid, 'Test', 'Gm Delta', '08:00', '16:30', 30, 20, 1,
     'manual', 'gusto-missed:zz-gm-04:2001-01-08', null, null),
    ((l || '06')::uuid, 'harvest', '2001-01-08', 'Olympic', 'Zz Gm Team', (r || '05')::uuid, 'Test', 'Gm Echo', '08:00', '16:30', 30, 20, 1,
     'manual', 'gusto-missed:zz-gm-05:2001-01-08', null, null),
    ((l || '07')::uuid, 'harvest', '2001-01-08', 'Olympic', 'Zz Gm Team', (r || '06')::uuid, 'Test', 'Gm Foxtrot', '08:00', '16:30', 30, 20, 1,
     'manual', 'gusto-missed:zz-gm-06:2001-01-08', null, null),
    ((l || '08')::uuid, 'harvest', '2001-01-08', 'Olympic', 'Zz Gm Team', (r || '07')::uuid, 'Test', 'Gm Golf', '08:00', '16:30', 30, 20, 1,
     'manual', 'gusto-missed:zz-gm-07:2001-01-08', null, null),
    ((l || '09')::uuid, 'harvest', '2001-01-08', 'Olympic', 'Zz Gm Team', (r || '08')::uuid, 'Test', 'Gm Hotel', '08:00', '16:30', 30, 20, 1,
     'manual', 'gusto-missed:zz-gm-08:2001-01-08', null, null),
    ((l || '10')::uuid, 'harvest', '2001-01-08', 'Olympic', 'Zz Gm Team', (r || '10')::uuid, 'Test', 'Gm Lima', '08:00', '16:30', 30, 20, 1,
     'manual', 'gusto-missed:zz-gm-10:2001-01-08', null, null),
    ((l || '11')::uuid, 'harvest', '2001-01-08', 'Olympic', 'Zz Gm Team', (r || '09')::uuid, 'Juliet', 'Gmtest', '08:00', '16:30', 30, 20, 1,
     'manual', 'gusto-missed:zz-gm-09:2001-01-08', null, null),
    ((l || '12')::uuid, 'harvest', '2001-01-10', 'Olympic', 'Zz Gm Team', (r || '01')::uuid, 'Test', 'Gm Alpha', '08:00', '16:30', 30, 20, 1,
     'import', 'gusto-filifera-hv:zz-gm-01:2001-01-10', null, null),
    ((l || '13')::uuid, 'distro',  '2001-01-11', 'WTNY', 'Zz Gm Team', (r || '01')::uuid, 'Test', 'Gm Alpha', '08:00', '16:30', 30, 20, 1,
     'manual', 'gusto-missed:zz-gm-01:2001-01-11', null, null),
    ((l || '14')::uuid, 'harvest', '2001-01-12', 'Olympic', 'Zz Gm Team', (r || '01')::uuid, 'Test', 'Gm Alpha', '08:00', '16:30', 30, 20, 1,
     'manual', null, null, null);
end $f$;

-- ------------------------------------------------------------------ setup (as owner, rolled back)
select pg_temp.ts_v_gianni(true, true, '[]');
select pg_temp.ts_v_gianni_views('[]');

insert into public.ts_companies (key, name, region) values ('zz_gm_ny', 'Verify Missed NY', 'NY') on conflict do nothing;

insert into public.ts_people (company, employee_uuid, name, department, active) values
  ('filifera', 'zz-gm-1',  'Test Gm Alpha',      'Zz Gm Crew', true),
  ('slane',    'zz-gm-2',  'Test Gm Bravo',      'Zz Gm Pack', true),
  ('imperial', 'zz-gm-3',  'Test Gm Charlie',    'Zz Gm Grow', true),
  ('filifera', 'zz-gm-4',  'Test Gm Delta',      'Zz Gm Crew', true),
  ('slane',    'zz-gm-5',  'Test Gm Delta',      'Zz Gm Pack', true),
  ('filifera', 'zz-gm-6',  'Test Gm Echo',       'Zz Gm Crew', true),
  ('slane',    'zz-gm-7',  'Test Gm Echo',       'Zz Gm Pack', false),
  ('filifera', 'zz-gm-8',  'Test Gm Foxtrot',    'Zz Gm Crew', false),
  ('wafgus',   'zz-gm-9',  'Test Gm Golf Extra', 'Zz Gm Crew', true),
  ('zz_gm_ny', 'zz-gm-10', 'Test Gm Lima',       'Zz Gm Crew', true),
  ('wafgus',   'zz-gm-11', 'Kílo Gmtest',        'Zz Gm Crew', true);

insert into public.distro_roster (id, first, last, team, aliases, active) values
  ('e1e1e1e1-0002-4000-8000-000000000001', 'Test',   'Gm Alpha',   'Zz Gm Team', null, true),
  ('e1e1e1e1-0002-4000-8000-000000000002', 'Bravo',  'Zzgm',       'Zz Gm Team', array['Test Gm Bravo'], true),
  ('e1e1e1e1-0002-4000-8000-000000000003', 'Test',   'Gm Charlie', 'Zz Gm Team', null, true),
  ('e1e1e1e1-0002-4000-8000-000000000004', 'Test',   'Gm Delta',   'Zz Gm Team', null, true),
  ('e1e1e1e1-0002-4000-8000-000000000005', 'Test',   'Gm Echo',    'Zz Gm Team', null, true),
  ('e1e1e1e1-0002-4000-8000-000000000006', 'Test',   'Gm Foxtrot', 'Zz Gm Team', null, true),
  ('e1e1e1e1-0002-4000-8000-000000000007', 'Test',   'Gm Golf',    'Zz Gm Team', null, true),
  ('e1e1e1e1-0002-4000-8000-000000000008', 'Test',   'Gm Hotel',   'Zz Gm Team', null, true),
  ('e1e1e1e1-0002-4000-8000-000000000009', 'Juliet', 'Gmtest',     'Zz Gm Team', array['Kilo'], true),
  ('e1e1e1e1-0002-4000-8000-000000000010', 'Test',   'Gm Lima',    'Zz Gm Team', null, true);

-- Gusto's time tracking has R1's person on 2001-01-09 (L2's day): on_gusto
insert into public.ts_days (id, company, region, employee_uuid, employee_name, department, work_date, worked_min)
values ('filifera:zz-gm-1:2001-01-09', 'filifera', 'CA', 'zz-gm-1', 'Test Gm Alpha', 'Zz Gm Crew', '2001-01-09', 420);

-- a crew line (Norma's team, no source_id) for crew_board, and a crew view so the admin's crew_board answers with rows
insert into public.distro_shifts (id, category, work_date, company, team, first, last, clock_in, clock_out, break_minutes, rate, people, source)
values ('e1e1e1e1-0001-4000-8000-000000000015', 'harvest', '2001-01-08', 'Slane', 'Norma zz gm', 'Crew', 'Zz Gm Line', '07:00', '15:30', 30, 18, 1, 'manual');
insert into public.crew_board_views (view_id, note) values ('zz-gm-crew', 'verify') on conflict do nothing;

insert into public.ts_views (id, label, sort, members, updated_by) values
  ('zz-gm-v1', 'Verify Missed One',   911, '[{"company":"filifera","employee_uuid":"zz-gm-1"}]', 'verify'),
  ('zz-gm-v2', 'Verify Missed Two',   912, '[{"company":"slane","department":"Zz Gm Pack"}]', 'verify'),
  ('zz-gm-v3', 'Verify Missed Three', 913, '[{"company":"wafgus","employee_uuid":"zz-gm-nobody"}]', 'verify');

-- ------------------------------------------------------------------ checks
do $v$
declare
  adm  constant text := 'gianni@wizardtrees.com';
  aut  constant text := 'automation@wizardtrees.com';
  rng  constant text := $q$public.crew_board_missed('2001-01-01', '2001-01-31')$q$;
  -- the lines the caller gets, by their L number (the last two digits of their id), in that order
  got  constant text := $q$select coalesce(string_agg('L' || right(e->>'id', 2)::int, ',' order by right(e->>'id', 2) collate "C"), '(none)')
                             from jsonb_array_elements(public.crew_board_missed('2001-01-01', '2001-01-31')) e$q$;
  raw  constant text := $q$select public.crew_board_missed('2001-01-01', '2001-01-31')::text$q$;
  -- one line's fields, by its L number
  one  constant text := $q$select concat_ws('|', coalesce(e->>'company', '-'), coalesce(e->>'employee_uuid', '-'), coalesce(e->>'department', '-'),
                                  e->>'employee_name', coalesce(e->>'board_name', '-'), e->>'site', e->>'category', e->>'clock_in', e->>'clock_out',
                                  e->>'break_minutes', e->>'hours', e->>'people', e->>'period', coalesce(e->>'note', '-'), e->>'on_gusto',
                                  coalesce(e->>'region', '-'), e->>'kind', e->>'work_date')
                             from jsonb_array_elements(public.crew_board_missed('2001-01-01', '2001-01-31')) e
                            where right(e->>'id', 2)::int = %s$q$;
  keys constant text := $q$select string_agg(k, ',' order by k collate "C")
                             from (select distinct jsonb_object_keys(e) k
                                     from jsonb_array_elements(public.crew_board_missed('2001-01-01', '2001-01-31')) e) x$q$;
  crew constant text := $q$select md5(public.crew_board('2001-01-01', '2001-01-31')::text)$q$;
  crew_rows constant text := $q$select coalesce(string_agg(r->>'last', ',' order by r->>'last'), '(none)')
                                  from jsonb_array_elements(public.crew_board('2001-01-01', '2001-01-31')->'rows') r$q$;
  all_keys constant text := 'board_name,break_minutes,category,clock_in,clock_out,company,department,employee_name,employee_uuid,hours,id,kind,note,on_gusto,people,period,region,site,work_date';
  before_crew text;
begin
  -- X. crew_board before the gusto-missed lines exist (the admin's answer for January 2001)
  before_crew := pg_temp.ts_v_as('authenticated', adm, crew);
  perform pg_temp.gm_lines();

  -- A. catalog
  perform pg_temp.ts_v('A1 crew_board_missed(date, date) returns jsonb, plpgsql, stable, security definer, search_path=public', null, null,
    $q$select p.prorettype::regtype || '/' || l.lanname || '/' || p.provolatile::text || '/' || p.prosecdef || '/' || array_to_string(p.proconfig, ',')
         from pg_proc p join pg_language l on l.oid = p.prolang where p.oid = 'public.crew_board_missed(date,date)'::regprocedure$q$,
    pg_temp.ts_v_lit('jsonb/plpgsql/s/true/search_path=public'));
  perform pg_temp.ts_v('A2 it has the same owner as crew_board (postgres: the definer reads past row security)', null, null,
    $q$select (pg_get_userbyid(a.proowner) = pg_get_userbyid(b.proowner))::text
         from pg_proc a, pg_proc b where a.oid = 'public.crew_board_missed(date,date)'::regprocedure and b.oid = 'public.crew_board(date,date)'::regprocedure$q$, 'true');
  perform pg_temp.ts_v('A3 authenticated may execute it; anon and PUBLIC may not', null, null,
    $q$select has_function_privilege('authenticated', p.oid, 'EXECUTE') || '/' || has_function_privilege('anon', p.oid, 'EXECUTE')
              || '/' || exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')
         from pg_proc p where p.oid = 'public.crew_board_missed(date,date)'::regprocedure$q$, 'true/false/false');
  perform pg_temp.ts_v('A4 no gusto-missed line is a crew line (crew_row_is_crew), these or any other', null, null,
    $q$select count(*) from public.distro_shifts s where s.source_id like 'gusto-missed:%' and public.crew_row_is_crew(s)$q$, '0');

  -- B. nothing for anyone who isn't a Timesheet sign-in
  perform pg_temp.ts_v('B1 anon cannot call it', 'anon', null, raw, 'ERROR 42501%');
  perform pg_temp.ts_v('B2 a stranger gets []', 'authenticated', null, raw, '[]');
  perform pg_temp.ts_v('B3 automation@ (the sync account, a password) gets []', 'authenticated', aut, raw, '[]');
  perform pg_temp.ts_v('B4 the admin''s account in a password session gets []', 'authenticated', adm, raw, '[]', 'password');
  perform pg_temp.ts_v('B5 ... and in an OTP session', 'authenticated', adm, raw, '[]', 'otp');

  -- E. the admin (gianni@, Google): every gusto-missed line of the dates, and nothing else
  perform pg_temp.ts_v('E1 admin: every gusto-missed line, never a Gusto copy line, a WTNY line, a plain board line or a crew line', 'authenticated', adm, got,
    'L1,L2,L3,L4,L5,L6,L7,L8,L9,L10,L11');
  perform pg_temp.ts_v('E2 hours only: exactly these keys (no rate, total, roster_id, source_id, photo_path or who entered it)', 'authenticated', adm, keys,
    pg_temp.ts_v_lit(all_keys));
  perform pg_temp.ts_v('E3 L1: the Gusto person, the board''s site, work, times, break and hours, its pay_period, the hours note, not on Gusto', 'authenticated', adm, format(one, 1),
    pg_temp.ts_v_lit('filifera|zz-gm-1|Zz Gm Crew|Test Gm Alpha|Test Gm Alpha|Olympic|harvest|08:00|17:15|30|8.750|1|'
                     || public.ca_period_start(date '2001-01-20') || '|Gusto pays 8 h regular + 0.75 h overtime|false|CA|gusto_missed|2001-01-08'));
  perform pg_temp.ts_v('E4 L2: no pay_period = the period its day falls in; a note with a $ figure comes back null; Gusto has that day too', 'authenticated', adm, format(one, 2),
    pg_temp.ts_v_lit('filifera|zz-gm-1|Zz Gm Crew|Test Gm Alpha|Test Gm Alpha|Olympic|harvest|08:30|17:10|30|8.167|1|'
                     || public.ca_period_start(date '2001-01-09') || '|-|true|CA|gusto_missed|2001-01-09'));
  perform pg_temp.ts_v('E5 L3: matched by its alias (Gusto''s name, the board''s own name beside it); "$ 300" is a figure too', 'authenticated', adm, format(one, 3),
    pg_temp.ts_v_lit('slane|zz-gm-2|Zz Gm Pack|Test Gm Bravo|Bravo Zzgm|Filifera|distro|07:00|15:30|30|8.000|1|'
                     || public.ca_period_start(date '2001-01-08') || '|-|false|CA|gusto_missed|2001-01-08'));
  perform pg_temp.ts_v('E6 L4: a note with a $ sign and no figure is kept', 'authenticated', adm,
    format($q$select e->>'company' || '/' || (e->>'note') from jsonb_array_elements(%s) e where right(e->>'id', 2)::int = 4$q$, rng),
    'imperial/No figure here, just a $ sign');
  perform pg_temp.ts_v('E7 L5: two active Gusto people of that name: no person (the board''s name), admin only', 'authenticated', adm, format(one, 5),
    pg_temp.ts_v_lit('-|-|-|Test Gm Delta|Test Gm Delta|Olympic|harvest|08:00|16:30|30|8.000|1|'
                     || public.ca_period_start(date '2001-01-08') || '|-|false|-|gusto_missed|2001-01-08'));
  perform pg_temp.ts_v('E8 L6: an active person and a namesake who has left both match: no person, admin only', 'authenticated', adm,
    format($q$select coalesce(e->>'company', '-') || '/' || coalesce(e->>'employee_uuid', '-') from jsonb_array_elements(%s) e where right(e->>'id', 2)::int = 6$q$, rng), '-/-');
  perform pg_temp.ts_v('E9 L7: the only one, who has left', 'authenticated', adm,
    format($q$select e->>'company' || '/' || (e->>'employee_uuid') from jsonb_array_elements(%s) e where right(e->>'id', 2)::int = 7$q$, rng), 'filifera/zz-gm-8');
  perform pg_temp.ts_v('E10 L8: more words after the name in Gusto', 'authenticated', adm,
    format($q$select e->>'company' || '/' || (e->>'employee_uuid') || '/' || (e->>'employee_name') from jsonb_array_elements(%s) e where right(e->>'id', 2)::int = 8$q$, rng),
    'wafgus/zz-gm-9/Test Gm Golf Extra');
  perform pg_temp.ts_v('E11 L11: a one-word alias is that first name with the roster''s last name, accents ignored', 'authenticated', adm,
    format($q$select e->>'company' || '/' || (e->>'employee_uuid') || '/' || (e->>'employee_name') from jsonb_array_elements(%s) e where right(e->>'id', 2)::int = 11$q$, rng),
    'wafgus/zz-gm-11/Kílo Gmtest');
  perform pg_temp.ts_v('E12 L9 (nobody of that name) and L10 (only at a New York company): no person, the board''s name', 'authenticated', adm,
    format($q$select string_agg(coalesce(e->>'company', '-') || '/' || coalesce(e->>'employee_uuid', '-') || '/' || (e->>'employee_name'), ',' order by right(e->>'id', 2))
                from jsonb_array_elements(%s) e where right(e->>'id', 2)::int in (9, 10)$q$, rng),
    '-/-/Test Gm Hotel,-/-/Test Gm Lima');
  perform pg_temp.ts_v('E13 one day: only that day''s lines', 'authenticated', adm,
    $q$select coalesce(string_agg('L' || right(e->>'id', 2)::int, ','), '(none)') from jsonb_array_elements(public.crew_board_missed('2001-01-09', '2001-01-09')) e$q$, 'L2');
  perform pg_temp.ts_v('E14 a range that ends before it starts is refused', 'authenticated', adm,
    $q$select public.crew_board_missed('2001-01-31', '2001-01-01')::text$q$, 'ERROR %bad!_range%');
  perform pg_temp.ts_v('E15 a range over 400 days is refused', 'authenticated', adm,
    $q$select public.crew_board_missed('2001-01-01', '2002-03-01')::text$q$, 'ERROR %bad!_range%');
  perform pg_temp.ts_v('E16 a range with no start is refused', 'authenticated', adm,
    $q$select public.crew_board_missed(null, '2001-01-31')::text$q$, 'ERROR %bad!_range%');

  -- M. the account demoted to a manager (active, not admin): exactly what its views and grants reach, the ts_days rule
  perform pg_temp.ts_v_gianni(false, true, '[]');
  perform pg_temp.ts_v_gianni_views('["zz-gm-v1"]');
  perform pg_temp.ts_v('M1 a view with the person as a member: that person''s lines', 'authenticated', adm, got, 'L1,L2');
  perform pg_temp.ts_v('M2 ... with the same keys as the admin''s (no pay)', 'authenticated', adm, keys, pg_temp.ts_v_lit(all_keys));
  perform pg_temp.ts_v_gianni_views('["zz-gm-v2"]');
  perform pg_temp.ts_v('M3 a view with the person''s department as a member: theirs, never the namesakes'' (L5) nor the one who left (zz-gm-7)', 'authenticated', adm, got, 'L3');
  perform pg_temp.ts_v_gianni_views('["zz-gm-v3"]');
  perform pg_temp.ts_v('M4 a view holding someone else gets []', 'authenticated', adm, raw, '[]');
  perform pg_temp.ts_v_gianni(false, true, '[{"company":"imperial","department":"Zz Gm Grow"}]');
  perform pg_temp.ts_v_gianni_views('[]');
  perform pg_temp.ts_v('M5 a department grant with no view: that department''s people', 'authenticated', adm, got, 'L4');
  perform pg_temp.ts_v_gianni(false, true, '[{"company":"filifera","department":"Zz Gm Crew"}]');
  perform pg_temp.ts_v('M6 a department grant reaches every matched person in it, never a line with no person', 'authenticated', adm, got, 'L1,L2,L7');
  perform pg_temp.ts_v_gianni(false, true, '[{"company":"imperial","department":"Zz Gm Grow"}]');
  perform pg_temp.ts_v_gianni_views('["zz-gm-v1","zz-gm-v2"]');
  perform pg_temp.ts_v('M7 views and a grant together: the union', 'authenticated', adm, got, 'L1,L2,L3,L4');
  perform pg_temp.ts_v_gianni(false, true, '[{"company":"*","department":"*"}]');
  perform pg_temp.ts_v_gianni_views('[]');
  perform pg_temp.ts_v('M8 every CA company and department: every line with a person, and still none without one', 'authenticated', adm, got, 'L1,L2,L3,L4,L7,L8,L11');
  perform pg_temp.ts_v_gianni_views('["zz-gm-v1"]');
  perform pg_temp.ts_v('M9 a manager''s password session gets []', 'authenticated', adm, raw, '[]', 'password');
  perform pg_temp.ts_v_gianni(false, false, '[{"company":"*","department":"*"}]');
  perform pg_temp.ts_v('M10 a manager turned off gets []', 'authenticated', adm, raw, '[]');
  perform pg_temp.ts_v_gianni(true, false, '[]');
  perform pg_temp.ts_v('M11 an admin turned off gets []', 'authenticated', adm, raw, '[]');
  delete from public.ts_access where email = adm;
  perform pg_temp.ts_v('M12 a Google sign-in with no ts_access row gets []', 'authenticated', adm, raw, '[]');
  perform pg_temp.ts_v_gianni(true, true, '[]');

  -- X. crew_board is untouched: the same answer with the gusto-missed lines there as without them, and it never lists them
  perform pg_temp.ts_v('X1 crew_board answers the same with and without the gusto-missed lines', 'authenticated', adm, crew, before_crew);
  perform pg_temp.ts_v('X2 crew_board lists the crew line and none of the gusto-missed lines', 'authenticated', adm, crew_rows, 'Zz Gm Line');
  perform pg_temp.ts_v('X3 the admin again at the end: every gusto-missed line', 'authenticated', adm, got, 'L1,L2,L3,L4,L5,L6,L7,L8,L9,L10,L11');
end $v$;

-- ------------------------------------------------------------------ result (then everything rolls back)
select seq, test, expected, got, pass
  from (select seq, test, expected, got, (got like expected escape '!') as pass from ts_v_results
        union all
        select 0, 'SUMMARY: ' || count(*) filter (where got like expected escape '!') || ' of ' || count(*) || ' checks pass',
               '', '', bool_and(got like expected escape '!')
          from ts_v_results) r
 order by seq;

rollback;
