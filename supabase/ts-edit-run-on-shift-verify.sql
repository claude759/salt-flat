-- Verification for supabase/ts-edit-run-on-shift.sql (Manager Timesheets: a run-on shift, a forgotten clock-out Gusto ran past
-- midnight more than once or into the next pay period, deleted as a whole from its first day; Gianni 2026-12-04).
--
-- One transaction that ROLLS BACK, in the harness of supabase/ts-edit-cross-period-midnight-verify.sql: throwaway companies
-- 'zz_ro_a' (CA) and 'zz_ro_n' (NY), synthetic people "Test Person zz-ro-..." and a throwaway sync key. It plays each identity,
-- records what each can do, returns one pass/fail table and undoes everything. Run it with write access as the project owner
-- (SQL editor, or the management API without read_only) after ts-edit-run-on-shift.sql; the last result set is the pass/fail
-- table. Every row must say pass = true.
--
-- Identities (real auth.users rows are needed only for gianni@ and automation@, looked up by email): admin = gianni@ (Google,
-- an active admin row); a department manager = gianni@ set to an active NON-admin row with one department grant (rolled back);
-- automation@ (password) with the sync key in the x-ts-sync-key header (the edit worker).
--
-- The days (TODAY = today in Los Angeles; E = the last day of the previous pay period, always inside the edit window and in the
-- past; E1 = E + 1, the current period's first day, today or earlier; N = E - 12, so N to N + 3 are in the previous pay period;
-- X = E - 1). A run-on shift is day D with the sync's midnight_split flag and the shift from its clock-in to 11:59:59 PM, each
-- next day with the same id from 12:00:00 AM to 11:59:59 PM, and its last day from 12:00:00 AM to the end given:
--   zz-ro-1   N to N + 2, the last to 7:03 AM: R1               zz-ro-2   N to N + 3 (four days): R2
--   zz-ro-3   N to N + 2, the last to 11:59:59 PM (Gusto's cut-off), no row on N + 3: R3
--   zz-ro-3b  the same, N + 3 has another shift only: R3b        zz-ro-4   N + 1 not flagged: R4
--   zz-ro-5   the last part still clocked in: R5                 zz-ro-6   a change waiting on N + 2: R6
--   zz-ro-7   N + 2 in Packaging, a Distro/Trim manager: R7       zz-ro-8   X to E1 (into the current pay period): R8
--   zz-ro-8b  E to E1 (two days, into the current one): R8b      zz-ro-9   X to E1, E1's pay period closed in Gusto: R9
--   zz-ro-12  the chain marker on N + 1's part: R12              zz-ro-13  the two-day marker on a three-day chain: R13
--   zz-ro-14  N to N + 1 with the chain marker: R14              zz-ro-14b the same, 8 hours, N + 1 not flagged: R14b
--   zz-ro-17  no row on N + 1: R17                               zz-ro-17b N + 1 shows another id: R17b
--   zz-ro-18  TODAY - 2 to TODAY, its last part to 11:59:59 PM (the next day has not happened): R18
--   zz-ro-n1  at zz_ro_n (NY, Eastern), N to N + 2: R19
-- and for the overlap check on a whole delete's later days (review 2026-12-04), each N to N + 2 to 7:03 AM unless said:
--   zz-ro-20  its whole delete waiting: O1                       zz-ro-21  the same, being sent, then applied: O2
--   zz-ro-22  N to N + 1, the two-day marker: O3                 zz-ro-23  its whole delete cancelled: O4
-- Every row runs on any day and at any time of day.

begin;

create temp table ts_v_results (
  seq serial primary key,
  test text not null,
  expected text not null,      -- a LIKE pattern (escape '!'); plain text means equal
  got text
) on commit drop;

-- Run p_sql as an identity and return its single value as text, or 'ERROR <sqlstate>: <message>' (as in ts-edits-verify.sql).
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

-- ---------------------------------------------------------------- time helpers (owner only)
-- A local clock time on a date in a zone (null stays null).
create function pg_temp.ts_v_at(p_d date, p_hm text, p_tz text) returns timestamptz
language sql stable as $f$
  select case when p_hm is null then null else (p_d + p_hm::time) at time zone p_tz end
$f$;

-- ISO text with the zone's own offset, worked out independently of ts_edit_iso: the session zone is
-- switched for one to_char call and switched back.
create function pg_temp.ts_v_iso(p_ts timestamptz, p_tz text) returns text
language plpgsql as $f$
declare v_old text := current_setting('TimeZone'); v text;
begin
  if p_ts is null then return null; end if;
  perform set_config('TimeZone', p_tz, true);
  v := to_char(p_ts, 'YYYY-MM-DD"T"HH24:MI:SSTZH:TZM');
  perform set_config('TimeZone', v_old, true);
  return v;
end $f$;

-- UTC with milliseconds and 'Z', as a browser's toISOString() sends it.
create function pg_temp.ts_v_z(p_ts timestamptz) returns text
language sql stable as $f$ select to_char(p_ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $f$;

-- An edit's after as the page sends it: UTC 'Z' times, breaks in the order given.
-- p_brks = [["10:00", "10:10", "rest"], ...] on day p_d.
create function pg_temp.ts_v_after(p_d date, p_tz text, p_in text, p_out text, p_brks jsonb) returns jsonb
language sql stable as $f$
  select jsonb_build_object(
    'in',  pg_temp.ts_v_z(pg_temp.ts_v_at(p_d, p_in, p_tz)),
    'out', pg_temp.ts_v_z(pg_temp.ts_v_at(p_d, p_out, p_tz)),
    'breaks', coalesce((select jsonb_agg(jsonb_build_object(
                          'start', pg_temp.ts_v_z(pg_temp.ts_v_at(p_d, b->>0, p_tz)),
                          'end',   pg_temp.ts_v_z(pg_temp.ts_v_at(p_d, b->>1, p_tz)),
                          'kind',  b->2) order by o)
                          from jsonb_array_elements(p_brks) with ordinality t(b, o)), '[]'::jsonb))
$f$;

-- A ts_days shift as the producer writes it (times with p_tz's offsets; p_out null = still clocked in).
create function pg_temp.ts_v_shift(p_id text, p_d date, p_tz text, p_in text, p_out text, p_brks jsonb) returns jsonb
language sql as $f$
  select jsonb_build_object(
    'id', p_id, 'in', pg_temp.ts_v_iso(pg_temp.ts_v_at(p_d, p_in, p_tz), p_tz),
    'out', pg_temp.ts_v_iso(pg_temp.ts_v_at(p_d, p_out, p_tz), p_tz),
    'span_min', 0, 'worked_min', 0, 'hours_only', false,
    'breaks', coalesce((select jsonb_agg(jsonb_build_object(
                          'start', pg_temp.ts_v_iso(pg_temp.ts_v_at(p_d, b->>0, p_tz), p_tz),
                          'end',   pg_temp.ts_v_iso(pg_temp.ts_v_at(p_d, b->>1, p_tz), p_tz),
                          'min', 0, 'kind', b->2, 'paid', b->>2 = 'rest', 'src', 'gusto', 'open', b->>1 is null) order by o)
                          from jsonb_array_elements(p_brks) with ordinality t(b, o)), '[]'::jsonb))
$f$;

-- One synthetic day row, last synced an hour ago; returns its id.
create function pg_temp.ts_v_day(p_company text, p_region text, p_uuid text, p_dept text, p_d date, p_shifts jsonb,
                                 p_flags jsonb default '[]') returns text
language sql as $f$
  insert into public.ts_days (id, company, region, employee_uuid, employee_name, department, work_date, first_in, last_out, shifts, flags, "open", synced_at)
  values (p_company || ':' || p_uuid || ':' || to_char(p_d, 'YYYY-MM-DD'), p_company, p_region, p_uuid, 'Test Person ' || p_uuid,
          p_dept, p_d, (p_shifts->0->>'in')::timestamptz, (p_shifts->-1->>'out')::timestamptz, p_shifts, p_flags,
          exists (select 1 from jsonb_array_elements(p_shifts) s where s->>'out' is null), now() - interval '1 hour')
  returning id
$f$;

-- ---------------------------------------------------------------- SQL builders
-- submit, returning 'action/times_status/breaks_status'
create function pg_temp.ts_v_sub(p_day text, p_shift text, p_action text, p_after jsonb, p_note text) returns text
language sql immutable as $f$
  select format($q$select (r->>'action') || '/' || (r->>'times_status') || '/' || (r->>'breaks_status') from (select public.ts_edit_submit(%L, %L, %L, %L::jsonb, %L) r) s$q$,
                p_day, p_shift, p_action, p_after::text, p_note)
$f$;
-- the same with p_expect (the ids of the edits of that shift the caller saw waiting)
create function pg_temp.ts_v_subx(p_day text, p_shift text, p_action text, p_after jsonb, p_note text, p_expect jsonb) returns text
language sql immutable as $f$
  select format($q$select (r->>'action') || '/' || (r->>'times_status') || '/' || (r->>'breaks_status') from (select public.ts_edit_submit(%L, %L, %L, %L::jsonb, %L, %L::jsonb) r) s$q$,
                p_day, p_shift, p_action, p_after::text, p_note, p_expect::text)
$f$;
-- cancel, returning 'times_status/breaks_status/cancelled_by'
create function pg_temp.ts_v_cancel(p_id uuid) returns text
language sql immutable as $f$
  select format($q$select (r->>'times_status') || '/' || (r->>'breaks_status') || '/' || coalesce(r->>'cancelled_by', '(none)') from (select public.ts_edit_cancel(%L::uuid) r) s$q$, p_id)
$f$;
-- worker mark, returning 'status/error/applied_at is set' for that part
create function pg_temp.ts_v_mark(p_id uuid, p_part text, p_status text, p_error text) returns text
language sql immutable as $f$
  select format($q$select (r->>(%L || '_status')) || '/' || coalesce(r->>(%L || '_error'), '(none)') || '/' || (r->>(%L || '_applied_at') is not null) from (select public.ts_edit_mark(%L::uuid, %L, %L, %L) r) s$q$,
                p_part, p_part, p_part, p_id, p_part, p_status, p_error)
$f$;
-- (owner) the edit saved with this note, and its 'times/breaks/cancelled_by'
create function pg_temp.ts_v_id(p_note text) returns uuid
language sql as $f$ select e.id from public.ts_edits e where e.note = p_note $f$;
create function pg_temp.ts_v_st(p_note text) returns text
language sql as $f$
  select coalesce(string_agg(e.times_status || '/' || e.breaks_status || '/' || coalesce(e.cancelled_by, '(none)'), ','), '(no edit)')
    from public.ts_edits e where e.note = p_note
$f$;

-- A run-on shift p_id from p_in on day p_d over p_n days (department p_dept, every day flagged), the last part to p_last (null =
-- still clocked in; '23:59:59' = Gusto's cut-off), every other part to 11:59:59 PM, each later one from 12:00:00 AM. Day p_d +
-- p_odd (when given) is in department p_odd_dept instead (when given) and flagged only when p_odd_flag. Times on p_tz. Returns
-- day p_d's id.
create function pg_temp.ts_v_chain(p_company text, p_region text, p_uuid text, p_d date, p_tz text, p_id text, p_in text, p_n int,
                                   p_last text, p_dept text default 'Distro/Trim', p_odd int default null, p_odd_dept text default null,
                                   p_odd_flag boolean default true) returns text
language plpgsql as $f$
declare
  v_flag constant jsonb := '[{"code": "midnight_split", "sev": "warn", "msg": "Likely a missed clock-out"}]';
  i int;
begin
  for i in 0 .. p_n - 1 loop
    perform pg_temp.ts_v_day(p_company, p_region, p_uuid,
      case when i = p_odd and p_odd_dept is not null then p_odd_dept else p_dept end, p_d + i,
      jsonb_build_array(pg_temp.ts_v_shift(p_id, p_d + i, p_tz, case when i = 0 then p_in else '00:00:00' end,
                                           case when i = p_n - 1 then p_last else '23:59:59' end, '[]')),
      case when i = p_odd and not p_odd_flag then '[]'::jsonb else v_flag end);
  end loop;
  return p_company || ':' || p_uuid || ':' || to_char(p_d, 'YYYY-MM-DD');
end $f$;

-- (owner) what an edit's before carries: 'carried <date>; <date> <in>-<out>; ...' (each part's clock on p_tz, HH24:MI:SS), or
-- '<date> (no chain)' for a two-day one, or '(no carried)'
create function pg_temp.ts_v_chainof(p_note text, p_tz text) returns text
language sql as $f$
  select coalesce(string_agg(case when jsonb_typeof(e.before->'chain') = 'array'
           then 'carried ' || (e.before->'carried'->>'date') || '; ' || (
                  select string_agg((c->>'date') || ' ' || to_char((c->>'in')::timestamptz at time zone p_tz, 'HH24:MI:SS') || '-'
                                    || coalesce(to_char((c->>'out')::timestamptz at time zone p_tz, 'HH24:MI:SS'), '(null)'), '; ' order by o)
                    from jsonb_array_elements(e.before->'chain') with ordinality t(c, o))
           when e.before ? 'carried' then (e.before->'carried'->>'date') || ' (no chain)'
           else '(no carried)' end, ','), '(no edit)')
    from public.ts_edits e where e.note = p_note
$f$;

-- p_after of a run-on shift's whole delete as the page sends it: {days: [the p_n - 1 days after p_d]}
create function pg_temp.ts_v_days(p_d date, p_n int) returns jsonb
language sql immutable as $f$
  select jsonb_build_object('days', coalesce((select jsonb_agg(to_char(p_d + i, 'YYYY-MM-DD') order by i) from generate_series(1, p_n - 1) i), '[]'::jsonb))
$f$;

-- ------------------------------------------------------------------ setup (as owner, rolled back)
select pg_temp.ts_v_gianni(true, true, '[]');
select pg_temp.ts_v_gianni_views('[]');
insert into public.ts_companies (key, name, region) values
  ('zz_ro_a', 'Verify Run-on A', 'CA'), ('zz_ro_n', 'Verify Run-on NY', 'NY')
on conflict do nothing;
-- the sync key for this run (the worker RPCs check the x-ts-sync-key request header against its sha256)
insert into public.ts_sync_keys (key_hash, label)
values (encode(sha256(convert_to('zz-ro-sync-key', 'utf8')), 'hex'), 'verify run-on shift (rolled back)');
select set_config('request.headers', '', true);

-- ------------------------------------------------------------------ checks
do $v$
declare
  adm    constant text := 'gianni@wizardtrees.com';
  aut    constant text := 'automation@wizardtrees.com';
  la     constant text := 'America/Los_Angeles';
  nyz    constant text := 'America/New_York';
  key_on constant text := '{"x-ts-sync-key": "zz-ro-sync-key"}';
  today  constant date := (now() at time zone 'America/Los_Angeles')::date;
  -- E: the last day of the previous pay period (periods start on the Saturdays 2026-09-26 + 14k), worked out here independently
  -- of ts_edit_window; E1 = the current period's first day
  e      constant date := date '2026-09-26' + 14 * floor((((now() at time zone 'America/Los_Angeles')::date) - date '2026-09-26') / 14.0)::int - 1;
  e1     constant date := date '2026-09-26' + 14 * floor((((now() at time zone 'America/Los_Angeles')::date) - date '2026-09-26') / 14.0)::int;
  en     constant date := date '2026-09-26' + 14 * floor((((now() at time zone 'America/New_York')::date) - date '2026-09-26') / 14.0)::int - 1;
  n      constant date := e - 12;
  nn     constant date := en - 12;
  x      constant date := e - 1;
  dy     constant text := 'Dy Mon FMDD';
  c_mark constant text := 'Delete the whole shift on every day';
  w_mark constant text := 'Delete the whole shift on both days';
  future constant text := 'ERROR P0001: You cannot edit a day that has not happened yet';
  r_flag constant text := 'ERROR P0001: Only a shift the sync marked as a likely missed clock-out can be deleted as a whole here. Delete it in Gusto';
  r_first constant text := 'ERROR P0001: Only the first day''s part of a shift Gusto ran past midnight can be deleted as a whole. Change it in Gusto';
  r_long constant text := 'ERROR P0001: Gusto keeps this shift on more than two days under one id. Change it in Gusto';
  d1 text; d2 text; d3 text; d3b text; d4 text; d5 text; d6 text; d7 text; d8 text; d8b text; d9 text; d12 text; d13 text;
  d14 text; d14b text; d17 text; d17b text; d18 text; dn1 text; d20 text; d21 text; d22 text; d23 text;
  hm     text;
begin
  -- ---------------------------------------------------------------- fixtures (as owner)
  d1  := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-1', n, la, 'zz-ro-s1', '15:07:00', 3, '07:03:00');
  d2  := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-2', n, la, 'zz-ro-s2', '15:07:00', 4, '07:03:00');
  d3  := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-3', n, la, 'zz-ro-s3', '15:07:00', 3, '23:59:59');
  d3b := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-3b', n, la, 'zz-ro-s3b', '15:07:00', 3, '23:59:59');
  perform pg_temp.ts_v_day('zz_ro_a', 'CA', 'zz-ro-3b', 'Distro/Trim', n + 3, jsonb_build_array(pg_temp.ts_v_shift('zz-ro-s3b-x', n + 3, la, '08:00:00', '16:00:00', '[]')), '[]');
  d4  := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-4', n, la, 'zz-ro-s4', '15:07:00', 3, '07:03:00', 'Distro/Trim', 1, null, false);
  d5  := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-5', n, la, 'zz-ro-s5', '15:07:00', 3, null);
  d6  := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-6', n, la, 'zz-ro-s6', '15:07:00', 3, '07:03:00');
  d7  := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-7', n, la, 'zz-ro-s7', '15:07:00', 3, '07:03:00', 'Distro/Trim', 2, 'Packaging');
  d8  := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-8', x, la, 'zz-ro-s8', '15:07:00', 3, '07:03:00');
  d8b := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-8b', e, la, 'zz-ro-s8b', '15:07:00', 2, '07:03:00');
  d9  := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-9', x, la, 'zz-ro-s9', '15:07:00', 3, '07:03:00');
  d12 := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-12', n, la, 'zz-ro-s12', '15:07:00', 3, '07:03:00');
  d13 := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-13', n, la, 'zz-ro-s13', '15:07:00', 3, '07:03:00');
  d14 := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-14', n, la, 'zz-ro-s14', '15:07:00', 2, '07:03:00');
  d14b := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-14b', n, la, 'zz-ro-s14b', '22:00:00', 2, '06:00:00', 'Distro/Trim', 1, null, false);
  d17 := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-17', n, la, 'zz-ro-s17', '15:07:00', 1, '23:59:59');
  d17b := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-17b', n, la, 'zz-ro-s17b', '15:07:00', 1, '23:59:59');
  perform pg_temp.ts_v_day('zz_ro_a', 'CA', 'zz-ro-17b', 'Distro/Trim', n + 1, jsonb_build_array(pg_temp.ts_v_shift('zz-ro-s17b-x', n + 1, la, '00:00:00', '07:03:00', '[]')),
            '[{"code": "midnight_split", "sev": "warn", "msg": "Likely a missed clock-out"}]');
  d18 := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-18', today - 2, la, 'zz-ro-s18', '15:07:00', 3, '23:59:59');
  dn1 := pg_temp.ts_v_chain('zz_ro_n', 'NY', 'zz-ro-n1', nn, nyz, 'zz-ro-sn1', '15:07:00', 3, '07:03:00', 'Distro Hourly');
  d20 := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-20', n, la, 'zz-ro-s20', '15:07:00', 3, '07:03:00');
  d21 := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-21', n, la, 'zz-ro-s21', '15:07:00', 3, '07:03:00');
  d22 := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-22', n, la, 'zz-ro-s22', '15:07:00', 2, '07:03:00');
  d23 := pg_temp.ts_v_chain('zz_ro_a', 'CA', 'zz-ro-23', n, la, 'zz-ro-s23', '15:07:00', 3, '07:03:00');
  perform set_config('request.headers', key_on, true);

  -- ---------------------------------------------------------------- A. catalog
  perform pg_temp.ts_v('A1 ts_edit_submit keeps its one signature: security definer, search_path=public, run by authenticated, not anon', null, null,
    $q$select count(*) || '/' || bool_and(p.prosecdef and coalesce(array_to_string(p.proconfig, ',') like '%search_path=public%', false))
              || '/' || bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE'))
              || '/' || bool_and(not has_function_privilege('anon', p.oid, 'EXECUTE'))
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'ts_edit_submit'$q$,
    '1/true/true/true');
  perform pg_temp.ts_v('A2 it is this file''s: the run-on chain, and every earlier path (cross-period fix, whole delete, day with no row, start alone), both markers byte for byte', null, null,
    $q$select (d like '%v!_chain%' escape '!') || '/' || (d like '%v!_cross%' escape '!') || '/' || (d like '%v!_whole%' escape '!')
              || '/' || (d like '%v!_blank%' escape '!') || '/' || (d like '%v!_start!_only%' escape '!')
              || '/' || (strpos(d, 'c_chain    constant text := ''Delete the whole shift on every day'';') > 0)
              || '/' || (strpos(d, 'c_whole    constant text := ''Delete the whole shift on both days'';') > 0)
         from (select pg_get_functiondef('public.ts_edit_submit(text,text,text,jsonb,text,jsonb)'::regprocedure) d) x$q$, 'true/true/true/true/true/true/true');
  perform pg_temp.ts_v('A3 ts_edit_submit has one signature: the five page arguments plus p_expect (default null)', null, null,
    $q$select count(*) || '/' || string_agg(pg_get_function_identity_arguments(p.oid), ',') || '/' || string_agg(pg_get_expr(p.proargdefaults, 0), ',')
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'ts_edit_submit'$q$,
    '1/p_day_id text, p_shift_id text, p_action text, p_after jsonb, p_note text, p_expect jsonb/NULL::jsonb');

  -- ---------------------------------------------------------------- R. stored with before.chain (admin)
  perform pg_temp.ts_v('R1 admin: Delete the whole shift on a three-day run-on shift, from its first day', 'authenticated', adm,
    pg_temp.ts_v_sub(d1, 'zz-ro-s1', 'delete', pg_temp.ts_v_days(n, 3), c_mark || ': zz-ro R1'), 'delete/none/pending');
  perform pg_temp.ts_v('R1b ... stored on day N: before.carried is N + 1''s part, before.chain every carried part in day order', null, null,
    format($q$select pg_temp.ts_v_chainof(%L, %L)$q$, c_mark || ': zz-ro R1', la),
    pg_temp.ts_v_lit('carried ' || to_char(n + 1, 'YYYY-MM-DD') || '; ' || to_char(n + 1, 'YYYY-MM-DD') || ' 00:00:00-23:59:59; '
                     || to_char(n + 2, 'YYYY-MM-DD') || ' 00:00:00-07:03:00'));
  perform pg_temp.ts_v('R1c ... the first part as before, the edit on day N with no after', null, null,
    format($q$select day_id || '/' || action || '/' || coalesce(after::text, '(null)') || '/' || to_char((before->>'in')::timestamptz at time zone %L, 'HH24:MI:SS')
                     || '/' || to_char((before->>'out')::timestamptz at time zone %L, 'HH24:MI:SS') || '/' || jsonb_array_length(before->'chain')
                from public.ts_edits where note = %L$q$, la, la, c_mark || ': zz-ro R1'),
    pg_temp.ts_v_lit(d1 || '/delete/(null)/15:07:00/23:59:59/2'));
  perform pg_temp.ts_v('R1d the worker gets it in its breaks list (not times), with before.chain', 'authenticated', aut,
    format($q$select count(*) filter (where x.k = 'b' and jsonb_array_length(e->'before'->'chain') = 2) || '/' || count(*) filter (where x.k = 't')
                from (select 't' k, public.ts_edits_pending('times') l union all select 'b', public.ts_edits_pending('breaks')) x
               cross join lateral jsonb_array_elements(x.l) e where e->>'note' = %L$q$, c_mark || ': zz-ro R1'), '1/0');
  perform pg_temp.ts_v('R2 four days: stored, every carried part', 'authenticated', adm,
    pg_temp.ts_v_sub(d2, 'zz-ro-s2', 'delete', pg_temp.ts_v_days(n, 4), c_mark), 'delete/none/pending');
  perform pg_temp.ts_v('R2b ... three carried parts', null, null,
    format($q$select pg_temp.ts_v_chainof(%L, %L) from public.ts_edits where day_id = %L limit 1$q$, c_mark, la, d2),
    pg_temp.ts_v_lit('carried ' || to_char(n + 1, 'YYYY-MM-DD') || '; ' || to_char(n + 1, 'YYYY-MM-DD') || ' 00:00:00-23:59:59; '
                     || to_char(n + 2, 'YYYY-MM-DD') || ' 00:00:00-23:59:59; ' || to_char(n + 3, 'YYYY-MM-DD') || ' 00:00:00-07:03:00'));
  perform pg_temp.ts_v('R3 its last part to 11:59:59 PM (Gusto''s cut-off), no row the day after: stored, ending there', 'authenticated', adm,
    pg_temp.ts_v_sub(d3, 'zz-ro-s3', 'delete', pg_temp.ts_v_days(n, 3), c_mark || ': zz-ro R3'), 'delete/none/pending');
  perform pg_temp.ts_v('R3c ... the chain ends on N + 2', null, null, format($q$select pg_temp.ts_v_chainof(%L, %L)$q$, c_mark || ': zz-ro R3', la),
    pg_temp.ts_v_lit('carried ' || to_char(n + 1, 'YYYY-MM-DD') || '; ' || to_char(n + 1, 'YYYY-MM-DD') || ' 00:00:00-23:59:59; '
                     || to_char(n + 2, 'YYYY-MM-DD') || ' 00:00:00-23:59:59'));
  perform pg_temp.ts_v('R3b ... and with only another shift the day after: stored, ending there too', 'authenticated', adm,
    pg_temp.ts_v_sub(d3b, 'zz-ro-s3b', 'delete', pg_temp.ts_v_days(n, 3), c_mark || ': zz-ro R3b'), 'delete/none/pending');
  perform pg_temp.ts_v('R3d ... two carried parts', null, null, format($q$select jsonb_array_length(before->'chain') from public.ts_edits where note = %L$q$, c_mark || ': zz-ro R3b'), '2');
  perform pg_temp.ts_v('R8 into the current pay period (X, E, E1): stored, its last part in the next one', 'authenticated', adm,
    pg_temp.ts_v_sub(d8, 'zz-ro-s8', 'delete', pg_temp.ts_v_days(x, 3), c_mark || ': zz-ro R8'), 'delete/none/pending');
  perform pg_temp.ts_v('R8c ... carried E and E1', null, null, format($q$select pg_temp.ts_v_chainof(%L, %L)$q$, c_mark || ': zz-ro R8', la),
    pg_temp.ts_v_lit('carried ' || to_char(e, 'YYYY-MM-DD') || '; ' || to_char(e, 'YYYY-MM-DD') || ' 00:00:00-23:59:59; '
                     || to_char(e1, 'YYYY-MM-DD') || ' 00:00:00-07:03:00'));
  perform pg_temp.ts_v('R8b two days, E into E1, with the chain marker: stored (the two-day marker refuses it, below)', 'authenticated', adm,
    pg_temp.ts_v_sub(d8b, 'zz-ro-s8b', 'delete', pg_temp.ts_v_days(e, 2), c_mark || ': zz-ro R8b'), 'delete/none/pending');
  perform pg_temp.ts_v('R8d ... one carried part, E1', null, null, format($q$select pg_temp.ts_v_chainof(%L, %L)$q$, c_mark || ': zz-ro R8b', la),
    pg_temp.ts_v_lit('carried ' || to_char(e1, 'YYYY-MM-DD') || '; ' || to_char(e1, 'YYYY-MM-DD') || ' 00:00:00-07:03:00'));
  perform pg_temp.ts_v('R14 two days in one pay period with the chain marker: stored the same way', 'authenticated', adm,
    pg_temp.ts_v_sub(d14, 'zz-ro-s14', 'delete', pg_temp.ts_v_days(n, 2), c_mark || ': zz-ro R14'), 'delete/none/pending');
  perform pg_temp.ts_v('R19 a New York run-on shift (Eastern): stored with region NY', 'authenticated', adm,
    pg_temp.ts_v_sub(dn1, 'zz-ro-sn1', 'delete', pg_temp.ts_v_days(nn, 3), c_mark || ': zz-ro R19'), 'delete/none/pending');
  perform pg_temp.ts_v('R19b ... carried on the Eastern clock', null, null,
    format($q$select region || '/' || pg_temp.ts_v_chainof(%L, %L) from public.ts_edits where note = %L$q$, c_mark || ': zz-ro R19', nyz, c_mark || ': zz-ro R19'),
    pg_temp.ts_v_lit('NY/carried ' || to_char(nn + 1, 'YYYY-MM-DD') || '; ' || to_char(nn + 1, 'YYYY-MM-DD') || ' 00:00:00-23:59:59; '
                     || to_char(nn + 2, 'YYYY-MM-DD') || ' 00:00:00-07:03:00'));

  -- ---------------------------------------------------------------- R. while one waits, its later days take nothing else
  perform pg_temp.ts_v('R11 an update of that id on its last day (N + 2) waits for it', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-1:' || to_char(n + 2, 'YYYY-MM-DD'), 'zz-ro-s1', 'update', pg_temp.ts_v_after(n + 2, la, '00:00:00', '06:00', '[]'), 'zz-ro R11'),
    'ERROR P0001: This shift waits to be deleted as a whole from ' || to_char(n, dy) || '. Cancel that change first, or reload after the next sync');
  perform pg_temp.ts_v('R11b ... a note there too', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-1:' || to_char(n + 2, 'YYYY-MM-DD'), 'zz-ro-s1', 'note', null, 'zz-ro R11b'),
    'ERROR P0001: This shift waits to be deleted as a whole from ' || to_char(n, dy) || '. Cancel that change first, or reload after the next sync');
  perform pg_temp.ts_v('R11c ... and on N + 1 (the two-day rule''s words)', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-1:' || to_char(n + 1, 'YYYY-MM-DD'), 'zz-ro-s1', 'delete', null, 'zz-ro R11c'),
    'ERROR P0001: This shift waits to be deleted as a whole from ' || to_char(n, dy) || '. Cancel that change first, or reload after the next sync');
  perform pg_temp.ts_v('R11d once it is cancelled, its last day is free again', 'authenticated', adm,
    pg_temp.ts_v_cancel(pg_temp.ts_v_id(c_mark || ': zz-ro R1')), 'none/cancelled/' || adm);
  perform pg_temp.ts_v('R11e ... a note on N + 2 goes', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-1:' || to_char(n + 2, 'YYYY-MM-DD'), 'zz-ro-s1', 'note', null, 'zz-ro R11e'), 'note/none/pending');

  -- ---------------------------------------------------------------- O. its later days take the real hours (review 2026-12-04)
  -- the overlap check of an add leaves out a later day's part of a shift whose whole delete waits (or was sent since that row's
  -- last sync): the delete is stored on its first day only, and the page shows those parts as deleted
  perform pg_temp.ts_v('O1 a run-on shift''s whole delete waits (N to N + 2)', 'authenticated', adm,
    pg_temp.ts_v_sub(d20, 'zz-ro-s20', 'delete', pg_temp.ts_v_days(n, 3), c_mark || ': zz-ro O1'), 'delete/none/pending');
  perform pg_temp.ts_v('O1b ... the real hours added on its middle day (N + 1, over the 12:00 AM to 11:59 PM part) go', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-20:' || to_char(n + 1, 'YYYY-MM-DD'), null, 'add', pg_temp.ts_v_after(n + 1, la, '09:00', '17:00', '[]'), 'zz-ro O1b'),
    'add/pending/none');
  perform pg_temp.ts_v('O1c ... and on its last day (N + 2, over the 12:00 AM to 7:03 AM part)', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-20:' || to_char(n + 2, 'YYYY-MM-DD'), null, 'add', pg_temp.ts_v_after(n + 2, la, '05:00', '06:30', '[]'), 'zz-ro O1c'),
    'add/pending/none');
  perform pg_temp.ts_v('O1d ... two adds over each other there are still an overlap', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-20:' || to_char(n + 1, 'YYYY-MM-DD'), null, 'add', pg_temp.ts_v_after(n + 1, la, '16:00', '18:00', '[]'), 'zz-ro O1d'),
    'ERROR P0001: This shift overlaps the 9:00 AM to 5:00 PM shift');
  perform pg_temp.ts_v('O2 another one waits', 'authenticated', adm,
    pg_temp.ts_v_sub(d21, 'zz-ro-s21', 'delete', pg_temp.ts_v_days(n, 3), c_mark || ': zz-ro O2'), 'delete/none/pending');
  perform pg_temp.ts_v('O2b the worker claims it (being sent)', 'authenticated', aut,
    pg_temp.ts_v_mark(pg_temp.ts_v_id(c_mark || ': zz-ro O2'), 'breaks', 'applying', null), 'applying/(none)/false');
  perform pg_temp.ts_v('O2c ... an add on its middle day goes meanwhile', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-21:' || to_char(n + 1, 'YYYY-MM-DD'), null, 'add', pg_temp.ts_v_after(n + 1, la, '09:00', '12:00', '[]'), 'zz-ro O2c'),
    'add/pending/none');
  perform pg_temp.ts_v('O2d the worker marks it applied', 'authenticated', aut,
    pg_temp.ts_v_mark(pg_temp.ts_v_id(c_mark || ': zz-ro O2'), 'breaks', 'applied', null), 'applied/(none)/true');
  perform pg_temp.ts_v('O2e applied, before the next sync of N + 1 (its row still shows the part): an add there goes', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-21:' || to_char(n + 1, 'YYYY-MM-DD'), null, 'add', pg_temp.ts_v_after(n + 1, la, '13:00', '17:00', '[]'), 'zz-ro O2e'),
    'add/pending/none');
  perform pg_temp.ts_v('O2f ... and on N + 2', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-21:' || to_char(n + 2, 'YYYY-MM-DD'), null, 'add', pg_temp.ts_v_after(n + 2, la, '06:00', '14:00', '[]'), 'zz-ro O2f'),
    'add/pending/none');
  -- (owner) N + 2's row synced after the delete was applied, still showing the part (as a sync would that found it there): it counts
  update public.ts_days set synced_at = now() + interval '1 minute' where id = 'zz_ro_a:zz-ro-21:' || to_char(n + 2, 'YYYY-MM-DD');
  perform pg_temp.ts_v('O2g a row synced since the delete was applied counts as it reads: an add over the part it shows is refused', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-21:' || to_char(n + 2, 'YYYY-MM-DD'), null, 'add', pg_temp.ts_v_after(n + 2, la, '05:00', '05:30', '[]'), 'zz-ro O2g'),
    'ERROR P0001: This shift overlaps the 12:00 AM to 7:03 AM shift');
  perform pg_temp.ts_v('O3 a two-day whole delete waits (the two-day marker, before.carried only)', 'authenticated', adm,
    pg_temp.ts_v_sub(d22, 'zz-ro-s22', 'delete', null, w_mark || ': zz-ro O3'), 'delete/none/pending');
  perform pg_temp.ts_v('O3b ... the real hours added on N + 1 over its 12:00 AM to 7:03 AM part go', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-22:' || to_char(n + 1, 'YYYY-MM-DD'), null, 'add', pg_temp.ts_v_after(n + 1, la, '05:00', '13:00', '[]'), 'zz-ro O3b'),
    'add/pending/none');
  perform pg_temp.ts_v('O4 a whole delete made and then cancelled', 'authenticated', adm,
    pg_temp.ts_v_sub(d23, 'zz-ro-s23', 'delete', pg_temp.ts_v_days(n, 3), c_mark || ': zz-ro O4'), 'delete/none/pending');
  perform pg_temp.ts_v('O4b ... (cancelled)', 'authenticated', adm, pg_temp.ts_v_cancel(pg_temp.ts_v_id(c_mark || ': zz-ro O4')), 'none/cancelled/' || adm);
  perform pg_temp.ts_v('O4c ... frees nothing: an add over its middle day''s part is an overlap again', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-23:' || to_char(n + 1, 'YYYY-MM-DD'), null, 'add', pg_temp.ts_v_after(n + 1, la, '09:00', '17:00', '[]'), 'zz-ro O4c'),
    'ERROR P0001: This shift overlaps the 12:00 AM to 11:59 PM shift');
  perform pg_temp.ts_v('O4d ... nor does one waiting for someone else (O1''s): an add over zz-ro-12''s middle day part is an overlap', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-12:' || to_char(n + 1, 'YYYY-MM-DD'), null, 'add', pg_temp.ts_v_after(n + 1, la, '09:00', '17:00', '[]'), 'zz-ro O4d'),
    'ERROR P0001: This shift overlaps the 12:00 AM to 11:59 PM shift');
  perform pg_temp.ts_v('O5 the refused adds stored nothing; the six that went are stored as adds', null, null,
    $q$select (select count(*) from public.ts_edits where note in ('zz-ro O1d', 'zz-ro O2g', 'zz-ro O4c', 'zz-ro O4d')) || '/'
              || (select count(*) from public.ts_edits where note in ('zz-ro O1b', 'zz-ro O1c', 'zz-ro O2c', 'zz-ro O2e', 'zz-ro O2f', 'zz-ro O3b')
                    and action = 'add' and shift_id is null and after is not null)$q$, '0/6');

  -- ---------------------------------------------------------------- R. refused, word for word (admin)
  perform pg_temp.ts_v('R4 a middle day the sync did not flag: refused', 'authenticated', adm,
    pg_temp.ts_v_sub(d4, 'zz-ro-s4', 'delete', pg_temp.ts_v_days(n, 3), c_mark || ': zz-ro R4'), r_flag);
  perform pg_temp.ts_v('R5 its last part still clocked in: refused', 'authenticated', adm,
    pg_temp.ts_v_sub(d5, 'zz-ro-s5', 'delete', pg_temp.ts_v_days(n, 3), c_mark || ': zz-ro R5'),
    'ERROR P0001: The rest of this shift (on ' || to_char(n + 2, dy) || ') is still clocked in, so it cannot be deleted here yet');
  perform pg_temp.ts_v('R6 a change of that id waiting on N + 2 (made first)', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-6:' || to_char(n + 2, 'YYYY-MM-DD'), 'zz-ro-s6', 'update', pg_temp.ts_v_after(n + 2, la, '00:00:00', '06:00', '[]'), 'zz-ro R6 first'),
    'update/pending/none');
  perform pg_temp.ts_v('R6b ... then the whole delete is refused', 'authenticated', adm,
    pg_temp.ts_v_sub(d6, 'zz-ro-s6', 'delete', pg_temp.ts_v_days(n, 3), c_mark || ': zz-ro R6'),
    'ERROR P0001: A change of this shift on ' || to_char(n + 2, dy) || ' is waiting or was just sent to Gusto. Cancel it there, or reload after the next sync, then try again');
  update public.ts_companies
     set pay_periods = jsonb_build_array(
           jsonb_build_object('start', e - 13, 'end', e, 'schedule', 'zz-ro-sched', 'closed', false, 'why', null, 'sent_at', null, 'processed_at', null),
           jsonb_build_object('start', e1, 'end', e1 + 13, 'schedule', 'zz-ro-sched', 'closed', true, 'why', 'locked', 'sent_at', null, 'processed_at', null))
   where key = 'zz_ro_a';
  perform pg_temp.ts_v('R9 its last part in a pay period Gusto has closed (the first one still open): refused', 'authenticated', adm,
    pg_temp.ts_v_sub(d9, 'zz-ro-s9', 'delete', pg_temp.ts_v_days(x, 3), c_mark || ': zz-ro R9'),
    'ERROR P0001: The rest of this shift (on ' || to_char(e1, dy) || ') is in a pay period Gusto has closed, so it cannot be deleted as a whole here. Fix it in Gusto');
  update public.ts_companies set pay_periods = null where key = 'zz_ro_a';
  perform pg_temp.ts_v('R12 the chain marker on a later part (N + 1): refused', 'authenticated', adm,
    pg_temp.ts_v_sub('zz_ro_a:zz-ro-12:' || to_char(n + 1, 'YYYY-MM-DD'), 'zz-ro-s12', 'delete', pg_temp.ts_v_days(n + 1, 2), c_mark || ': zz-ro R12'), r_first);
  perform pg_temp.ts_v('R13 the two-day marker on a three-day chain: refused as before', 'authenticated', adm,
    pg_temp.ts_v_sub(d13, 'zz-ro-s13', 'delete', null, w_mark || ': zz-ro R13'), r_long);
  perform pg_temp.ts_v('R13b the two-day marker on E into E1: refused as before (the next pay period)', 'authenticated', adm,
    pg_temp.ts_v_sub(d8b, 'zz-ro-s8b', 'delete', null, w_mark || ': zz-ro R13b'),
    'ERROR P0001: The rest of this shift (on ' || to_char(e1, dy) || ') is in the next pay period, so it cannot be deleted as a whole here. Fix it in Gusto');
  perform pg_temp.ts_v('R14b two days, 8 hours, N + 1 not flagged (real overnight work): refused', 'authenticated', adm,
    pg_temp.ts_v_sub(d14b, 'zz-ro-s14b', 'delete', pg_temp.ts_v_days(n, 2), c_mark || ': zz-ro R14b'), r_flag);
  perform pg_temp.ts_v('R17 no row on N + 1: refused in the two-day words', 'authenticated', adm,
    pg_temp.ts_v_sub(d17, 'zz-ro-s17', 'delete', pg_temp.ts_v_days(n, 2), c_mark || ': zz-ro R17'),
    'ERROR P0001: The rest of this shift (on ' || to_char(n + 1, dy) || ') is not on a day you can change, so it cannot be deleted as a whole here. Delete it in Gusto');
  perform pg_temp.ts_v('R17b N + 1 shows another id: refused', 'authenticated', adm,
    pg_temp.ts_v_sub(d17b, 'zz-ro-s17b', 'delete', pg_temp.ts_v_days(n, 2), c_mark || ': zz-ro R17b'),
    'ERROR P0001: Gusto does not show the rest of this shift on ' || to_char(n + 1, dy) || '. Reload after the next sync');
  perform pg_temp.ts_v('R18 its last part to 11:59:59 PM today: the day after has not happened, so it may go on', 'authenticated', adm,
    pg_temp.ts_v_sub(d18, 'zz-ro-s18', 'delete', pg_temp.ts_v_days(today - 2, 3), c_mark || ': zz-ro R18'), future);
  perform pg_temp.ts_v('R20 without the days the page showed (an older page, or another caller): refused', 'authenticated', adm,
    pg_temp.ts_v_sub(d13, 'zz-ro-s13', 'delete', null, c_mark || ': zz-ro R20'), 'ERROR P0001: Someone changed this shift since you opened it. Reload and try again');
  perform pg_temp.ts_v('R21 the page showed fewer days than the server finds (a sync since): refused', 'authenticated', adm,
    pg_temp.ts_v_sub(d13, 'zz-ro-s13', 'delete', pg_temp.ts_v_days(n, 2), c_mark || ': zz-ro R21'), 'ERROR P0001: Someone changed this shift since you opened it. Reload and try again');
  perform pg_temp.ts_v('R21b ... or other days: refused', 'authenticated', adm,
    pg_temp.ts_v_sub(d13, 'zz-ro-s13', 'delete', jsonb_build_object('days', jsonb_build_array(to_char(n + 2, 'YYYY-MM-DD'), to_char(n + 1, 'YYYY-MM-DD'))), c_mark || ': zz-ro R21b'),
    'ERROR P0001: Someone changed this shift since you opened it. Reload and try again');
  perform pg_temp.ts_v('R21c ... and the right days go (the after stays null: a delete has none)', 'authenticated', adm,
    pg_temp.ts_v_sub(d13, 'zz-ro-s13', 'delete', pg_temp.ts_v_days(n, 3), c_mark || ': zz-ro R21c'), 'delete/none/pending');
  perform pg_temp.ts_v('R21d ... stored with after null and both carried days', null, null,
    format($q$select coalesce(after::text, '(null)') || '/' || jsonb_array_length(before->'chain') from public.ts_edits where note = %L$q$, c_mark || ': zz-ro R21c'), '(null)/2');
  perform pg_temp.ts_v('R21e ... the refused ones stored nothing', null, null,
    format($q$select count(*) from public.ts_edits where note in (%L, %L, %L)$q$, c_mark || ': zz-ro R20', c_mark || ': zz-ro R21', c_mark || ': zz-ro R21b'), '0');
  perform pg_temp.ts_v('R18b ... none of the refused ones stored anything', null, null,
    format($q$select count(*) from public.ts_edits where note in (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)$q$,
           c_mark || ': zz-ro R4', c_mark || ': zz-ro R5', c_mark || ': zz-ro R6', c_mark || ': zz-ro R9', c_mark || ': zz-ro R12',
           w_mark || ': zz-ro R13', w_mark || ': zz-ro R13b', c_mark || ': zz-ro R14b', c_mark || ': zz-ro R17', c_mark || ': zz-ro R17b',
           c_mark || ': zz-ro R18'), '0');

  -- ---------------------------------------------------------------- R. a department manager
  perform pg_temp.ts_v_gianni(false, true, '[{"company":"zz_ro_a","department":"Distro/Trim"}]');
  perform pg_temp.ts_v('R7 a Distro/Trim manager, the last day in Packaging (a day they cannot see): refused, nothing told about it', 'authenticated', adm,
    pg_temp.ts_v_sub(d7, 'zz-ro-s7', 'delete', pg_temp.ts_v_days(n, 3), c_mark || ': zz-ro R7'),
    'ERROR P0001: The rest of this shift (on ' || to_char(n + 2, dy) || ') is not on a day you can change, so it cannot be deleted as a whole here. Delete it in Gusto');
  perform pg_temp.ts_v('R7b ... the same manager deletes a chain in their own department', 'authenticated', adm,
    pg_temp.ts_v_sub(d12, 'zz-ro-s12', 'delete', pg_temp.ts_v_days(n, 3), c_mark || ': zz-ro R7b'), 'delete/none/pending');
  perform pg_temp.ts_v_gianni(true, true, '[]');

  perform set_config('request.headers', '', true);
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
