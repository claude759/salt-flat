-- Cultivation app (cultivation.html): the flower rooms of the four grows (23rd St, 25th St, 15th St, Olympic), each
-- room's zones (strain and lights per table), the task calendar check-offs, and what Metrc says is in each room.
--
-- Who:  any signed-in Wizard Trees account (is_staff()) may open the page and change anything on it (Gianni,
--       2026-11-24: "My app doesn't really need login stuff yet"). The one Google sign-in stays: the page and this repo
--       are public, and the sign-in is what keeps the room maps and Metrc's numbers private. cult_can_edit() and
--       cult_can_work() stay as the place roles come back; cult_editors and cult_crew are kept, unused.
-- Metrc: a job on Gianni's Mac (~/ar-automation/cult-metrc-sync.mjs, every 3 hours, read-only on Metrc) sends the
--       flowering plants of each license, one row per room (Metrc location), strain and flowering day, plus the
--       plants harvested or destroyed in the last 120 days, through cult_metrc_save() (token-gated; the token hash
--       is seeded out-of-band, never committed). Each send replaces that license's rows as a whole.
-- Runs: a run is one plant cycle of a room, from clone cut to trim. Past and current runs come from Metrc and the trim
--       sheets; the runs planned on the page are in cult_runs; Metrc's plant batches (their planted days, for the clone
--       cut) come from the same job through cult_metrc_batches_save().
-- Applied from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs supabase/cultivation.sql (not the Pipeline deploy:
-- these are not pipeline_* tables). Safe to run again.

-- ---------------------------------------------------------------- access
create table if not exists public.cult_editors (
  email     text primary key check (email = lower(email) and email like '%@wizardtrees.com'),
  added_at  timestamptz not null default now()
);
alter table public.cult_editors enable row level security;   -- no policies: read only through cult_can_edit()
revoke all on table public.cult_editors from public, anon, authenticated;

create or replace function public.cult_jwt_email()
returns text language sql stable set search_path = '' as $$
  select lower(coalesce(coalesce(nullif(current_setting('request.jwt.claim', true), ''),
                                 nullif(current_setting('request.jwt.claims', true), ''))::jsonb ->> 'email', ''));
$$;
revoke all on function public.cult_jwt_email() from public, anon;
grant execute on function public.cult_jwt_email() to authenticated;

-- Signing people out and removing access (Gianni, 2026-12-02: "I need to be able to log other users out. I don't want them
-- to have to sign in over and over again on the same device, but I also need to be able to log them out", then "Yes, plus
-- Remove access"). A sign-in lasts until it is signed out (the project sets no time limit). An admin ends someone's
-- sign-ins on the People page (cult_people_signout deletes their auth.sessions rows, which ends the refresh token), and
-- every read and save below also needs the caller's own sign-in to still exist (cult_session_live), so it stops within a
-- minute instead of when the hour-long token runs out. Remove access (cult_removed) shuts someone out of this app only,
-- until an admin restores them; the BA app and the other apps keep their own rules.
create table if not exists public.cult_removed (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text not null,
  removed_at timestamptz not null default now(),
  removed_by text
);
alter table public.cult_removed enable row level security;   -- no policies: read through cult_whoami() and cult_people_list()
revoke all on table public.cult_removed from anon, authenticated;

-- the caller's sign-in (the token's session_id), and whether it is still open
create or replace function public.cult_session_id() returns uuid
language sql stable set search_path = public as $$
  select case when auth.jwt() ->> 'session_id' ~ '^[0-9a-fA-F-]{36}$' then (auth.jwt() ->> 'session_id')::uuid end;
$$;
revoke all on function public.cult_session_id() from public, anon;
grant execute on function public.cult_session_id() to authenticated;
create or replace function public.cult_session_live() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from auth.sessions s where s.id = public.cult_session_id() and s.user_id = auth.uid()
    and (s.not_after is null or s.not_after > now()));
$$;
revoke all on function public.cult_session_live() from public, anon;
grant execute on function public.cult_session_live() to authenticated;

