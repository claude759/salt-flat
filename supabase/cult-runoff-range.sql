-- Runoff out of range (Raul, by text to Gianni, 2026-12-03: "for run off .. can there be when the EC is too high above 9 our
-- meter shows OR and that to high can there be something like your run off EC is too high needs flushing and when PH is low or
-- high it says the same. EC we want to keep between 3 - 7 and PH 5.8 to 6.0"; Gianni: "Can we implement this. Should be both an
-- email and an alert/task that needs to be marked completed").
-- The range is one row for every room (cult_runoff_range; an admin changes it from the runoff form). When a reading is logged
-- (cult_runoff_add) whose runoff EC is over the range or read OR on the meter, or under it, or whose runoff pH is outside its
-- range, a trigger makes one task for that room on that day ("Flush zone 3: runoff EC 8.2 is too high (keep 3 to 7)", created by
-- 'runoff check'): it is on the room's Tasks and the Overview with Mark complete, and on Alerts and Needs attention until it is.
-- Each thing wrong is a row in cult_runoff_flags; every 5 minutes cult_runoff_flag_check() has the cult-notify edge function
-- (job 'runoff') email a room's new ones for a day in one email, once (emails_from: the first day emailed; null: emails off).
-- A reading removed takes its task with it while nobody has started it. Applied from Gianni's Mac with run-sql-ca.mjs (never by
-- the Pipeline deploy), after cultivation.sql's runoff_ec_over column.
create table if not exists public.cult_runoff_range (
  id          boolean primary key default true check (id),
  ec_min      numeric not null default 3,
  ec_max      numeric not null default 7,
  ph_min      numeric not null default 5.8,
  ph_max      numeric not null default 6.0,
  emails_from date,                              -- the first reading day emailed; null: no emails
  to_growers  boolean not null default true,     -- the room's facility's hourly growers get the email
  updated_at  timestamptz not null default now(),
  updated_by  text,
  check (ec_min >= 0 and ec_min < ec_max and ec_max <= 30),
  check (ph_min >= 0 and ph_min < ph_max and ph_max <= 14)
);
insert into public.cult_runoff_range (id) values (true) on conflict (id) do nothing;
alter table public.cult_runoff_range enable row level security;
drop policy if exists cult_runoff_range_select on public.cult_runoff_range;
create policy cult_runoff_range_select on public.cult_runoff_range for select to authenticated using (public.cult_can_view());
revoke insert, update, delete on table public.cult_runoff_range from anon, authenticated;

-- who else gets the email (the head grower), to or copied; set from Gianni's Mac, never in this repo
create table if not exists public.cult_runoff_recipients (
  email text primary key check (email ~ '^[a-z0-9._%+-]+@wizardtrees\.com$'),
  cc    boolean not null default false
);
alter table public.cult_runoff_recipients enable row level security;
revoke all on table public.cult_runoff_recipients from anon, authenticated;

create table if not exists public.cult_runoff_flags (
  id         bigserial primary key,
  runoff_id  bigint references public.cult_runoff(id) on delete cascade,
  room_id    text not null references public.cult_rooms(id) on delete cascade,
  day        date not null,
  zone       int,
  what       text not null check (what in ('ec_over', 'ec_high', 'ec_low', 'ph_high', 'ph_low')),
  value      numeric,
  words      text not null,
  task_id    bigint references public.cult_room_tasks(id) on delete set null,
  by_email   text,
  made_at    timestamptz not null default now(),
  emailed_at timestamptz,
  tries      int not null default 0,
  note       text
);
create index if not exists cult_runoff_flags_room on public.cult_runoff_flags (room_id, day);
alter table public.cult_runoff_flags enable row level security;
revoke all on table public.cult_runoff_flags from anon, authenticated;

