-- Cultivation: Notes, the growers' morning meeting (Gianni, 2026-12-02: "We do need to work on a daily task aspect to this
-- project, the current tasks we have are the broader more abstract tasks but this is their daily tasks sheet, They meet
-- every morning creating this list of tast that need to be done at each facility", then "Let's just call the page Notes.
-- Build it"). Applied from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs supabase/cult-notes.sql (not pipeline_* tables,
-- so never by the Pipeline deploy). Safe to run again. Only Send to team (cult_notes_send) sends anything.
--
-- A day's meeting (who came, the updates) is one row for every facility (cult_notes_meetings). Each task belongs to its
-- facility (cult_notes_tasks): its section (flower, veg, or fix for to fix / build), its words, the room it names, who it is
-- for (names from cult_notes_people, which need no login) and its status (todo, progress, done) with who set it and when.
-- A task shows from the day it was added until the day it was done, so what isn't done carries over by itself; an
-- every-day task shows each day with that day's own status (cult_notes_daily). Deleted tasks are kept (deleted_at). Written
-- only through the functions below, by whoever may check off tasks, at their own facilities (cult_can_work and the
-- cult_scope_guard triggers of cultivation.sql).

create table if not exists public.cult_notes_meetings (
  day        date primary key,
  attendees  text check (length(attendees) <= 300),
  updates    text check (length(updates) <= 4000),
  updated_by text,
  updated_at timestamptz not null default now()
);
create table if not exists public.cult_notes_people (
  name     text primary key check (length(name) between 1 and 40),
  active   boolean not null default true,
  added_by text,
  added_at timestamptz not null default now()
);
create table if not exists public.cult_notes_tasks (
  id         bigint generated always as identity primary key,
  site       text not null check (site in ('S', 'F', 'I', 'O')),
  section    text not null default 'flower' check (section in ('flower', 'veg', 'fix')),
  text       text not null check (length(text) between 1 and 500),
  room_id    text references public.cult_rooms(id),
  who        text[] not null default '{}',
  daily      boolean not null default false,
  day        date not null,                                  -- the day it was added: it shows from then on
  status     text not null default 'todo' check (status in ('todo', 'progress', 'done', 'skipped')),
  status_by  text,
  status_at  timestamptz,
  done_day   date,                                           -- the day it was done: it shows until then
  note       text check (length(note) <= 500),
  ref        text check (length(ref) <= 200),                -- the room calendar task it came from: cal|room|cycle|key
  sort       int not null default 0,
  created_by text,
  created_at timestamptz not null default now(),
  updated_by text,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by text
);
create index if not exists cult_notes_tasks_site_day on public.cult_notes_tasks (site, day);
-- the doc-style page (Gianni, 2026-12-02: "Something were they can just seemlessly plug stuff in like their docs (same
-- indentations), for each task they should be able to select the room from typable dropdown, with Whole facility, room 1,
-- room 2, ect", then "Yes, build it"): a task is in one of its facility's rooms (room_id), its veg or its dry room (place),
-- or the whole facility (neither); a line typed between two others takes a sort between theirs
alter table public.cult_notes_tasks add column if not exists place text check (place in ('veg', 'dry'));
alter table public.cult_notes_tasks alter column sort type double precision;
do $$ begin
  alter table public.cult_notes_tasks add constraint cult_notes_tasks_one_place check (room_id is null or place is null);
exception when duplicate_object then null; end $$;
-- added for its day from Add a task (dated: a schedule's or the Overview's, not a line typed on the Notes list), and a weekly
-- task's rows, which share the first one's id (series); Gianni, 2026-12-23
alter table public.cult_notes_tasks add column if not exists dated boolean not null default false;
alter table public.cult_notes_tasks add column if not exists series bigint;
create table if not exists public.cult_notes_daily (
  task_id   bigint not null references public.cult_notes_tasks(id) on delete cascade,
  day       date not null,
  site      text not null,
  status    text not null check (status in ('todo', 'progress', 'done', 'skipped')),
  status_by text,
  status_at timestamptz not null default now(),
  primary key (task_id, day)
);
-- skipped (Gianni, 2026-12-08: "a skip button for any task"): an admin's Skip; like done, it stops rolling over
alter table public.cult_notes_tasks drop constraint if exists cult_notes_tasks_status_check;
alter table public.cult_notes_tasks add constraint cult_notes_tasks_status_check check (status in ('todo', 'progress', 'done', 'skipped'));
alter table public.cult_notes_daily drop constraint if exists cult_notes_daily_status_check;
alter table public.cult_notes_daily add constraint cult_notes_daily_status_check check (status in ('todo', 'progress', 'done', 'skipped'));
alter table public.cult_notes_tasks replica identity full;   -- live changes carry the site
alter table public.cult_notes_daily replica identity full;