-- Facilities and permissions (Gianni, 2026-12-02: "we should be able to add someone as a non-admin and give them specific
-- privleges and assign them to a specific facility so they can only see that stuff", then "Yes, build it"). Admins (the BA
-- app's admins of every region and cult_admins, below) see and do everything. Anyone else needs a cult_access row: the
-- facilities they see (one or more) and what they may do there; a login with neither can't open the app (until then any
-- Wizard Trees login could). Set on the People page (cult_people_access). Each table's read policy keeps rows to the
-- caller's facilities (cult_my_sites, cult_my_rooms, cult_my_licenses, asked once a query) and cult_scope_guard keeps saves
-- there. These are plpgsql so they can stand before the tables and functions they read.
create table if not exists public.cult_access (
  email      text primary key check (email ~ '^[a-z0-9._%+-]+@wizardtrees\.com$'),
  sites      text[] not null check (cardinality(sites) > 0),
  can_work   boolean not null default true,    -- check off tasks and checklists, notes, runoff, the crew questions
  can_setup  boolean not null default false,   -- room setup: targets, task calendar, zones, map, dates, runs, veg schedule, strain names
  can_lists  boolean not null default false,   -- edit the checklists and reopen submitted ones
  can_yields boolean not null default false,   -- the Trim Yields page
  veg_alerts boolean not null default false,   -- only veg alerts (cult_veg_alerts)
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.cult_access enable row level security;
alter table public.cult_access add column if not exists veg_alerts boolean not null default false;
-- Explicitly assigned in private SQL. Evaluation sheets are the only operational writes for this role.
alter table public.cult_access add column if not exists eval_viewer boolean not null default false
  check (not eval_viewer or not (can_work or can_setup or can_lists));
-- Someone outside Wizard Trees who may look and change nothing (Gianni, 2026-12-29: "can we send a view on[ly] access login"):
-- marked guest in private SQL, never from the page and never listed in this repo. Only a guest's address may be another
-- company's. A guest is always a strict viewer (eval_viewer), and no evaluations either (cult_eval_sites asks is_staff); the
-- other apps' is_staff stays false for them.
alter table public.cult_access add column if not exists guest boolean not null default false check (not guest or eval_viewer);
alter table public.cult_access drop constraint if exists cult_access_email_check;
alter table public.cult_access add constraint cult_access_email_check
  check (email ~ '^[a-z0-9._%+-]+@wizardtrees\.com$' or (guest and email ~ '^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$'));
revoke all on table public.cult_access from anon, authenticated;
-- is the caller one (never an admin)
create or replace function public.cult_guest() returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return auth.uid() is not null and exists (select 1 from public.cult_access a join auth.users u on lower(u.email) = a.email
    where u.id = auth.uid() and a.guest and u.email_confirmed_at is not null) and not public.cult_admin_of(auth.uid());
end $$;
revoke all on function public.cult_guest() from public, anon;
grant execute on function public.cult_guest() to authenticated;
-- Grower view (Gianni, 2026-12-02: "Just for me, Up at the top I need a F Grower View, Sl Grower View, ect so I can see what
-- the cultivators see when they log in"): a login in cult_preview_ok (his, set from his Mac, never in this repo) looks at the
-- app as a grower of one facility. While it is on, the read policies keep him to that facility and every save is refused
-- (cult_may gives only 'view'); cult_whoami still says he may check off, so the page shows what a grower sees. It ends when he
-- exits, or after 8 hours.
create table if not exists public.cult_preview_ok (
  email text primary key check (email ~ '^[a-z0-9._%+-]+@wizardtrees\.com$')
);
alter table public.cult_preview_ok enable row level security;
revoke all on table public.cult_preview_ok from anon, authenticated;
create table if not exists public.cult_preview (
  user_id uuid primary key references auth.users(id) on delete cascade,
  site    text not null,
  set_at  timestamptz not null default now(),
  until   timestamptz not null
);
alter table public.cult_preview enable row level security;
revoke all on table public.cult_preview from anon, authenticated;
-- the facility the caller is looking at as its grower, else null
create or replace function public.cult_preview_site() returns text
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then return null; end if;
  return (select p.site from public.cult_preview p join auth.users u on u.id = p.user_id
           join public.cult_preview_ok o on o.email = lower(u.email) where p.user_id = auth.uid() and p.until > now());
end $$;
revoke all on function public.cult_preview_site() from public, anon;
grant execute on function public.cult_preview_site() to authenticated;
-- may the caller: 'view', 'work' (setup includes it), 'setup', 'lists', 'yields'; an admin may do everything
create or replace function public.cult_may(p_what text) returns boolean
language plpgsql stable security definer set search_path = public, auth as $$
declare a public.cult_access;
begin
  if auth.uid() is null then return false; end if;
  if public.cult_preview_site() is not null then return p_what = 'view'; end if;   -- Grower view: looks, saves nothing
  if public.cult_admin_of(auth.uid()) then return true; end if;
  select x.* into a from public.cult_access x join auth.users u on lower(u.email) = x.email where u.id = auth.uid();
  if not found then return false; end if;
  return case p_what when 'view' then true when 'work' then a.can_work or a.can_setup when 'setup' then a.can_setup
    when 'lists' then a.can_lists when 'yields' then a.can_yields else false end;
end $$;
revoke all on function public.cult_may(text) from public, anon, authenticated;
-- the caller's facilities (every one for an admin), and their rooms and Metrc licenses
create or replace function public.cult_my_sites() returns text[]
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then return '{}'; end if;
  if public.cult_preview_site() is not null then return array[public.cult_preview_site()]; end if;   -- Grower view: its facility
  if public.cult_admin_of(auth.uid()) then return (select coalesce(array_agg(distinct r.site), '{}') from public.cult_rooms r); end if;
  return coalesce((select x.sites from public.cult_access x join auth.users u on lower(u.email) = x.email where u.id = auth.uid()), '{}');
end $$;
create or replace function public.cult_my_rooms() returns text[]
language plpgsql stable security definer set search_path = public as $$
begin
  return (select coalesce(array_agg(r.id), '{}') from public.cult_rooms r where r.site = any(public.cult_my_sites()));
end $$;
create or replace function public.cult_my_licenses() returns text[]
language plpgsql stable security definer set search_path = public as $$
begin
  return (select coalesce(array_agg(distinct r.license), '{}') from public.cult_rooms r where r.site = any(public.cult_my_sites()) and r.license is not null);
end $$;
revoke all on function public.cult_my_sites() from public, anon;
grant execute on function public.cult_my_sites() to authenticated;
revoke all on function public.cult_my_rooms() from public, anon;
grant execute on function public.cult_my_rooms() to authenticated;
revoke all on function public.cult_my_licenses() from public, anon;
grant execute on function public.cult_my_licenses() to authenticated;

create or replace function public.cult_can_view()
returns boolean language sql stable security definer set search_path = public as $$
  select (public.is_staff() or public.cult_guest()) and public.cult_session_live()
    and not exists (select 1 from public.cult_removed r where r.user_id = auth.uid()) and public.cult_may('view');
$$;
revoke all on function public.cult_can_view() from public, anon;
grant execute on function public.cult_can_view() to authenticated;

-- room setup (Gianni, 2026-12-02: each person's own permissions; from 2026-11-24 until then everyone could change everything)
create or replace function public.cult_can_edit()
returns boolean language sql stable security definer set search_path = public as $$
  select public.cult_can_view() and public.cult_may('setup');
$$;
revoke all on function public.cult_can_edit() from public, anon;
grant execute on function public.cult_can_edit() to authenticated;

-- the crew (growers) list from step 2, unused since roles were dropped the same day (kept so roles can come back).
create table if not exists public.cult_crew (
  email     text primary key check (email = lower(email) and email like '%@wizardtrees.com'),
  added_at  timestamptz not null default now(),
  added_by  text
);
alter table public.cult_crew enable row level security;   -- no policies: read through cult_can_work() and cult_crew_list()
revoke all on table public.cult_crew from public, anon, authenticated;

create or replace function public.cult_can_work()
returns boolean language sql stable security definer set search_path = public as $$
  select public.cult_can_view() and public.cult_may('work');
$$;
revoke all on function public.cult_can_work() from public, anon;
grant execute on function public.cult_can_work() to authenticated;
-- edit the checklists (and reopen submitted ones), and the Trim Yields page
create or replace function public.cult_can_lists()
returns boolean language sql stable security definer set search_path = public as $$
  select public.cult_can_view() and public.cult_may('lists');
$$;
revoke all on function public.cult_can_lists() from public, anon;
grant execute on function public.cult_can_lists() to authenticated;
create or replace function public.cult_can_yields()
returns boolean language sql stable security definer set search_path = public as $$
  select public.cult_can_view() and public.cult_may('yields');
$$;
revoke all on function public.cult_can_yields() from public, anon;
grant execute on function public.cult_can_yields() to authenticated;

-- ---------------------------------------------------------------- rooms
-- One row per flower room. id: site letter + room (S1 = 23rd Room 1, F2 = 25th Room 2, IA = 15th Room A,
-- IC = 15th 6 lighter, O3 = Olympic Room 3). license + metrc_location tie the room to Metrc's plants.
create table if not exists public.cult_rooms (
  id              text primary key check (id ~ '^[A-Z][A-Z0-9]{1,3}$'),
  site            text not null check (site in ('S', 'F', 'I', 'O')),
  name            text not null,                 -- what the crew calls it: 23rd Room 1
  sort            int not null default 0,
  license         text not null,                 -- the cultivation license (CCL25-0000358 ...)
  metrc_location  text,                          -- Metrc's location name for this room (Room 1, Flower 1, A ...)
  harvest_day     int not null default 63 check (harvest_day between 30 and 120),   -- day of flower the room is cut
  flip_date       date,                          -- entered in the app; null or an older round's: the run plan's, else Metrc's first flowering day (CM.cycle)
  env             jsonb not null default '[]',   -- weekly targets [{week, temp, hum, vpd, co2, light}]
  tasks           jsonb not null default '[]',   -- the task calendar [{day, kind, text}], days counted from the flip (day 1)
  layout          jsonb,                         -- the room map traced from the premises/lighting diagram (feet)
  layout_source   text,                          -- which diagram, which page, and how it was drawn
  active          boolean not null default true,
  updated_at      timestamptz not null default now(),
  updated_by      text
);
alter table public.cult_rooms add column if not exists notes text check (length(notes) <= 2000);   -- room notes (editors)
-- the days from a harvest to the next flip (the room cleaned and set up again), 1 to 3. A planned run with no flip day
-- of its own flips on the harvest of the run before it plus these days.
alter table public.cult_rooms add column if not exists turnover_days int not null default 2;
-- each room's veg schedule (Gianni, 2026-11-27, of the sheet's VEG - ALL LOCATIONS tab: "this info should be on the per
-- facility veg room page and a page called All Veg"): up to 40 tasks {day, kind, text, key} for the run going into the
-- room, day 1 the transplant as the sheet counts; set through cult_room_set's veg_tasks
alter table public.cult_rooms add column if not exists veg_tasks jsonb;
-- each room's light hours (Gianni, 2026-11-27, of an Alerts page for the crew's answers: "Yes, build it"): {on, off} as
-- HH:MM, typed on the Alerts page; they stand in for Growlink's light schedule where that isn't kept up
alter table public.cult_rooms add column if not exists lights jsonb;
alter table public.cult_rooms drop constraint if exists cult_rooms_turnover_days_check;
alter table public.cult_rooms add constraint cult_rooms_turnover_days_check check (turnover_days between 1 and 3);
alter table public.cult_rooms enable row level security;
drop policy if exists cult_rooms_select on public.cult_rooms;
create policy cult_rooms_select on public.cult_rooms for select to authenticated using (public.cult_can_view() and site = any((select public.cult_my_sites())::text[]));
revoke insert, update, delete on table public.cult_rooms from anon, authenticated;   -- writes go through cult_room_set()

-- Zones: one row per strain on a table (a zone can hold two or three strains). zone = the table number on the room
-- map (1 = the first table on the map). lights: the lights over that strain (halves allowed: 4.5).
create table if not exists public.cult_zones (
  room_id     text not null references public.cult_rooms(id) on delete cascade,
  zone        int not null check (zone between 1 and 20),
  slot        int not null default 1 check (slot between 1 and 9),
  strain      text check (length(strain) <= 80),
  lights      numeric check (lights >= 0 and lights <= 100),
  pack        text check (length(pack) <= 40),   -- what the strain is grown for, as the crew writes it: mylars, jar
  metrc_strain text check (length(metrc_strain) <= 80),   -- the strain Metrc records these plants under, when it isn't this one
  updated_at  timestamptz not null default now(),
  updated_by  text,
  primary key (room_id, zone, slot)
);
-- a table made before metrc_strain (Gianni 2026-11-24: Metrc's "Cream" in 25th Room 1 is zone 1's Pool Party and King Tide 23)
alter table public.cult_zones add column if not exists metrc_strain text check (length(metrc_strain) <= 80);
alter table public.cult_zones add column if not exists plan_plants int check (plan_plants between 0 and 5000);   -- the plants going in (2026-12-02: Raul's strain section, checked against Metrc)
alter table public.cult_zones add column if not exists sent date;   -- the day Copy for text sent the row to Art (2026-12-28; a run's plan keeps its own in zones)
alter table public.cult_zones enable row level security;
drop policy if exists cult_zones_select on public.cult_zones;
create policy cult_zones_select on public.cult_zones for select to authenticated using (public.cult_can_view() and room_id = any((select public.cult_my_rooms())::text[]));
revoke insert, update, delete on table public.cult_zones from anon, authenticated;   -- writes go through cult_zones_set()

-- Task check-offs: one row per task done, for one cycle of a room (cycle = that cycle's flip date).
create table if not exists public.cult_task_done (
  room_id   text not null references public.cult_rooms(id) on delete cascade,
  cycle     date not null,
  task_key  text not null check (length(task_key) between 1 and 200),
  done_at   timestamptz not null default now(),
  done_by   text,
  primary key (room_id, cycle, task_key)
);
-- step 2 (crew work): a task can be done, skipped, or left open with a note or a new date (moved_to)
alter table public.cult_task_done add column if not exists status text not null default 'done';
alter table public.cult_task_done drop constraint if exists cult_task_done_status_check;
-- In progress (Gianni, 2026-12-02: "Can we add some more options to the task like in progress?", then "Yes, add it")
alter table public.cult_task_done add constraint cult_task_done_status_check check (status in ('open', 'done', 'skipped', 'progress'));
alter table public.cult_task_done add column if not exists note text check (length(note) <= 500);
alter table public.cult_task_done add column if not exists moved_to date;
alter table public.cult_task_done enable row level security;
drop policy if exists cult_task_done_select on public.cult_task_done;
create policy cult_task_done_select on public.cult_task_done for select to authenticated using (public.cult_can_view() and room_id = any((select public.cult_my_rooms())::text[]));
revoke insert, update, delete on table public.cult_task_done from anon, authenticated;

-- Strain codes: 23rd, 15th and Olympic name strains in Metrc by number (2504). One name per license and code.
-- source: 'sheet' (the GENETICS 3.0 tab of the cultivation sheet, the crew's own code list), 'inferred' (matched
-- from a room's strains against Metrc), 'confirmed' (named or renamed by an editor in the app).
create table if not exists public.cult_strain_codes (
  license     text not null,
  code        text not null check (code ~ '^[0-9]{3,6}$'),
  name        text not null check (length(name) between 1 and 80),
  source      text not null default 'sheet' check (source in ('sheet', 'inferred', 'confirmed')),
  updated_at  timestamptz not null default now(),
  updated_by  text,
  primary key (license, code)
);
alter table public.cult_strain_codes enable row level security;
drop policy if exists cult_strain_codes_select on public.cult_strain_codes;
create policy cult_strain_codes_select on public.cult_strain_codes for select to authenticated using (public.cult_can_view() and license = any((select public.cult_my_licenses())::text[]));
revoke insert, update, delete on table public.cult_strain_codes from anon, authenticated;

-- ---------------------------------------------------------------- Metrc (written by the Mac job only)
-- state 'flowering': plants in flower now, day = their FloweringDate; 'harvested' / 'destroyed': plants that left
-- in the last 120 days, day = HarvestedDate / DestroyedDate; 'left': those same plants again, day = the FloweringDate
-- they had (so the page can tell which crop a harvested plant belonged to). Mother rooms show up as flowering too
-- (Metrc tracks mothers as flowering plants); the page shows only the rooms in cult_rooms.
create table if not exists public.cult_metrc_plants (
  license   text not null,
  location  text not null,
  strain    text not null,
  state     text not null check (state in ('flowering', 'harvested', 'destroyed', 'left')),
  day       date not null,
  plants    int not null check (plants > 0),
  primary key (license, location, strain, state, day)
);
alter table public.cult_metrc_plants drop constraint if exists cult_metrc_plants_state_check;   -- a table made before 'left'
alter table public.cult_metrc_plants add constraint cult_metrc_plants_state_check check (state in ('flowering', 'harvested', 'destroyed', 'left'));
alter table public.cult_metrc_plants enable row level security;
drop policy if exists cult_metrc_plants_select on public.cult_metrc_plants;
create policy cult_metrc_plants_select on public.cult_metrc_plants for select to authenticated using (public.cult_can_view() and license = any((select public.cult_my_licenses())::text[]));
revoke insert, update, delete on table public.cult_metrc_plants from anon, authenticated;

create table if not exists public.cult_metrc_meta (
  license       text primary key,
  synced_at     timestamptz,     -- the job's last run that read this license
  changed_at    timestamptz,     -- the last run that changed its rows
  covered_from  timestamptz,     -- Metrc's plants are read for every LastModified from here ...
  covered_to    timestamptz,     -- ... to here
  plants        int,             -- flowering plants now
  note          text             -- what went wrong on the last run, if anything
);
alter table public.cult_metrc_meta enable row level security;
drop policy if exists cult_metrc_meta_select on public.cult_metrc_meta;
create policy cult_metrc_meta_select on public.cult_metrc_meta for select to authenticated using (public.cult_can_view() and license = any((select public.cult_my_licenses())::text[]));
revoke insert, update, delete on table public.cult_metrc_meta from anon, authenticated;

create table if not exists public.cult_job_secret (
  id          int primary key default 1 check (id = 1),
  token_hash  text not null
);
alter table public.cult_job_secret enable row level security;   -- no policies: nobody reads it
revoke all on table public.cult_job_secret from public, anon, authenticated;

-- p_rows: [{license, location, strain, state, day, plants}] for the licenses in p_meta (the whole set for each).
-- p_meta: [{license, covered_from, covered_to, note}] one per license read this run (a license not listed is left
-- alone, so a run that could not read one license never wipes it).
create or replace function public.cult_metrc_save(p_token text, p_rows jsonb, p_meta jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n_del int := 0; n_ins int := 0; lic text;
begin
  if not exists (select 1 from public.cult_job_secret
                 where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')) then
    raise exception 'bad token';
  end if;
  if jsonb_typeof(p_meta) is distinct from 'array' or jsonb_array_length(p_meta) < 1 then
    raise exception 'p_meta must list the licenses read';
  end if;
  if exists (select 1 from jsonb_array_elements(p_meta) m where coalesce(m->>'license', '') !~ '^[A-Z0-9]{2,6}-[0-9A-Z-]{5,24}$') then
    raise exception 'every p_meta entry needs a license';
  end if;
  if (select count(*) from jsonb_array_elements(p_meta)) <> (select count(distinct m->>'license') from jsonb_array_elements(p_meta) m) then
    raise exception 'p_meta lists a license twice';
  end if;
  if exists (select 1 from jsonb_array_elements(p_meta) m
             where (m->>'covered_from')::timestamptz > (m->>'covered_to')::timestamptz) then
    raise exception 'covered_from is after covered_to';
  end if;
  if p_rows is not null then
    if jsonb_typeof(p_rows) <> 'array' then raise exception 'p_rows must be a list'; end if;
    if exists (select 1 from jsonb_array_elements(p_rows) x
               where not exists (select 1 from jsonb_array_elements(p_meta) m where m->>'license' = x->>'license')
                  or coalesce(btrim(x->>'location'), '') = '' or length(x->>'location') > 80
                  or coalesce(btrim(x->>'strain'), '') = '' or length(x->>'strain') > 80
                  or coalesce(x->>'state', '') not in ('flowering', 'harvested', 'destroyed', 'left')
                  or coalesce(x->>'day', '') !~ '^\d{4}-\d{2}-\d{2}$'
                  or coalesce(x->>'plants', '') !~ '^[1-9][0-9]{0,5}$') then
      raise exception 'every row needs a license read this run, a location, a strain, a state, a day and plants';
    end if;
  end if;
  for lic in select m->>'license' from jsonb_array_elements(p_meta) m loop
    delete from public.cult_metrc_plants p where p.license = lic;
    get diagnostics n_del = row_count;
    insert into public.cult_metrc_plants (license, location, strain, state, day, plants)
    select x->>'license', btrim(x->>'location'), btrim(x->>'strain'), x->>'state', (x->>'day')::date, sum((x->>'plants')::int)
      from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x
     where x->>'license' = lic
     group by 1, 2, 3, 4, 5;
    get diagnostics n_ins = row_count;
    insert into public.cult_metrc_meta as c (license, synced_at, changed_at, covered_from, covered_to, plants, note)
    select lic, now(), now(), (m->>'covered_from')::timestamptz, (m->>'covered_to')::timestamptz,
           (select coalesce(sum(p.plants), 0) from public.cult_metrc_plants p where p.license = lic and p.state = 'flowering'),
           nullif(left(coalesce(m->>'note', ''), 500), '')
      from jsonb_array_elements(p_meta) m where m->>'license' = lic
    on conflict (license) do update set synced_at = now(), changed_at = now(),
      covered_from = coalesce(excluded.covered_from, c.covered_from), covered_to = coalesce(excluded.covered_to, c.covered_to),
      plants = excluded.plants, note = excluded.note;
  end loop;
  return jsonb_build_object('ok', true, 'v', 1, 'rows', (select count(*) from public.cult_metrc_plants));
end $$;
revoke all on function public.cult_metrc_save(text, jsonb, jsonb) from public;
grant execute on function public.cult_metrc_save(text, jsonb, jsonb) to anon, authenticated;

-- a run with nothing new: just say when the job last looked
create or replace function public.cult_metrc_touch(p_token text, p_meta jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.cult_job_secret
                 where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')) then
    raise exception 'bad token';
  end if;
  if jsonb_typeof(p_meta) is distinct from 'array' then raise exception 'p_meta must be a list'; end if;
  update public.cult_metrc_meta c set synced_at = now(),
         covered_from = coalesce((m->>'covered_from')::timestamptz, c.covered_from),
         covered_to = coalesce((m->>'covered_to')::timestamptz, c.covered_to),
         note = nullif(left(coalesce(m->>'note', ''), 500), '')
    from jsonb_array_elements(p_meta) m where c.license = m->>'license';
  return jsonb_build_object('ok', true, 'v', 1);
end $$;
revoke all on function public.cult_metrc_touch(text, jsonb) from public;
grant execute on function public.cult_metrc_touch(text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------- edits from the page (editors only)
-- The sign-in (Gianni, 2026-12-01: "It's probably time to set up a sign in system (same as BA app with a username[wizardtrees.com
-- email] and password)"): the BA app's logins (public.profiles, auth.users). An admin is a Wizard Trees admin of every
-- region in the BA app (profiles.role 'admin', no region): they add people on the People page (the cult-account edge
-- function). Someone given a temporary password chooses their own at first sign-in (profiles.must_change_password).
-- Admins of this app besides the BA app's admins of every region (Gianni, 2026-12-02: invites to Antonio, Scott, Victoria
-- and Raul "All with full admin access"): set on the People page (Admin when adding someone, Make admin / Remove admin), by
-- email so it can be set before they first sign in. Never listed in this repo.
create table if not exists public.cult_admins (
  email    text primary key check (email ~ '^[a-z0-9._%+-]+@wizardtrees\.com$'),
  added_by text,
  added_at timestamptz not null default now()
);
alter table public.cult_admins enable row level security;
revoke all on table public.cult_admins from anon, authenticated;
-- a login is an admin here when it is one of the BA app's admins of every region or listed in cult_admins
create or replace function public.cult_ba_admin_of(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = p_user and p.role = 'admin' and coalesce(p.active, true) and p.region is null);
$$;
revoke all on function public.cult_ba_admin_of(uuid) from public, anon, authenticated;
create or replace function public.cult_admin_of(p_user uuid) returns boolean
language sql stable security definer set search_path = public, auth as $$
  select public.cult_ba_admin_of(p_user)
    or exists (select 1 from public.cult_admins a join auth.users u on lower(u.email) = a.email where u.id = p_user);
$$;
revoke all on function public.cult_admin_of(uuid) from public, anon, authenticated;
create or replace function public.cult_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select public.cult_can_view() and public.cult_admin_of(auth.uid()) and public.cult_preview_site() is null;
$$;
revoke all on function public.cult_is_admin() from public, anon;
grant execute on function public.cult_is_admin() to authenticated;

-- Check separately from cult_can_view: ordinary viewers may still upload room photos.
create or replace function public.cult_eval_viewer() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.cult_access a join auth.users u on lower(u.email) = a.email
    where u.id = auth.uid() and a.eval_viewer and not public.cult_admin_of(u.id));
$$;
revoke all on function public.cult_eval_viewer() from public, anon;
grant execute on function public.cult_eval_viewer() to authenticated;

-- who has opened the app (2026-12-02): the People page lists them beside the people added there, so an admin can sign
-- anyone out. Kept at most every 10 minutes a person; a failure here never stops the page.
create table if not exists public.cult_seen (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  email    text not null,
  first_at timestamptz not null default now(),
  last_at  timestamptz not null default now()
);
alter table public.cult_seen enable row level security;
revoke all on table public.cult_seen from anon, authenticated;
create or replace function public.cult_seen_touch() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not ((public.is_staff() or public.cult_guest()) and public.cult_session_live()) then return; end if;
  begin
    insert into public.cult_seen as s (user_id, email) select u.id, lower(u.email) from auth.users u where u.id = auth.uid()
    on conflict (user_id) do update set last_at = now(), email = excluded.email where s.last_at < now() - interval '10 minutes';
  exception when others then null;
  end;
end $$;
revoke all on function public.cult_seen_touch() from public, anon;
grant execute on function public.cult_seen_touch() to authenticated;

-- veg alerts only (Gianni, 2026-12-02, of Nick and Liz: "They should see everything accept the people page and they should
-- only see veg related alerts"): set on People (cult_access.veg_alerts); the page then lists only veg work among the alerts.
-- Never an admin: an admin sees every alert.
create or replace function public.cult_veg_alerts() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select auth.uid() is not null and not public.cult_admin_of(auth.uid()) and coalesce((
    select x.veg_alerts from public.cult_access x join auth.users u on lower(u.email) = x.email where u.id = auth.uid()), false);
$$;
revoke all on function public.cult_veg_alerts() from public, anon;
grant execute on function public.cult_veg_alerts() to authenticated;

-- what the caller may see and do, in one line; the page reloads when it changes (an admin changed their access). 'veg' only
-- when they see veg alerts only, so the line of everyone else stayed as it was.
create or replace function public.cult_acc_sig() returns text
language sql stable security definer set search_path = public as $$
  select concat_ws('|', public.cult_is_admin(), array_to_string(public.cult_my_sites(), ','), public.cult_can_work(), public.cult_can_edit(),
    public.cult_can_lists(), public.cult_can_yields(), case when public.cult_veg_alerts() then 'veg' end,
    case when public.cult_eval_viewer() then 'eval_viewer' end, 'view:' || public.cult_preview_site());
$$;
revoke all on function public.cult_acc_sig() from public, anon;
grant execute on function public.cult_acc_sig() to authenticated;

-- what the page asks every minute: is this sign-in still open, may it still use the app, and its access (acc)
create or replace function public.cult_session_state()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.cult_seen_touch();
  return jsonb_build_object('live', public.cult_session_live(), 'view', public.cult_can_view(), 'acc', public.cult_acc_sig(),
    'removed', exists (select 1 from public.cult_removed r where r.user_id = auth.uid()));
end $$;
revoke all on function public.cult_session_state() from public, anon;
grant execute on function public.cult_session_state() to authenticated;

-- What the page can say about the caller: {view, work (crew), edit, email, admin (adds people), name, must_change (still on
-- the temporary password an admin gave them), live (this sign-in is still open), removed (an admin removed their access), ba_admin (one of the BA app's admins of every region), lists, yields, listed
-- (an admin, or given access on People), sites (their facilities), veg_alerts (they see only veg alerts), guest (someone
-- outside Wizard Trees who only looks)}
create or replace function public.cult_whoami()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.cult_seen_touch();
  return jsonb_build_object('view', public.cult_can_view(), 'work', public.cult_can_work() or (public.cult_can_view() and public.cult_preview_site() is not null),
    'edit', public.cult_can_edit(), 'email', public.cult_jwt_email(), 'eval_viewer', public.cult_eval_viewer(), 'guest', public.cult_guest(),
    'admin', public.cult_is_admin(), 'ba_admin', public.cult_can_view() and public.cult_ba_admin_of(auth.uid()) and public.cult_preview_site() is null,
    'preview', public.cult_preview_site(),
    'preview_ok', exists (select 1 from public.cult_preview_ok o join auth.users u on lower(u.email) = o.email where u.id = auth.uid()),
    'lists', public.cult_can_lists(), 'yields', public.cult_can_yields(), 'listed', public.cult_may('view'), 'veg_alerts', public.cult_veg_alerts(),
    'sites', to_jsonb(case when public.cult_can_view() then public.cult_my_sites() else '{}'::text[] end), 'acc', public.cult_acc_sig(),
    'name', (select p.full_name from public.profiles p where p.id = auth.uid()),
    'must_change', coalesce((select p.must_change_password from public.profiles p where p.id = auth.uid()), false),
    'live', public.cult_session_live(),
    'removed', exists (select 1 from public.cult_removed r where r.user_id = auth.uid()));
end $$;
revoke all on function public.cult_whoami() from public, anon;
grant execute on function public.cult_whoami() to authenticated;
-- Grower view on (a facility) or off (null): only the logins in cult_preview_ok; 8 hours at most
create or replace function public.cult_preview_set(p_site text) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null or not exists (select 1 from public.cult_preview_ok o join auth.users u on lower(u.email) = o.email where u.id = auth.uid()) then
    raise exception 'not allowed';
  end if;
  if p_site is null then
    delete from public.cult_preview where user_id = auth.uid();
    return jsonb_build_object('site', null);
  end if;
  if not exists (select 1 from public.cult_rooms r where r.site = p_site) then raise exception 'no such facility'; end if;
  insert into public.cult_preview (user_id, site, set_at, until) values (auth.uid(), p_site, now(), now() + interval '8 hours')
  on conflict (user_id) do update set site = excluded.site, set_at = excluded.set_at, until = excluded.until;
  return jsonb_build_object('site', p_site);
end $$;
revoke all on function public.cult_preview_set(text) from public, anon;
grant execute on function public.cult_preview_set(text) to authenticated;

-- the caller chose their own password (the page has just set it): no longer on a temporary one
create or replace function public.cult_password_changed() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  update public.profiles set must_change_password = false where id = auth.uid();
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_password_changed() from public, anon;
grant execute on function public.cult_password_changed() to authenticated;

-- who is copied on every invite email (Gianni, 2026-12-02: "when an invite to a user is sent I should be cc'd"): read by
-- the cult-account edge function (service role); set from Gianni's Mac, never listed in this repo
create table if not exists public.cult_invite_cc (
  email    text primary key check (email ~ '^[a-z0-9._%+-]+@wizardtrees\.com$'),
  added_at timestamptz not null default now()
);
alter table public.cult_invite_cc enable row level security;
revoke all on table public.cult_invite_cc from anon, authenticated;

-- the people added on the People page: written only by the cult-account edge function (service role), listed for admins
-- with whether they have signed in and whether they are still on a temporary password
create table if not exists public.cult_people (
  email      text primary key check (email ~ '^[a-z0-9._%+-]+@wizardtrees\.com$'),
  name       text check (length(name) <= 120),
  added_by   text,
  added_at   timestamptz not null default now(),
  invited_at timestamptz
);
-- a guest's address (cult_access.guest) is another company's
alter table public.cult_people drop constraint if exists cult_people_email_check;
alter table public.cult_people add constraint cult_people_email_check check (email ~ '^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$');
alter table public.cult_people enable row level security;
revoke all on table public.cult_people from anon, authenticated;
-- what admins did on the People page (sign-outs, removals, restores); the newest is shown under each person
create table if not exists public.cult_people_log (
  id       bigserial primary key,
  at       timestamptz not null default now(),
  by_email text,
  by_name  text,
  user_id  uuid,
  email    text,
  action   text not null check (action in ('signout', 'signout_all', 'remove', 'restore', 'admin_on', 'admin_off', 'delete', 'undelete', 'access')),
  detail   text
);
alter table public.cult_people_log enable row level security;
revoke all on table public.cult_people_log from anon, authenticated;
create index if not exists cult_people_log_user on public.cult_people_log (user_id, at desc);
create or replace function public.cult_people_note(p_user uuid, p_email text, p_action text, p_detail text) returns void
language sql security definer set search_path = public as $$
  insert into public.cult_people_log (by_email, by_name, user_id, email, action, detail)
  values (public.cult_jwt_email(), (select p.full_name from public.profiles p where p.id = auth.uid()), p_user, p_email, p_action, p_detail);
$$;
revoke all on function public.cult_people_note(uuid, text, text, text) from public, anon, authenticated;

-- logins deleted on the People page (any admin, through the cult-account edge function): the login is
-- banned, given a password nobody knows and signed out everywhere, so it can't sign in to any Wizard Trees app; its history
-- stays, and Restore login lifts the ban and emails a new temporary password
create table if not exists public.cult_deleted (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text not null,
  deleted_at timestamptz not null default now(),
  deleted_by text
);
alter table public.cult_deleted enable row level security;
revoke all on table public.cult_deleted from anon, authenticated;

-- does this login have a password? (2026-12-03) A password an admin sets (cult-account, the BA app) adds no email identity, so
-- the identities can't tell; cult-account asks this before Add, so a working password is never replaced. The edge function only
-- (service_role): it says nothing else about the login.
create or replace function public.cult_login_has_password(p_user uuid) returns boolean
language sql stable security definer set search_path = public, auth as $$
  select coalesce((select u.encrypted_password is not null and u.encrypted_password <> '' from auth.users u where u.id = p_user), false);
$$;
revoke all on function public.cult_login_has_password(uuid) from public, anon, authenticated;
grant execute on function public.cult_login_has_password(uuid) to service_role;

-- the People list (admins only): the people added here or given access, everyone who has opened the app and everyone
-- removed, with their access,
-- open sign-ins (counted to 1,000), whether they are an admin or the caller, and the newest sign-out, removal or restore
create or replace function public.cult_people_list() returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.cult_is_admin() then raise exception 'not allowed'; end if;
  return coalesce((
    with e as (
      select c.email from public.cult_people c
      union select a.email from public.cult_access a
      union select lower(u.email) from auth.users u
       where u.id in (select s.user_id from public.cult_seen s union select r.user_id from public.cult_removed r)
    ), x as (
      select e.email, nullif(c.name, '') as name, c.added_at, c.invited_at, c.email is not null as added
        from e left join public.cult_people c on c.email = e.email)
    select jsonb_agg(jsonb_build_object('email', x.email, 'name', coalesce(x.name, p.full_name, x.email), 'added', x.added, 'added_at', x.added_at,
             'invited_at', x.invited_at, 'signed_in_at', u.last_sign_in_at, 'temp', coalesce(p.must_change_password, false), 'login', u.id is not null,
             'id', u.id, 'self', u.id = auth.uid(), 'admin_ba', coalesce(public.cult_ba_admin_of(u.id), false),
             'admin_cult', exists (select 1 from public.cult_admins a where a.email = x.email),
             'admin', coalesce(public.cult_ba_admin_of(u.id), false) or exists (select 1 from public.cult_admins a where a.email = x.email),
             'banned', coalesce(u.banned_until > now(), false), 'deleted_at', dl.deleted_at, 'deleted_by', dl.deleted_by,
             'access', (select jsonb_build_object('sites', a.sites, 'work', a.can_work or a.can_setup, 'setup', a.can_setup, 'lists', a.can_lists, 'yields', a.can_yields, 'veg_alerts', a.veg_alerts, 'eval_viewer', a.eval_viewer, 'guest', a.guest)
                          from public.cult_access a where a.email = x.email),
             'seen_at', s.last_at, 'removed_at', r.removed_at, 'removed_by', r.removed_by,
             'signins', (select count(*) from (select 1 from auth.sessions z where z.user_id = u.id and (z.not_after is null or z.not_after > now()) limit 1000) q),
             'last', (select jsonb_build_object('action', l.action, 'at', l.at, 'by', coalesce(l.by_name, l.by_email), 'detail', l.detail)
                        from public.cult_people_log l where l.user_id = u.id order by l.at desc limit 1))
           order by lower(coalesce(x.name, p.full_name, x.email)))
      from x left join auth.users u on lower(u.email) = x.email left join public.profiles p on p.id = u.id
        left join public.cult_seen s on s.user_id = u.id left join public.cult_removed r on r.user_id = u.id
        left join public.cult_deleted dl on dl.user_id = u.id), '[]'::jsonb);
end $$;
revoke all on function public.cult_people_list() from public, anon;
grant execute on function public.cult_people_list() to authenticated;

-- one person's open sign-ins, the 25 used most lately (device from the browser's user agent, which the page names), and
-- which one is the caller's own
create or replace function public.cult_people_sessions(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public, auth as $$
declare cur uuid := public.cult_session_id();
begin
  if not public.cult_is_admin() then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'total', (select count(*) from (select 1 from auth.sessions z where z.user_id = p_user and (z.not_after is null or z.not_after > now()) limit 5000) q),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', z.id, 'created_at', z.created_at, 'last_at', z.last_at, 'ua', z.ua, 'current', z.id = cur) order by z.last_at desc)
      from (select s.id, s.created_at, greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'UTC') as last_at, left(s.user_agent, 300) as ua
              from auth.sessions s where s.user_id = p_user and (s.not_after is null or s.not_after > now())
              order by 3 desc limit 25) z), '[]'::jsonb));
end $$;
revoke all on function public.cult_people_sessions(uuid) from public, anon;
grant execute on function public.cult_people_sessions(uuid) to authenticated;

-- sign someone out: one sign-in (p_session), or every one (a login with more than 2,000 open is a server job's, refused);
-- never the caller's own sign-in on this device (Sign out at the top does that). They can sign in again with their password.
create or replace function public.cult_people_signout(p_user uuid, p_session uuid default null) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare cur uuid := public.cult_session_id(); em text; n int := 0; tot int;
begin
  if not public.cult_is_admin() then raise exception 'Only an admin can sign people out'; end if;
  select lower(u.email) into em from auth.users u where u.id = p_user;
  if em is null then raise exception 'There is no such login'; end if;
  if p_session is not null then
    if p_session = cur then raise exception 'That is this device: use Sign out at the top of the page'; end if;
    delete from auth.sessions s where s.id = p_session and s.user_id = p_user;
    get diagnostics n = row_count;
  else
    select count(*) into tot from (select 1 from auth.sessions s where s.user_id = p_user limit 2001) q;
    if tot > 2000 then raise exception 'This login has more than 2,000 sign-ins open (server jobs use it), so it can''t be signed out from here'; end if;
    delete from auth.sessions s where s.user_id = p_user and s.id is distinct from cur;
    get diagnostics n = row_count;
  end if;
  perform public.cult_people_note(p_user, em, case when p_session is null then 'signout_all' else 'signout' end,
    n || case when n = 1 then ' sign-in' else ' sign-ins' end);
  return jsonb_build_object('ok', true, 'signed_out', n);
end $$;
revoke all on function public.cult_people_signout(uuid, uuid) from public, anon;
grant execute on function public.cult_people_signout(uuid, uuid) to authenticated;

-- Remove access: this app only, until restored; never the caller, never an admin
create or replace function public.cult_people_remove(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare em text; adm boolean; n int;
begin
  if not public.cult_is_admin() then raise exception 'Only an admin can remove access'; end if;
  if p_user = auth.uid() then raise exception 'You can''t remove your own access'; end if;
  select lower(u.email), public.cult_admin_of(u.id) into em, adm from auth.users u where u.id = p_user;
  if em is null then raise exception 'There is no such login'; end if;
  if adm then raise exception 'An admin can''t be removed: take away their admin first (the BA app''s admins are set there)'; end if;
  insert into public.cult_removed (user_id, email, removed_by)
  values (p_user, em, coalesce((select p.full_name from public.profiles p where p.id = auth.uid()), public.cult_jwt_email()))
  on conflict (user_id) do nothing;
  get diagnostics n = row_count;
  if n > 0 then perform public.cult_people_note(p_user, em, 'remove', null); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_people_remove(uuid) from public, anon;
grant execute on function public.cult_people_remove(uuid) to authenticated;

create or replace function public.cult_people_restore(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare em text; n int;
begin
  if not public.cult_is_admin() then raise exception 'Only an admin can restore access'; end if;
  delete from public.cult_removed r where r.user_id = p_user returning r.email into em;
  get diagnostics n = row_count;
  if n > 0 then perform public.cult_people_note(p_user, em, 'restore', null); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_people_restore(uuid) from public, anon;
grant execute on function public.cult_people_restore(uuid) to authenticated;

-- Make admin / Remove admin (any admin): this app's admins only (the BA app's are set there); never your own admin away,
-- never someone whose access was removed
create or replace function public.cult_people_admin(p_email text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare em text := lower(trim(coalesce(p_email, ''))); uid uuid; n int;
begin
  if not public.cult_is_admin() then raise exception 'Only an admin can change who is an admin'; end if;
  if em !~ '^[a-z0-9._%+-]+@wizardtrees\.com$' then raise exception 'Use a Wizard Trees email'; end if;
  select u.id into uid from auth.users u where lower(u.email) = em;
  if p_on then
    if uid is not null and exists (select 1 from public.cult_removed r where r.user_id = uid) then raise exception 'Their access was removed: restore it first'; end if;
    insert into public.cult_admins (email, added_by)
    values (em, coalesce((select p.full_name from public.profiles p where p.id = auth.uid()), public.cult_jwt_email()))
    on conflict (email) do nothing;
    get diagnostics n = row_count;
  else
    if uid = auth.uid() then raise exception 'You can''t take away your own admin'; end if;
    delete from public.cult_admins a where a.email = em;
    get diagnostics n = row_count;
  end if;
  if n > 0 then perform public.cult_people_note(uid, em, case when p_on then 'admin_on' else 'admin_off' end, null); end if;
  return jsonb_build_object('ok', true, 'changed', n > 0);
end $$;
revoke all on function public.cult_people_admin(text, boolean) from public, anon;
grant execute on function public.cult_people_admin(text, boolean) to authenticated;

-- Change access (any admin; 2026-12-02): Admin, or the facilities (one or more) and what they may do there, and whether they
-- see only veg alerts (p_veg_alerts; left out, it stays as it was). A guest (cult_access.guest) only ever looks: their
-- facilities and Trim Yields, nothing they could change. Never your own admin away; the BA app's admins are set there; someone whose access was
-- removed is restored first.
drop function if exists public.cult_people_access(text, boolean, text[], boolean, boolean, boolean, boolean);
create or replace function public.cult_people_access(p_email text, p_admin boolean, p_sites text[] default null, p_work boolean default true,
  p_setup boolean default false, p_lists boolean default false, p_yields boolean default false, p_veg_alerts boolean default null) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare em text := lower(trim(coalesce(p_email, ''))); uid uuid; me text; ss text[];
begin
  if not public.cult_is_admin() then raise exception 'Only an admin can change what people can do'; end if;
  if exists (select 1 from public.cult_access a where a.email = em and a.guest) then
    if coalesce(p_admin, false) or coalesce(p_work, true) or coalesce(p_setup, false) or coalesce(p_lists, false) then raise exception 'They are view only: someone outside Wizard Trees can look, not change'; end if;
  elsif em !~ '^[a-z0-9._%+-]+@wizardtrees\.com$' then raise exception 'Use a Wizard Trees email'; end if;
  select u.id into uid from auth.users u where lower(u.email) = em;
  if uid is not null and public.cult_ba_admin_of(uid) then raise exception 'They are an admin in the BA app, so they are an admin here'; end if;
  if uid is not null and exists (select 1 from public.cult_removed r where r.user_id = uid) then raise exception 'Their access was removed: restore it first'; end if;
  me := coalesce((select p.full_name from public.profiles p where p.id = auth.uid()), public.cult_jwt_email());
  if p_admin then
    insert into public.cult_admins (email, added_by) values (em, me) on conflict (email) do nothing;
    perform public.cult_people_note(uid, em, 'access', 'Admin');
    return jsonb_build_object('ok', true);
  end if;
  if uid = auth.uid() then raise exception 'You can''t take away your own admin'; end if;
  select array_agg(distinct x order by x) into ss from unnest(coalesce(p_sites, '{}'::text[])) x where x in (select r.site from public.cult_rooms r);
  if ss is null then raise exception 'Pick at least one facility'; end if;
  update public.cult_access a set sites = ss, can_yields = coalesce(p_yields, false), veg_alerts = coalesce(p_veg_alerts, a.veg_alerts), updated_by = me, updated_at = now()
   where a.email = em and a.guest;
  if found then
    perform public.cult_people_note(uid, em, 'access', array_to_string(ss, ' ') || ' view only' || case when p_yields then ' yields' else '' end);
    return jsonb_build_object('ok', true);
  end if;
  delete from public.cult_admins a where a.email = em;
  insert into public.cult_access as ca (email, sites, can_work, can_setup, can_lists, can_yields, veg_alerts, updated_by, updated_at)
  values (em, ss, coalesce(p_work, true) or coalesce(p_setup, false), coalesce(p_setup, false), coalesce(p_lists, false), coalesce(p_yields, false),
    coalesce(p_veg_alerts, false), me, now())
  on conflict (email) do update set sites = excluded.sites, can_work = excluded.can_work, can_setup = excluded.can_setup, can_lists = excluded.can_lists,
    eval_viewer = ca.eval_viewer and not (excluded.can_work or excluded.can_setup or excluded.can_lists),
    can_yields = excluded.can_yields, veg_alerts = coalesce(p_veg_alerts, ca.veg_alerts), updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  perform public.cult_people_note(uid, em, 'access', array_to_string(ss, ' ')
    || case when coalesce(p_work, true) or coalesce(p_setup, false) then ' work' else '' end || case when p_setup then ' setup' else '' end
    || case when p_lists then ' lists' else '' end || case when p_yields then ' yields' else '' end || case when p_veg_alerts then ' veg alerts' else '' end);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_people_access(text, boolean, text[], boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.cult_people_access(text, boolean, text[], boolean, boolean, boolean, boolean, boolean) to authenticated;

-- a room's usual days where they differ from everyone's (Gianni, 2026-12-23: "so they can handle all the scheduling ... themselves"):
-- veg (transplant to the harvest that empties the room), dry (harvest to trim) and trim (its days); empty: the page's own
alter table public.cult_rooms add column if not exists usual jsonb not null default '{}'::jsonb;
-- one room's flip date (null = back to Metrc's), harvest day, map, notes, or turnover days (from a harvest to the next
-- flip, 1 to 3). Only the keys present in p_set change.
create or replace function public.cult_room_set(p_room text, p_set jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.cult_rooms; o public.cult_rooms; b jsonb; a jsonb;
begin
  if not public.cult_can_edit() then raise exception 'not allowed'; end if;
  if jsonb_typeof(p_set) is distinct from 'object' then raise exception 'p_set must be an object'; end if;
  if exists (select 1 from jsonb_object_keys(p_set) k where k not in ('flip_date', 'harvest_day', 'layout', 'notes', 'turnover_days', 'env', 'tasks', 'veg_tasks', 'lights', 'usual')) then
    raise exception 'only flip_date, harvest_day, layout, notes, turnover_days, env, tasks, veg_tasks, lights and usual can be changed here';
  end if;
  -- the room's usual days, all of them each time: {veg, dry, trim}, one left out goes back to everyone's
  if p_set ? 'usual' and (jsonb_typeof(p_set->'usual') <> 'object' or exists (select 1 from jsonb_each(p_set->'usual') e
     where e.key not in ('veg', 'dry', 'trim') or jsonb_typeof(e.value) <> 'number' or e.value::text !~ '^[0-9]{1,2}$'
        or e.value::text::int not between case e.key when 'trim' then 1 else 3 end and case e.key when 'veg' then 60 when 'dry' then 30 else 14 end)) then
    raise exception 'usual days: veg 3 to 60, dry 3 to 30, trim 1 to 14';
  end if;
  -- the room's light hours: {on, off} as HH:MM, two different times, or null for none
  if p_set ? 'lights' and jsonb_typeof(p_set->'lights') <> 'null' and (jsonb_typeof(p_set->'lights') <> 'object'
     or coalesce(p_set->'lights'->>'on', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(p_set->'lights'->>'off', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     or p_set->'lights'->>'on' = p_set->'lights'->>'off') then
    raise exception 'lights must be two different times, on and off, as HH:MM';
  end if;
  -- the veg schedule: up to 40 tasks, each {day, kind, text, key}, day 1 (the transplant) to 60
  if p_set ? 'veg_tasks' then
    if jsonb_typeof(p_set->'veg_tasks') <> 'array' or jsonb_array_length(p_set->'veg_tasks') > 40 then raise exception 'veg_tasks must be a list of up to 40'; end if;
    if exists (select 1 from jsonb_array_elements(p_set->'veg_tasks') t
               where jsonb_typeof(t) <> 'object' or coalesce(t->>'day', '') !~ '^[1-9][0-9]?$' or (t->>'day')::int > 60
                  or length(btrim(coalesce(t->>'text', ''))) not between 1 and 200 or length(coalesce(t->>'kind', '')) > 20
                  or (t ? 'key' and (jsonb_typeof(t->'key') <> 'string' or length(t->>'key') not between 1 and 200))) then
      raise exception 'each veg task needs a day (1 to 60) and words (up to 200 characters)';
    end if;
    if (select count(distinct t->>'key') from jsonb_array_elements(p_set->'veg_tasks') t where t ? 'key')
       <> (select count(*) from jsonb_array_elements(p_set->'veg_tasks') t where t ? 'key') then
      raise exception 'two veg tasks share a key';
    end if;
  end if;
  -- the task calendar (Gianni, 2026-11-25: "Task calendar", to make it editable): up to 80 tasks, each {day, kind, text,
  -- key}; key is what the task's ticks are stored under, kept through edits so a moved or reworded task keeps its ticks
  if p_set ? 'tasks' then
    if jsonb_typeof(p_set->'tasks') <> 'array' or jsonb_array_length(p_set->'tasks') > 80 then raise exception 'tasks must be a list of up to 80'; end if;
    if exists (select 1 from jsonb_array_elements(p_set->'tasks') t
               where jsonb_typeof(t) <> 'object' or coalesce(t->>'day', '') !~ '^[1-9][0-9]{0,2}$' or (t->>'day')::int > 150
                  or length(btrim(coalesce(t->>'text', ''))) not between 1 and 200 or length(coalesce(t->>'kind', '')) > 20
                  or (t ? 'key' and (jsonb_typeof(t->'key') <> 'string' or length(t->>'key') not between 1 and 200))) then
      raise exception 'each task needs a day (1 to 150) and words (up to 200 characters)';
    end if;
    if (select count(distinct t->>'key') from jsonb_array_elements(p_set->'tasks') t where t ? 'key')
       <> (select count(*) from jsonb_array_elements(p_set->'tasks') t where t ? 'key') then
      raise exception 'two tasks share a key';
    end if;
  end if;
  -- the weekly environment targets (Gianni, 2026-11-25: "This should also be editable"): a list of up to 20 weeks, each
  -- {week, temp, hum, vpd, co2, light} as the sheet writes them ("80f - 78f", "62% - 60%", 1.2, 1500 or "n/CO2", a note)
  if p_set ? 'env' then
    if jsonb_typeof(p_set->'env') <> 'array' or jsonb_array_length(p_set->'env') > 20 then raise exception 'env must be a list of up to 20 weeks'; end if;
    if exists (select 1 from jsonb_array_elements(p_set->'env') e
               where jsonb_typeof(e) <> 'object' or coalesce(e->>'week', '') !~ '^([1-9]|1[0-9]|20)$'
                  or (e ? 'temp' and jsonb_typeof(e->'temp') not in ('string', 'null')) or length(coalesce(e->>'temp', '')) > 40
                  or (e ? 'hum' and jsonb_typeof(e->'hum') not in ('string', 'null')) or length(coalesce(e->>'hum', '')) > 40
                  or (e ? 'vpd' and jsonb_typeof(e->'vpd') not in ('number', 'null'))
                  or (e ? 'co2' and jsonb_typeof(e->'co2') not in ('number', 'string', 'null')) or length(coalesce(e->>'co2', '')) > 12
                  or (e ? 'light' and jsonb_typeof(e->'light') not in ('string', 'null')) or length(coalesce(e->>'light', '')) > 200) then
      raise exception 'each week needs a week number and short targets';
    end if;
    if (select count(distinct e->>'week') from jsonb_array_elements(p_set->'env') e) <> jsonb_array_length(p_set->'env') then
      raise exception 'a week is listed twice';
    end if;
  end if;
  if p_set ? 'notes' and (jsonb_typeof(p_set->'notes') not in ('string', 'null') or length(coalesce(p_set->>'notes', '')) > 2000) then
    raise exception 'notes must be text of up to 2000 characters';
  end if;
  if p_set ? 'flip_date' and jsonb_typeof(p_set->'flip_date') <> 'null'
     and coalesce(p_set->>'flip_date', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'flip_date must be a date'; end if;
  if p_set ? 'harvest_day' and coalesce(p_set->>'harvest_day', '') !~ '^\d{2,3}$' then raise exception 'harvest_day must be a number'; end if;
  if p_set ? 'harvest_day' and (p_set->>'harvest_day')::int not between 30 and 120 then raise exception 'the harvest day is 30 to 120'; end if;
  if p_set ? 'turnover_days' and coalesce(p_set->>'turnover_days', '') !~ '^[1-3]$' then raise exception 'turnover days are 1, 2 or 3'; end if;
  if p_set ? 'layout' and jsonb_typeof(p_set->'layout') not in ('object', 'null') then raise exception 'layout must be an object'; end if;
  if p_set ? 'layout' and octet_length((p_set->'layout')::text) > 200000 then raise exception 'layout is too big'; end if;
  if jsonb_typeof(p_set->'layout') = 'object' and jsonb_typeof(p_set->'layout'->'tables') is distinct from 'array' then
    raise exception 'layout needs a list of tables';
  end if;
  -- Arrange zones: each table's zone is a number (0 = none), and a zone sits on one table
  if jsonb_typeof(p_set->'layout') = 'object' then
    if exists (select 1 from jsonb_array_elements(p_set->'layout'->'tables') t
               where jsonb_typeof(t) = 'object' and t ? 'zone' and coalesce(t->>'zone', '') !~ '^[0-9]{1,2}$') then
      raise exception 'a table''s zone must be a number (0 for none)';
    end if;
    if exists (select 1 from jsonb_array_elements(p_set->'layout'->'tables') t
               where jsonb_typeof(t) = 'object' and t ? 'zone' and (t->>'zone')::int > 0
               group by (t->>'zone')::int having count(*) > 1) then
      raise exception 'a zone is on two tables';
    end if;
  end if;
  select * into o from public.cult_rooms where id = p_room for update;
  update public.cult_rooms set
    usual = case when p_set ? 'usual' then p_set->'usual' else usual end,
    flip_date = case when p_set ? 'flip_date' then (p_set->>'flip_date')::date else flip_date end,
    harvest_day = case when p_set ? 'harvest_day' then (p_set->>'harvest_day')::int else harvest_day end,
    layout = case when p_set ? 'layout' then p_set->'layout' else layout end,
    notes = case when p_set ? 'notes' then nullif(btrim(coalesce(p_set->>'notes', '')), '') else notes end,
    turnover_days = case when p_set ? 'turnover_days' then (p_set->>'turnover_days')::int else turnover_days end,
    env = case when p_set ? 'env' then p_set->'env' else env end,
    tasks = case when p_set ? 'tasks' then p_set->'tasks' else tasks end,
    veg_tasks = case when p_set ? 'veg_tasks' then p_set->'veg_tasks' else veg_tasks end,
    lights = case when p_set ? 'lights' then case when jsonb_typeof(p_set->'lights') = 'null' then null
      else jsonb_build_object('on', p_set->'lights'->>'on', 'off', p_set->'lights'->>'off') end else lights end,
    updated_at = now(), updated_by = public.cult_jwt_email()
   where id = p_room returning * into r;
  if r.id is null then raise exception 'no such room'; end if;
  -- what the schedules are worked out from is kept, to put back (cult_task_restore). A flip moved on the Schedule is in that
  -- page's own history (cult_schedule_changes), so it isn't kept here too
  select jsonb_object_agg(k, to_jsonb(o)->k), jsonb_object_agg(k, to_jsonb(r)->k) into b, a from unnest(array['tasks', 'veg_tasks', 'harvest_day', 'turnover_days', 'usual']
    || case when current_setting('cult.schedule_save', true) = '1' then '{}'::text[] else array['flip_date'] end) k
   where p_set ? k and to_jsonb(o)->k is distinct from to_jsonb(r)->k;
  if a is not null then perform public.cult_task_log(nextval('public.cult_task_batch'), 'cal', null, r.site, r.id, 'edit', b, a); end if;
  return to_jsonb(r) - 'layout';
end $$;
revoke all on function public.cult_room_set(text, jsonb) from public, anon;
grant execute on function public.cult_room_set(text, jsonb) to authenticated;

-- a room's zones become exactly p_zones: [{zone, slot, strain, lights, pack, metrc, plan_plants, sent}] (metrc: the strain
-- Metrc records the plants under, when it isn't the zone's strain; sent: the day the row went to Art, kept by the page while its
-- strain and plants are the ones sent)
-- every room's zones as they were before each Save zones (a run's strain map, kept once the next run's strains replace it)
create table if not exists public.cult_zone_history (
  id          bigserial primary key,
  room_id     text not null,
  zones       jsonb not null,
  replaced_at timestamptz not null default now(),
  replaced_by text
);
alter table public.cult_zone_history enable row level security;
revoke all on table public.cult_zone_history from anon, authenticated;
create or replace function public.cult_zones_set(p_room text, p_zones jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare la date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.cult_can_edit() then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.cult_rooms where id = p_room) then raise exception 'no such room'; end if;
  if jsonb_typeof(p_zones) is distinct from 'array' then raise exception 'p_zones must be a list'; end if;
  if exists (select 1 from jsonb_array_elements(p_zones) z
             where coalesce(z->>'zone', '') !~ '^[1-9][0-9]?$' or coalesce(z->>'slot', '1') !~ '^[1-9]$'
                or length(coalesce(z->>'strain', '')) > 80 or length(coalesce(z->>'pack', '')) > 40 or length(coalesce(z->>'metrc', '')) > 80
                or (z ? 'lights' and jsonb_typeof(z->'lights') not in ('number', 'null'))
                or (z ? 'plan_plants' and jsonb_typeof(z->'plan_plants') not in ('number', 'null'))
                or (jsonb_typeof(z->'plan_plants') = 'number' and ((z->>'plan_plants')::numeric not between 0 and 5000 or (z->>'plan_plants')::numeric <> floor((z->>'plan_plants')::numeric)))) then
    raise exception 'each zone needs a zone number, a slot, and a short strain name';
  end if;
  if exists (select 1 from jsonb_array_elements(p_zones) z where coalesce(jsonb_typeof(z->'sent'), 'null') not in ('string', 'null') or coalesce(z->>'sent', '2000-01-01') !~ '^\d{4}-\d{2}-\d{2}$') then
    raise exception 'sent must be a date';
  end if;
  if exists (select 1 from jsonb_array_elements(p_zones) z where (z->>'sent')::date not between la - 400 and la + 1) then raise exception 'sent must be a day up to today'; end if;
  -- the zones replaced are kept (2026-12-02: a run's strain map once the next run's strains are entered)
  insert into public.cult_zone_history (room_id, zones, replaced_by)
  select p_room, jsonb_agg(to_jsonb(z) - 'room_id' order by z.zone, z.slot), public.cult_jwt_email() from public.cult_zones z where z.room_id = p_room having count(*) > 0;
  delete from public.cult_zones where room_id = p_room;
  insert into public.cult_zones (room_id, zone, slot, strain, lights, pack, metrc_strain, plan_plants, sent, updated_at, updated_by)
  select p_room, (z->>'zone')::int, coalesce((z->>'slot')::int, 1), nullif(btrim(coalesce(z->>'strain', '')), ''),
         (z->>'lights')::numeric, nullif(btrim(coalesce(z->>'pack', '')), ''), nullif(btrim(coalesce(z->>'metrc', '')), ''),
         (z->>'plan_plants')::int, (z->>'sent')::date, now(), public.cult_jwt_email()
    from jsonb_array_elements(p_zones) z;
  return jsonb_build_object('ok', true, 'zones', (select count(*) from public.cult_zones where room_id = p_room));
end $$;
revoke all on function public.cult_zones_set(text, jsonb) from public, anon;
grant execute on function public.cult_zones_set(text, jsonb) to authenticated;
-- Copy for text on the room's own zones: the rows it took are marked sent to Art today, those still as they were copied (the
-- same zone, slot, strain and plants). It changes nothing the crew typed, so who entered the zones and when stay as they were.
-- p_rows: [{zone, slot, strain, plants}]
create or replace function public.cult_zones_sent(p_room text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.cult_can_edit() then raise exception 'not allowed'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'p_rows must be a list'; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x
             where coalesce(x->>'zone', '') !~ '^[1-9][0-9]?$' or coalesce(x->>'slot', '') !~ '^[1-9]$' or coalesce(x->>'strain', '') = '' or coalesce(x->>'plants', '') !~ '^[0-9]{1,4}$') then
    raise exception 'each row needs its zone, slot, strain and plants';
  end if;
  update public.cult_zones z set sent = (now() at time zone 'America/Los_Angeles')::date
    from jsonb_array_elements(p_rows) x
   where z.room_id = p_room and z.zone = (x->>'zone')::int and z.slot = (x->>'slot')::int and z.strain = x->>'strain' and z.plan_plants = (x->>'plants')::int;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'rows', n);
end $$;
revoke all on function public.cult_zones_sent(text, jsonb) from public, anon;
grant execute on function public.cult_zones_sent(text, jsonb) to authenticated;

-- tick (p_done true) or untick a task of one cycle
create or replace function public.cult_task_mark(p_room text, p_cycle date, p_task text, p_done boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.cult_rooms where id = p_room) then raise exception 'no such room'; end if;
  if p_cycle is null or coalesce(length(p_task), 0) not between 1 and 200 then raise exception 'cycle and task needed'; end if;
  if p_done then
    insert into public.cult_task_done as d (room_id, cycle, task_key, status, done_at, done_by)
    values (p_room, p_cycle, p_task, 'done', now(), public.cult_jwt_email())
    on conflict (room_id, cycle, task_key) do update set status = 'done', done_at = now(), done_by = excluded.done_by
      where d.status <> 'done';
  else
    -- unticked: a note or a new date stays (the task is open again); nothing else to keep: the row goes
    update public.cult_task_done set status = 'open', done_at = now(), done_by = public.cult_jwt_email()
     where room_id = p_room and cycle = p_cycle and task_key = p_task and (note is not null or moved_to is not null);
    delete from public.cult_task_done
     where room_id = p_room and cycle = p_cycle and task_key = p_task and note is null and moved_to is null;
  end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_task_mark(text, date, text, boolean) from public, anon;
grant execute on function public.cult_task_mark(text, date, text, boolean) to authenticated;

-- name a strain code (confirmed by the person who saves it)
create or replace function public.cult_strain_code_set(p_license text, p_code text, p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.cult_can_edit() then raise exception 'not allowed'; end if;
  if coalesce(p_code, '') !~ '^[0-9]{3,6}$' or coalesce(btrim(p_name), '') = '' or length(p_name) > 80
     or coalesce(p_license, '') !~ '^[A-Z0-9]{2,6}-[0-9A-Z-]{5,24}$' then raise exception 'license, code and name needed'; end if;
  insert into public.cult_strain_codes as s (license, code, name, source, updated_at, updated_by)
  values (p_license, p_code, btrim(p_name), 'confirmed', now(), public.cult_jwt_email())
  on conflict (license, code) do update set name = excluded.name, source = 'confirmed', updated_at = now(),
    updated_by = excluded.updated_by;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_strain_code_set(text, text, text) from public, anon;
grant execute on function public.cult_strain_code_set(text, text, text) to authenticated;

-- ---------------------------------------------------------------- step 2: crew work (Gianni 2026-11-24)
-- a calendar task of one cycle: status (open / done / skipped), a note, a new date. Only the keys present in p_set
-- change; a row left open with no note and no new date goes.
create or replace function public.cult_task_set(p_room text, p_cycle date, p_task text, p_set jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare who text := public.cult_jwt_email();
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.cult_rooms where id = p_room) then raise exception 'no such room'; end if;
  if p_cycle is null or coalesce(length(p_task), 0) not between 1 and 200 then raise exception 'cycle and task needed'; end if;
  if jsonb_typeof(p_set) is distinct from 'object' then raise exception 'p_set must be an object'; end if;
  if exists (select 1 from jsonb_object_keys(p_set) k where k not in ('status', 'note', 'moved_to')) then raise exception 'only status, note and moved_to'; end if;
  if p_set ? 'status' and coalesce(p_set->>'status', '') not in ('open', 'done', 'skipped', 'progress') then raise exception 'status must be open, done, skipped or progress'; end if;
  if p_set ? 'note' and (jsonb_typeof(p_set->'note') not in ('string', 'null') or length(coalesce(p_set->>'note', '')) > 500) then raise exception 'a note is up to 500 characters'; end if;
  if p_set ? 'moved_to' and jsonb_typeof(p_set->'moved_to') <> 'null' and coalesce(p_set->>'moved_to', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'moved_to must be a date'; end if;
  insert into public.cult_task_done as d (room_id, cycle, task_key, status, note, moved_to, done_at, done_by)
  values (p_room, p_cycle, p_task, coalesce(p_set->>'status', 'open'), nullif(btrim(coalesce(p_set->>'note', '')), ''),
          (p_set->>'moved_to')::date, now(), who)
  on conflict (room_id, cycle, task_key) do update set
    status = case when p_set ? 'status' then excluded.status else d.status end,
    note = case when p_set ? 'note' then excluded.note else d.note end,
    moved_to = case when p_set ? 'moved_to' then excluded.moved_to else d.moved_to end,
    done_at = now(), done_by = who;
  delete from public.cult_task_done
   where room_id = p_room and cycle = p_cycle and task_key = p_task and status = 'open' and note is null and moved_to is null;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_task_set(text, date, text, jsonb) from public, anon;
grant execute on function public.cult_task_set(text, date, text, jsonb) to authenticated;

-- one-off tasks of a room (not on its calendar): added and ticked by the crew; deleted by whoever added them, or editors
create table if not exists public.cult_room_tasks (
  id          bigint generated always as identity primary key,
  room_id     text not null references public.cult_rooms(id) on delete cascade,
  due         date not null,
  kind        text not null default 'ACTION' check (kind ~ '^[A-Z]{2,12}$'),
  text        text not null check (length(text) between 1 and 300),
  status      text not null default 'open' check (status in ('open', 'done', 'skipped', 'progress')),
  note        text check (length(note) <= 500),
  created_at  timestamptz not null default now(),
  created_by  text,
  done_at     timestamptz,
  done_by     text,
  deleted_at  timestamptz,
  deleted_by  text
);
alter table public.cult_room_tasks drop constraint if exists cult_room_tasks_status_check;
alter table public.cult_room_tasks add constraint cult_room_tasks_status_check check (status in ('open', 'done', 'skipped', 'progress'));
create index if not exists cult_room_tasks_room on public.cult_room_tasks (room_id, due);
-- added from Veg Schedule (veg: it is the veg's, whatever its words say), and a weekly task's rows, which share the first one's id
-- (series); Gianni, 2026-12-23: "what if they want to add something directly here? and then that thing will show up on tasks lists"
alter table public.cult_room_tasks add column if not exists veg boolean not null default false;
alter table public.cult_room_tasks add column if not exists series bigint;
create index if not exists cult_room_tasks_series on public.cult_room_tasks (series, due) where series is not null;
alter table public.cult_room_tasks enable row level security;
drop policy if exists cult_room_tasks_select on public.cult_room_tasks;
create policy cult_room_tasks_select on public.cult_room_tasks for select to authenticated using (public.cult_can_view() and deleted_at is null and room_id = any((select public.cult_my_rooms())::text[]));
revoke insert, update, delete on table public.cult_room_tasks from anon, authenticated;

-- once, or every p_every weeks until p_until: a row for each date
drop function if exists public.cult_room_task_add(text, date, text, text);
create or replace function public.cult_room_task_add(p_room text, p_due date, p_kind text, p_text text,
  p_veg boolean default false, p_every int default null, p_until date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x public.cult_room_tasks; f bigint; d date := p_due; n int := 0; st text; bt bigint;
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.cult_rooms where id = p_room) then raise exception 'no such room'; end if;
  if p_due is null or p_due < current_date - 400 or p_due > current_date + 400 then raise exception 'a due date within a year'; end if;
  if coalesce(p_kind, '') !~ '^[A-Z]{2,12}$' then raise exception 'kind must be a word in capitals'; end if;
  if coalesce(btrim(p_text), '') = '' or length(p_text) > 300 then raise exception 'say what the task is (up to 300 characters)'; end if;
  if p_every is not null and (p_every not between 1 and 12 or p_until is null or p_until < p_due or p_until > current_date + 400) then
    raise exception 'every 1 to 12 weeks, until a day within a year';
  end if;
  select site into st from public.cult_rooms where id = p_room;
  bt := nextval('public.cult_task_batch');
  loop
    insert into public.cult_room_tasks (room_id, due, kind, text, veg, series, created_by)
    values (p_room, d, p_kind, btrim(p_text), coalesce(p_veg, false), f, public.cult_jwt_email()) returning * into x;
    if f is null then
      f := x.id;
      if p_every is not null then update public.cult_room_tasks set series = f where id = f; end if;
    end if;
    perform public.cult_task_log(bt, 'room', x.id, st, p_room, 'add', null, public.cult_task_fields('room', to_jsonb(x)));
    n := n + 1;
    exit when p_every is null or d + 7 * p_every > p_until or n >= 60;
    d := d + 7 * p_every;
  end loop;
  return jsonb_build_object('ok', true, 'id', f, 'n', n, 'batch', bt);
end $$;
revoke all on function public.cult_room_task_add(text, date, text, text, boolean, int, date) from public, anon;
grant execute on function public.cult_room_task_add(text, date, text, text, boolean, int, date) to authenticated;

-- status (open / done / skipped), a note, a new due date; delete: true removes it (whoever added it, or an editor). later: true
-- changes or deletes the weekly task's later dates still to do with it (a new day moves them by as many days)
create or replace function public.cult_room_task_set(p_id bigint, p_set jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.cult_room_tasks; x public.cult_room_tasks; y public.cult_room_tasks; who text := public.cult_jwt_email(); st text; f jsonb; later boolean; shift int := 0; n int := 0; bt bigint;
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  select * into t from public.cult_room_tasks where id = p_id and deleted_at is null;
  if t.id is null then raise exception 'no such task'; end if;
  if jsonb_typeof(p_set) is distinct from 'object' then raise exception 'p_set must be an object'; end if;
  -- kind and text too (Gianni, 2026-11-25: "the edit option needs to allow us to change any aspect of the task")
  if exists (select 1 from jsonb_object_keys(p_set) k where k not in ('status', 'note', 'due', 'delete', 'kind', 'text', 'veg', 'later')) then raise exception 'only status, note, due, kind, text, veg, later and delete'; end if;
  if exists (select 1 from jsonb_each(p_set) e where e.key in ('veg', 'later') and jsonb_typeof(e.value) <> 'boolean') then raise exception 'veg and later are true or false'; end if;
  later := coalesce((p_set->>'later')::boolean, false) and t.series is not null;
  select site into st from public.cult_rooms where id = t.room_id;
  bt := nextval('public.cult_task_batch');
  if p_set ? 'delete' then
    if not (public.cult_can_edit() or t.created_by = who) then raise exception 'only whoever added it, or an editor, can delete it'; end if;
    for x in select * from public.cult_room_tasks where deleted_at is null and (id = p_id or (later and series = t.series and due > t.due and status = 'open')) order by due, id for update loop
      update public.cult_room_tasks set deleted_at = now(), deleted_by = who where id = x.id;
      perform public.cult_task_log(bt, 'room', x.id, st, x.room_id, 'delete', public.cult_task_fields('room', to_jsonb(x)), null);
      n := n + 1;
    end loop;
    return jsonb_build_object('ok', true, 'n', n, 'batch', bt);
  end if;
  if p_set ? 'status' and coalesce(p_set->>'status', '') not in ('open', 'done', 'skipped', 'progress') then raise exception 'status must be open, done, skipped or progress'; end if;
  if p_set ? 'note' and (jsonb_typeof(p_set->'note') not in ('string', 'null') or length(coalesce(p_set->>'note', '')) > 500) then raise exception 'a note is up to 500 characters'; end if;
  if p_set ? 'due' and coalesce(p_set->>'due', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'due must be a date'; end if;
  if p_set ? 'kind' and coalesce(p_set->>'kind', '') !~ '^[A-Z]{2,12}$' then raise exception 'kind must be a word from the list'; end if;
  if p_set ? 'text' and (jsonb_typeof(p_set->'text') <> 'string' or length(btrim(p_set->>'text')) not between 1 and 300) then raise exception 'a task needs words (up to 300 characters)'; end if;
  if p_set ? 'due' then shift := (p_set->>'due')::date - t.due; end if;
  for x in select * from public.cult_room_tasks where deleted_at is null and (id = p_id or (later and series = t.series and due > t.due and status = 'open')) order by due, id for update loop
    f := public.cult_task_fields('room', to_jsonb(x));
    update public.cult_room_tasks set
      kind = case when p_set ? 'kind' then p_set->>'kind' else kind end,
      text = case when p_set ? 'text' then btrim(p_set->>'text') else text end,
      veg = case when p_set ? 'veg' then (p_set->>'veg')::boolean else veg end,
      due = due + shift,
      -- the status and the note are this date's own
      status = case when p_set ? 'status' and id = p_id then p_set->>'status' else status end,
      done_at = case when p_set ? 'status' and id = p_id then case when p_set->>'status' = 'open' then null else now() end else done_at end,
      done_by = case when p_set ? 'status' and id = p_id then case when p_set->>'status' = 'open' then null else who end else done_by end,
      note = case when p_set ? 'note' and id = p_id then nullif(btrim(coalesce(p_set->>'note', '')), '') else note end
     where id = x.id returning * into y;
    perform public.cult_task_log(bt, 'room', x.id, st, x.room_id, 'edit', f, public.cult_task_fields('room', to_jsonb(y)));
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'n', n, 'batch', bt);
end $$;
revoke all on function public.cult_room_task_set(bigint, jsonb) from public, anon;
grant execute on function public.cult_room_task_set(bigint, jsonb) to authenticated;

-- the runoff log: what went in (cup ml, feed pH, EC) and what came out (tray ml, runoff pH, EC) for a zone on a day;
-- runoff % = tray / cup. The crew log it; editors (or whoever logged it, within a day) remove a row.
create table if not exists public.cult_runoff (
  id          bigint generated always as identity primary key,
  room_id     text not null references public.cult_rooms(id) on delete cascade,
  day         date not null,
  zone        int check (zone between 1 and 20),
  cup_ml      numeric check (cup_ml > 0 and cup_ml <= 100000),
  feed_ph     numeric check (feed_ph between 0 and 14),
  feed_ec     numeric check (feed_ec between 0 and 30),
  tray_ml     numeric check (tray_ml >= 0 and tray_ml <= 100000),
  runoff_ph   numeric check (runoff_ph between 0 and 14),
  runoff_ec   numeric check (runoff_ec between 0 and 30),
  runoff_pct  numeric generated always as (case when cup_ml > 0 and tray_ml is not null then round(tray_ml / cup_ml * 100, 1) end) stored,
  note        text check (length(note) <= 500),
  created_at  timestamptz not null default now(),
  created_by  text,
  deleted_at  timestamptz,
  deleted_by  text
);
-- OR: the meter read over range (above 9) for the runoff EC, so there is no number (Raul, 2026-12-03: "when the EC is too high
-- above 9 our meter shows OR")
alter table public.cult_runoff add column if not exists runoff_ec_over boolean not null default false;
alter table public.cult_runoff drop constraint if exists cult_runoff_ec_over_check;
alter table public.cult_runoff add constraint cult_runoff_ec_over_check check (not (runoff_ec_over and runoff_ec is not null));
create index if not exists cult_runoff_room on public.cult_runoff (room_id, day);
alter table public.cult_runoff enable row level security;
drop policy if exists cult_runoff_select on public.cult_runoff;
create policy cult_runoff_select on public.cult_runoff for select to authenticated using (public.cult_can_view() and deleted_at is null and room_id = any((select public.cult_my_rooms())::text[]));
revoke insert, update, delete on table public.cult_runoff from anon, authenticated;

create or replace function public.cult_runoff_add(p_room text, p_row jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare nid bigint; la date := (now() at time zone 'America/Los_Angeles')::date; k text; ov boolean := false;
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.cult_rooms where id = p_room) then raise exception 'no such room'; end if;
  if jsonb_typeof(p_row) is distinct from 'object' then raise exception 'p_row must be an object'; end if;
  if exists (select 1 from jsonb_object_keys(p_row) x where x not in ('day', 'zone', 'cup_ml', 'feed_ph', 'feed_ec', 'tray_ml', 'runoff_ph', 'runoff_ec', 'runoff_ec_over', 'note')) then
    raise exception 'unknown field';
  end if;
  if p_row ? 'runoff_ec_over' and jsonb_typeof(p_row->'runoff_ec_over') not in ('boolean', 'null') then raise exception 'runoff_ec_over must be true or false'; end if;
  ov := coalesce((p_row->>'runoff_ec_over')::boolean, false);
  if ov and (p_row->>'runoff_ec') is not null then raise exception 'OR means the meter read over range: leave the runoff EC number out'; end if;
  if coalesce(p_row->>'day', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'day must be a date'; end if;
  if (p_row->>'day')::date > la then raise exception 'no future days'; end if;
  if (p_row->>'day')::date < la - 400 then raise exception 'too far back'; end if;
  foreach k in array array['zone', 'cup_ml', 'feed_ph', 'feed_ec', 'tray_ml', 'runoff_ph', 'runoff_ec'] loop
    if p_row ? k and jsonb_typeof(p_row->k) not in ('number', 'null') then raise exception '% must be a number', k; end if;
  end loop;
  if (p_row->>'zone') is not null and (p_row->>'zone') !~ '^[0-9]{1,2}$' then raise exception 'zone must be a whole number'; end if;
  if coalesce(p_row->>'cup_ml', p_row->>'feed_ph', p_row->>'feed_ec', p_row->>'tray_ml', p_row->>'runoff_ph', p_row->>'runoff_ec') is null and not ov then
    raise exception 'log at least one reading';
  end if;
  if p_row ? 'note' and (jsonb_typeof(p_row->'note') not in ('string', 'null') or length(coalesce(p_row->>'note', '')) > 500) then raise exception 'a note is up to 500 characters'; end if;
  insert into public.cult_runoff (room_id, day, zone, cup_ml, feed_ph, feed_ec, tray_ml, runoff_ph, runoff_ec, runoff_ec_over, note, created_by)
  values (p_room, (p_row->>'day')::date, (p_row->>'zone')::int, (p_row->>'cup_ml')::numeric, (p_row->>'feed_ph')::numeric,
          (p_row->>'feed_ec')::numeric, (p_row->>'tray_ml')::numeric, (p_row->>'runoff_ph')::numeric, (p_row->>'runoff_ec')::numeric, ov,
          nullif(btrim(coalesce(p_row->>'note', '')), ''), public.cult_jwt_email())
  returning id into nid;
  return jsonb_build_object('ok', true, 'id', nid);
end $$;
revoke all on function public.cult_runoff_add(text, jsonb) from public, anon;
grant execute on function public.cult_runoff_add(text, jsonb) to authenticated;

create or replace function public.cult_runoff_delete(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.cult_runoff; who text := public.cult_jwt_email();
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  select * into r from public.cult_runoff where id = p_id and deleted_at is null;
  if r.id is null then raise exception 'no such row'; end if;
  if not (public.cult_can_edit() or (r.created_by = who and r.created_at > now() - interval '1 day')) then
    raise exception 'only an editor, or whoever logged it within a day, can remove it';
  end if;
  update public.cult_runoff set deleted_at = now(), deleted_by = who where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_runoff_delete(bigint) from public, anon;
grant execute on function public.cult_runoff_delete(bigint) to authenticated;

-- Edit (Gianni, 2026-12-09, after a grower saved a line with a number left out: "we need to be able to edit stuff after it's
-- been submitted", then "we also need to be able to see when it was edited and by who"): whoever may log runoff at the room's
-- facility (cult_scope_guard) changes a logged line's numbers, OR and note. The line keeps who logged it and when, and says who
-- edited it last and when (edited_by, edited_at); each edit keeps the line as it was before and after in cult_runoff_edits
-- (read from Gianni's Mac only). The flag trigger (cult-runoff-range.sql) follows the new numbers.
alter table public.cult_runoff add column if not exists edited_at timestamptz;
alter table public.cult_runoff add column if not exists edited_by text;
create table if not exists public.cult_runoff_edits (
  id         bigserial primary key,
  runoff_id  bigint not null references public.cult_runoff(id) on delete cascade,
  before     jsonb not null,
  after      jsonb not null,
  edited_at  timestamptz not null default now(),
  edited_by  text
);
create index if not exists cult_runoff_edits_row on public.cult_runoff_edits (runoff_id);
alter table public.cult_runoff_edits enable row level security;
revoke all on table public.cult_runoff_edits from anon, authenticated;

create or replace function public.cult_runoff_set(p_id bigint, p_row jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.cult_runoff; k text; ov boolean := false; who text := public.cult_jwt_email(); b jsonb; a jsonb;
  la date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  select * into r from public.cult_runoff where id = p_id and deleted_at is null for update;
  if r.id is null then raise exception 'That runoff line isn''t there any more (removed?)'; end if;
  if jsonb_typeof(p_row) is distinct from 'object' then raise exception 'p_row must be an object'; end if;
  if exists (select 1 from jsonb_object_keys(p_row) x where x not in ('day', 'zone', 'cup_ml', 'feed_ph', 'feed_ec', 'tray_ml', 'runoff_ph', 'runoff_ec', 'runoff_ec_over', 'note')) then
    raise exception 'unknown field';
  end if;
  if p_row ? 'runoff_ec_over' and jsonb_typeof(p_row->'runoff_ec_over') not in ('boolean', 'null') then raise exception 'runoff_ec_over must be true or false'; end if;
  ov := coalesce((p_row->>'runoff_ec_over')::boolean, false);
  if ov and (p_row->>'runoff_ec') is not null then raise exception 'OR means the meter read over range: leave the runoff EC number out'; end if;
  foreach k in array array['cup_ml', 'feed_ph', 'feed_ec', 'tray_ml', 'runoff_ph', 'runoff_ec'] loop
    if p_row ? k and jsonb_typeof(p_row->k) not in ('number', 'null') then raise exception '% must be a number', k; end if;
  end loop;
  if coalesce(p_row->>'cup_ml', p_row->>'feed_ph', p_row->>'feed_ec', p_row->>'tray_ml', p_row->>'runoff_ph', p_row->>'runoff_ec') is null and not ov then
    raise exception 'a line needs at least one reading (remove it instead)';
  end if;
  if p_row ? 'note' and (jsonb_typeof(p_row->'note') not in ('string', 'null') or length(coalesce(p_row->>'note', '')) > 500) then raise exception 'a note is up to 500 characters'; end if;
  -- logged under the wrong day or zone (Gianni, 2026-12-09: "make sure other stuff that is input manually by the employees can
  -- also be edited"): moved there; left out, they stay
  if p_row ? 'day' then
    if coalesce(p_row->>'day', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'day must be a date'; end if;
    if (p_row->>'day')::date > la then raise exception 'no future days'; end if;
    if (p_row->>'day')::date < la - 400 then raise exception 'too far back'; end if;
  end if;
  if p_row ? 'zone' and (jsonb_typeof(p_row->'zone') not in ('number', 'null') or coalesce(p_row->>'zone', '1') !~ '^[1-9][0-9]?$') then
    raise exception 'zone must be a whole number, 1 to 99 (or none, for the room)';
  end if;
  b := jsonb_build_object('day', r.day, 'zone', r.zone, 'cup_ml', r.cup_ml, 'feed_ph', r.feed_ph, 'feed_ec', r.feed_ec, 'tray_ml', r.tray_ml, 'runoff_ph', r.runoff_ph,
         'runoff_ec', r.runoff_ec, 'runoff_ec_over', r.runoff_ec_over, 'note', r.note);
  a := jsonb_build_object('day', case when p_row ? 'day' then (p_row->>'day')::date else r.day end,
         'zone', case when p_row ? 'zone' then (p_row->>'zone')::int else r.zone end, 'cup_ml', (p_row->>'cup_ml')::numeric, 'feed_ph', (p_row->>'feed_ph')::numeric, 'feed_ec', (p_row->>'feed_ec')::numeric,
         'tray_ml', (p_row->>'tray_ml')::numeric, 'runoff_ph', (p_row->>'runoff_ph')::numeric, 'runoff_ec', (p_row->>'runoff_ec')::numeric,
         'runoff_ec_over', ov, 'note', nullif(btrim(coalesce(p_row->>'note', '')), ''));
  if a = b then return jsonb_build_object('ok', true, 'changed', false); end if;   -- nothing changed: not an edit
  update public.cult_runoff
     set day = (a->>'day')::date, zone = (a->>'zone')::int, cup_ml = (a->>'cup_ml')::numeric, feed_ph = (a->>'feed_ph')::numeric, feed_ec = (a->>'feed_ec')::numeric, tray_ml = (a->>'tray_ml')::numeric,
         runoff_ph = (a->>'runoff_ph')::numeric, runoff_ec = (a->>'runoff_ec')::numeric, runoff_ec_over = ov, note = a->>'note',
         edited_at = now(), edited_by = who
   where id = p_id;
  insert into public.cult_runoff_edits (runoff_id, before, after, edited_by) values (p_id, b, a, who);
  return jsonb_build_object('ok', true, 'changed', true);
end $$;
revoke all on function public.cult_runoff_set(bigint, jsonb) from public, anon;
grant execute on function public.cult_runoff_set(bigint, jsonb) to authenticated;

-- The Access list (the crew and the editors, picked from the Wizard Trees accounts) was dropped 2026-11-24 with the
-- roles: anyone who can open the page can do everything on it (see cult_can_edit above).
drop function if exists public.cult_crew_list();
drop function if exists public.cult_crew_set(text, boolean);

-- ---------------------------------------------------------------- harvest history (step 3)
-- One room's Metrc harvests (pipeline_harvests, every 3 hours from Gianni's Mac) and trim sheet lines (pipeline_trims,
-- hourly), for the room page's Harvests panel. Weights in grams, never dollars. Whoever can open the page may read them
-- (Gianni 2026-11-24, of each room's harvest and trim pounds for every Wizard Trees login: "Yes, show them"); the
-- pipeline tables themselves stay pipeline_can_view(): this function, owned by postgres and applied from Gianni's Mac,
-- hands out only these columns of only this room. Not Metrc's packages, buyers or anything sold.
-- A harvest is the room's when its license is the room's and its name starts with the room's key ("F1-2504-10292026"
-- and "FA-..." / "A-..." are rooms 1 and A). Trim lines: the site's lines filed under the room, plus, at Olympic (whose
-- trim sheets number the trims, not the rooms), every line of the site, and anywhere a line that names the room ("Phenos
-- (Room C)" inside another room's tab); site_harvests gives the license's other rooms' harvest days and strain numbers
-- (no weights), so the page can tell which room such a line or tab belongs to. The crops, the copied-tab rules, the
-- rooms and the strain matching are worked out on the page (CULT MODEL: CM.history), where they are tested.
create or replace function public.cult_room_history(p_room text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.cult_rooms; rk text; ts text;
begin
  if not (public.cult_can_view() and p_room = any(public.cult_my_rooms())) then raise exception 'not allowed'; end if;
  select * into r from public.cult_rooms where id = p_room;
  if not found then raise exception 'unknown room'; end if;
  rk := upper(substr(r.id, 2));
  ts := case r.site when 'S' then '23RD' when 'F' then '25TH' when 'I' then '15TH' when 'O' then 'OLYMPIC' end;
  return jsonb_build_object(
    'v', 1,
    'harvests', coalesce((select jsonb_agg(jsonb_build_object(
        'name', h.name, 'day', h.start_date, 'code', h.strain_code, 'strain', h.strain, 'plants', h.plant_count,
        'wet_g', round(h.wet_weight, 1), 'packaged_g', round(h.packaged_weight, 1), 'finished', h.finished_date,
        'dry_room', h.drying_location) order by h.start_date, h.name)
      from public.pipeline_harvests h
      where h.license = r.license and h.archived_date is null and coalesce(h.wet_weight, 0) > 0 and h.start_date is not null
        and regexp_replace(upper(btrim(split_part(h.name, '-', 1))), '^F([0-9A-Z])$', '\1') = rk), '[]'::jsonb),
    'trims', coalesce((select jsonb_agg(jsonb_build_object(
        'file', t.file, 'tab', t.tab, 'block', t.block, 'line', t.line, 'room', upper(btrim(t.room)), 'start', t.start_date, 'end', t.end_date,
        'lights', t.lights, 'strain', t.strain, 'code', t.code,
        'bigs_g', round(t.bigs_g, 1), 'littles_g', round(t.littles_g, 1), 'trim_g', round(t.trim_g, 1))
        order by t.start_date, t.file, t.tab, t.block, t.line)
      from public.pipeline_trims t
      where t.site = ts and (upper(btrim(t.room)) = rk or r.site = 'O' or t.strain ~* ('\mroom\s*' || rk || '\M'))), '[]'::jsonb),
    'site_harvests', coalesce((select jsonb_agg(jsonb_build_array(k.rm, k.start_date, k.strain_code) order by k.start_date, k.rm)
      from (select regexp_replace(upper(btrim(split_part(h.name, '-', 1))), '^F([0-9A-Z])$', '\1') rm, h.start_date, h.strain_code
              from public.pipeline_harvests h
             where h.license = r.license and h.archived_date is null and coalesce(h.wet_weight, 0) > 0 and h.start_date is not null) k
     where k.rm <> rk), '[]'::jsonb),
    'trims_from', (select min(t.start_date) from public.pipeline_trims t where t.site = ts),
    'fresh', jsonb_build_object(
      'harvests', (select max(m.synced_at) from public.pipeline_harvests_meta m),
      'trims', (select max(m.synced_at) from public.pipeline_trims_meta m)));
end $$;
revoke all on function public.cult_room_history(text) from public, anon;
grant execute on function public.cult_room_history(text) to authenticated;

-- ---------------------------------------------------------------- runs (step 4: Gianni 2026-11-24, "Yes, build it")
-- Metrc's plant batches: the plants of a room (Metrc location) by the day they went into flower and the plant batch they
-- came from, with the batch's strain and planted day (Metrc's PlantedDate: the day the clones were entered, 0 to 7 days
-- after the real cut) and how many of them are in flower, harvested or destroyed now. batch '' holds the plants whose
-- batch the job doesn't know (read before it kept batches). The page takes a run's clone cut from these. Written only by
-- cult_metrc_batches_save() from the Metrc job on Gianni's Mac, each license's set replaced whole; it never touches the
-- plant rows, so a bad batch send can't stop them.
create table if not exists public.cult_metrc_batches (
  license        text not null,
  location       text not null check (length(location) between 1 and 80),
  flowering_day  date not null,
  batch          text not null check (length(batch) <= 120),
  strain         text check (length(strain) <= 80),
  planted        date,
  flowering      int not null default 0 check (flowering >= 0),
  harvested      int not null default 0 check (harvested >= 0),
  destroyed      int not null default 0 check (destroyed >= 0),
  primary key (license, location, flowering_day, batch),
  constraint cult_metrc_batches_some_check check (flowering + harvested + destroyed > 0)
);
alter table public.cult_metrc_batches enable row level security;
drop policy if exists cult_metrc_batches_select on public.cult_metrc_batches;
create policy cult_metrc_batches_select on public.cult_metrc_batches for select to authenticated using (public.cult_can_view() and license = any((select public.cult_my_licenses())::text[]));
revoke insert, update, delete on table public.cult_metrc_batches from anon, authenticated;   -- written by cult_metrc_batches_save()

-- the job's batch rows for the licenses in p_licenses (each replaced whole; [] empties one). Moves those licenses'
-- changed_at, so the page reads Metrc's rows again.
create or replace function public.cult_metrc_batches_save(p_token text, p_licenses jsonb, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare lic text; rw jsonb;
begin
  if not exists (select 1 from public.cult_job_secret where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')) then
    raise exception 'bad token';
  end if;
  if jsonb_typeof(p_licenses) is distinct from 'array' or jsonb_array_length(p_licenses) = 0 then raise exception 'p_licenses must be a list of licenses'; end if;
  if exists (select 1 from jsonb_array_elements(p_licenses) l where jsonb_typeof(l) <> 'string' or (l #>> '{}') !~ '^[A-Z0-9]{2,6}-[0-9A-Z-]{5,24}$') then
    raise exception 'a license is not a license number';
  end if;
  if (select count(*) from jsonb_array_elements_text(p_licenses)) <> (select count(distinct l) from jsonb_array_elements_text(p_licenses) l) then
    raise exception 'a license is listed twice';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'p_rows must be a list'; end if;
  if jsonb_array_length(p_rows) > 20000 then raise exception 'too many batch rows'; end if;
  for rw in select e from jsonb_array_elements(p_rows) e loop
    if jsonb_typeof(rw) <> 'object' then raise exception 'a batch row must be an object'; end if;
    if jsonb_typeof(rw->'license') is distinct from 'string' or not (p_licenses ? (rw->>'license')) then raise exception 'a batch row''s license is not in p_licenses'; end if;
    if jsonb_typeof(rw->'location') is distinct from 'string' or length(btrim(rw->>'location')) not between 1 and 80 then raise exception 'a batch row needs a location of 1 to 80 characters'; end if;
    if coalesce(rw->>'flowering_day', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'a batch row needs its flowering day'; end if;
    if coalesce(jsonb_typeof(rw->'batch'), 'null') not in ('string', 'null') or length(coalesce(rw->>'batch', '')) > 120 then raise exception 'a batch name is up to 120 characters'; end if;
    if coalesce(jsonb_typeof(rw->'strain'), 'null') not in ('string', 'null') or length(coalesce(rw->>'strain', '')) > 80 then raise exception 'a strain name is up to 80 characters'; end if;
    if coalesce(jsonb_typeof(rw->'planted'), 'null') <> 'null' and coalesce(rw->>'planted', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'planted must be a date'; end if;
    if coalesce(rw->>'flowering', '0') !~ '^\d{1,6}$' or coalesce(rw->>'harvested', '0') !~ '^\d{1,6}$' or coalesce(rw->>'destroyed', '0') !~ '^\d{1,6}$' then
      raise exception 'plant counts must be whole numbers';
    end if;
  end loop;
  for lic in select l from jsonb_array_elements_text(p_licenses) l loop
    delete from public.cult_metrc_batches b where b.license = lic;
    insert into public.cult_metrc_batches (license, location, flowering_day, batch, strain, planted, flowering, harvested, destroyed)
    select lic, btrim(j->>'location'), (j->>'flowering_day')::date, coalesce(j->>'batch', ''),
           max(nullif(btrim(coalesce(j->>'strain', '')), '')), min((j->>'planted')::date),
           sum(coalesce((j->>'flowering')::int, 0)), sum(coalesce((j->>'harvested')::int, 0)), sum(coalesce((j->>'destroyed')::int, 0))
      from jsonb_array_elements(p_rows) j
     where j->>'license' = lic
     group by btrim(j->>'location'), (j->>'flowering_day')::date, coalesce(j->>'batch', '')
    having sum(coalesce((j->>'flowering')::int, 0) + coalesce((j->>'harvested')::int, 0) + coalesce((j->>'destroyed')::int, 0)) > 0;
    update public.cult_metrc_meta set changed_at = now() where license = lic;
  end loop;
  return jsonb_build_object('ok', true, 'v', 1, 'rows', (select count(*) from public.cult_metrc_batches));
end $$;
revoke all on function public.cult_metrc_batches_save(text, jsonb, jsonb) from public;
grant execute on function public.cult_metrc_batches_save(text, jsonb, jsonb) to anon, authenticated;

-- The runs planned on the page, one row per run of a room. run_key: the page's name for the run ('f' and the flip day
-- it had when first planned, 'f20270101'), kept when its dates move. flip_on null: the run flips on the harvest of the
-- run before it plus the room's turnover_days (the page works it out); a day here is a flip set by hand. flip_at: when that
-- day was last entered, so the page can tell one entered as the room was loaded (it is the run's flip, CM.cycle) from one
-- planned weeks ahead. cut_by and transplant_on null: the room's calendar and usual gaps. zones: the plan's strains [{zone 1-20, slot 1-9, strain,
-- lights}]. Whoever can open the page reads them (cult_can_view()) and changes them (cult_can_edit()), only through
-- cult_run_save() and cult_run_delete(). A deleted run stays in the table, marked deleted (Undo saves it again).
create table if not exists public.cult_runs (
  room_id           text not null references public.cult_rooms(id) on delete cascade,
  run_key           text not null check (run_key ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  flip_on           date,
  cut_by            date,
  transplant_on     date,
  plants_per_light  numeric check (plants_per_light > 0 and plants_per_light <= 50),
  zones             jsonb not null default '[]' check (jsonb_typeof(zones) = 'array'),
  note              text check (length(note) <= 1000),
  created_at        timestamptz not null default now(),
  created_by        text,
  updated_at        timestamptz not null default now(),
  updated_by        text,
  deleted_at        timestamptz,
  deleted_by        text,
  primary key (room_id, run_key),
  constraint cult_runs_dates_check check ((cut_by is null or transplant_on is null or cut_by <= transplant_on)
    and (transplant_on is null or flip_on is null or transplant_on <= flip_on)
    and (cut_by is null or flip_on is null or cut_by <= flip_on))
);
alter table public.cult_runs enable row level security;
drop policy if exists cult_runs_select on public.cult_runs;
create policy cult_runs_select on public.cult_runs for select to authenticated using (public.cult_can_view() and deleted_at is null and room_id = any((select public.cult_my_rooms())::text[]));
revoke insert, update, delete on table public.cult_runs from anon, authenticated;   -- writes go through cult_run_save() and cult_run_delete()
alter table public.cult_runs add column if not exists flip_at timestamptz;   -- 2026-12-28; a day entered before then: its plan's last save
update public.cult_runs set flip_at = updated_at where flip_on is not null and flip_at is null and deleted_at is null;

-- save one run of a room. p_run: {run_key, flip_on, cut_by, transplant_on, plants_per_light, zones, note}; only the keys
-- present change (a new run, or a deleted one saved again, starts empty). Dates within about a year of today and in
-- order (cut, transplant, flip); zones at most 20 x 9 slots, lights 0 to 100. Returns the run as saved.
create or replace function public.cult_run_save(p_room text, p_run jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  who text := public.cult_jwt_email();
  la date := (now() at time zone 'America/Los_Angeles')::date;
  k text; f text; d date; z jsonb; zn int; sl int; li numeric; pl numeric; sn date; seen text[] := '{}';
  cur public.cult_runs; fresh boolean; saved public.cult_runs;
  v_flip date; v_cut date; v_tr date; v_ppl numeric; v_zones jsonb := '[]'; v_note text;
begin
  if not public.cult_can_edit() then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.cult_rooms where id = p_room) then raise exception 'no such room'; end if;
  if jsonb_typeof(p_run) is distinct from 'object' then raise exception 'p_run must be an object'; end if;
  if exists (select 1 from jsonb_object_keys(p_run) x
             where x not in ('run_key', 'flip_on', 'cut_by', 'transplant_on', 'plants_per_light', 'zones', 'note')) then
    raise exception 'only run_key, flip_on, cut_by, transplant_on, plants_per_light, zones and note';
  end if;
  k := btrim(coalesce(p_run->>'run_key', ''));
  if k !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$' then raise exception 'a run needs a key of up to 40 letters, digits, dots, dashes or underscores'; end if;
  foreach f in array array['flip_on', 'cut_by', 'transplant_on'] loop
    if p_run ? f and jsonb_typeof(p_run->f) <> 'null' then
      if jsonb_typeof(p_run->f) <> 'string' or (p_run->>f) !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '% must be a date', f; end if;
      begin
        d := (p_run->>f)::date;
      exception when others then
        raise exception '% must be a real date', f;
      end;
      if d < la - 400 or d > la + 400 then raise exception '% must be within about a year of today', f; end if;
    end if;
  end loop;
  if p_run ? 'plants_per_light' and jsonb_typeof(p_run->'plants_per_light') not in ('number', 'null') then
    raise exception 'plants per light must be a number';
  end if;
  if (p_run->>'plants_per_light')::numeric <= 0 or (p_run->>'plants_per_light')::numeric > 50 then
    raise exception 'plants per light must be more than 0 and at most 50';
  end if;
  if p_run ? 'note' and (jsonb_typeof(p_run->'note') not in ('string', 'null') or length(coalesce(p_run->>'note', '')) > 1000) then
    raise exception 'a note is up to 1000 characters';
  end if;
  if p_run ? 'zones' then
    if jsonb_typeof(p_run->'zones') is distinct from 'array' then raise exception 'zones must be a list'; end if;
    if jsonb_array_length(p_run->'zones') > 180 then raise exception 'a run plans at most 20 zones of 9 strains'; end if;
    for z in select e from jsonb_array_elements(p_run->'zones') e loop
      if jsonb_typeof(z) <> 'object' then raise exception 'a zone has only zone, slot, strain, lights, plants and sent'; end if;
      if (z - array['zone', 'slot', 'strain', 'lights', 'plants', 'sent']) <> '{}'::jsonb then raise exception 'a zone has only zone, slot, strain, lights, plants and sent'; end if;
      if coalesce(z->>'zone', '') !~ '^([1-9]|1[0-9]|20)$' then raise exception 'a zone is 1 to 20'; end if;
      if coalesce(z->>'slot', '1') !~ '^[1-9]$' then raise exception 'a slot is 1 to 9'; end if;
      if coalesce(jsonb_typeof(z->'strain'), 'null') not in ('string', 'null') or length(coalesce(z->>'strain', '')) > 80 then
        raise exception 'a strain name is up to 80 characters';
      end if;
      if coalesce(jsonb_typeof(z->'lights'), 'null') not in ('number', 'null') then raise exception 'lights must be a number'; end if;
      li := (z->>'lights')::numeric;
      if li < 0 or li > 100 then raise exception 'lights are 0 to 100'; end if;
      if coalesce(jsonb_typeof(z->'plants'), 'null') not in ('number', 'null') then raise exception 'plants must be a whole number'; end if;
      pl := (z->>'plants')::numeric;
      if pl < 0 or pl > 5000 or pl <> trunc(pl) then raise exception 'plants are whole numbers from 0 to 5000'; end if;
      -- sent: the day Copy for text sent the row to Art (Raul loads a room a bit at a time; Gianni, 2026-12-02)
      if coalesce(jsonb_typeof(z->'sent'), 'null') not in ('string', 'null') or coalesce(z->>'sent', '2000-01-01') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'sent must be a date';
      end if;
      sn := (z->>'sent')::date;
      if sn < la - 400 or sn > la + 1 then raise exception 'sent must be a day up to today'; end if;
      zn := (z->>'zone')::int;
      sl := coalesce((z->>'slot')::int, 1);
      if format('%s/%s', zn, sl) = any(seen) then raise exception 'zone % slot % is planned twice', zn, sl; end if;
      seen := seen || format('%s/%s', zn, sl);
      v_zones := v_zones || jsonb_build_array(jsonb_build_object('zone', zn, 'slot', sl,
                   'strain', nullif(btrim(coalesce(z->>'strain', '')), ''), 'lights', li)
                   || case when pl is null then '{}'::jsonb else jsonb_build_object('plants', pl::int) end
                   || case when sn is null then '{}'::jsonb else jsonb_build_object('sent', to_char(sn, 'YYYY-MM-DD')) end);
    end loop;
    select coalesce(jsonb_agg(e order by (e->>'zone')::int, (e->>'slot')::int), '[]'::jsonb) into v_zones
      from jsonb_array_elements(v_zones) e;
  end if;
  -- the run as it stands, merged with what was sent (the row locked, so two saves of one run take turns)
  select * into cur from public.cult_runs where room_id = p_room and run_key = k for update;
  fresh := not found or cur.deleted_at is not null;
  v_flip := case when p_run ? 'flip_on' then (p_run->>'flip_on')::date when fresh then null else cur.flip_on end;
  v_cut := case when p_run ? 'cut_by' then (p_run->>'cut_by')::date when fresh then null else cur.cut_by end;
  v_tr := case when p_run ? 'transplant_on' then (p_run->>'transplant_on')::date when fresh then null else cur.transplant_on end;
  v_ppl := case when p_run ? 'plants_per_light' then (p_run->>'plants_per_light')::numeric when fresh then null else cur.plants_per_light end;
  v_zones := case when p_run ? 'zones' then v_zones when fresh then '[]'::jsonb else cur.zones end;
  v_note := case when p_run ? 'note' then nullif(btrim(coalesce(p_run->>'note', '')), '') when fresh then null else cur.note end;
  if v_cut > v_tr then raise exception 'the transplant day is before the clone cut'; end if;
  if v_tr > v_flip then raise exception 'the flip is before the transplant day'; end if;
  if v_cut > v_flip then raise exception 'the flip is before the clone cut'; end if;
  insert into public.cult_runs as r (room_id, run_key, flip_on, flip_at, cut_by, transplant_on, plants_per_light, zones, note,
                                     created_at, created_by, updated_at, updated_by)
  values (p_room, k, v_flip, case when v_flip is null then null when p_run ? 'flip_on' then now() else cur.flip_at end,
          v_cut, v_tr, v_ppl, v_zones, v_note, now(), who, now(), who)
  on conflict (room_id, run_key) do update set
    flip_on = excluded.flip_on, flip_at = excluded.flip_at, cut_by = excluded.cut_by, transplant_on = excluded.transplant_on,
    plants_per_light = excluded.plants_per_light, zones = excluded.zones, note = excluded.note,
    created_at = case when r.deleted_at is null then r.created_at else excluded.created_at end,
    created_by = case when r.deleted_at is null then r.created_by else excluded.created_by end,
    updated_at = now(), updated_by = excluded.updated_by, deleted_at = null, deleted_by = null
  returning * into saved;
  -- the run's flip is kept, to put back, as a room's is (cult_room_set)
  if current_setting('cult.schedule_save', true) is distinct from '1' then
    perform public.cult_task_log(nextval('public.cult_task_batch'), 'run', null, (select site from public.cult_rooms where id = p_room), p_room, 'edit',
      jsonb_build_object('run_key', k, 'flip_on', case when not fresh then cur.flip_on end), jsonb_build_object('run_key', k, 'flip_on', saved.flip_on));
  end if;
  return to_jsonb(saved) - 'deleted_at' - 'deleted_by';
end $$;
revoke all on function public.cult_run_save(text, jsonb) from public, anon;
grant execute on function public.cult_run_save(text, jsonb) to authenticated;

-- delete one run of a room. The row is kept, marked deleted; the reply is the run as it was, so the page can offer Undo.
create or replace function public.cult_run_delete(p_room text, p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare gone public.cult_runs;
begin
  if not public.cult_can_edit() then raise exception 'not allowed'; end if;
  update public.cult_runs set deleted_at = now(), deleted_by = public.cult_jwt_email()
   where room_id = p_room and run_key = p_key and deleted_at is null
  returning * into gone;
  if not found then raise exception 'no such run'; end if;
  return to_jsonb(gone) - 'deleted_at' - 'deleted_by';
end $$;
revoke all on function public.cult_run_delete(text, text) from public, anon;
grant execute on function public.cult_run_delete(text, text) to authenticated;

-- questions for the crew (the Alerts page; Gianni, 2026-11-27: "we could potentially add these open question to an Alerts
-- Page?", then "Yes, build it"): what only the people in the rooms know, added by Claude or Gianni by SQL and answered on the
-- page by any Wizard Trees account (cult_question_answer; an empty answer opens the question again). A lights question
-- is answered with the room's light hours (cult_room_set's lights), then its answer is written here.
create table if not exists public.cult_questions (
  id          bigint generated always as identity primary key,
  room_id     text references public.cult_rooms(id) on delete cascade,
  site        text check (site in ('S', 'F', 'I', 'O')),
  kind        text not null default 'text' check (kind in ('text', 'lights')),
  veg         boolean not null default false,   -- about veg work (clones, moms, the veg rooms): shown to people on veg alerts only
  question    text not null check (length(question) between 1 and 1000),
  why         text check (length(why) <= 1000),
  answer      text check (length(answer) <= 2000),
  answered_by text,
  answered_at timestamptz,
  created_at  timestamptz not null default now(),
  created_by  text,
  closed_at   timestamptz
);
alter table public.cult_questions enable row level security;
alter table public.cult_questions add column if not exists veg boolean not null default false;
drop policy if exists cult_questions_select on public.cult_questions;
create policy cult_questions_select on public.cult_questions for select to authenticated using (public.cult_can_view() and closed_at is null and (room_id = any((select public.cult_my_rooms())::text[]) or (room_id is null and (site is null or site = any((select public.cult_my_sites())::text[])))));
revoke insert, update, delete on table public.cult_questions from anon, authenticated;
grant select on table public.cult_questions to authenticated;

create or replace function public.cult_question_answer(p_id bigint, p_answer text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a text := nullif(btrim(coalesce(p_answer, '')), '');
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if a is not null and length(a) > 2000 then raise exception 'an answer is up to 2000 characters'; end if;
  update public.cult_questions set answer = a,
    answered_by = case when a is null then null else public.cult_jwt_email() end,
    answered_at = case when a is null then null else now() end
   where id = p_id and closed_at is null;
  if not found then raise exception 'no such question'; end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_question_answer(bigint, text) from public, anon;
grant execute on function public.cult_question_answer(bigint, text) to authenticated;

-- saves stay inside the saver's facilities (2026-12-02): every save from the page goes through a cult_* function, and these
-- triggers check the row's room, facility or license against the caller's; jobs and seeds, with no signed-in caller, and
-- admins aren't checked. A guest (cult_access.guest) saves nothing at all.
create or replace function public.cult_scope_row_ok(p_table text, j jsonb) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_table = 'cult_checklist_ticks' then
    return exists (select 1 from public.cult_checklists l where l.id = (j->>'list_id')::bigint and l.site = any(public.cult_my_sites()));
  end if;
  if p_table = 'cult_rooms' then return (j->>'site') = any(public.cult_my_sites()); end if;
  if j->>'room_id' is not null then return (j->>'room_id') = any(public.cult_my_rooms()); end if;
  if j->>'license' is not null then return (j->>'license') = any(public.cult_my_licenses()); end if;
  if j->>'site' is not null then return (j->>'site') = any(public.cult_my_sites()); end if;
  return true;
end $$;
revoke all on function public.cult_scope_row_ok(text, jsonb) from public, anon, authenticated;
create or replace function public.cult_scope_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.cult_admin_of(auth.uid()) then
    if public.cult_guest() then raise exception 'View only: nothing is saved'; end if;
    if tg_op <> 'INSERT' and not public.cult_scope_row_ok(tg_table_name, to_jsonb(old)) then raise exception 'That room or facility isn''t one of yours'; end if;
    if tg_op <> 'DELETE' and not public.cult_scope_row_ok(tg_table_name, to_jsonb(new)) then raise exception 'That room or facility isn''t one of yours'; end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.cult_scope_guard() from public, anon, authenticated;
do $$ declare t text; begin
  foreach t in array array['cult_rooms', 'cult_zones', 'cult_task_done', 'cult_room_tasks', 'cult_runoff', 'cult_runs', 'cult_strain_codes', 'cult_questions'] loop
    execute format('create or replace trigger cult_scope_guard before insert or update or delete on public.%I for each row execute function public.cult_scope_guard()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- after a harvest (2026-12-02)
-- Gianni, after a meeting with Raul (head grower): "the sheet notices when a harvest has happened any empties the room -> an
-- email is sent to Raul with a link that takes him to that rooms strain section to set up a new room". Every hour
-- cult_harvest_check() finds each switched-on room Metrc shows harvested in the last 14 days, with nothing in flower and no
-- zones saved by a person since (the page shows its zones empty then, zonesLast), and makes one notice for that harvest; the
-- cult-notify edge function emails it (job 'harvest') to cult_harvest_recipients with a link to the room's Strains panel
-- (#room=<id>&strains) and marks it sent. A notice not sent is tried again each hour, 5 tries at most, for 2 days.
create table if not exists public.cult_harvest_recipients (
  email    text primary key check (email ~ '^[a-z0-9._%+-]+@wizardtrees\.com$'),
  active   boolean not null default true,
  added_at timestamptz not null default now()
);
alter table public.cult_harvest_recipients enable row level security;
revoke all on table public.cult_harvest_recipients from anon, authenticated;
create table if not exists public.cult_harvest_notices (
  id          bigserial primary key,
  room_id     text not null references public.cult_rooms(id) on delete cascade,
  harvest_day date not null,
  plants      int,
  made_at     timestamptz not null default now(),
  tries       int not null default 0,
  sent_at     timestamptz,
  sent_to     text[],
  note        text,   -- set: not emailed (a harvest from before this started)
  unique (room_id, harvest_day)
);
alter table public.cult_harvest_notices enable row level security;
revoke all on table public.cult_harvest_notices from anon, authenticated;
-- the switch (Gianni, 2026-12-02, through another session: "Since this feature is just being added today, no one should receive
-- any notification yet"): emails_from null is off, nothing is emailed or noted; set to a day, only harvests from that day on are
-- emailed (so turning it on never sends older ones)
create table if not exists public.cult_harvest_settings (
  id          boolean primary key default true check (id),
  emails_from date,
  updated_at  timestamptz not null default now()
);
alter table public.cult_harvest_settings enable row level security;
revoke all on table public.cult_harvest_settings from anon, authenticated;
insert into public.cult_harvest_settings (id, emails_from) values (true, null) on conflict (id) do nothing;
create or replace function public.cult_harvest_due() returns table (room_id text, harvest_day date, plants int)
language sql stable security definer set search_path = public as $$
  with m as (
    select r.id, max(p.day) filter (where p.state = 'harvested') as hv, coalesce(sum(p.plants) filter (where p.state = 'flowering'), 0) as fl
      from public.cult_rooms r left join public.cult_metrc_plants p on p.license = r.license and p.location = r.metrc_location
     where r.active group by r.id)
  select m.id, m.hv, (select sum(p.plants)::int from public.cult_metrc_plants p join public.cult_rooms r on r.license = p.license and r.metrc_location = p.location
                       where r.id = m.id and p.state = 'harvested' and p.day = m.hv)
    from m
   where m.hv is not null and m.fl = 0 and m.hv >= (now() at time zone 'America/Los_Angeles')::date - 14
     and m.hv >= date '2026-12-02'   -- never a harvest from before the app was in use (Gianni: "we shouldn't be sending stuff for older things")
     and m.hv >= (select s.emails_from from public.cult_harvest_settings s where s.id)   -- off (null): none
     and not exists (select 1 from public.cult_zones z where z.room_id = m.id
                      and (z.updated_at at time zone 'America/Los_Angeles')::date >= m.hv and coalesce(z.updated_by, '') !~* '^seed');
$$;
revoke all on function public.cult_harvest_due() from public, anon, authenticated;
create or replace function public.cult_harvest_check() returns int
language plpgsql security definer set search_path = public as $$
declare d record; nid bigint; n int := 0;
begin
  if (select s.emails_from from public.cult_harvest_settings s where s.id) is null then return 0; end if;   -- switched off
  for d in select * from public.cult_harvest_due() loop
    nid := null;
    insert into public.cult_harvest_notices (room_id, harvest_day, plants) values (d.room_id, d.harvest_day, d.plants)
    on conflict (room_id, harvest_day) do nothing returning id into nid;
    if nid is not null then perform public.cult_notify('harvest', nid); n := n + 1; end if;
  end loop;
  for nid in select x.id from public.cult_harvest_notices x where x.sent_at is null and x.note is null and x.made_at > now() - interval '2 days'
               and (x.tries between 1 and 4 or (x.tries = 0 and x.made_at < now() - interval '1 hour')) loop
    perform public.cult_notify('harvest', nid); n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.cult_harvest_check() from public, anon, authenticated;
select cron.schedule('cult-harvest-check', '23 * * * *', $cron$select public.cult_harvest_check()$cron$);
-- the harvests the email went out for, as the page reads them (Gianni, 2026-12-02, of 15th Room A's 11/29 harvest, emailed to
-- Raul by hand that day: "the Room A thing hasn't been completed yet"): someone was asked to enter that room's next run, so
-- Alerts lists it until its strains are entered, whatever the harvest's day. Only the rooms the caller sees; never who it
-- went to (sent_to stays on the server).
create or replace function public.cult_harvest_emailed() returns table (room_id text, harvest_day date, sent_at timestamptz)
language sql stable security definer set search_path = public as $$
  select n.room_id, n.harvest_day, n.sent_at from public.cult_harvest_notices n
   where n.sent_at is not null and public.cult_can_view() and n.room_id = any(public.cult_my_rooms());
$$;
revoke all on function public.cult_harvest_emailed() from public, anon;
grant execute on function public.cult_harvest_emailed() to authenticated;

-- ---------------------------------------------------------------- answers to alerts (2026-12-02)
-- Gianni, of Alerts: "we need to add some obvious response options to the alerts", e.g. an empty room's "no readings are
-- expected". One row per alert of a room (akey: what the alert is and its episode, made by the page, so a new episode is a
-- new alert): In progress (someone is on it) or set aside ('dismissed': "Not an issue", "No readings expected"), with who and
-- when. Undo sets it open again (the row is kept). Saved only through cult_alert_respond, by people who may check off tasks,
-- in their own facilities (cult_scope_guard); read by anyone who can open those rooms.
create table if not exists public.cult_alert_responses (
  room_id  text not null references public.cult_rooms(id) on delete cascade,
  akey     text not null check (length(akey) between 1 and 200),
  status   text not null check (status in ('open', 'progress', 'dismissed')),
  reason   text check (length(reason) <= 60),
  text     text check (length(text) <= 500),
  resp_by  text,
  resp_at  timestamptz not null default now(),
  primary key (room_id, akey)
);
alter table public.cult_alert_responses enable row level security;
drop policy if exists cult_alert_responses_select on public.cult_alert_responses;
create policy cult_alert_responses_select on public.cult_alert_responses for select to authenticated using (public.cult_can_view() and room_id = any((select public.cult_my_rooms())::text[]));
revoke insert, update, delete on table public.cult_alert_responses from anon, authenticated;
grant select on table public.cult_alert_responses to authenticated;
create or replace trigger cult_scope_guard before insert or update or delete on public.cult_alert_responses for each row execute function public.cult_scope_guard();

create or replace function public.cult_alert_respond(p_room text, p_key text, p_status text, p_reason text default null, p_text text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.cult_rooms where id = p_room) then raise exception 'no such room'; end if;
  if coalesce(length(p_key), 0) not between 1 and 200 then raise exception 'an alert key is 1 to 200 characters'; end if;
  if coalesce(p_status, '') not in ('open', 'progress', 'dismissed') then raise exception 'status must be open, progress or dismissed'; end if;
  insert into public.cult_alert_responses as a (room_id, akey, status, reason, text, resp_by, resp_at)
  values (p_room, p_key, p_status, case when p_status = 'dismissed' then left(nullif(btrim(coalesce(p_reason, '')), ''), 60) end,
          left(nullif(btrim(coalesce(p_text, '')), ''), 500), public.cult_jwt_email(), now())
  on conflict (room_id, akey) do update set status = excluded.status, reason = excluded.reason,
    text = coalesce(excluded.text, a.text), resp_by = excluded.resp_by, resp_at = excluded.resp_at;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_alert_respond(text, text, text, text, text) from public, anon;
grant execute on function public.cult_alert_respond(text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------- the day each alert was first seen (2026-12-03)
-- Gianni, of Alerts: "there should probably be dates here right, like when did these alerts show up?". An alert with its own
-- start (a harvest, a task's day, a runoff day, Growlink's last reading) shows that; any other shows the first time the app
-- saw it, kept here once and never changed (akey: the alert and what makes it the same alert, made by the page). Noted only
-- through cult_alert_seen_add, except for evaluation viewers (the page notes an alert the first time it counts or draws it),
-- in their own facilities (cult_scope_guard); read by anyone who can open those rooms.
create table if not exists public.cult_alert_seen (
  room_id    text not null references public.cult_rooms(id) on delete cascade,
  akey       text not null check (length(akey) between 1 and 200),
  first_seen timestamptz not null default now(),
  primary key (room_id, akey)
);
alter table public.cult_alert_seen enable row level security;
drop policy if exists cult_alert_seen_select on public.cult_alert_seen;
create policy cult_alert_seen_select on public.cult_alert_seen for select to authenticated using (public.cult_can_view() and room_id = any((select public.cult_my_rooms())::text[]));
revoke insert, update, delete on table public.cult_alert_seen from anon, authenticated;
grant select on table public.cult_alert_seen to authenticated;
create or replace trigger cult_scope_guard before insert or update or delete on public.cult_alert_seen for each row execute function public.cult_scope_guard();

create or replace function public.cult_alert_seen_add(p_room text, p_keys text[])
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.cult_can_view() or public.cult_eval_viewer() then raise exception 'not allowed'; end if;
  if not exists (select 1 from public.cult_rooms where id = p_room) then raise exception 'no such room'; end if;
  if coalesce(array_length(p_keys, 1), 0) not between 1 and 100 then raise exception '1 to 100 keys'; end if;
  if exists (select 1 from unnest(p_keys) k where coalesce(length(k), 0) not between 1 and 200) then raise exception 'a key is 1 to 200 characters'; end if;
  insert into public.cult_alert_seen (room_id, akey) select distinct p_room, k from unnest(p_keys) k
  on conflict (room_id, akey) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.cult_alert_seen_add(text, text[]) from public, anon;
grant execute on function public.cult_alert_seen_add(text, text[]) to authenticated;

notify pgrst, 'reload schema';