-- the range, changed by an admin (the head grower) from the runoff form
create or replace function public.cult_runoff_range_set(p_ec_min numeric, p_ec_max numeric, p_ph_min numeric, p_ph_max numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.cult_is_admin() then raise exception 'Only an admin can change the runoff range'; end if;
  if p_ec_min is null or p_ec_max is null or p_ph_min is null or p_ph_max is null then raise exception 'all four numbers are needed'; end if;
  if not (p_ec_min >= 0 and p_ec_min < p_ec_max and p_ec_max <= 30) then raise exception 'EC: the low number must be under the high one, 0 to 30'; end if;
  if not (p_ph_min >= 0 and p_ph_min < p_ph_max and p_ph_max <= 14) then raise exception 'pH: the low number must be under the high one, 0 to 14'; end if;
  update public.cult_runoff_range set ec_min = p_ec_min, ec_max = p_ec_max, ph_min = p_ph_min, ph_max = p_ph_max,
         updated_at = now(), updated_by = public.cult_jwt_email() where id;
  return jsonb_build_object('ec_min', p_ec_min, 'ec_max', p_ec_max, 'ph_min', p_ph_min, 'ph_max', p_ph_max);
end $$;
revoke all on function public.cult_runoff_range_set(numeric, numeric, numeric, numeric) from public, anon;
grant execute on function public.cult_runoff_range_set(numeric, numeric, numeric, numeric) to authenticated;

-- a reading logged: what is out of range becomes flags and one task; a reading removed takes its untouched task with it.
-- A reading edited (cult_runoff_set, 2026-12-09): the same things still wrong keep their flags and task, which take the new
-- numbers (a flag already emailed keeps what it said; a task someone started or completed keeps its words); anything else wrong
-- now, or nothing, sets the old flags aside ('reading edited'), takes their task while nobody has started it, and flags the new
-- numbers as a new reading is flagged (emailed once like any other).
create or replace function public.cult_runoff_flag_tg() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  g public.cult_runoff_range; whats text[] := '{}'; vals numeric[] := '{}'; wds text[] := '{}'; was text[];
  ecr text; phr text; flush boolean := false; tid bigint; i int; txt text;
  ecf constant text := 'FM990.00'; phf constant text := 'FM990.09';
begin
  if tg_op = 'UPDATE' then
    if new.deleted_at is not null and old.deleted_at is null then
      update public.cult_room_tasks t set deleted_at = now(), deleted_by = 'runoff check'
       where t.id in (select f.task_id from public.cult_runoff_flags f where f.runoff_id = new.id) and t.status = 'open' and t.deleted_at is null;
      update public.cult_runoff_flags set note = 'reading removed' where runoff_id = new.id and emailed_at is null and note is null;
      return new;
    end if;
    if new.deleted_at is not null
       or (new.runoff_ec, new.runoff_ph, new.runoff_ec_over, new.day, new.zone) is not distinct from (old.runoff_ec, old.runoff_ph, old.runoff_ec_over, old.day, old.zone) then
      return new;
    end if;
  end if;
  select * into g from public.cult_runoff_range where id;
  if not found then return new; end if;
  ecr := 'keep ' || rtrim(rtrim(to_char(g.ec_min, ecf), '0'), '.') || ' to ' || rtrim(rtrim(to_char(g.ec_max, ecf), '0'), '.');
  phr := 'keep ' || to_char(g.ph_min, phf) || ' to ' || to_char(g.ph_max, phf);
  if new.runoff_ec_over then
    whats := array_append(whats, 'ec_over'::text); vals := array_append(vals, null::numeric); wds := array_append(wds, ('runoff EC is over range (OR), ' || ecr)::text); flush := true;
  elsif new.runoff_ec > g.ec_max then
    whats := array_append(whats, 'ec_high'::text); vals := array_append(vals, new.runoff_ec); flush := true;
    wds := array_append(wds, ('runoff EC ' || rtrim(rtrim(to_char(new.runoff_ec, ecf), '0'), '.') || ' is too high (' || ecr || ')')::text);
  elsif new.runoff_ec < g.ec_min then
    whats := array_append(whats, 'ec_low'::text); vals := array_append(vals, new.runoff_ec);
    wds := array_append(wds, ('runoff EC ' || rtrim(rtrim(to_char(new.runoff_ec, ecf), '0'), '.') || ' is low (' || ecr || ')')::text);
  end if;
  if new.runoff_ph > g.ph_max then
    whats := array_append(whats, 'ph_high'::text); vals := array_append(vals, new.runoff_ph); wds := array_append(wds, ('runoff pH ' || to_char(new.runoff_ph, phf) || ' is high (' || phr || ')')::text);
  elsif new.runoff_ph < g.ph_min then
    whats := array_append(whats, 'ph_low'::text); vals := array_append(vals, new.runoff_ph); wds := array_append(wds, ('runoff pH ' || to_char(new.runoff_ph, phf) || ' is low (' || phr || ')')::text);
  end if;
  txt := left(case when flush then 'Flush ' || case when new.zone is null then 'the room' else 'zone ' || new.zone end
                   else case when new.zone is null then 'Room' else 'Zone ' || new.zone end end || ': ' || array_to_string(wds, '; '), 300);
  if tg_op = 'UPDATE' then
    select coalesce(array_agg(f.what order by f.id), '{}') into was from public.cult_runoff_flags f where f.runoff_id = new.id and f.note is null;
    if was = whats then   -- the same things wrong: the numbers corrected, or the line moved to its right day or zone
      for i in 1 .. cardinality(whats) loop
        update public.cult_runoff_flags f set value = vals[i], words = wds[i]
         where f.runoff_id = new.id and f.note is null and f.emailed_at is null and f.what = whats[i];
      end loop;
      if cardinality(whats) > 0 then
        update public.cult_room_tasks t set text = txt
         where t.id in (select f.task_id from public.cult_runoff_flags f where f.runoff_id = new.id and f.note is null) and t.status = 'open' and t.deleted_at is null;
        if (new.day, new.zone) is distinct from (old.day, old.zone) then   -- moved: its task goes along, done or not, and its flags (an email
          update public.cult_room_tasks t set due = new.day, text = txt          -- already sent isn't sent again)
           where t.id in (select f.task_id from public.cult_runoff_flags f where f.runoff_id = new.id and f.note is null) and t.deleted_at is null;
          update public.cult_runoff_flags set day = new.day, zone = new.zone where runoff_id = new.id and note is null;
        end if;
      end if;
      return new;
    end if;
    update public.cult_room_tasks t set deleted_at = now(), deleted_by = 'runoff check'
     where t.id in (select f.task_id from public.cult_runoff_flags f where f.runoff_id = new.id and f.note is null) and t.status = 'open' and t.deleted_at is null;
    update public.cult_runoff_flags set note = 'reading edited' where runoff_id = new.id and note is null;
  end if;
  if cardinality(whats) = 0 then return new; end if;
  insert into public.cult_room_tasks (room_id, due, kind, text, created_by)
  values (new.room_id, new.day, 'ACTION', txt, 'runoff check')
  returning id into tid;
  for i in 1 .. cardinality(whats) loop
    insert into public.cult_runoff_flags (runoff_id, room_id, day, zone, what, value, words, task_id, by_email)
    values (new.id, new.room_id, new.day, new.zone, whats[i], vals[i], wds[i], tid, coalesce(new.edited_by, new.created_by));
  end loop;
  return new;
end $$;
revoke all on function public.cult_runoff_flag_tg() from public, anon, authenticated;
drop trigger if exists cult_runoff_flag on public.cult_runoff;
create trigger cult_runoff_flag after insert or update of deleted_at, runoff_ec, runoff_ph, runoff_ec_over, day, zone on public.cult_runoff
  for each row execute function public.cult_runoff_flag_tg();

-- every 5 minutes: a room's flags of a day not emailed yet go out together, once the form's saves have landed (2 minutes);
-- tried 3 times at most, for 2 days
create or replace function public.cult_runoff_flag_check() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; d0 date := (select g.emails_from from public.cult_runoff_range g where g.id);
begin
  if d0 is null then return 0; end if;   -- switched off
  for r in select min(f.id) as id from public.cult_runoff_flags f
            where f.emailed_at is null and f.note is null and f.day >= d0 and f.made_at > now() - interval '2 days' and f.tries < 3
            group by f.room_id, f.day
           having max(f.made_at) < now() - interval '2 minutes' loop
    perform public.cult_notify('runoff', r.id); n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.cult_runoff_flag_check() from public, anon, authenticated;
select cron.schedule('cult-runoff-flags', '*/5 * * * *', $cron$select public.cult_runoff_flag_check()$cron$);
