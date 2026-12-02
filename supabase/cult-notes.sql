-- Cultivation: Notes, the growers' morning meeting (Gianni, 2026-12-02: "We do need to work on a daily task aspect to this
-- project, the current tasks we have are the broader more abstract tasks but this is their daily tasks sheet, They meet
-- every morning creating this list of tast that need to be done at each facility", then "Let's just call the page Notes.
-- Build it"). Applied from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs supabase/cult-notes.sql (not pipeline_* tables,
-- so never by the Pipeline deploy). Safe to run again. Nothing here sends a notification.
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
  status     text not null default 'todo' check (status in ('todo', 'progress', 'done')),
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
create table if not exists public.cult_notes_daily (
  task_id   bigint not null references public.cult_notes_tasks(id) on delete cascade,
  day       date not null,
  site      text not null,
  status    text not null check (status in ('todo', 'progress', 'done')),
  status_by text,
  status_at timestamptz not null default now(),
  primary key (task_id, day)
);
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

-- a task: today or up to 2 weeks ahead (a "tomorrow" line), in its facility's room, for people on the crew list
create or replace function public.cult_note_add(p_site text, p_day date, p_section text, p_text text, p_room text default null,
  p_who text[] default '{}', p_daily boolean default false, p_ref text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t text := btrim(coalesce(p_text, '')); today date := (now() at time zone 'America/Los_Angeles')::date; bad text; nid bigint;
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.cult_rooms r where r.site = p_site) then raise exception 'no such facility'; end if;
  if coalesce(p_section, '') not in ('flower', 'veg', 'fix') then raise exception 'the section is flower, veg or fix'; end if;
  if t = '' or length(t) > 500 then raise exception 'a task is 1 to 500 characters'; end if;
  if p_day is null or p_day < today or p_day > today + 14 then raise exception 'add tasks to today or up to 2 weeks ahead'; end if;
  if p_room is not null and not exists (select 1 from public.cult_rooms r where r.id = p_room and r.site = p_site) then
    raise exception 'that room is not at this facility';
  end if;
  select string_agg(w, ', ') into bad from unnest(coalesce(p_who, '{}'::text[])) w
   where not exists (select 1 from public.cult_notes_people p where p.name = w and p.active);
  if bad is not null then raise exception 'not on the crew list: %', bad; end if;
  if p_ref is not null and (length(p_ref) > 200 or p_ref !~ '^cal\|') then raise exception 'not a calendar task'; end if;
  insert into public.cult_notes_tasks (site, section, text, room_id, who, daily, day, ref, sort, created_by, updated_by)
  values (p_site, p_section, t, p_room, coalesce(p_who, '{}'::text[]), coalesce(p_daily, false), p_day, p_ref,
    coalesce((select max(x.sort) + 1 from public.cult_notes_tasks x where x.site = p_site and x.section = p_section and x.deleted_at is null), 0),
    public.cult_jwt_email(), public.cult_jwt_email())
  returning id into nid;
  return jsonb_build_object('ok', true, 'id', nid);
end $$;
revoke all on function public.cult_note_add(text, date, text, text, text, text[], boolean, text) from public, anon;
grant execute on function public.cult_note_add(text, date, text, text, text, text[], boolean, text) to authenticated;

