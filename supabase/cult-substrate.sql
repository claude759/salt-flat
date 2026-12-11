-- Cultivation app (cultivation.html): substrate readings (VWC, EC, substrate temperature) from the grows' root-zone
-- sensor systems other than Growlink: AROYA at 25th St and Olympic, Grodan GroSens at 15th St (Gianni, 2026-12-03: "we also
-- need connect arroya for filifera/olympic", "grodan is for imperial"). Written every 5 minutes by
-- ~/ar-automation/cult-substrate-sync.mjs through the token-gated cult_substrate_save(); the page reads the three tables
-- beside Growlink's (any Wizard Trees login, its own facilities only) and shows them in the same tiles.
-- Needs supabase/cultivation.sql first (cult_rooms, cult_can_view(), cult_my_rooms(), cult_job_secret) and
-- supabase/cult-growlink.sql (cult_gl_num, cult_places, cult_my_places(),
-- cult_gl_target_check()). Not pipeline_* tables, so it is applied from Gianni's Mac:
--   node ~/claude-sql/run-sql-ca.mjs supabase/cult-substrate.sql   Safe to run again.
-- Both systems are only read (the job's allow-lists). The job maps each system's room to the app room on the Mac, so no
-- AROYA or Grodan ids are stored here.

-- the newest probe readings of each app room, from the one system that measures its substrate
create table if not exists public.cult_substrate_now (
  room_id     text primary key references public.cult_rooms(id) on delete cascade,
  source      text not null check (source in ('aroya', 'grodan')),
  ext_room    text,                              -- the room's name in that system
  read_at     timestamptz not null,              -- when the job read it
  reading_at  timestamptz,                       -- the newest probe reading in it
  sensors     jsonb not null default '[]',       -- [{"m":"vwc"|"ec"|"sub_temp"|"temp"|"hum"|"vpd"|"co2","name","zone","v","unit","at","per","out"}]
  note        text                               -- what the job couldn't read or use for this room on its last run
);
-- the room's light schedule in that system, as Growlink's cult_growlink_now.lights: {"on":"13:00","off":"01:00","tz":
-- "America/Los_Angeles"}; GroSens IQ's photoperiods, read by the scraper (Gianni, 2026-12-11: "grodan shows if lights are
-- on/off right? Can we include that?"). The page shows on or off from it for a room Growlink has no schedule for.
alter table public.cult_substrate_now add column if not exists lights jsonb;
alter table public.cult_substrate_now enable row level security;
drop policy if exists cult_substrate_now_select on public.cult_substrate_now;
create policy cult_substrate_now_select on public.cult_substrate_now for select to authenticated using (public.cult_can_view() and (room_id = any((select public.cult_my_rooms())::text[]) or room_id = any((select public.cult_my_places())::text[])));
-- a place's row too (cult_places: 25th St's veg room, AROYA's Veg 1; 2026-12-09): the trigger checks, as Growlink's tables'
alter table public.cult_substrate_now drop constraint if exists cult_substrate_now_room_id_fkey;
drop trigger if exists cult_substrate_now_target on public.cult_substrate_now;
create trigger cult_substrate_now_target before insert or update of room_id on public.cult_substrate_now for each row execute function public.cult_gl_target_check();
revoke insert, update, delete on table public.cult_substrate_now from anon, authenticated;

-- each room's averages at each run's newest reading (dead probes and zones out of the media left out), kept 35 days: the
-- tiles' line and the graphs. temp, hum, vpd and co2 only for a room whose climate comes from that system (Olympic Rooms
-- 1-2, which have no Growlink; 2026-12-04).
create table if not exists public.cult_substrate_log (
  room_id   text not null references public.cult_rooms(id) on delete cascade,
  at        timestamptz not null,
  vwc       numeric,      -- substrate water content %
  ec        numeric,      -- substrate EC
  sub_temp  numeric,      -- substrate °F
  primary key (room_id, at)
);
alter table public.cult_substrate_log add column if not exists temp numeric;   -- air °F
alter table public.cult_substrate_log add column if not exists hum numeric;    -- %
alter table public.cult_substrate_log add column if not exists vpd numeric;    -- kPa
alter table public.cult_substrate_log add column if not exists co2 numeric;    -- ppm
alter table public.cult_substrate_log add column if not exists light numeric;  -- lux: GroSens IQ's light sensor at 15th St (Gianni, 2026-12-11: "Yes, add it")
create index if not exists cult_substrate_log_at on public.cult_substrate_log (at);   -- the 35-day prune
alter table public.cult_substrate_log enable row level security;
drop policy if exists cult_substrate_log_select on public.cult_substrate_log;
create policy cult_substrate_log_select on public.cult_substrate_log for select to authenticated using (public.cult_can_view() and (room_id = any((select public.cult_my_rooms())::text[]) or room_id = any((select public.cult_my_places())::text[])));
alter table public.cult_substrate_log drop constraint if exists cult_substrate_log_room_id_fkey;   -- a place's rows too
drop trigger if exists cult_substrate_log_target on public.cult_substrate_log;
create trigger cult_substrate_log_target before insert or update of room_id on public.cult_substrate_log for each row execute function public.cult_gl_target_check();
-- a room or place taken away takes its live row and log with it (what the foreign keys' on delete cascade did)
create or replace function public.cult_sub_gone() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.cult_substrate_now where room_id = old.id;
  delete from public.cult_substrate_log where room_id = old.id;
  return old;
end $$;
revoke all on function public.cult_sub_gone() from public, anon, authenticated;
drop trigger if exists cult_rooms_sub_gone on public.cult_rooms;
create trigger cult_rooms_sub_gone after delete on public.cult_rooms for each row execute function public.cult_sub_gone();
drop trigger if exists cult_places_sub_gone on public.cult_places;
create trigger cult_places_sub_gone after delete on public.cult_places for each row execute function public.cult_sub_gone();
revoke insert, update, delete on table public.cult_substrate_log from anon, authenticated;

-- one row per system: when the job last read it, and what it could not do
create table if not exists public.cult_substrate_meta (
  source      text primary key check (source in ('aroya', 'grodan')),
  synced_at   timestamptz,                    -- the job's last run for this system
  changed_at  timestamptz,                    -- the last run that saved readings
  rooms       int,                            -- app rooms saved on that run
  unmatched   text[] not null default '{}',   -- the system's rooms the job has no app room for
  note        text                            -- what went wrong on the last run, if anything
);
alter table public.cult_substrate_meta enable row level security;
drop policy if exists cult_substrate_meta_select on public.cult_substrate_meta;
create policy cult_substrate_meta_select on public.cult_substrate_meta for select to authenticated using (public.cult_can_view());
revoke insert, update, delete on table public.cult_substrate_meta from anon, authenticated;

-- p_source: 'aroya' or 'grodan'. p_rooms: [{room_id (a cult_rooms or cult_places id), ext_room, reading_at, sensors, log:{vwc, ec, sub_temp}, note, lights}], one
-- per room of that system read this run; room_id is the app room the job's map files it under (null, or a room the app
-- doesn't have: listed in the meta's unmatched). p_note: what went wrong this run. A run that could not read the system
-- sends no rooms and a note, so each room keeps its last reading (the page says how old it is). A room sent with no
-- reading keeps its last reading and probes; on a run that sent rooms, a room of this system the run didn't send loses
-- its row (the job no longer files anything there).
create or replace function public.cult_substrate_save(p_token text, p_source text, p_rooms jsonb, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; lg jsonb; rid text; at_ timestamptz; n int := 0; um text[] := '{}'; seen text[] := '{}'; ext text; lt jsonb;
begin
  if not exists (select 1 from public.cult_job_secret
                 where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')) then
    raise exception 'bad token';
  end if;
  if p_source is null or p_source not in ('aroya', 'grodan') then raise exception 'p_source must be aroya or grodan'; end if;
  if jsonb_typeof(p_rooms) is distinct from 'array' then raise exception 'p_rooms must be a list'; end if;
  if jsonb_array_length(p_rooms) > 60 then raise exception 'p_rooms lists more than 60 rooms'; end if;
  if length(p_rooms::text) > 800000 then raise exception 'p_rooms is too big'; end if;
  for r in select x from jsonb_array_elements(p_rooms) x loop
    if jsonb_typeof(r) <> 'object' then raise exception 'every room must be an object'; end if;
    ext := nullif(left(btrim(coalesce(case when jsonb_typeof(r->'ext_room') = 'string' then r->>'ext_room' end, '')), 80), '');
    if jsonb_typeof(coalesce(r->'sensors', '[]')) <> 'array' or jsonb_array_length(coalesce(r->'sensors', '[]')) > 300 then
      raise exception 'sensors must be a list of at most 300';
    end if;
    if coalesce(jsonb_typeof(r->'log'), 'null') not in ('object', 'null') then raise exception 'log must be an object'; end if;
    if coalesce(r->>'reading_at', '') <> '' and r->>'reading_at' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$' then
      raise exception 'reading_at must be a time with its zone';
    end if;
    at_ := nullif(r->>'reading_at', '')::timestamptz;
    if at_ > now() + interval '10 minutes' then raise exception 'reading_at is in the future'; end if;
    rid := case when jsonb_typeof(r->'room_id') = 'string' then coalesce((select c.id from public.cult_rooms c where c.id = r->>'room_id'),
                                                                    (select p.id from public.cult_places p where p.id = r->>'room_id')) end;   -- a room or a place
    if rid is null then um := um || coalesce(ext, '(no name)'); continue; end if;
    if rid = any(seen) then um := um || (coalesce(ext, '(no name)') || ' (a second room filed under ' || rid || ')'); continue; end if;
    seen := seen || rid;
    -- the light schedule: on and off as HH:MM and a time zone; anything else is left out (the readings still save)
    lt := case when jsonb_typeof(r->'lights') = 'object'
                and coalesce(r->'lights'->>'on', '') ~ '^([01]\d|2[0-3]):[0-5]\d$' and coalesce(r->'lights'->>'off', '') ~ '^([01]\d|2[0-3]):[0-5]\d$'
                and r->'lights'->>'on' <> r->'lights'->>'off'
               then jsonb_build_object('on', r->'lights'->>'on', 'off', r->'lights'->>'off',
                      'tz', case when coalesce(r->'lights'->>'tz', '') ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){1,2}$' and length(r->'lights'->>'tz') <= 60
                                 then r->'lights'->>'tz' else 'America/Los_Angeles' end) end;
    insert into public.cult_substrate_now as s (room_id, source, ext_room, read_at, reading_at, sensors, note, lights)
    values (rid, p_source, ext, now(), at_, coalesce(r->'sensors', '[]'::jsonb),
            nullif(left(btrim(coalesce(case when jsonb_typeof(r->'note') = 'string' then r->>'note' end, '')), 300), ''), lt)
    on conflict (room_id) do update set source = excluded.source, ext_room = excluded.ext_room, read_at = excluded.read_at,
      reading_at = case when s.source = excluded.source then coalesce(excluded.reading_at, s.reading_at) else excluded.reading_at end,
      sensors = case when excluded.reading_at is null and s.reading_at is not null and s.source = excluded.source then s.sensors else excluded.sensors end,
      note = excluded.note, lights = excluded.lights;
    lg := r->'log';
    if at_ is not null and jsonb_typeof(lg) = 'object' then
      insert into public.cult_substrate_log (room_id, at, vwc, ec, sub_temp, temp, hum, vpd, co2)
      values (rid, at_, cult_gl_num(lg->>'vwc'), cult_gl_num(lg->>'ec'), cult_gl_num(lg->>'sub_temp'),
              cult_gl_num(lg->>'temp'), cult_gl_num(lg->>'hum'), cult_gl_num(lg->>'vpd'), cult_gl_num(lg->>'co2'))
      on conflict (room_id, at) do nothing;
    end if;
    n := n + 1;
  end loop;
  if jsonb_array_length(p_rooms) > 0 then
    delete from public.cult_substrate_now s where s.source = p_source and not (s.room_id = any(seen));   -- no longer filed here
  end if;
  delete from public.cult_substrate_log l where l.at < now() - interval '35 days';
  insert into public.cult_substrate_meta as m (source, synced_at, changed_at, rooms, unmatched, note)
  values (p_source, now(), case when n > 0 then now() end, n, um, nullif(left(btrim(coalesce(p_note, '')), 500), ''))
  on conflict (source) do update set synced_at = now(), changed_at = coalesce(excluded.changed_at, m.changed_at),
    rooms = excluded.rooms, unmatched = excluded.unmatched, note = excluded.note;
  return jsonb_build_object('ok', true, 'v', 1, 'rooms', n, 'unmatched', to_jsonb(um));
end $$;
revoke all on function public.cult_substrate_save(text, text, jsonb, text) from public;
grant execute on function public.cult_substrate_save(text, text, jsonb, text) to anon, authenticated;

-- the past, so the graphs have days to show from the first run: p_rows [{room_id, at, vwc, ec, sub_temp, temp, hum, vpd,
-- co2, light}] (at most 5000), each a room's average over a few minutes of the system's history (dead probes and zones out of the
-- media left out). Only rooms this system's live save files (cult_substrate_now.source = p_source); the others are counted
-- as skipped. A row already there at that time takes the history's numbers (both come from the same system; the history
-- is worked out by the newest rule).
create or replace function public.cult_substrate_log_save(p_token text, p_source text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x jsonb; t timestamptz; n int := 0; skipped int := 0;
begin
  if not exists (select 1 from public.cult_job_secret
                 where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')) then
    raise exception 'bad token';
  end if;
  if p_source is null or p_source not in ('aroya', 'grodan') then raise exception 'p_source must be aroya or grodan'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'p_rows must be a list'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'p_rows lists more than 5000 rows'; end if;
  for x in select v from jsonb_array_elements(p_rows) v loop
    if jsonb_typeof(x) <> 'object' or coalesce(x->>'at', '') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$' then
      raise exception 'every row needs a time with its zone';
    end if;
    t := (x->>'at')::timestamptz;
    if t > now() + interval '10 minutes' then raise exception 'a row is in the future'; end if;
    if t < now() - interval '35 days' or not exists (select 1 from public.cult_substrate_now s where s.room_id = x->>'room_id' and s.source = p_source) then
      skipped := skipped + 1; continue;
    end if;
    insert into public.cult_substrate_log as l (room_id, at, vwc, ec, sub_temp, temp, hum, vpd, co2, light)
    values (x->>'room_id', t, cult_gl_num(x->>'vwc'), cult_gl_num(x->>'ec'), cult_gl_num(x->>'sub_temp'),
            cult_gl_num(x->>'temp'), cult_gl_num(x->>'hum'), cult_gl_num(x->>'vpd'), cult_gl_num(x->>'co2'), cult_gl_num(x->>'light'))
    on conflict (room_id, at) do update set vwc = excluded.vwc, ec = excluded.ec, sub_temp = excluded.sub_temp,
      temp = excluded.temp, hum = excluded.hum, vpd = excluded.vpd, co2 = excluded.co2, light = excluded.light;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'v', 1, 'rows', n, 'skipped', skipped);
end $$;
revoke all on function public.cult_substrate_log_save(text, text, jsonb) from public;
grant execute on function public.cult_substrate_log_save(text, text, jsonb) to anon, authenticated;
