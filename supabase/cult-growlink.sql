-- Cultivation app (cultivation.html): live readings from Growlink, the grows' climate controllers.
-- Written every 5 minutes by ~/ar-automation/cult-growlink-sync.mjs (launchd com.wizardtrees.cult-growlink) through the
-- token-gated cult_growlink_save(); the page reads them (cult_can_view(), for the caller's facilities' rooms and places).
-- Needs supabase/cultivation.sql first (cult_rooms, cult_can_view(), cult_job_secret). Not pipeline_* tables, so it is
-- applied from Gianni's Mac:  node ~/claude-sql/run-sql-ca.mjs supabase/cult-growlink.sql   Safe to run again.
-- Growlink is only read (the job's allow-list): nothing here can switch equipment. No Growlink ids are stored.

-- a number the job sent, or null (never an error on a value the controller sent oddly)
create or replace function public.cult_gl_num(t text)
returns numeric language sql immutable as $$
  select case when t ~ '^-?[0-9]{1,7}(\.[0-9]{1,8})?$' then t::numeric end
$$;

-- A place: a Growlink room that isn't a flower room, whose readings the page shows (Gianni, 2026-12-04: "yes" to Growlink's
-- veg readings on the Veg rooms and the Overview's Veg rows, and "yes" to Olympic's two dry rooms on the Overview). It has
-- no page of its own; its readings are saved under its id beside the flower rooms' (cult_growlink_now and _log), never an
-- hourly history. growlink: the Growlink room's name, compared as cult_gl_room compares names. Growlink's "Olympic room 4"
-- is a room still being built out (Gianni, same day): not a place; it joins as a flower room once it is one.
create table if not exists public.cult_places (
  id        text primary key check (id ~ '^[A-Z]-(veg|dry)[0-9]?$'),
  site      text not null,
  kind      text not null check (kind in ('veg', 'dry')),
  name      text not null check (length(name) between 1 and 40),
  growlink  text not null unique check (length(growlink) between 1 and 80),
  sort      int not null default 0
);
alter table public.cult_places enable row level security;
revoke all on table public.cult_places from anon, authenticated;
grant select on table public.cult_places to authenticated;
alter table public.cult_places drop constraint if exists cult_places_site_id;
alter table public.cult_places add constraint cult_places_site_id check (site in ('S', 'F', 'I', 'O') and id like site || '-' || kind || '%');
drop policy if exists cult_places_select on public.cult_places;
create policy cult_places_select on public.cult_places for select to authenticated using (public.cult_can_view() and site = any((select public.cult_my_sites())::text[]));
-- a place with no Growlink room: 25th St's veg room, whose only sensors are AROYA's (Gianni, 2026-12-09: "Yes, add 25th
-- Veg"; supabase/cult-substrate.sql files AROYA's readings under a place too)
alter table public.cult_places alter column growlink drop not null;
insert into public.cult_places (id, site, kind, name, growlink, sort) values
  ('S-veg', 'S', 'veg', 'Veg', '23rd Veg', 0),
  ('F-veg', 'F', 'veg', 'Veg', null, 0),
  ('I-veg', 'I', 'veg', 'Veg', null, 0),   -- 15th St's veg room: Grodan GroSens probes only (Gianni, 2026-12-09: "2 yes")
  ('I-dry1', 'I', 'dry', 'Dry room', null, 1),   -- 15th St's dry room: GroSens IQ's air only (Gianni, 2026-12-11: "We'll need to create a scraper")
  ('O-veg', 'O', 'veg', 'Veg', 'veg room olympic', 0),
  ('O-dry1', 'O', 'dry', 'Dry room', 'Olympic dry room', 1),
  ('O-dry2', 'O', 'dry', 'Big dry room', 'olympic big dryroom', 2)
on conflict (id) do nothing;
-- the places of the caller's facilities, as cult_my_rooms for flower rooms
create or replace function public.cult_my_places() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(p.id), '{}') from public.cult_places p where p.site = any(public.cult_my_sites());
$$;
revoke all on function public.cult_my_places() from public, anon;
grant execute on function public.cult_my_places() to authenticated;
-- the place a Growlink room is filed under: the one cult_places row of that Growlink name (case and spaces aside), else null
create or replace function public.cult_gl_place(p_name text)
returns text language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 then min(p.id) end from public.cult_places p
   where lower(regexp_replace(btrim(p.growlink), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'))
$$;
revoke all on function public.cult_gl_place(text) from public, anon, authenticated;
-- a live reading or log row belongs to a flower room or a place (in place of a foreign key to cult_rooms alone)
create or replace function public.cult_gl_target_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.cult_rooms r where r.id = new.room_id)
     and not exists (select 1 from public.cult_places p where p.id = new.room_id) then
    raise exception 'no room or place %', new.room_id;
  end if;
  return new;
end $$;
revoke all on function public.cult_gl_target_check() from public, anon, authenticated;
-- a room or place taken away takes its live row and log with it (what the foreign key's on delete cascade did)
create or replace function public.cult_gl_gone() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.cult_growlink_now where room_id = old.id;
  delete from public.cult_growlink_log where room_id = old.id;
  return old;
end $$;
revoke all on function public.cult_gl_gone() from public, anon, authenticated;
drop trigger if exists cult_places_gl_gone on public.cult_places;
create trigger cult_places_gl_gone after delete on public.cult_places for each row execute function public.cult_gl_gone();

-- the newest reading of each app room (or place) that Growlink has under the same name
create table if not exists public.cult_growlink_now (
  room_id     text primary key references public.cult_rooms(id) on delete cascade,
  growlink    text not null,                    -- the room's name in Growlink
  read_at     timestamptz not null,             -- when the job read it
  reading_at  timestamptz,                      -- the newest sensor reading in it
  lights      jsonb,                            -- Growlink's light schedule {"on":"13:00","off":"01:00","tz":"America/Los_Angeles"}
  setpoints   jsonb,                            -- Growlink's climate set points {"temp":{"day":70,"night":70},"hum":{..},"vpd":{..},"co2":{"day":1500}}
  sensors     jsonb not null default '[]',      -- [{"m":"temp","name","module","v","unit","at","parts":[{"name","module","v","at"}]}]
  alerts      jsonb not null default '[]',      -- Growlink's own active alerts [{"sensor","dir":"above"|"below","limit"}]
  note        text,                             -- what the job couldn't read or use for this room on its last run
  equipment   jsonb                             -- {at, rows: [{kind, names, n, h24, runs24, bins[48], days[7]}], idle: [{kind, n, names}]}
);
alter table public.cult_growlink_now add column if not exists note text;   -- a table made before the room note
alter table public.cult_growlink_now add column if not exists equipment jsonb;   -- a table made before equipment
alter table public.cult_growlink_now enable row level security;
drop policy if exists cult_growlink_now_select on public.cult_growlink_now;
create policy cult_growlink_now_select on public.cult_growlink_now for select to authenticated using (public.cult_can_view() and (room_id = any((select public.cult_my_rooms())::text[]) or room_id = any((select public.cult_my_places())::text[])));
revoke insert, update, delete on table public.cult_growlink_now from anon, authenticated;
alter table public.cult_growlink_now drop constraint if exists cult_growlink_now_room_id_fkey;   -- a place's row too: the trigger checks
drop trigger if exists cult_rooms_gl_gone on public.cult_rooms;
create trigger cult_rooms_gl_gone after delete on public.cult_rooms for each row execute function public.cult_gl_gone();
drop trigger if exists cult_growlink_now_target on public.cult_growlink_now;
create trigger cult_growlink_now_target before insert or update of room_id on public.cult_growlink_now for each row execute function public.cult_gl_target_check();

-- each room's averages at each run's newest reading (every 5 minutes), kept 35 days: how long a reading has been off
-- its target, and the last day's line under each reading on the page
create table if not exists public.cult_growlink_log (
  room_id   text not null references public.cult_rooms(id) on delete cascade,
  at        timestamptz not null,
  temp      numeric,      -- °F
  hum       numeric,      -- %
  vpd       numeric,      -- kPa
  co2       numeric,      -- ppm
  light     numeric,      -- the light level sensors' unit (lux at 25th)
  vwc       numeric,      -- substrate water content %
  ec        numeric,      -- substrate EC
  sub_temp  numeric,      -- substrate °F
  primary key (room_id, at)
);
create index if not exists cult_growlink_log_at on public.cult_growlink_log (at);   -- the 35-day prune
alter table public.cult_growlink_log enable row level security;
drop policy if exists cult_growlink_log_select on public.cult_growlink_log;
create policy cult_growlink_log_select on public.cult_growlink_log for select to authenticated using (public.cult_can_view() and (room_id = any((select public.cult_my_rooms())::text[]) or room_id = any((select public.cult_my_places())::text[])));
revoke insert, update, delete on table public.cult_growlink_log from anon, authenticated;
alter table public.cult_growlink_log drop constraint if exists cult_growlink_log_room_id_fkey;   -- a place's rows too: the trigger checks
drop trigger if exists cult_growlink_log_target on public.cult_growlink_log;
create trigger cult_growlink_log_target before insert or update of room_id on public.cult_growlink_log for each row execute function public.cult_gl_target_check();

-- one row: when the job last ran, and what it could not do
create table if not exists public.cult_growlink_meta (
  id          int primary key default 1 check (id = 1),
  synced_at   timestamptz,                -- the job's last run
  changed_at  timestamptz,                -- the last run that saved readings
  rooms       int,                        -- app rooms and places saved on that run
  unmatched   text[] not null default '{}',   -- Growlink rooms with no app room or place of the same name
  note        text                        -- what went wrong on the last run, if anything
);
alter table public.cult_growlink_meta enable row level security;
drop policy if exists cult_growlink_meta_select on public.cult_growlink_meta;
create policy cult_growlink_meta_select on public.cult_growlink_meta for select to authenticated using (public.cult_can_view());
revoke insert, update, delete on table public.cult_growlink_meta from anon, authenticated;

-- the app room a Growlink room is filed under: the one cult_rooms row of the same name (case and spaces aside), else null
create or replace function public.cult_gl_room(p_name text)
returns text language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 then min(c.id) end from public.cult_rooms c
   where lower(regexp_replace(btrim(c.name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'))
$$;
revoke all on function public.cult_gl_room(text) from public, anon, authenticated;

-- p_rooms: [{growlink, reading_at, lights, setpoints, sensors, alerts, log:{temp, hum, ...}, note, equipment}], one per Growlink room
-- read this run. A Growlink room is saved under the app room of the same name (case and spaces aside), else under the place
-- of that Growlink name (cult_places: a veg or dry room, listed in the answer's places); the others are
-- listed in the meta's unmatched, and an app room no Growlink room matched on a run that sent rooms loses its row (the
-- page then says Growlink has no room of that name). p_note: what went wrong this run. A run that could not read
-- Growlink sends no rooms and a note, so each room keeps its last reading (the page says how old it is) and why.
-- A room sent with no reading keeps its last reading and sensors (so the page can say since when); one sent without
-- lights, setpoints, alerts or equipment (they couldn't be read) keeps its last ones; equipment null: the room has none.
create or replace function public.cult_growlink_save(p_token text, p_rooms jsonb, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; lg jsonb; rid text; at_ timestamptz; n int := 0; um text[] := '{}'; seen text[] := '{}'; pl text[] := '{}'; isp boolean;
begin
  if not exists (select 1 from public.cult_job_secret
                 where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')) then
    raise exception 'bad token';
  end if;
  if jsonb_typeof(p_rooms) is distinct from 'array' then raise exception 'p_rooms must be a list'; end if;
  if jsonb_array_length(p_rooms) > 60 then raise exception 'p_rooms lists more than 60 rooms'; end if;
  if length(p_rooms::text) > 800000 then raise exception 'p_rooms is too big'; end if;
  for r in select x from jsonb_array_elements(p_rooms) x loop
    if jsonb_typeof(r) <> 'object' or coalesce(btrim(r->>'growlink'), '') = '' or length(r->>'growlink') > 80 then
      raise exception 'every room needs its Growlink name';
    end if;
    if jsonb_typeof(coalesce(r->'sensors', '[]')) <> 'array' or jsonb_typeof(coalesce(r->'alerts', '[]')) <> 'array'
       or jsonb_array_length(coalesce(r->'sensors', '[]')) > 300 or jsonb_array_length(coalesce(r->'alerts', '[]')) > 200 then
      raise exception 'sensors and alerts must be lists of at most 300 and 200';
    end if;
    if coalesce(jsonb_typeof(r->'lights'), 'null') not in ('object', 'null')
       or coalesce(jsonb_typeof(r->'setpoints'), 'null') not in ('object', 'null')
       or coalesce(jsonb_typeof(r->'log'), 'null') not in ('object', 'null')
       or coalesce(jsonb_typeof(r->'equipment'), 'null') not in ('object', 'null') then
      raise exception 'lights, setpoints, log and equipment must be objects';
    end if;
    if length(coalesce(r->'equipment', 'null'::jsonb)::text) > 100000 then raise exception 'equipment is too big'; end if;
    if coalesce(r->>'reading_at', '') <> '' and r->>'reading_at' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$' then
      raise exception 'reading_at must be a time with its zone';
    end if;
    at_ := nullif(r->>'reading_at', '')::timestamptz;
    if at_ > now() + interval '10 minutes' then raise exception 'reading_at is in the future'; end if;
    rid := public.cult_gl_room(r->>'growlink');
    isp := rid is null;
    if isp then rid := public.cult_gl_place(r->>'growlink'); end if;   -- a veg or dry room
    if rid is null then um := um || btrim(r->>'growlink'); continue; end if;
    if rid = any(seen) then um := um || (btrim(r->>'growlink') || ' (a second room of that name)'); continue; end if;
    seen := seen || rid;
    if isp then pl := pl || btrim(r->>'growlink'); end if;
    insert into public.cult_growlink_now as g (room_id, growlink, read_at, reading_at, lights, setpoints, sensors, alerts, note, equipment)
    values (rid, btrim(r->>'growlink'), now(), at_, nullif(r->'lights', 'null'::jsonb), nullif(r->'setpoints', 'null'::jsonb),
            coalesce(r->'sensors', '[]'::jsonb), coalesce(r->'alerts', '[]'::jsonb),
            nullif(left(btrim(coalesce(case when jsonb_typeof(r->'note') = 'string' then r->>'note' end, '')), 300), ''),
            nullif(r->'equipment', 'null'::jsonb))
    on conflict (room_id) do update set growlink = excluded.growlink, read_at = excluded.read_at,
      reading_at = coalesce(excluded.reading_at, g.reading_at),
      sensors = case when excluded.reading_at is null and g.reading_at is not null then g.sensors else excluded.sensors end,
      lights = case when r ? 'lights' then excluded.lights else g.lights end,            -- not sent: couldn't be read
      setpoints = case when r ? 'setpoints' then excluded.setpoints else g.setpoints end,
      alerts = case when r ? 'alerts' then excluded.alerts else g.alerts end,
      equipment = case when r ? 'equipment' then excluded.equipment else g.equipment end,
      note = excluded.note;
    lg := r->'log';
    if at_ is not null and jsonb_typeof(lg) = 'object' then
      insert into public.cult_growlink_log (room_id, at, temp, hum, vpd, co2, light, vwc, ec, sub_temp)
      values (rid, at_, cult_gl_num(lg->>'temp'), cult_gl_num(lg->>'hum'), cult_gl_num(lg->>'vpd'), cult_gl_num(lg->>'co2'),
              cult_gl_num(lg->>'light'), cult_gl_num(lg->>'vwc'), cult_gl_num(lg->>'ec'), cult_gl_num(lg->>'sub_temp'))
      on conflict (room_id, at) do nothing;
    end if;
    n := n + 1;
  end loop;
  if jsonb_array_length(p_rooms) > 0 then
    delete from public.cult_growlink_now g where not (g.room_id = any(seen));   -- its Growlink name no longer matches
  end if;
  delete from public.cult_growlink_log l where l.at < now() - interval '35 days';
  insert into public.cult_growlink_meta as m (id, synced_at, changed_at, rooms, unmatched, note)
  values (1, now(), case when n > 0 then now() end, n, um, nullif(left(btrim(coalesce(p_note, '')), 500), ''))
  on conflict (id) do update set synced_at = now(), changed_at = coalesce(excluded.changed_at, m.changed_at),
    rooms = excluded.rooms, unmatched = excluded.unmatched, note = excluded.note;
  return jsonb_build_object('ok', true, 'v', 1, 'rooms', n, 'unmatched', to_jsonb(um), 'places', to_jsonb(pl));
end $$;
revoke all on function public.cult_growlink_save(text, jsonb, text) from public;
grant execute on function public.cult_growlink_save(text, jsonb, text) to anon, authenticated;

-- each room's hourly averages from Growlink's history (the job reads it a week a call and fills the past a week a run),
-- with the share of the hour the lights were on by Growlink's day/night flag; kept 400 days. The page reads a room's
-- hours since its crop's flip to put this crop's weeks beside the plan.
create table if not exists public.cult_growlink_hourly (
  room_id  text not null references public.cult_rooms(id) on delete cascade,
  hour     timestamptz not null,   -- the hour's start
  lit      numeric,                -- 0 to 1
  temp     numeric,
  hum      numeric,
  vpd      numeric,
  co2      numeric,
  light    numeric,
  n        int,                    -- 10-minute points in the hour
  primary key (room_id, hour)
);
create index if not exists cult_growlink_hourly_hour on public.cult_growlink_hourly (hour);
alter table public.cult_growlink_hourly enable row level security;
drop policy if exists cult_growlink_hourly_select on public.cult_growlink_hourly;
create policy cult_growlink_hourly_select on public.cult_growlink_hourly for select to authenticated using (public.cult_can_view() and room_id = any((select public.cult_my_rooms())::text[]));
revoke insert, update, delete on table public.cult_growlink_hourly from anon, authenticated;

-- p_rows: [{growlink, hour, lit, temp, hum, vpd, co2, light, n}] (at most 5000); each hour filed under the app room of
-- the same name, and only from the Growlink room the live save filed there (others listed as unmatched); an hour already
-- there is replaced. lit is null where the job can't tell lights on from off (no schedule used, no light sensor).
create or replace function public.cult_growlink_hourly_save(p_token text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x jsonb; rid text; h timestamptz; n int := 0; um text[] := '{}';
begin
  if not exists (select 1 from public.cult_job_secret
                 where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')) then
    raise exception 'bad token';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'p_rows must be a list'; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'p_rows lists more than 5000 hours'; end if;
  for x in select v from jsonb_array_elements(p_rows) v loop
    if jsonb_typeof(x) <> 'object' or coalesce(x->>'hour', '') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:00(:00(\.0+)?)?(Z|[+-]\d{2}:?\d{2})$' then
      raise exception 'every row needs an hour, on the hour, with its zone';
    end if;
    h := (x->>'hour')::timestamptz;
    if h > now() then raise exception 'an hour is in the future'; end if;
    rid := public.cult_gl_room(x->>'growlink');
    -- only the Growlink room the live save filed here (a second room whose name differs by case or spaces is not)
    if rid is not null and exists (select 1 from public.cult_growlink_now g where g.room_id = rid and g.growlink <> btrim(x->>'growlink')) then
      rid := null;
    end if;
    if rid is null then
      if not (coalesce(btrim(x->>'growlink'), '') = any(um)) then um := um || coalesce(btrim(x->>'growlink'), ''); end if;
      continue;
    end if;
    insert into public.cult_growlink_hourly as y (room_id, hour, lit, temp, hum, vpd, co2, light, n)
    values (rid, h, cult_gl_num(x->>'lit'), cult_gl_num(x->>'temp'), cult_gl_num(x->>'hum'), cult_gl_num(x->>'vpd'),
            cult_gl_num(x->>'co2'), cult_gl_num(x->>'light'), case when coalesce(x->>'n', '') ~ '^[0-9]{1,4}$' then (x->>'n')::int end)
    on conflict (room_id, hour) do update set lit = excluded.lit, temp = excluded.temp, hum = excluded.hum, vpd = excluded.vpd,
      co2 = excluded.co2, light = excluded.light, n = excluded.n;
    n := n + 1;
  end loop;
  delete from public.cult_growlink_hourly where hour < now() - interval '400 days';
  return jsonb_build_object('ok', true, 'v', 1, 'rows', n, 'unmatched', to_jsonb(um));
end $$;
revoke all on function public.cult_growlink_hourly_save(text, jsonb) from public;
grant execute on function public.cult_growlink_hourly_save(text, jsonb) to anon, authenticated;
