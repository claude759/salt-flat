-- Verification for supabase/ts-edit-approval.sql (Missed punch requests wait for an admin's OK; Gianni 2026-12-09).
-- One transaction that ROLLS BACK, in the harness of supabase/ts-edit-start-waits-verify.sql: a throwaway company 'zz_ok_a',
-- synthetic people "Test Person zz-ok-...", day rows two days back, and a throwaway sync key. Identities: admin = gianni@
-- (Google); lead = a throwaway sign-in zz-ok-lead@ (Google, not an admin, granted the throwaway company); automation@ with
-- the sync key (the edit worker).
-- Run after ts-edit-approval.sql: node ~/claude-sql/run-sql-ca.mjs supabase/ts-edit-approval-verify.sql
-- The last result set is the pass/fail table. Every row must say pass = true.

begin;

create temp table ts_v_results (
  seq serial primary key,
  test text not null,
  expected text not null,      -- a LIKE pattern (escape '!'); plain text means equal
  got text
) on commit drop;

-- Run p_sql as an identity and return its single value as text, or 'ERROR <sqlstate>: <message>'

create function pg_temp.ts_v_as(p_role text, p_email text, p_sql text) returns text
language plpgsql as $f$
declare v_me text := current_user; v_sub text; v_claims text := ''; v_out text; v_amr text;
begin
  if p_role = 'authenticated' then
    select u.id::text into v_sub from auth.users u where lower(u.email) = lower(p_email) and u.email_confirmed_at is not null limit 1;
    if v_sub is null then raise exception 'verify needs a confirmed auth.users row for %', p_email; end if;
    v_amr := case when lower(p_email) = 'automation@wizardtrees.com' then 'password' else 'oauth' end;
    v_claims := jsonb_build_object('sub', v_sub, 'role', 'authenticated', 'aal', 'aal1',
                  'amr', jsonb_build_array(jsonb_build_object('method', v_amr, 'timestamp', extract(epoch from now())::bigint)))::text;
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

create function pg_temp.ts_v(p_test text, p_role text, p_email text, p_sql text, p_expected text) returns void
language sql as $f$
  insert into pg_temp.ts_v_results (test, expected, got)
  values (p_test, coalesce(p_expected, '(null)'), pg_temp.ts_v_as(p_role, p_email, p_sql));
$f$;

-- ---------------------------------------------------------------- time helpers (owner only, as in ts-edits-verify.sql)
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

-- UTC with milliseconds and 'Z', as a browser's toISOString() sends it (null stays null).
create function pg_temp.ts_v_z(p_ts timestamptz) returns text
language sql stable as $f$ select to_char(p_ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $f$;

-- An edit's after as the page sends it: UTC 'Z' times (p_out null = no end), breaks in the order given.
-- p_brks = [["10:00", "10:10", "rest"], ...] on day p_d (an end null = a break still running).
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

-- A ts_days shift as the sync writes it (p_out null = still clocked in), breaks as for ts_v_after.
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

-- One synthetic day row of 'zz_ok_a' (Distro/Trim), last synced an hour ago; returns its id.
create function pg_temp.ts_v_day(p_uuid text, p_d date, p_shifts jsonb) returns text
language sql as $f$
  insert into public.ts_days (id, company, region, employee_uuid, employee_name, department, work_date, first_in, last_out, shifts, "open", synced_at)
  values ('zz_ok_a:' || p_uuid || ':' || to_char(p_d, 'YYYY-MM-DD'), 'zz_ok_a', 'CA', p_uuid, 'Test Person ' || p_uuid,
          'Distro/Trim', p_d, (p_shifts->0->>'in')::timestamptz, (p_shifts->-1->>'out')::timestamptz, p_shifts,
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
-- worker mark, returning 'status/error/applied_at is set' for that part
create function pg_temp.ts_v_mark(p_id uuid, p_part text, p_status text, p_error text) returns text
language sql immutable as $f$
  select format($q$select (r->>(%L || '_status')) || '/' || coalesce(r->>(%L || '_error'), '(none)') || '/' || (r->>(%L || '_applied_at') is not null) from (select public.ts_edit_mark(%L::uuid, %L, %L, %L) r) s$q$,
                p_part, p_part, p_part, p_id, p_part, p_status, p_error)
$f$;
-- (owner) the edit saved with this reason, and its 'times/breaks/cancelled_by'
create function pg_temp.ts_v_id(p_note text) returns uuid
language sql as $f$ select e.id from public.ts_edits e where e.note = p_note $f$;
create function pg_temp.ts_v_st(p_note text) returns text
language sql as $f$
  select coalesce(string_agg(e.times_status || '/' || e.breaks_status || '/' || coalesce(e.cancelled_by, '(none)'), ','), '(no edit)')
    from public.ts_edits e where e.note = p_note
$f$;

-- ------------------------------------------------------------------ setup (as owner, rolled back)
insert into public.ts_companies (key, name, region) values ('zz_ok_a', 'Verify Approval', 'CA') on conflict do nothing;
insert into public.ts_sync_keys (key_hash, label) values (encode(sha256(convert_to('zz-ok-sync-key', 'utf8')), 'hex'), 'verify approval (rolled back)');
-- the throwaway lead: a confirmed Google sign-in, an active non-admin row, and a grant on the throwaway company
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', 'zz-ok-lead@wizardtrees.com', now(),
        '{"provider": "google", "providers": ["google"]}', '{}', now(), now());
insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
select 'zz-ok-lead-google', u.id, '{"email": "zz-ok-lead@wizardtrees.com", "custom_claims": {"hd": "wizardtrees.com"}}', 'google', now(), now()
  from auth.users u where u.email = 'zz-ok-lead@wizardtrees.com';
insert into public.ts_access (email, is_admin, active, note) values ('zz-ok-lead@wizardtrees.com', false, true, 'verify approval (rolled back)');
insert into public.ts_grants (email, company, department) values ('zz-ok-lead@wizardtrees.com', 'zz_ok_a', '*');
select set_config('request.headers', '', true);

do $v$
declare
  adm    constant text := 'gianni@wizardtrees.com';
  lead   constant text := 'zz-ok-lead@wizardtrees.com';
  aut    constant text := 'automation@wizardtrees.com';
  la     constant text := 'America/Los_Angeles';
  t      constant date := (now() at time zone 'America/Los_Angeles')::date - 2;
  key_on constant text := '{"x-ts-sync-key": "zz-ok-sync-key"}';
  d1 text; d2 text; d3 text; r1 uuid; r2 uuid; r3 uuid;
begin
  d1 := pg_temp.ts_v_day('zz-ok-1', t, jsonb_build_array(pg_temp.ts_v_shift('zz-ok-s1', t, la, '06:17', null, '[]')));
  d2 := pg_temp.ts_v_day('zz-ok-2', t, jsonb_build_array(pg_temp.ts_v_shift('zz-ok-s2', t, la, '08:00', '16:00', '[]')));
  d3 := pg_temp.ts_v_day('zz-ok-3', t, jsonb_build_array(pg_temp.ts_v_shift('zz-ok-s3', t, la, '08:00', '16:00', '[]')));

  perform pg_temp.ts_v('A1 the two new RPCs: security definer, run by authenticated, not anon', null, null,
    $q$select count(*) || '/' || bool_and(p.prosecdef) || '/' || bool_and(has_function_privilege('authenticated', p.oid, 'EXECUTE'))
              || '/' || bool_and(not has_function_privilege('anon', p.oid, 'EXECUTE'))
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('ts_edit_request', 'ts_edit_approve')$q$,
    '2/true/true/true');

  -- R. a lead's request: stored, waiting
  perform pg_temp.ts_v('R1 a lead requests a start alone (forgot to clock in): stored pending, waiting for the OK', 'authenticated', lead,
    format($q$select (r->>'times_status') || '/' || (r->>'needs_ok') || '/' || coalesce(r->>'ok_at', '(none)') from (select public.ts_edit_request(%L, 'zz-ok-s1', 'update', %L::jsonb, 'zz-ok R1') r) s$q$,
      d1, pg_temp.ts_v_after(t, la, '06:06', null, '[]')::text), 'pending/true/(none)');
  r1 := pg_temp.ts_v_id('zz-ok R1');
  perform pg_temp.ts_v('R2 a request with no reason is refused', 'authenticated', lead,
    format($q$select public.ts_edit_request(%L, 'zz-ok-s2', 'update', %L::jsonb, '  ')::text$q$, d2, pg_temp.ts_v_after(t, la, '07:30', '16:00', '[]')::text),
    'ERROR P0001: Say what happened%');
  perform pg_temp.ts_v('R3 a note through a request is refused', 'authenticated', lead,
    format($q$select public.ts_edit_request(%L, 'zz-ok-s2', 'note', null, 'x')::text$q$, d2), 'ERROR P0001: A note needs no approval%');

  -- W. the worker never sees or claims it
  perform set_config('request.headers', key_on, true);
  perform pg_temp.ts_v('W1 ts_edits_pending(times) leaves the waiting request out', 'authenticated', aut,
    format($q$select (not (public.ts_edits_pending('times') @> jsonb_build_array(jsonb_build_object('id', %L::text))))::text$q$, r1), 'true');
  perform pg_temp.ts_v('W2 ts_edit_mark refuses to claim it', 'authenticated', aut, pg_temp.ts_v_mark(r1, 'times', 'applying', null),
    'ERROR 55000: Edit % waits for an admin to approve it');
  perform set_config('request.headers', '', true);

  -- O. the OK
  perform pg_temp.ts_v('O1 a lead cannot approve', 'authenticated', lead, format($q$select public.ts_edit_approve(%L::uuid)::text$q$, r1),
    'ERROR 42501: Only an admin can approve a request');
  perform pg_temp.ts_v('O2 the admin approves it', 'authenticated', adm,
    format($q$select (r->>'ok_by') || '/' || (r->>'ok_at' is not null) from (select public.ts_edit_approve(%L::uuid) r) s$q$, r1), 'gianni@wizardtrees.com/true');
  perform pg_temp.ts_v('O3 a second tap changes nothing', 'authenticated', adm,
    format($q$select (r->>'ok_by') from (select public.ts_edit_approve(%L::uuid) r) s$q$, r1), 'gianni@wizardtrees.com');
  perform set_config('request.headers', key_on, true);
  perform pg_temp.ts_v('O4 approved: ts_edits_pending(times) lists it', 'authenticated', aut,
    format($q$select (public.ts_edits_pending('times') @> jsonb_build_array(jsonb_build_object('id', %L::text)))::text$q$, r1), 'true');
  perform pg_temp.ts_v('O5 approved: the worker may claim it', 'authenticated', aut, pg_temp.ts_v_mark(r1, 'times', 'applying', null), 'applying/(none)/false');
  perform set_config('request.headers', '', true);

  -- D. a request denied (the admin cancels it) never goes
  perform pg_temp.ts_v('D1 a lead requests a start change on a finished shift', 'authenticated', lead,
    format($q$select (r->>'times_status') || '/' || (r->>'needs_ok') from (select public.ts_edit_request(%L, 'zz-ok-s2', 'update', %L::jsonb, 'zz-ok D1') r) s$q$,
      d2, pg_temp.ts_v_after(t, la, '07:30', '16:00', '[]')::text), 'pending/true');
  r2 := pg_temp.ts_v_id('zz-ok D1');
  perform pg_temp.ts_v('D2 the admin denies it (cancel)', 'authenticated', adm,
    format($q$select (r->>'times_status') || '/' || (r->>'cancelled_by') from (select public.ts_edit_cancel(%L::uuid) r) s$q$, r2), 'cancelled/gianni@wizardtrees.com');
  perform pg_temp.ts_v('D3 a denied request cannot be approved', 'authenticated', adm, format($q$select public.ts_edit_approve(%L::uuid)::text$q$, r2),
    'ERROR P0001: This request is no longer waiting%');

  -- G. an admin's own request is approved at once; a plain submit needs no OK
  perform pg_temp.ts_v('G1 the admin''s own request: approved at once', 'authenticated', adm,
    format($q$select (r->>'needs_ok') || '/' || (r->>'ok_by') from (select public.ts_edit_request(%L, 'zz-ok-s3', 'update', %L::jsonb, 'zz-ok G1') r) s$q$,
      d3, pg_temp.ts_v_after(t, la, '07:45', '16:00', '[]')::text), 'true/gianni@wizardtrees.com');
  perform pg_temp.ts_v('G2 a plain ts_edit_submit still needs no OK', 'authenticated', lead,
    format($q$select (r->>'needs_ok') from (select public.ts_edit_submit(%L, 'zz-ok-s3', 'update', %L::jsonb, 'zz-ok G2') r) s$q$,
      d3, pg_temp.ts_v_after(t, la, '07:40', '16:00', '[]')::text), 'false');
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