alter table public.cult_notes_meetings enable row level security;
alter table public.cult_notes_people enable row level security;
alter table public.cult_notes_tasks enable row level security;
alter table public.cult_notes_daily enable row level security;
drop policy if exists cult_notes_meetings_select on public.cult_notes_meetings;
create policy cult_notes_meetings_select on public.cult_notes_meetings for select to authenticated using (public.cult_can_view());
drop policy if exists cult_notes_people_select on public.cult_notes_people;
create policy cult_notes_people_select on public.cult_notes_people for select to authenticated using (public.cult_can_view());
drop policy if exists cult_notes_tasks_select on public.cult_notes_tasks;
create policy cult_notes_tasks_select on public.cult_notes_tasks for select to authenticated using (public.cult_can_view() and deleted_at is null and site = any((select public.cult_my_sites())::text[]));
drop policy if exists cult_notes_daily_select on public.cult_notes_daily;
create policy cult_notes_daily_select on public.cult_notes_daily for select to authenticated using (public.cult_can_view() and site = any((select public.cult_my_sites())::text[]));
revoke insert, update, delete on table public.cult_notes_meetings, public.cult_notes_people, public.cult_notes_tasks, public.cult_notes_daily from anon, authenticated;
revoke all on table public.cult_notes_meetings, public.cult_notes_people, public.cult_notes_tasks, public.cult_notes_daily from anon;
grant select on table public.cult_notes_meetings, public.cult_notes_people, public.cult_notes_tasks, public.cult_notes_daily to authenticated;

-- saves stay inside the saver's facilities (cult_scope_guard, in cultivation.sql: a task's room, else its facility)
do $$ declare t text; begin
  foreach t in array array['cult_notes_tasks', 'cult_notes_daily'] loop
    execute format('create or replace trigger cult_scope_guard before insert or update or delete on public.%I for each row execute function public.cult_scope_guard()', t);
  end loop;
end $$;

-- live changes for the page (the Realtime publication Supabase keeps)
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.cult_notes_tasks; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.cult_notes_daily; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.cult_notes_meetings; exception when duplicate_object then null; end;
  end if;
end $$;

