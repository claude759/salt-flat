-- Verification for supabase/ba-task-moves.sql (an email when someone else moves your task to another day).
--
-- One transaction that ROLLS BACK: throwaway tasks on the New York board (accounts 'Zz Move Test ...') given to two
-- real New York people (P1 and P2: the first two active New York profiles whose first name the board resolves to
-- them) and moved by a third real profile (the mover); nobody is emailed, the timer can't see uncommitted rows.
-- Notice and 9 AM email log rows are written by hand, then schedule_task_move_notices() is read as of tomorrow noon
-- New York time. Run it after ba-task-moves.sql:
--   node ~/claude-sql/run-sql-ca.mjs supabase/ba-task-moves-verify.sql
-- The last result set is the pass/fail table. Every row must say pass = true.

begin;

create temp table mv_results (seq serial primary key, test text not null, expected text not null, got text) on commit drop;

create function pg_temp.mv_check(p_test text, p_expected text, p_got text) returns void language sql as $$
  insert into mv_results (test, expected, got) values (p_test, p_expected, coalesce(p_got, '(null)'));
$$;
-- act as a signed-in person (auth.uid()), or as the server (no one)
create function pg_temp.mv_as(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', case when p_uid is null then '' else
           json_build_object('sub', p_uid, 'role', 'authenticated')::text end, true),
         set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
$$;
-- the move rows of a task, oldest first: their statuses
create function pg_temp.mv_status(p_task uuid) returns text language sql as $$
  select coalesce(string_agg(status, ',' order by first_moved_at, status desc), '')
    from public.schedule_task_moves where task_id = p_task;
$$;
-- how the notices list a task: '' when not listed, else 'first name: from -> date (n tasks for them)'
create function pg_temp.mv_listed(p_task uuid, p_now timestamptz) returns text language sql as $$
  select coalesce((select split_part(r.full_name, ' ', 1) || ': ' || (t->>'from') || ' -> ' || (t->>'date')
                          || ' (' || jsonb_array_length(r.tasks) || ' tasks)'
                     from public.schedule_task_move_notices(p_now) r, jsonb_array_elements(r.tasks) t
                    where (t->>'id')::uuid = p_task limit 1), '');
$$;

do $v$
declare
  p1 uuid; p2 uuid; mover uuid; fn1 text; fn2 text;
  d1  date := (now() at time zone 'America/New_York')::date + 1;   -- tomorrow on New York's clock
  pn  timestamptz := ((now() at time zone 'America/New_York')::date + 1 + time '12:00') at time zone 'America/New_York';
  late timestamptz := ((now() at time zone 'America/New_York')::date + 1 + time '22:00') at time zone 'America/New_York';
  ta uuid; tb uuid; tc uuid; td uuid; te uuid; tf uuid; tg uuid; th uuid; ti uuid; tj uuid; tk uuid; tl uuid; tm uuid;
