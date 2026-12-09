-- BA app Schedule: an email when someone else moves your task to another day, and New York's 9 AM email on New York
-- time (Gianni 2026-12-09, "1. yes 2. yes", after Amanda asked to adjust a task's date after it was created).
--
-- 1. A moved day. Until now a person heard about a task once (the new-task email a few minutes after it was given to
--    them, or the 9 AM email); a change of day reached them only in the app. Now, when someone moves an open task to
--    another day, the person it's given to gets one email a few minutes later saying its new day and the day it was on.
--    A trigger on schedule_tasks keeps one waiting move per task and person (schedule_task_moves): several moves in a
--    row become one email from the day they knew to the last day it went to, and a task moved back to that day sends
--    nothing. The 5-minute timer of the new-task emails (ba-task-notices) also sends these, through ba-notify's job
--    'task-notices' (schedule_task_move_notices below).
--    No email when: they moved it themselves; the task is done, deleted or a delivery; its new day has passed (the
--    board's clock); it was moved back; it's now given to someone else (the new person gets the new-task email); they
--    never heard of the task (they didn't make it and no email listed it before it moved: the new-task email will
--    carry its new day); an email after the move already listed it with its new day; or the change came from the
--    server and not from a signed-in person (a data fix). Same hours as the new-task emails: 7 AM to 9 PM on the
--    board's clock, once the person's moves have stood for 2 minutes, one try per email (a failed one is not sent again).
-- 2. The 9 AM "Your tasks" email ran at 9 AM Los Angeles time for everyone, noon for New York. The timer now also runs
--    at 13:04 and 14:04 UTC, and ba-notify sends each board's people at that board's 9 AM (California on Los Angeles
--    time, New York on New York time).
--
-- Order: apply this file first (the trigger starts keeping moves; the old ba-notify ignores them and skips the extra
-- 9 AM runs), then deploy ba-notify from ba/ with --no-verify-jwt (ba/supabase/config.toml). Run
-- supabase/ba-task-moves-verify.sql after: it rolls back and every row must say pass. Safe to run again.
-- Applied from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs supabase/ba-task-moves.sql

-- ── 1. the moves waiting to be told ─────────────────────────────────────────────────────────────────
-- One row per run of moves of a task for one person. status: pending (waiting), sending (an email has claimed it),
-- sent, failed (its one try failed), shown (an email after the move already listed the task with its new day),
-- dropped (moved back, moved by the person, or no longer something to tell).
create table if not exists public.schedule_task_moves (
  id             uuid primary key default gen_random_uuid(),
  task_id        uuid not null references public.schedule_tasks(id) on delete cascade,
  person_id      uuid not null,
  from_date      date not null,                       -- the day they knew
  to_date        date not null,                       -- the day it went to last
  first_moved_at timestamptz not null default now(),
  moved_at       timestamptz not null default now(),  -- the last move
  moved_by       uuid,
  status         text not null default 'pending'
                 check (status in ('pending','sending','sent','failed','shown','dropped')),
  sent_at        timestamptz
);
create unique index if not exists schedule_task_moves_one_pending
  on public.schedule_task_moves (task_id, person_id) where status = 'pending';
create index if not exists schedule_task_moves_status on public.schedule_task_moves (status, moved_at);
alter table public.schedule_task_moves enable row level security;
revoke all on public.schedule_task_moves from anon, authenticated;

-- ── 2. the trigger: a task's day changed ────────────────────────────────────────────────────────────
create or replace function public.trg_schedule_task_moved()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_who    uuid := auth.uid();
  v_person uuid := public.schedule_person(new.state, new.driver);
  v_kind   text := coalesce(new.kind, case when nullif(trim(coalesce(new.so_num, '')), '') is null
                                           then 'visit' else 'delivery' end);
  v_p      public.schedule_task_moves%rowtype;
  v_has    boolean := false;
begin
  if v_who is null or v_person is null then return null; end if;   -- a server change, or nobody to tell
  select * into v_p from public.schedule_task_moves
   where task_id = new.id and person_id = v_person and status = 'pending' for update;
  v_has := found;
  -- a new-task email or a 9 AM email sent after that move listed the task on its new day: told already
  if v_has and (exists (select 1 from public.schedule_task_notice_log n
                         where n.task_id = new.id and n.person_id = v_person and n.told and n.sent_at > v_p.moved_at)
             or exists (select 1 from public.schedule_task_digest_log l
                         where l.person_id = v_person and new.id = any(l.task_ids) and l.sent_at > v_p.moved_at)) then
    update public.schedule_task_moves set status = 'shown' where id = v_p.id;
    v_has := false;
  end if;
  -- they moved it themselves, or it's no longer something to tell: nothing waits for this task
  if v_who = v_person or new.deleted_at is not null or new.done_at is not null or v_kind = 'delivery' then
    if v_has then update public.schedule_task_moves set status = 'dropped' where id = v_p.id; end if;
    return null;
  end if;
  if v_has then
    if new.task_date = v_p.from_date then           -- back on the day they know
      update public.schedule_task_moves set status = 'dropped', to_date = new.task_date, moved_at = now(), moved_by = v_who
       where id = v_p.id;
    else
      update public.schedule_task_moves set to_date = new.task_date, moved_at = now(), moved_by = v_who
       where id = v_p.id;
    end if;
  else
    insert into public.schedule_task_moves (task_id, person_id, from_date, to_date, first_moved_at, moved_at, moved_by)
    values (new.id, v_person, old.task_date, new.task_date, now(), now(), v_who);
  end if;
  return null;
end $$;
revoke all on function public.trg_schedule_task_moved() from public, anon, authenticated;

drop trigger if exists schedule_task_moved on public.schedule_tasks;
create trigger schedule_task_moved after update on public.schedule_tasks
  for each row when (old.task_date is distinct from new.task_date)
  execute function public.trg_schedule_task_moved();

-- ── 3. who has moved tasks to hear about ────────────────────────────────────────────────────────────
-- One row per person, each task with its new day (date), the day it was on (from), who moved it (by) and move_id, the
-- row the email claims (only while its to_date is still that day). p_now is for the verify script; the timer and
-- ba-notify call it without one.
create or replace function public.schedule_task_move_notices(p_now timestamptz default now())
returns table(person_id uuid, email text, full_name text, state text, tasks jsonb)
language sql stable security definer set search_path = public as $$
  with m as (
    select m.id as move_id, m.task_id, m.person_id, m.from_date, m.to_date, m.first_moved_at, m.moved_at, m.moved_by,
           s.state, s.task_date, s.task_time, s.title, s.account, s.notes, s.booking, s.created_by, s.driver,
           coalesce(s.kind, case when nullif(trim(coalesce(s.so_num, '')), '') is null then 'visit' else 'delivery' end) as k,
           (p_now at time zone case when s.state in ('NY','FL') then 'America/New_York'
                                    else 'America/Los_Angeles' end) as here
      from public.schedule_task_moves m
      join public.schedule_tasks s on s.id = m.task_id
     where m.status = 'pending' and m.moved_at > p_now - interval '2 days'
       and s.deleted_at is null and s.done_at is null
  ), j as (
    select m.*, p.email, p.full_name as pname, mb.full_name as by_name
      from m join public.profiles p on p.id = m.person_id and p.active and coalesce(p.email, '') <> ''
      left join public.profiles mb on mb.id = m.moved_by
     where m.k <> 'delivery'
       and m.task_date = m.to_date and m.task_date <> m.from_date
       and m.task_date >= m.here::date
       and m.here::time >= time '07:00' and m.here::time < time '21:00'
       and m.moved_by is distinct from m.person_id
       and public.schedule_person(m.state, m.driver) = m.person_id
       -- they knew the day it moved from: they made the task, or an email told them about it before it moved
       and (m.created_by = m.person_id
            or exists (select 1 from public.schedule_task_notice_log n
                        where n.task_id = m.task_id and n.person_id = m.person_id and n.told
                          and (n.sent_at is null or n.sent_at < m.first_moved_at))
            or exists (select 1 from public.schedule_task_digest_log l
                        where l.person_id = m.person_id and m.task_id = any(l.task_ids) and l.sent_at < m.first_moved_at)
            or exists (select 1 from public.schedule_task_moves x
                        where x.task_id = m.task_id and x.person_id = m.person_id and x.status = 'sent'
                          and x.to_date = m.from_date))
       -- and no email since the last move has listed it on its new day
       and not exists (select 1 from public.schedule_task_notice_log n
                        where n.task_id = m.task_id and n.person_id = m.person_id and n.sent_at >= m.moved_at)
       and not exists (select 1 from public.schedule_task_digest_log l
                        where l.person_id = m.person_id and m.task_id = any(l.task_ids) and l.sent_at >= m.moved_at)
  )
  select j.person_id, max(j.email), max(j.pname), max(j.state),
         jsonb_agg(jsonb_build_object('id', j.task_id, 'move_id', j.move_id, 'date', j.task_date, 'from', j.from_date,
                     'time', j.task_time, 'kind', j.k, 'title', j.title, 'account', j.account, 'notes', j.notes,
                     'booking', j.booking, 'by', j.by_name)
                   order by j.task_date, j.task_time nulls last)
    from j
   group by j.person_id
  having max(j.moved_at) <= p_now - interval '2 minutes';
$$;
revoke all on function public.schedule_task_move_notices(timestamptz) from public, anon, authenticated;
grant execute on function public.schedule_task_move_notices(timestamptz) to service_role;

-- ── 4. the timers ───────────────────────────────────────────────────────────────────────────────────
-- the 5-minute one calls ba-notify when there is a new task or a moved day to tell
select cron.schedule('ba-task-notices', '*/5 * * * *', $cron$
  select net.http_post(
    url := 'https://dhiqhgtmelxwelyoowle.supabase.co/functions/v1/ba-notify',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-notify-secret',(select decrypted_secret from vault.decrypted_secrets where name='ba_notify_secret')),
    body := jsonb_build_object('job','task-notices'),
    timeout_milliseconds := 30000)
  where exists (select 1 from public.schedule_task_notices())
     or exists (select 1 from public.schedule_task_move_notices());
$cron$);

-- the 9 AM email: 13:04 and 14:04 UTC are 9:04 AM in New York (summer, winter), 16:04 and 17:04 in Los Angeles
select cron.schedule('ba-task-digest', '4 13,14,16,17 * * *', $cron$
  select net.http_post(
    url := 'https://dhiqhgtmelxwelyoowle.supabase.co/functions/v1/ba-notify',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-notify-secret',(select decrypted_secret from vault.decrypted_secrets where name='ba_notify_secret')),
    body := jsonb_build_object('job','tasks'));
$cron$);