-- a task: today or up to 2 weeks ahead (a "tomorrow" line), in its facility's room, veg or dry room (or the whole facility),
-- for people on the crew list; p_sort places it between two lines (else last). Added for its day from a schedule or the Overview
-- (p_dated), up to a year ahead, once or every p_every weeks until p_until: a row for each date.
drop function if exists public.cult_note_add(text, date, text, text, text, text[], boolean, text);
drop function if exists public.cult_note_add(text, date, text, text, text, text[], boolean, text, text, double precision);
create or replace function public.cult_note_add(p_site text, p_day date, p_section text, p_text text, p_room text default null,
  p_who text[] default '{}', p_daily boolean default false, p_ref text default null, p_place text default null,
  p_sort double precision default null, p_dated boolean default false, p_every int default null, p_until date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t text := btrim(coalesce(p_text, '')); today date := (now() at time zone 'America/Los_Angeles')::date; bad text;
  x public.cult_notes_tasks; f bigint; d date := p_day; n int := 0; bt bigint := nextval('public.cult_task_batch');
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.cult_rooms r where r.site = p_site) then raise exception 'no such facility'; end if;
  if coalesce(p_section, '') not in ('flower', 'veg', 'fix') then raise exception 'the section is flower, veg or fix'; end if;
  if t = '' or length(t) > 500 then raise exception 'a task is 1 to 500 characters'; end if;
  if p_day is null or p_day < today or p_day > today + (case when p_dated then 400 else 14 end) then
    raise exception 'add tasks to today or up to %', case when p_dated then 'a year ahead' else '2 weeks ahead' end;
  end if;
  if p_every is not null and (p_dated is not true or p_daily or p_every not between 1 and 12 or p_until is null or p_until < p_day or p_until > today + 400) then
    raise exception 'every 1 to 12 weeks, until a day within a year';
  end if;
  if p_room is not null and not exists (select 1 from public.cult_rooms r where r.id = p_room and r.site = p_site) then
    raise exception 'that room is not at this facility';
  end if;
  if p_place is not null and p_place not in ('veg', 'dry') then raise exception 'the place is veg or dry'; end if;
  if p_room is not null and p_place is not null then raise exception 'a room or a place, not both'; end if;
  if p_sort is not null and (p_sort = 'NaN'::double precision or abs(p_sort) > 1e12) then raise exception 'not a place in the list'; end if;
  select string_agg(w, ', ') into bad from unnest(coalesce(p_who, '{}'::text[])) w
   where not exists (select 1 from public.cult_notes_people p where p.name = w and p.active);
  if bad is not null then raise exception 'not on the crew list: %', bad; end if;
  if p_ref is not null and (length(p_ref) > 200 or p_ref !~ '^cal\|') then raise exception 'not a calendar task'; end if;
  loop
    insert into public.cult_notes_tasks (site, section, text, room_id, place, who, daily, day, ref, sort, dated, series, created_by, updated_by)
    values (p_site, p_section, t, p_room, p_place, coalesce(p_who, '{}'::text[]), coalesce(p_daily, false), d, p_ref,
      coalesce(p_sort, (select max(o.sort) + 1 from public.cult_notes_tasks o where o.site = p_site and o.section = p_section and o.deleted_at is null), 0),
      coalesce(p_dated, false), f, public.cult_jwt_email(), public.cult_jwt_email())
    returning * into x;
    if f is null then
      f := x.id;
      if p_every is not null then update public.cult_notes_tasks set series = f where id = f; end if;
    end if;
    perform public.cult_task_log(bt, 'note', x.id, p_site, p_room, 'add', null, public.cult_task_fields('note', to_jsonb(x)));
    n := n + 1;
    exit when p_every is null or d + 7 * p_every > p_until or n >= 60;
    d := d + 7 * p_every;
  end loop;
  return jsonb_build_object('ok', true, 'id', f, 'n', n, 'batch', bt);
end $$;
revoke all on function public.cult_note_add(text, date, text, text, text, text[], boolean, text, text, double precision, boolean, int, date) from public, anon;
grant execute on function public.cult_note_add(text, date, text, text, text, text[], boolean, text, text, double precision, boolean, int, date) to authenticated;