begin
  select id, fn into p1, fn1 from (
    select p.id, split_part(trim(p.full_name), ' ', 1) as fn, p.full_name from public.profiles p
     where p.active and (p.region = 'NY' or p.home_region = 'NY') and coalesce(p.email, '') <> ''
       and public.schedule_person('NY', split_part(trim(p.full_name), ' ', 1)) = p.id) c
   order by full_name limit 1;
  select id, fn into p2, fn2 from (
    select p.id, split_part(trim(p.full_name), ' ', 1) as fn, p.full_name from public.profiles p
     where p.active and (p.region = 'NY' or p.home_region = 'NY') and coalesce(p.email, '') <> '' and p.id <> p1
       and public.schedule_person('NY', split_part(trim(p.full_name), ' ', 1)) = p.id) c
   order by full_name limit 1;
  select id into mover from public.profiles where active and id not in (p1, p2) order by full_name limit 1;
  perform pg_temp.mv_check('S1 two New York people and a mover are found', 'true',
    (p1 is not null and p2 is not null and mover is not null)::text);

  -- tasks the mover gave P1; each told by a new-task email an hour ago unless a test says otherwise
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at)
  values ('NY', d1 + 2, 'Zz Move Test A', fn1, 'visit', mover, now() - interval '1 day') returning id into ta;
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at)
  values ('NY', d1 + 2, 'Zz Move Test B', fn1, 'visit', mover, now() - interval '1 day') returning id into tb;
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at)
  values ('NY', d1 + 2, 'Zz Move Test C', fn1, 'visit', mover, now() - interval '1 day') returning id into tc;
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at)
  values ('NY', d1 + 2, 'Zz Move Test D', fn1, 'visit', mover, now() - interval '1 day') returning id into td;
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at)
  values ('NY', d1 + 2, 'Zz Move Test E', fn1, 'training', p1, now() - interval '1 day') returning id into te;
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at)
  values ('NY', d1 + 2, 'Zz Move Test F', fn1, 'visit', mover, now() - interval '1 day') returning id into tf;
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at)
  values ('NY', d1 + 2, 'Zz Move Test G', fn1, 'visit', mover, now() - interval '1 day') returning id into tg;
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at)
  values ('NY', d1 + 2, 'Zz Move Test H', fn1, 'delivery', mover, now() - interval '1 day') returning id into th;
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at, done_at, done_how)
  values ('NY', d1 + 2, 'Zz Move Test I', fn1, 'visit', mover, now() - interval '1 day', now(), 'marked') returning id into ti;
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at)
  values ('NY', d1 + 2, 'Zz Move Test J', fn1, 'visit', mover, now() - interval '1 day') returning id into tj;
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at)
  values ('NY', d1 + 2, 'Zz Move Test K', fn1, 'visit', mover, now() - interval '1 day') returning id into tk;
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at)
  values ('NY', d1 + 2, 'Zz Move Test L', fn1, 'visit', mover, now() - interval '1 day') returning id into tl;
  insert into public.schedule_tasks (state, task_date, account, driver, kind, created_by, created_at)
  values ('NY', d1 + 2, 'Zz Move Test M', fn1, 'visit', mover, now() - interval '1 day') returning id into tm;
  insert into public.schedule_task_notice_log (task_id, person_id, sent_at, told)
  select x, p1, now() - interval '1 hour', true from unnest(array[ta, tb, tc, tf, tg, th, ti, tj, tk, tl]) x;
  -- D is told by nothing (no email listed it yet); M only by a 9 AM email an hour ago
  insert into public.schedule_task_digest_log (person_id, sent_on, task_ids, sent_at)
  values (p1, (now() at time zone 'America/New_York')::date - 400, array[tm], now() - interval '1 hour');

  -- A: the mover moves it twice, then back
  perform pg_temp.mv_as(mover);
  update public.schedule_tasks set task_date = d1 + 4, updated_at = now() where id = ta;
  perform pg_temp.mv_check('A1 moved by the mover: one move waits', 'pending', pg_temp.mv_status(ta));
  perform pg_temp.mv_check('A2 P1 hears about it, from the day they knew to the new one',
    fn1 || ': ' || (d1 + 2) || ' -> ' || (d1 + 4) || ' (%', pg_temp.mv_listed(ta, pn));
  update public.schedule_tasks set task_date = d1 + 5, updated_at = now() where id = ta;
  perform pg_temp.mv_check('A3 moved again: still one move, to the last day', 'pending', pg_temp.mv_status(ta));
  perform pg_temp.mv_check('A4 one email from the day they knew to the last day',
    fn1 || ': ' || (d1 + 2) || ' -> ' || (d1 + 5) || ' (%', pg_temp.mv_listed(ta, pn));
  update public.schedule_tasks set task_date = d1 + 2, updated_at = now() where id = ta;
  perform pg_temp.mv_check('A5 moved back to the day they knew: dropped', 'dropped', pg_temp.mv_status(ta));
  perform pg_temp.mv_check('A6 and not listed', '', pg_temp.mv_listed(ta, pn));
  -- a time or notes change is not a move
  update public.schedule_tasks set task_time = '10:00', notes = 'zz', updated_at = now() where id = ta;
  perform pg_temp.mv_check('A7 a time or notes change records nothing', 'dropped', pg_temp.mv_status(ta));

  -- B: P1 moves their own task; the mover moves one and P1 moves it again
  perform pg_temp.mv_as(p1);
  update public.schedule_tasks set task_date = d1 + 3, updated_at = now() where id = tb;
  perform pg_temp.mv_check('B1 P1 moved it themselves: nothing waits', '', pg_temp.mv_status(tb));
  perform pg_temp.mv_as(mover);
  update public.schedule_tasks set task_date = d1 + 3, updated_at = now() where id = tc;
  perform pg_temp.mv_as(p1);
  update public.schedule_tasks set task_date = d1 + 6, updated_at = now() where id = tc;
  perform pg_temp.mv_check('B2 the mover moved it, then P1 did: dropped', 'dropped', pg_temp.mv_status(tc));
  perform pg_temp.mv_check('B3 and not listed', '', pg_temp.mv_listed(tc, pn));

  -- C: a change from the server (a data fix) tells nobody
  perform pg_temp.mv_as(null);
  update public.schedule_tasks set task_date = d1 + 3, updated_at = now() where id = tf;
  perform pg_temp.mv_check('C1 a server change records nothing', '', pg_temp.mv_status(tf));

  -- D: never told about it: the new-task email will carry the new day
  perform pg_temp.mv_as(mover);
  update public.schedule_tasks set task_date = d1 + 3, updated_at = now() where id = td;
  perform pg_temp.mv_check('D1 never told about the task: not listed', '', pg_temp.mv_listed(td, pn));
  -- E: P1 made it, so they knew its day
  update public.schedule_tasks set task_date = d1 + 3, updated_at = now() where id = te;
  perform pg_temp.mv_check('D2 their own task moved by the mover: listed',
    fn1 || ': ' || (d1 + 2) || ' -> ' || (d1 + 3) || ' (%', pg_temp.mv_listed(te, pn));
  -- M: told by a 9 AM email
  update public.schedule_tasks set task_date = d1 + 3, updated_at = now() where id = tm;
  perform pg_temp.mv_check('D3 told by a 9 AM email before the move: listed',
    fn1 || ': ' || (d1 + 2) || ' -> ' || (d1 + 3) || ' (%', pg_temp.mv_listed(tm, pn));

  -- G: an email after the move listed it on its new day
  update public.schedule_tasks set task_date = d1 + 3, updated_at = now() where id = tg;
  update public.schedule_task_notice_log set sent_at = now() + interval '1 minute' where task_id = tg and person_id = p1;
  perform pg_temp.mv_check('E1 a new-task email after the move: not listed', '', pg_temp.mv_listed(tg, pn));
  update public.schedule_tasks set task_date = d1 + 7, updated_at = now() where id = tg;
  perform pg_temp.mv_check('E2 moved again: the first move was shown, a new one waits', 'shown,pending', pg_temp.mv_status(tg));
  update public.schedule_task_moves set first_moved_at = now() + interval '2 minutes', moved_at = now() + interval '2 minutes'
   where task_id = tg and status = 'pending';
  perform pg_temp.mv_check('E3 and it goes from the day that email showed',
    fn1 || ': ' || (d1 + 3) || ' -> ' || (d1 + 7) || ' (%', pg_temp.mv_listed(tg, pn));

  -- F: things never told
  update public.schedule_tasks set task_date = (now() at time zone 'America/New_York')::date - 1, updated_at = now() where id = tj;
  perform pg_temp.mv_check('F1 moved to a day already past: not listed', '', pg_temp.mv_listed(tj, pn));
  update public.schedule_tasks set task_date = d1 + 3, updated_at = now() where id = th;
  perform pg_temp.mv_check('F2 a delivery: nothing waits', '', pg_temp.mv_status(th));
  update public.schedule_tasks set task_date = d1 + 3, updated_at = now() where id = ti;
  perform pg_temp.mv_check('F3 a done task: nothing waits', '', pg_temp.mv_status(ti));
  update public.schedule_tasks set task_date = d1 + 3, updated_at = now() where id = tk;
  update public.schedule_tasks set done_at = now(), done_how = 'marked', updated_at = now() where id = tk;
  perform pg_temp.mv_check('F4 done after the move: not listed', '', pg_temp.mv_listed(tk, pn));
  update public.schedule_tasks set task_date = d1 + 3, updated_at = now() where id = tl;
  update public.schedule_tasks set deleted_at = now(), deleted_by = mover, updated_at = now() where id = tl;
  perform pg_temp.mv_check('F5 deleted after the move: not listed', '', pg_temp.mv_listed(tl, pn));

  -- G: given to P2 after the move
  update public.schedule_tasks set task_date = d1 + 4, updated_at = now() where id = tf;
  perform pg_temp.mv_check('G0 the mover moved F', 'pending', pg_temp.mv_status(tf));
  update public.schedule_tasks set driver = fn2, updated_at = now() where id = tf;
  perform pg_temp.mv_check('G1 given to P2 after the move: not listed for anyone', '', pg_temp.mv_listed(tf, pn));

  -- H: together, waiting, hours
  perform pg_temp.mv_check('H1 P1''s moves come in one email (E, M and G)', '% (3 tasks)', pg_temp.mv_listed(te, pn));
  update public.schedule_task_moves set moved_at = pn - interval '1 minute' where task_id = te and status = 'pending';
  perform pg_temp.mv_check('H2 a move under 2 minutes old holds their whole email', '', pg_temp.mv_listed(tm, pn));
  update public.schedule_task_moves set moved_at = now() where task_id = te and status = 'pending';
  perform pg_temp.mv_check('H3 nothing goes out at 10 PM on the board''s clock', '', pg_temp.mv_listed(tm, late));
  perform pg_temp.mv_check('H4 the timer''s test answers', 'true', exists (select 1 from public.schedule_task_move_notices(pn))::text);
  perform pg_temp.mv_check('H5 anon and signed-in people can''t read the moves', 'false,false',
    has_table_privilege('anon', 'public.schedule_task_moves', 'select')::text || ',' ||
    has_table_privilege('authenticated', 'public.schedule_task_moves', 'select')::text);
  perform pg_temp.mv_check('H6 only the server calls the notices', 'false',
    has_function_privilege('authenticated', 'public.schedule_task_move_notices(timestamptz)', 'execute')::text);
  perform pg_temp.mv_as(null);
end $v$;

-- ------------------------------------------------------------------ result (then everything rolls back)
select seq, test, expected, got, pass
  from (select seq, test, expected, got, (got like expected) as pass from mv_results
        union all
        select 0, 'SUMMARY: ' || count(*) filter (where got like expected) || ' of ' || count(*) || ' checks pass',
               '', '', bool_and(got like expected)
          from mv_results) r
 order by seq;

rollback;
