-- Verification for supabase/crew-hours-pay.sql (pay on the Crew hours page, for the people who approve crew hours only;
-- Gianni 2026-12-04).
--
-- One transaction that ROLLS BACK, in the harness of supabase/crew-board-missed-verify.sql: it writes throwaway rows (roster
-- people "Test Zzpay ..." on the team 'Zz Pay Team', never the crew's, so crew_view_autofill adds nobody; board lines dated
-- January 2001 with ids 'e2e2e2e2-0001-...', the crew ones on the team 'Norma zz pay' so crew_row_is_crew takes them), plays
-- each identity, records what each one gets, returns one pass/fail table, and undoes everything. Run it with write access as the project owner (node ~/claude-sql/run-sql-ca.mjs
-- supabase/crew-hours-pay-verify.sql, or the SQL editor) after crew-hours-pay.sql; the last result set is the pass/fail
-- table. Every row must say pass = true.
--
-- Identities (real auth.users rows are needed only for gianni@ and automation@, looked up by email; each session carries a
-- JWT amr 'oauth' unless a check says otherwise, and automation@ always signs in with a password):
--   anon, a stranger (a signed-in sub with no auth.users row), automation@ (not on the access list), the approver (gianni@,
--   Google, an active row with can_approve), its password and OTP sessions, the same account made enter-only (what the people
--   who enter are), turned off, and with no access row at all. Every change to its row is rolled back.
--
-- The lines (P = the pay period of 2001-01-08, Q = the one after it; rate x hours x people is the table trigger's total):
--   L1  P  Slane harvest,    a crew line         8:00 to 4:30, 30 min lunch    8.000 h x $20            = $160.00
--   L2  P  Olympic harvest,  a crew line         7:00 to 3:10                  8.167 h x $26            = $212.34
--   L3  P  Filifera distro,  R1 (not on Gusto)   8:00 to 12:00                 4.000 h x $20            =  $80.00
--   L4  P  Imperial harvest, a crew of 3         8:00 to 12:00                 4.000 h x $20 x 3 people = $240.00
--   L7  P  Filifera distro,  R2 on Gusto, its note says [crew pay]  1:00 to 3:00   2.000 h x $20        =  $40.00
--   L5  worked in P, paid with Q ("missed, paid here")  9:00 to 1:00          4.000 h x $20            =  $80.00
--   L6  Q  Slane harvest                         8:00 to 10:00                 2.000 h x $20            =  $40.00
--   Never anyone's pay here: N1 a Gusto harvest import, N2 a team that says Gusto, N3 R2's distro day on Gusto, N4 at WTNY,
--   N5 another crew's team.

begin;

create temp table cp_v_results (
  seq serial primary key,
  test text not null,
  expected text not null,      -- a LIKE pattern (escape '!'); plain text means equal
  got text
) on commit drop;

-- Run p_sql as an identity and return its single value as text, or 'ERROR <sqlstate>: <message>' (the harness of
-- supabase/crew-board-missed-verify.sql). p_role null = as the script owner; 'anon' = no JWT; 'authenticated' + p_email = that
-- confirmed auth.users row; 'authenticated' + null email = a signed-in sub with no auth.users row. p_amr = the JWT's sign-in
-- method: null = 'password' for automation@, else 'oauth'; 'none' = no amr.
create function pg_temp.cp_as(p_role text, p_email text, p_sql text, p_amr text default null) returns text
language plpgsql as $f$
declare v_me text := current_user; v_sub text; v_claims text := ''; v_out text; v_amr text;
begin
  if p_role = 'authenticated' then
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
      perform set_config('role', p_role, true);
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

create function pg_temp.cp_v(p_test text, p_role text, p_email text, p_sql text, p_expected text,
                             p_amr text default null) returns void
language sql as $f$
  insert into pg_temp.cp_v_results (test, expected, got)
  values (p_test, coalesce(p_expected, '(null)'), pg_temp.cp_as(p_role, p_email, p_sql, p_amr));
$f$;

-- A literal as a LIKE pattern (escape '!'), for expected values that contain _ or %.
create function pg_temp.cp_lit(p text) returns text
language sql immutable as $f$ select replace(replace(replace(p, '!', '!!'), '%', '!%'), '_', '!_') $f$;

-- As the owner: set gianni@'s own access row (rolled back with everything else); null p_approve = no row at all.
create function pg_temp.cp_access(p_approve boolean, p_active boolean) returns void
language plpgsql as $f$
begin
  delete from public.crew_hours_access where email = 'gianni@wizardtrees.com';
  if p_approve is not null then
    insert into public.crew_hours_access (email, can_enter, can_approve, active, note)
    values ('gianni@wizardtrees.com', true, p_approve, p_active, 'verify');
  end if;
end $f$;

-- ------------------------------------------------------------------ setup (as owner, rolled back)
select pg_temp.cp_access(true, true);

insert into public.distro_roster (id, first, last, team, active, gusto_distro, gusto_distro_from) values
  ('e2e2e2e2-0002-4000-8000-000000000001', 'Test', 'Zzpay Alpha', 'Zz Pay Team', true, false, null),
  ('e2e2e2e2-0002-4000-8000-000000000002', 'Test', 'Zzpay Bravo', 'Zz Pay Team', true, true, '2000-12-01');

insert into public.distro_shifts (id, category, work_date, company, team, roster_id, first, last, clock_in, clock_out,
                                  break_minutes, rate, people, source, source_id, pay_period, note)
values
  ('e2e2e2e2-0001-4000-8000-000000000001', 'harvest', '2001-01-08', 'Slane',    'Norma zz pay', null, 'Test', 'Zzpay One', '08:00', '16:30', 30, 20, 1, 'manual', null, null, null),
  ('e2e2e2e2-0001-4000-8000-000000000002', 'harvest', '2001-01-09', 'Olympic',  'Norma zz pay', null, 'Test', 'Zzpay Two', '07:00', '15:10', 0, 26, 1, 'manual', null, null, null),
  ('e2e2e2e2-0001-4000-8000-000000000003', 'distro',  '2001-01-09', 'Filifera', 'Norma zz pay', 'e2e2e2e2-0002-4000-8000-000000000001', 'Test', 'Zzpay Alpha', '08:00', '12:00', 0, 20, 1, 'manual', null, null, null),
  ('e2e2e2e2-0001-4000-8000-000000000004', 'harvest', '2001-01-10', 'Imperial', 'Norma zz pay', null, 'Zz', 'Crew Of Three', '08:00', '12:00', 0, 20, 3, 'manual', null, null, null),
  ('e2e2e2e2-0001-4000-8000-000000000005', 'harvest', '2001-01-10', 'Slane',    'Norma zz pay', null, 'Test', 'Zzpay Five', '09:00', '13:00', 0, 20, 1, 'manual', null,
   public.ca_period_start(date '2001-01-08') + 14, 'missed, paid with the next period'),
  ('e2e2e2e2-0001-4000-8000-000000000006', 'harvest', (public.ca_period_start(date '2001-01-08') + 15), 'Slane', 'Norma zz pay', null, 'Test', 'Zzpay Six', '08:00', '10:00', 0, 20, 1, 'manual', null, null, null),
  ('e2e2e2e2-0001-4000-8000-000000000007', 'distro',  '2001-01-11', 'Filifera', 'Norma zz pay', 'e2e2e2e2-0002-4000-8000-000000000002', 'Test', 'Zzpay Bravo', '13:00', '15:00', 0, 20, 1, 'manual', null, null, 'Gusto could not take it [crew pay]'),
  -- never anyone's pay here
  ('e2e2e2e2-0001-4000-8000-000000000011', 'harvest', '2001-01-08', 'Filifera', 'Norma zz pay', null, 'Test', 'Zzpay Import', '08:00', '12:00', 0, 20, 1, 'import', 'gusto-filifera-hv:zz-pay:2001-01-08', null, null),
  ('e2e2e2e2-0001-4000-8000-000000000012', 'harvest', '2001-01-08', 'Slane',    'Norma zz pay Gusto', null, 'Test', 'Zzpay Gteam', '08:00', '12:00', 0, 20, 1, 'manual', null, null, null),
  ('e2e2e2e2-0001-4000-8000-000000000013', 'distro',  '2001-01-12', 'Filifera', 'Norma zz pay', 'e2e2e2e2-0002-4000-8000-000000000002', 'Test', 'Zzpay Bravo', '08:00', '12:00', 0, 20, 1, 'manual', null, null, null),
  ('e2e2e2e2-0001-4000-8000-000000000014', 'distro',  '2001-01-08', 'WTNY',     'Norma zz pay', null, 'Test', 'Zzpay Ny', '08:00', '12:00', 0, 20, 1, 'manual', null, null, null),
  ('e2e2e2e2-0001-4000-8000-000000000015', 'harvest', '2001-01-08', 'Slane',    'Zz Pay Justin', null, 'Test', 'Zzpay Other', '08:00', '12:00', 0, 20, 1, 'manual', null, null, null);

-- ------------------------------------------------------------------ checks
do $v$
declare
  adm  constant text := 'gianni@wizardtrees.com';
  aut  constant text := 'automation@wizardtrees.com';
  p    constant date := public.ca_period_start(date '2001-01-08');
  q    constant date := public.ca_period_start(date '2001-01-08') + 14;
  raw  text := format($q$select public.crew_hours_pay(%L)::text$q$, p);
  -- the lines the caller gets, by their L number (the last two digits of their id), in the order given
  got  text := format($q$select coalesce(string_agg('L' || right(e->>'id', 2)::int, ',' order by o), '(none)')
                          from jsonb_array_elements(public.crew_hours_pay(%L)->'rows') with ordinality x(e, o)$q$, p);
  -- every line's L number, rate, crew size and pay, in the order given
  pay  text := format($q$select string_agg('L' || right(e->>'id', 2)::int || ':' || (e->>'rate')::numeric || '/' || (e->>'people') || '/' || (e->>'total')::numeric, ',' order by o)
                          from jsonb_array_elements(public.crew_hours_pay(%L)->'rows') with ordinality x(e, o)$q$, p);
  tot  text := format($q$select (j->>'lines') || ' lines, ' || (j->>'total')::numeric from (select public.crew_hours_pay(%L) j) x$q$, p);
  stored text;
  summary_total text;
begin
  -- A. catalog
  perform pg_temp.cp_v('A1 crew_hours_pay(date) returns jsonb, plpgsql, stable, security definer, search_path=public', null, null,
    $q$select p.prorettype::regtype || '/' || l.lanname || '/' || p.provolatile::text || '/' || p.prosecdef || '/' || array_to_string(p.proconfig, ',')
         from pg_proc p join pg_language l on l.oid = p.prolang where p.oid = 'public.crew_hours_pay(date)'::regprocedure$q$,
    pg_temp.cp_lit('jsonb/plpgsql/s/true/search_path=public'));
  perform pg_temp.cp_v('A2 it has the same owner as crew_submit (the definer reads past row security)', null, null,
    $q$select (pg_get_userbyid(a.proowner) = pg_get_userbyid(b.proowner))::text
         from pg_proc a, pg_proc b where a.oid = 'public.crew_hours_pay(date)'::regprocedure and b.oid = 'public.crew_submit(date)'::regprocedure$q$, 'true');
  perform pg_temp.cp_v('A3 authenticated may execute it; anon and PUBLIC may not', null, null,
    $q$select has_function_privilege('authenticated', p.oid, 'EXECUTE') || '/' || has_function_privilege('anon', p.oid, 'EXECUTE')
              || '/' || exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')
         from pg_proc p where p.oid = 'public.crew_hours_pay(date)'::regprocedure$q$, 'true/false/false');

  -- B. nobody but an approver gets pay
  perform pg_temp.cp_v('B1 anon cannot call it', 'anon', null, raw, 'ERROR 42501%');
  perform pg_temp.cp_v('B2 a stranger is refused', 'authenticated', null, raw, 'ERROR P0001: not!_allowed%');
  perform pg_temp.cp_v('B3 automation@ (not on the access list) is refused', 'authenticated', aut, raw, 'ERROR P0001: not!_allowed%');
  perform pg_temp.cp_v('B4 the approver''s account in a password session is refused (crew_me takes a Google sign-in only)', 'authenticated', adm, raw, 'ERROR P0001: not!_allowed%', 'password');
  perform pg_temp.cp_v('B5 ... and in an OTP session', 'authenticated', adm, raw, 'ERROR P0001: not!_allowed%', 'otp');
  perform pg_temp.cp_access(false, true);
  perform pg_temp.cp_v('B6 an account that may only enter (Diana, Norma) gets the pay too (Gianni 2026-12-04: yes)', 'authenticated', adm, got, 'L1,L2,L3,L4,L7');
  perform pg_temp.cp_access(true, false);
  perform pg_temp.cp_v('B7 an account turned off is refused', 'authenticated', adm, raw, 'ERROR P0001: not!_allowed%');
  perform pg_temp.cp_access(null, null);
  perform pg_temp.cp_v('B8 a Google sign-in with no access row is refused', 'authenticated', adm, raw, 'ERROR P0001: not!_allowed%');
  perform pg_temp.cp_access(true, true);

  -- C. the approver: each crew line of the period with the tracker's own figure, and nothing else
  perform pg_temp.cp_v('C1 the period''s crew lines by day: never a Gusto import, a Gusto team, a Gusto person''s distro day, WTNY or another crew, nor a line paid with the next period', 'authenticated', adm, got,
    'L1,L2,L3,L4,L7');
  perform pg_temp.cp_v('C2 each line''s rate, crew size and pay: hours x rate x people, to the cent (L4 a crew of 3; L7 [crew pay] on a Gusto person''s day)', 'authenticated', adm, pay,
    'L1:20.00/1/160.00,L2:26.00/1/212.34,L3:20.00/1/80.00,L4:20.00/3/240.00,L7:20.00/1/40.00');
  perform pg_temp.cp_v('C3 the period: its lines and pay', 'authenticated', adm, tot, '5 lines, 732.34');
  perform pg_temp.cp_v('C4 only ids and pay: the answer''s keys and each line''s keys (no names, times or notes)', 'authenticated', adm,
    format($q$select (select string_agg(k, ',' order by k) from jsonb_object_keys(public.crew_hours_pay(%L)) k) || ' | '
                  || (select string_agg(distinct k, ',' order by k) from jsonb_array_elements(public.crew_hours_pay(%L)->'rows') e, jsonb_object_keys(e) k)$q$, p, p),
    pg_temp.cp_lit('lines,pay_period,rows,total | id,people,rate,total'));
  perform pg_temp.cp_v('C5 the next period: the line worked in P and paid with it ("missed, paid here"), and its own', 'authenticated', adm,
    format($q$select string_agg('L' || right(e->>'id', 2)::int || ':' || (e->>'total')::numeric, ',' order by o) || ' = ' || ((public.crew_hours_pay(%L))->>'total')::numeric
                from jsonb_array_elements(public.crew_hours_pay(%L)->'rows') with ordinality x(e, o)$q$, q, q),
    'L5:80.00,L6:40.00 = 120.00');
  select string_agg('L' || right(s.id::text, 2)::int || ':' || s.total, ',' order by s.work_date, s.id) into stored
    from public.distro_shifts s where s.id in (
      'e2e2e2e2-0001-4000-8000-000000000001', 'e2e2e2e2-0001-4000-8000-000000000002', 'e2e2e2e2-0001-4000-8000-000000000003',
      'e2e2e2e2-0001-4000-8000-000000000004', 'e2e2e2e2-0001-4000-8000-000000000007');
  perform pg_temp.cp_v('C6 each line''s pay is the row''s own stored total (what the tracker shows)', 'authenticated', adm,
    format($q$select string_agg('L' || right(e->>'id', 2)::int || ':' || (e->>'total')::numeric, ',' order by o)
                from jsonb_array_elements(public.crew_hours_pay(%L)->'rows') with ordinality x(e, o)$q$, p), stored);
  summary_total := (public.crew_period_summary(p) ->> 'total');
  perform pg_temp.cp_v('C7 the period''s pay is crew_period_summary''s total (the page and the approver''s email agree)', 'authenticated', adm,
    format($q$select ((public.crew_hours_pay(%L))->>'total')::numeric::text$q$, p), summary_total::numeric::text);
  perform pg_temp.cp_v('C8 a day that doesn''t start a pay period is refused', 'authenticated', adm,
    format($q$select public.crew_hours_pay(%L)::text$q$, p + 1), 'ERROR P0001: bad!_period%');
  perform pg_temp.cp_v('C9 no period is refused', 'authenticated', adm, $q$select public.crew_hours_pay(null)::text$q$, 'ERROR P0001: bad!_period%');
  perform pg_temp.cp_v('C10 a period with no crew lines: no rows and no pay', 'authenticated', adm,
    format($q$select (j->'rows')::text || ' ' || (j->>'lines') || ' ' || (j->>'total')::numeric from (select public.crew_hours_pay(%L) j) x$q$, p - 14 * 52),
    '[] 0 0.00');

  -- D. a change on the board shows at once: the trigger works the total out again and the pay follows
  update public.distro_shifts set rate = 22 where id = 'e2e2e2e2-0001-4000-8000-000000000001';
  perform pg_temp.cp_v('D1 L1 at $22: its pay and the period''s follow', 'authenticated', adm,
    format($q$select (select (e->>'total')::numeric from jsonb_array_elements(public.crew_hours_pay(%L)->'rows') e where right(e->>'id', 2)::int = 1)
                  || ' / ' || ((public.crew_hours_pay(%L))->>'total')::numeric$q$, p, p),
    '176.00 / 748.34');
  perform pg_temp.cp_access(false, true);
  perform pg_temp.cp_v('D2 the account that may only enter sees the new figure too', 'authenticated', adm, format($q$select ((public.crew_hours_pay(%L))->>'total')::numeric::text$q$, p), '748.34');
  perform pg_temp.cp_access(true, true);
  perform pg_temp.cp_v('D3 the approver again at the end: the same lines', 'authenticated', adm, got, 'L1,L2,L3,L4,L7');
end $v$;

-- ------------------------------------------------------------------ result (then everything rolls back)
select seq, test, expected, got, pass
  from (select seq, test, expected, got, (got like expected escape '!') as pass from cp_v_results
        union all
        select 0, 'SUMMARY: ' || count(*) filter (where got like expected escape '!') || ' of ' || count(*) || ' checks pass',
               '', '', bool_and(got like expected escape '!')
          from cp_v_results) r
 order by seq;

rollback;