-- change a task: its status (one that isn't every-day), words, section, room or place, who, every day, note, its place in
-- the list (sort), or delete it (kept) and restore it (the page's Undo). A task added for its day (dated) moves to another
-- (day); later: true changes, moves or deletes the weekly task's later dates still to do with it.
create or replace function public.cult_note_set(p_id bigint, p_set jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x public.cult_notes_tasks; o public.cult_notes_tasks; y public.cult_notes_tasks; f jsonb; later boolean; shift int := 0; n int := 0; bt bigint := nextval('public.cult_task_batch'); me text := public.cult_jwt_email(); today date := (now() at time zone 'America/Los_Angeles')::date; bad text;
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if jsonb_typeof(p_set) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p_set) k where k not in ('status', 'text', 'section', 'room_id', 'place', 'who', 'daily', 'note', 'sort', 'delete', 'restore', 'day', 'later')) then
    raise exception 'only status, text, section, room_id, place, who, daily, note, sort, day, later, delete or restore';
  end if;
  select * into x from public.cult_notes_tasks where id = p_id and (deleted_at is null or p_set ? 'restore');
  if x.id is null then raise exception 'no such task'; end if;
  if p_set ? 'restore' then
    update public.cult_notes_tasks set deleted_at = null, deleted_by = null, updated_by = me, updated_at = now() where id = p_id;
    if x.deleted_at is not null then perform public.cult_task_log(bt, 'note', x.id, x.site, x.room_id, 'back', null, public.cult_task_fields('note', to_jsonb(x))); end if;
    return jsonb_build_object('ok', true);
  end if;
  if p_set ? 'later' and jsonb_typeof(p_set->'later') <> 'boolean' then raise exception 'later is true or false'; end if;
  later := coalesce((p_set->>'later')::boolean, false) and x.series is not null;
  if p_set ? 'delete' then
    for o in select * from public.cult_notes_tasks where deleted_at is null and (id = p_id or (later and series = x.series and day > x.day and status = 'todo')) order by day, id for update loop
      update public.cult_notes_tasks set deleted_at = now(), deleted_by = me where id = o.id;
      perform public.cult_task_log(bt, 'note', o.id, o.site, o.room_id, 'delete', public.cult_task_fields('note', to_jsonb(o)), null);
      n := n + 1;
    end loop;
    return jsonb_build_object('ok', true, 'n', n, 'batch', bt);
  end if;
  if p_set ? 'day' then
    if not x.dated or x.daily then raise exception 'only a task added for its day can move to another'; end if;
    if coalesce(p_set->>'day', '') !~ '^\d{4}-\d{2}-\d{2}$' or (p_set->>'day')::date not between today and today + 400 then raise exception 'move it to today or up to a year ahead'; end if;
    shift := (p_set->>'day')::date - x.day;
  end if;
  if p_set ? 'status' then
    if x.daily then raise exception 'an every-day task is checked off day by day'; end if;
    if coalesce(p_set->>'status', '') not in ('todo', 'progress', 'done', 'skipped') then raise exception 'the status is todo, progress, done or skipped'; end if;
    if p_set->>'status' = 'skipped' and not public.cult_admin_of(auth.uid()) then raise exception 'only an admin skips a task'; end if;
  end if;
  if p_set ? 'text' and length(btrim(coalesce(p_set->>'text', ''))) not between 1 and 500 then raise exception 'a task is 1 to 500 characters'; end if;
  if p_set ? 'section' and coalesce(p_set->>'section', '') not in ('flower', 'veg', 'fix') then raise exception 'the section is flower, veg or fix'; end if;
  if p_set ? 'room_id' and nullif(p_set->>'room_id', '') is not null
     and not exists (select 1 from public.cult_rooms r where r.id = p_set->>'room_id' and r.site = x.site) then
    raise exception 'that room is not at this facility';
  end if;
  if nullif(p_set->>'place', '') is not null and p_set->>'place' not in ('veg', 'dry') then raise exception 'the place is veg or dry'; end if;
  if nullif(p_set->>'place', '') is not null and nullif(p_set->>'room_id', '') is not null then raise exception 'a room or a place, not both'; end if;
  if p_set ? 'sort' and (jsonb_typeof(p_set->'sort') <> 'number' or abs((p_set->>'sort')::double precision) > 1e12) then raise exception 'not a place in the list'; end if;
  if p_set ? 'who' then
    if jsonb_typeof(p_set->'who') <> 'array' then raise exception 'who is a list of names'; end if;
    select string_agg(w, ', ') into bad from jsonb_array_elements_text(p_set->'who') w
     where not exists (select 1 from public.cult_notes_people p where p.name = w and p.active);
    if bad is not null then raise exception 'not on the crew list: %', bad; end if;
  end if;
  if p_set ? 'daily' and jsonb_typeof(p_set->'daily') <> 'boolean' then raise exception 'every day is true or false'; end if;
  if p_set ? 'note' and length(coalesce(p_set->>'note', '')) > 500 then raise exception 'a note is up to 500 characters'; end if;
  for o in select * from public.cult_notes_tasks where deleted_at is null and (id = p_id or (later and series = x.series and day > x.day and status = 'todo')) order by day, id for update loop
   f := public.cult_task_fields('note', to_jsonb(o));
   update public.cult_notes_tasks set
    -- the status and the note are this date's own
    status = case when p_set ? 'status' and id = p_id then p_set->>'status' else status end,
    status_by = case when p_set ? 'status' and id = p_id then me else status_by end,
    status_at = case when p_set ? 'status' and id = p_id then now() else status_at end,
    done_day = case when p_set ? 'status' and id = p_id then case when p_set->>'status' in ('done', 'skipped') then greatest(today, day) end else done_day end,
    day = day + shift,
    text = case when p_set ? 'text' then btrim(p_set->>'text') else text end,
    section = case when p_set ? 'section' then p_set->>'section' else section end,
    room_id = case when p_set ? 'room_id' then nullif(p_set->>'room_id', '') when nullif(p_set->>'place', '') is not null then null else room_id end,
    place = case when p_set ? 'place' then nullif(p_set->>'place', '') when nullif(p_set->>'room_id', '') is not null then null else place end,
    who = case when p_set ? 'who' then array(select jsonb_array_elements_text(p_set->'who')) else who end,
    daily = case when p_set ? 'daily' then (p_set->>'daily')::boolean else daily end,
    note = case when p_set ? 'note' and id = p_id then nullif(btrim(coalesce(p_set->>'note', '')), '') else note end,
    sort = case when p_set ? 'sort' and id = p_id then (p_set->>'sort')::double precision else sort end,
    updated_by = me, updated_at = now()
   where id = o.id returning * into y;
   perform public.cult_task_log(bt, 'note', o.id, o.site, y.room_id, 'edit', f, public.cult_task_fields('note', to_jsonb(y)));
   n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'n', n, 'batch', bt);