-- change a task: its status (one that isn't every-day), words, section, room, who, every day, note, or delete it (kept)
create or replace function public.cult_note_set(p_id bigint, p_set jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x public.cult_notes_tasks; me text := public.cult_jwt_email(); today date := (now() at time zone 'America/Los_Angeles')::date; bad text;
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  select * into x from public.cult_notes_tasks where id = p_id and deleted_at is null;
  if x.id is null then raise exception 'no such task'; end if;
  if jsonb_typeof(p_set) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p_set) k where k not in ('status', 'text', 'section', 'room_id', 'who', 'daily', 'note', 'delete')) then
    raise exception 'only status, text, section, room_id, who, daily, note or delete';
  end if;
  if p_set ? 'delete' then
    update public.cult_notes_tasks set deleted_at = now(), deleted_by = me where id = p_id;
    return jsonb_build_object('ok', true);
  end if;
  if p_set ? 'status' then
    if x.daily then raise exception 'an every-day task is checked off day by day'; end if;
    if coalesce(p_set->>'status', '') not in ('todo', 'progress', 'done') then raise exception 'the status is todo, progress or done'; end if;
  end if;
  if p_set ? 'text' and length(btrim(coalesce(p_set->>'text', ''))) not between 1 and 500 then raise exception 'a task is 1 to 500 characters'; end if;
  if p_set ? 'section' and coalesce(p_set->>'section', '') not in ('flower', 'veg', 'fix') then raise exception 'the section is flower, veg or fix'; end if;
  if p_set ? 'room_id' and nullif(p_set->>'room_id', '') is not null
     and not exists (select 1 from public.cult_rooms r where r.id = p_set->>'room_id' and r.site = x.site) then
    raise exception 'that room is not at this facility';
  end if;
  if p_set ? 'who' then
    if jsonb_typeof(p_set->'who') <> 'array' then raise exception 'who is a list of names'; end if;
    select string_agg(w, ', ') into bad from jsonb_array_elements_text(p_set->'who') w
     where not exists (select 1 from public.cult_notes_people p where p.name = w and p.active);
    if bad is not null then raise exception 'not on the crew list: %', bad; end if;
  end if;
  if p_set ? 'daily' and jsonb_typeof(p_set->'daily') <> 'boolean' then raise exception 'every day is true or false'; end if;
  if p_set ? 'note' and length(coalesce(p_set->>'note', '')) > 500 then raise exception 'a note is up to 500 characters'; end if;
  update public.cult_notes_tasks set
    status = case when p_set ? 'status' then p_set->>'status' else status end,
    status_by = case when p_set ? 'status' then me else status_by end,
    status_at = case when p_set ? 'status' then now() else status_at end,
    done_day = case when p_set ? 'status' then case when p_set->>'status' = 'done' then greatest(today, day) end else done_day end,
    text = case when p_set ? 'text' then btrim(p_set->>'text') else text end,
    section = case when p_set ? 'section' then p_set->>'section' else section end,
    room_id = case when p_set ? 'room_id' then nullif(p_set->>'room_id', '') else room_id end,
    who = case when p_set ? 'who' then array(select jsonb_array_elements_text(p_set->'who')) else who end,
    daily = case when p_set ? 'daily' then (p_set->>'daily')::boolean else daily end,
    note = case when p_set ? 'note' then nullif(btrim(coalesce(p_set->>'note', '')), '') else note end,
    updated_by = me, updated_at = now()
   where id = p_id;
  return jsonb_build_object('ok', true);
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
  if coalesce(p_status, '') not in ('todo', 'progress', 'done') then raise exception 'the status is todo, progress or done'; end if;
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
  on conflict (name) do update set active = true;
  return jsonb_build_object('ok', true, 'name', n);
end $$;
revoke all on function public.cult_notes_person_add(text) from public, anon;
grant execute on function public.cult_notes_person_add(text) to authenticated;

-- the days each facility's list had a task marked done (Gianni, 2026-12-03: "The stuff from the previous days shouldn't be
-- auto carried over unless it was marked completed the previous day"): the page carries a task still to do over from a day
-- only when its facility had one. Read with the caller's own rights, so only their facilities.
create or replace function public.cult_notes_done_days(p_from date, p_to date)
returns table (site text, day date) language sql stable security invoker set search_path = public as $$
  select t.site, t.done_day from public.cult_notes_tasks t where t.done_day >= p_from and t.done_day < p_to
  union
  select d.site, d.day from public.cult_notes_daily d where d.status = 'done' and d.day >= p_from and d.day < p_to
  order by 2 desc, 1;
$$;
revoke all on function public.cult_notes_done_days(date, date) from public, anon;
grant execute on function public.cult_notes_done_days(date, date) to authenticated;

notify pgrst, 'reload schema';