end $$;
revoke all on function public.cult_note_set(bigint, jsonb) from public, anon;
grant execute on function public.cult_note_set(bigint, jsonb) to authenticated;

-- an every-day task's status on one day (today or the week before)
create or replace function public.cult_note_daily(p_id bigint, p_day date, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x public.cult_notes_tasks; today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  select * into x from public.cult_notes_tasks where id = p_id and deleted_at is null;
  if x.id is null or not x.daily then raise exception 'no such every-day task'; end if;
  if coalesce(p_status, '') not in ('todo', 'progress', 'done', 'skipped') then raise exception 'the status is todo, progress, done or skipped'; end if;
  if p_status = 'skipped' and not public.cult_admin_of(auth.uid()) then raise exception 'only an admin skips a task'; end if;
  if p_day is null or p_day > today or p_day < today - 7 then raise exception 'today or the week before only'; end if;
  insert into public.cult_notes_daily as d (task_id, day, site, status, status_by, status_at)
  values (p_id, p_day, x.site, p_status, public.cult_jwt_email(), now())
  on conflict (task_id, day) do update set status = excluded.status, status_by = excluded.status_by, status_at = excluded.status_at;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_note_daily(bigint, date, text) from public, anon;
grant execute on function public.cult_note_daily(bigint, date, text) to authenticated;

-- the day's meeting: who came and the updates (today, the week before or 2 weeks ahead)
create or replace function public.cult_notes_meeting_set(p_day date, p_attendees text, p_updates text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if p_day is null or p_day < today - 7 or p_day > today + 14 then raise exception 'today, the week before or 2 weeks ahead only'; end if;
  if length(coalesce(p_attendees, '')) > 300 or length(coalesce(p_updates, '')) > 4000 then raise exception 'too long'; end if;
  insert into public.cult_notes_meetings as m (day, attendees, updates, updated_by, updated_at)
  values (p_day, nullif(btrim(coalesce(p_attendees, '')), ''), nullif(btrim(coalesce(p_updates, '')), ''), public.cult_jwt_email(), now())
  on conflict (day) do update set attendees = excluded.attendees, updates = excluded.updates, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_notes_meeting_set(date, text, text) from public, anon;
grant execute on function public.cult_notes_meeting_set(date, text, text) to authenticated;

-- a name for the crew list (anyone who may check off tasks; names only, no logins)
create or replace function public.cult_notes_person_add(p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if n = '' or length(n) > 40 or n ~ '[@<>]' then raise exception 'a name is 1 to 40 letters'; end if;
  n := upper(left(n, 1)) || substr(n, 2);
  insert into public.cult_notes_people as p (name, added_by) values (n, public.cult_jwt_email())
  on conflict (name) do update set active = true,   -- back on the list: who put it back, and when
    changed_by = case when p.active then p.changed_by else excluded.added_by end, changed_at = case when p.active then p.changed_at else now() end;
  return jsonb_build_object('ok', true, 'name', n);
end $$;
revoke all on function public.cult_notes_person_add(text) from public, anon;
grant execute on function public.cult_notes_person_add(text) to authenticated;

-- a name taken off the crew list (a typo, someone who left) or put back (Gianni, 2026-12-09: "make sure other stuff that is input
-- manually by the employees can also be edited"): by anyone who may check off; the name stays in the lines that name it, and who
-- took it off or put it back, and when, is kept
alter table public.cult_notes_people add column if not exists changed_by text;
alter table public.cult_notes_people add column if not exists changed_at timestamptz;
create or replace function public.cult_notes_person_set(p_name text, p_active boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if p_active is null then raise exception 'on the list or off it'; end if;
  if not exists (select 1 from public.cult_notes_people where name = p_name) then raise exception 'That name isn''t on the crew list'; end if;
  update public.cult_notes_people set active = p_active, changed_by = public.cult_jwt_email(), changed_at = now()
   where name = p_name and active <> p_active;
  return jsonb_build_object('ok', true, 'name', p_name, 'active', p_active);
end $$;
revoke all on function public.cult_notes_person_set(text, boolean) from public, anon;
grant execute on function public.cult_notes_person_set(text, boolean) to authenticated;

-- the days each facility's list had a task marked done (Gianni, 2026-12-03: "The stuff from the previous days shouldn't be
-- auto carried over unless it was marked completed the previous day"): the page carries a task still to do over from a day
-- only when its facility had one. Read with the caller's own rights, so only their facilities.
create or replace function public.cult_notes_done_days(p_from date, p_to date)
returns table (site text, day date) language sql stable security invoker set search_path = public as $$
  select t.site, t.done_day from public.cult_notes_tasks t where t.status = 'done' and t.done_day >= p_from and t.done_day < p_to
  union
  select d.site, d.day from public.cult_notes_daily d where d.status = 'done' and d.day >= p_from and d.day < p_to
  order by 2 desc, 1;
$$;
revoke all on function public.cult_notes_done_days(date, date) from public, anon;
grant execute on function public.cult_notes_done_days(date, date) to authenticated;

-- Send to team (Gianni, 2026-12-02: "There should be a Send to team button at the bottom that sends an Email alert to the
-- growers letting them know new tasks have been added for the day", then "Yes, build it"): each press is a row; the cult-notify
-- edge function emails each facility's list to its growers and one copy of everything to cult_invite_cc (Gianni), then fills
-- in who it went to (names only, never addresses) and when. The page reads the rows of the person's facilities.
create table if not exists public.cult_notes_sends (
  id         bigint generated always as identity primary key,
  day        date not null,
  sites      text[] not null,
  task_ids   bigint[] not null default '{}',       -- the tasks on those lists when it was sent (what's new next time)
  sent_by    text,
  sent_at    timestamptz not null default now(),
  sent_names text[],                               -- who it went to, by name (cult-notify)
  sent_count int,
  emailed_at timestamptz,
  error      text
);
create index if not exists cult_notes_sends_day on public.cult_notes_sends (day);
alter table public.cult_notes_sends enable row level security;
drop policy if exists cult_notes_sends_select on public.cult_notes_sends;
create policy cult_notes_sends_select on public.cult_notes_sends for select to authenticated
  using (public.cult_can_view() and sites && (select public.cult_my_sites())::text[]);
revoke insert, update, delete on table public.cult_notes_sends from anon, authenticated;
revoke all on table public.cult_notes_sends from anon;
grant select on table public.cult_notes_sends to authenticated;
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.cult_notes_sends; exception when duplicate_object then null; end;
  end if;
end $$;

-- a facility's growers: the people on it who check off tasks but don't set up rooms (the hourly growers), never an admin,
-- a login removed from the app or one deleted. For cult-notify (addresses) and
-- cult_notes_send (names) only.
create or replace function public.cult_notes_growers(p_sites text[]) returns table (site text, email text, name text)
language sql stable security definer set search_path = public, auth as $$
  select s.site, lower(a.email), initcap(btrim(regexp_replace(split_part(a.email, '@', 1), '[._-]+', ' ', 'g')))
    from unnest(coalesce(p_sites, '{}'::text[])) s(site)
    join public.cult_access a on s.site = any(a.sites)
   where a.can_work and not coalesce(a.can_setup, false)
     and not exists (select 1 from auth.users u where lower(u.email) = lower(a.email) and public.cult_admin_of(u.id))
     and not exists (select 1 from public.cult_removed r where lower(r.email) = lower(a.email))
     and not exists (select 1 from public.cult_deleted d where lower(d.email) = lower(a.email))
   order by 1, 3;
$$;
revoke all on function public.cult_notes_growers(text[]) from public, anon, authenticated;
grant execute on function public.cult_notes_growers(text[]) to service_role;

-- Send to team: the day's list of each facility shown (today or up to 2 weeks ahead) to its growers, by whoever may set up
-- rooms there (the growers' leads). p_dry answers who would get what without sending. A facility with no tasks, or no growers,
-- is left out and said.
create or replace function public.cult_notes_send(p_day date, p_sites text[], p_dry boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'America/Los_Angeles')::date; me text := public.cult_jwt_email();
  mine text[] := public.cult_my_sites(); s text; ids bigint[]; names text[]; info jsonb := '[]'::jsonb; go text[] := '{}';
  all_ids bigint[] := '{}'; nid bigint;
begin
  if not public.cult_can_edit() then raise exception 'not allowed'; end if;
  if p_day is null or p_day < today or p_day > today + 14 then raise exception 'today or up to 2 weeks ahead only'; end if;
  if coalesce(array_length(p_sites, 1), 0) = 0 then raise exception 'no facility'; end if;
  foreach s in array (select array_agg(distinct x) from unnest(p_sites) x) loop
    if not (s = any(coalesce(mine, '{}'::text[]))) then raise exception 'that facility is not one of yours'; end if;
    select coalesce(array_agg(t.id order by t.id), '{}') into ids from public.cult_notes_tasks t
     where t.site = s and t.deleted_at is null and ((not t.daily and t.day = p_day) or (t.daily and t.day <= p_day))
       and not (not t.daily and t.status in ('done', 'skipped'));
    select coalesce(array_agg(g.name order by g.name), '{}') into names from public.cult_notes_growers(array[s]) g;
    info := info || jsonb_build_array(jsonb_build_object('site', s, 'tasks', coalesce(array_length(ids, 1), 0), 'growers', to_jsonb(names)));
    if coalesce(array_length(ids, 1), 0) > 0 and coalesce(array_length(names, 1), 0) > 0 then go := go || s; all_ids := all_ids || ids; end if;
  end loop;
  if coalesce(p_dry, false) then return jsonb_build_object('ok', true, 'sites', info); end if;
  if coalesce(array_length(go, 1), 0) = 0 then raise exception 'nothing to send: no tasks, or no growers to send them to'; end if;
  if exists (select 1 from public.cult_notes_sends x where x.sent_by = me and x.day = p_day and x.sent_at > now() - interval '20 seconds') then
    raise exception 'sent a moment ago';
  end if;
  insert into public.cult_notes_sends (day, sites, task_ids, sent_by) values (p_day, go, all_ids, me) returning id into nid;
  perform public.cult_notify('notes', nid);
  return jsonb_build_object('ok', true, 'id', nid, 'sites', info);
end $$;
revoke all on function public.cult_notes_send(date, text[], boolean) from public, anon;
grant execute on function public.cult_notes_send(date, text[], boolean) to authenticated;

notify pgrst, 'reload schema';

-- the growers' meeting notes doc into Notes, until they type their lists in the app (Gianni, 2026-12-03: "maybe you can check it
-- and update the daily tasks until they start using the app properly"). Called every 15 minutes by the job on Gianni's Mac
-- (~/ar-automation/cult-notes-doc-sync.py) with today's section of the doc. p_doc null: the crew names, to read who a line is
-- for. Otherwise the day's meeting is filled while nobody has typed it in the app, and each facility's lines follow the doc:
-- new lines are added, the job's own lines the doc dropped are taken away while untouched (not started, no note), and a
-- facility someone has started typing in the app that day is left alone (they're using it). The job's lines are created by
-- 'meeting notes doc' ('meeting notes 12/3' was the first day, loaded by hand). Token-gated like the other Mac jobs.
create or replace function public.cult_notes_doc_sync(p_token text, p_day date, p_doc jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'America/Los_Angeles')::date;
  s text; it jsonb; k text; want text[]; r record; m public.cult_notes_meetings;
  n_add int := 0; n_del int := 0; n_keep int := 0; n_roll int := 0; app text[] := '{}';
begin
  if not exists (select 1 from public.cult_job_secret where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')) then
    raise exception 'bad token';
  end if;
  if p_doc is null then
    return jsonb_build_object('people', coalesce((select jsonb_agg(p.name order by p.name) from public.cult_notes_people p), '[]'::jsonb));
  end if;
  if p_day is null or p_day not between today - 1 and today then raise exception 'today or yesterday only'; end if;
  -- the meeting, while nobody has typed it in the app
  select * into m from public.cult_notes_meetings where day = p_day;
  if p_doc ? 'meeting' and (m.day is null or coalesce(m.updated_by, '') like 'meeting notes%'
      or (coalesce(btrim(m.attendees, E' \n\r\t'), '') = '' and coalesce(btrim(m.updates, E' \n\r\t'), '') = '')) then
    insert into public.cult_notes_meetings (day, attendees, updates, updated_by)
    values (p_day, nullif(btrim(p_doc->'meeting'->>'attendees'), ''), nullif(btrim(p_doc->'meeting'->>'updates'), ''), 'meeting notes doc')
    on conflict (day) do update set attendees = excluded.attendees, updates = excluded.updates, updated_by = excluded.updated_by, updated_at = now()
     where cult_notes_meetings.attendees is distinct from excluded.attendees or cult_notes_meetings.updates is distinct from excluded.updates;
  end if;
  for s in select jsonb_object_keys(coalesce(p_doc->'sites', '{}'::jsonb)) loop
    if s not in ('F', 'S', 'I', 'O') then continue; end if;
    if exists (select 1 from public.cult_notes_tasks t where t.site = s and t.day = p_day and not t.daily and t.deleted_at is null
               and not t.dated   -- added ahead for its day from a schedule: not someone typing this day's list
               and coalesce(t.created_by, '') not like 'meeting notes%') then
      app := app || s; continue;   -- someone typed this facility's day in the app
    end if;
    want := '{}';
    for it in select e from jsonb_array_elements(coalesce(p_doc->'sites'->s, '[]'::jsonb)) e loop
      if coalesce(it->>'section', '') not in ('flower', 'veg', 'fix') or coalesce(btrim(it->>'text'), '') = '' then continue; end if;
      k := (it->>'section') || '|' || lower(regexp_replace(it->>'text', '[^A-Za-z0-9]+', '', 'g'));
      if k = any(want) then continue; end if;
      want := want || k;
      select t.id, t.sort into r from public.cult_notes_tasks t where t.site = s and t.day = p_day and not t.daily and t.deleted_at is null
        and coalesce(t.created_by, '') like 'meeting notes%' and t.section || '|' || lower(regexp_replace(t.text, '[^A-Za-z0-9]+', '', 'g')) = k limit 1;
      if found then
        if (it->>'sort') ~ '^\d{1,6}$' and r.sort is distinct from (it->>'sort')::int then update public.cult_notes_tasks set sort = (it->>'sort')::int where id = r.id; end if;
        n_keep := n_keep + 1;
      elsif exists (select 1 from public.cult_notes_tasks t
                     where t.site = s and not t.daily and t.deleted_at is null and t.status <> 'done'
                       and t.day >= date '2026-12-03' and t.day < p_day
                       and lower(regexp_replace(t.text, '[^A-Za-z0-9]+', '', 'g')) = split_part(k, '|', 2)
                       and ((t.status = 'progress' and (t.status_at at time zone 'America/Los_Angeles')::date <= p_day)
                         or not exists (select 1 from generate_series(t.day, p_day - 1, interval '1 day') g(d)
                                         where not exists (select 1 from public.cult_checklists c where c.site = s and c.day = g.d::date
                                                             and c.kind = 'close' and c.status = 'submitted')))) then
        n_roll := n_roll + 1;   -- still on the list from an earlier day: not added twice
      else
        insert into public.cult_notes_tasks (site, section, text, room_id, who, daily, day, sort, created_by, updated_by)
        values (s, it->>'section', left(btrim(it->>'text'), 500),
          case when exists (select 1 from public.cult_rooms x where x.id = it->>'room' and x.site = s) then it->>'room' end,
          coalesce((select array_agg(v) from jsonb_array_elements_text(coalesce(it->'who', '[]'::jsonb)) v where v in (select p.name from public.cult_notes_people p)), '{}'),
          false, p_day, case when (it->>'sort') ~ '^\d{1,6}$' then (it->>'sort')::int else 0 end, 'meeting notes doc', 'meeting notes doc');
        n_add := n_add + 1;
      end if;
    end loop;
    -- the job's own lines the doc no longer has, while nobody has touched them
    for r in select t.id, t.section || '|' || lower(regexp_replace(t.text, '[^A-Za-z0-9]+', '', 'g')) as k from public.cult_notes_tasks t
      where t.site = s and t.day = p_day and not t.daily and t.deleted_at is null and coalesce(t.created_by, '') like 'meeting notes%'
        and t.status = 'todo' and t.note is null loop
      if not (r.k = any(want)) then
        update public.cult_notes_tasks set deleted_at = now(), deleted_by = 'meeting notes doc' where id = r.id;
        n_del := n_del + 1;
      end if;
    end loop;
  end loop;
  return jsonb_build_object('added', n_add, 'removed', n_del, 'kept', n_keep, 'rolled', n_roll, 'app', to_jsonb(app));
end $$;
revoke all on function public.cult_notes_doc_sync(text, date, jsonb) from public;
grant execute on function public.cult_notes_doc_sync(text, date, jsonb) to anon, authenticated;
