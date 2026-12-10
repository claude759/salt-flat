-- Cultivation app: the veg rooms' maps (Gianni, 2026-12-10: "Can we make the veg room pages look a bit more like the grow room
-- where we can see the shape of the room and what strains are in there", then "Yes, build it" to the mockup).
-- Applied from Gianni's Mac (node ~/claude-sql/run-sql-ca.mjs supabase/cult-veg-maps.sql), never by the Pipeline deploy. Safe to
-- run again. The maps themselves (each room's outline, doors and tables, traced from the premises diagrams) are seeded from
-- ~/claude-sql/pending, never from this repo: no floor plans in the public repo or page.
--
-- cult_veg_maps: a veg room's map, one row per room: its facility, name, order on the Veg page, the Metrc locations it holds
--   (Metrc has no zones or tables in veg, only rooms), its layout in feet (outline, doors, tables, and the floor its clones fill
--   when no tables are drawn) and which strains the crew put on which table (placements: [{t: table number, s: Metrc's strain,
--   or 'Moms' for the room's mothers}]). Read by the people of that facility; changed only through cult_veg_map_set and
--   cult_veg_map_restore, by people who set up rooms (cult_can_edit) at that facility (cult_scope_guard).
-- cult_veg_map_edits: every save and restore, with the tables and placements before and after, who and when. Read by the
--   people of that facility (the page's History); never changed or deleted by the page.

create table if not exists public.cult_veg_maps (
  id text primary key check (id ~ '^[SFIO]-[a-z0-9]{1,12}$'),
  site text not null check (site in ('S', 'F', 'I', 'O')),
  name text not null check (length(name) between 1 and 40),
  sort int not null default 0,
  metrc_locations text[] not null default '{}',
  layout jsonb check (layout is null or jsonb_typeof(layout) = 'object'),
  placements jsonb not null default '[]'::jsonb check (jsonb_typeof(placements) = 'array'),
  updated_by text,
  updated_at timestamptz,
  constraint cult_veg_maps_site_id check (id like site || '-%')
);

create table if not exists public.cult_veg_map_edits (
  id bigint generated always as identity primary key,
  map_id text not null references public.cult_veg_maps(id),
  site text not null,   -- its map's, kept here so the read rule and cult_scope_guard see it
  what text not null check (what in ('save', 'restore')),
  restore_of bigint,    -- a restore: the change it put back (0: the map as first traced)
  before jsonb not null,   -- {tables, placements}
  after jsonb not null,
  edited_by text,
  edited_at timestamptz not null default now()
);
create index if not exists cult_veg_map_edits_map on public.cult_veg_map_edits (map_id, id);

alter table public.cult_veg_maps enable row level security;
revoke all on table public.cult_veg_maps from anon, authenticated;
grant select on table public.cult_veg_maps to authenticated;
drop policy if exists cult_veg_maps_select on public.cult_veg_maps;
create policy cult_veg_maps_select on public.cult_veg_maps for select to authenticated
  using (public.cult_can_view() and site = any((select public.cult_my_sites())::text[]));
alter table public.cult_veg_map_edits enable row level security;
revoke all on table public.cult_veg_map_edits from anon, authenticated;
grant select on table public.cult_veg_map_edits to authenticated;
drop policy if exists cult_veg_map_edits_select on public.cult_veg_map_edits;
create policy cult_veg_map_edits_select on public.cult_veg_map_edits for select to authenticated
  using (public.cult_can_view() and site = any((select public.cult_my_sites())::text[]));
create or replace trigger cult_scope_guard before insert or update or delete on public.cult_veg_maps
  for each row execute function public.cult_scope_guard();
create or replace trigger cult_scope_guard before insert or update or delete on public.cult_veg_map_edits
  for each row execute function public.cult_scope_guard();

-- the tables as the page sent them, checked: up to 40, each a number 1 to 99 (once), a place inside the room and a size of 0.5 to
-- 120 feet each way. A table keeps the lights traced for it (they hang where the lighting diagram puts them); a new one has none.
create or replace function public.cult_veg_tables_ok(p_layout jsonb, p_tables jsonb) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  rw numeric := (p_layout->>'w')::numeric; rh numeric := (p_layout->>'h')::numeric;
  t jsonb; old jsonb; out jsonb := '[]'::jsonb; seen numeric[] := '{}'; n numeric; x numeric; y numeric; w numeric; h numeric;
begin
  if rw is null or rh is null or rw <= 0 or rh <= 0 then raise exception 'This veg room has no map yet'; end if;
  if p_tables is null or jsonb_typeof(p_tables) <> 'array' then raise exception 'The tables are a list'; end if;
  if jsonb_array_length(p_tables) > 40 then raise exception 'A veg room holds up to 40 tables'; end if;
  for t in select value from jsonb_array_elements(p_tables) loop
    if jsonb_typeof(t) <> 'object' or coalesce(jsonb_typeof(t->'n'), '') <> 'number' or coalesce(jsonb_typeof(t->'x'), '') <> 'number'
       or coalesce(jsonb_typeof(t->'y'), '') <> 'number' or coalesce(jsonb_typeof(t->'w'), '') <> 'number' or coalesce(jsonb_typeof(t->'h'), '') <> 'number' then
      raise exception 'Each table needs its number, place and size';
    end if;
    n := (t->>'n')::numeric;
    if n <> trunc(n) or n < 1 or n > 99 then raise exception 'Table numbers are 1 to 99'; end if;
    if n = any(seen) then raise exception 'Table % is on the list twice', n; end if;
    seen := seen || n;
    w := round((t->>'w')::numeric, 2); h := round((t->>'h')::numeric, 2);
    if w < 0.5 or w > 120 or h < 0.5 or h > 120 then raise exception 'Table % must be 0.5 to 120 feet each way', n; end if;
    x := round((t->>'x')::numeric, 2); y := round((t->>'y')::numeric, 2);
    if x < -1 or y < -1 or x + w > rw + 1 or y + h > rh + 1 then raise exception 'Table % is outside the room', n; end if;
    old := (select o.value from jsonb_array_elements(case when jsonb_typeof(p_layout->'tables') = 'array' then p_layout->'tables' else '[]'::jsonb end) o
             where jsonb_typeof(o.value) = 'object' and o.value->>'n' ~ '^\d+(\.0+)?$' and (o.value->>'n')::numeric = n limit 1);
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('n', n::int, 'x', x, 'y', y, 'w', w, 'h', h,
      'lights', old->'lights', 'light_spots', old->'light_spots', 'light_kinds', old->'light_kinds')));
  end loop;
  return out;
end $$;
revoke all on function public.cult_veg_tables_ok(jsonb, jsonb) from public, anon, authenticated;

-- the strains on tables as the page sent them, checked: up to 300 lines, each a table on the map and a strain (1 to 80
-- characters, or 'Moms'); a strain twice on one table counts once. Kept in the crew's order.
create or replace function public.cult_veg_places_ok(p_tables jsonb, p_places jsonb) returns jsonb
language plpgsql immutable set search_path = public as $$
declare
  nums int[] := (select coalesce(array_agg((v->>'n')::int), '{}') from jsonb_array_elements(p_tables) v);
  p jsonb; tn numeric; s text; k text; keys text[] := '{}'; out jsonb := '[]'::jsonb;
begin
  if p_places is null or jsonb_typeof(p_places) <> 'array' then raise exception 'The strains on tables are a list'; end if;
  if jsonb_array_length(p_places) > 300 then raise exception 'Up to 300 strains on tables'; end if;
  for p in select value from jsonb_array_elements(p_places) loop
    if jsonb_typeof(p) <> 'object' or coalesce(jsonb_typeof(p->'t'), '') <> 'number' or coalesce(jsonb_typeof(p->'s'), '') <> 'string' then
      raise exception 'Each line is a table and a strain';
    end if;
    tn := (p->>'t')::numeric;
    if tn <> trunc(tn) or not (tn::int = any(nums)) then raise exception 'There is no table % on the map', p->>'t'; end if;
    s := regexp_replace(btrim(p->>'s'), '\s+', ' ', 'g');
    if s = '' or length(s) > 80 or public.cult_name_key(s) = '' then raise exception 'A strain is 1 to 80 characters'; end if;
    k := tn::int || '|' || public.cult_name_key(s);
    if k = any(keys) then continue; end if;
    keys := keys || k;
    out := out || jsonb_build_array(jsonb_build_object('t', tn::int, 's', s));
  end loop;
  return out;
end $$;
revoke all on function public.cult_veg_places_ok(jsonb, jsonb) from public, anon, authenticated;

-- save a veg room's tables and the strains on them; the change is kept in cult_veg_map_edits (a save that changes nothing
-- keeps nothing)
create or replace function public.cult_veg_map_set(p_id text, p_tables jsonb, p_placements jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text := public.cult_jwt_email(); m public.cult_veg_maps; tabs jsonb; pl jsonb; was jsonb;
begin
  if not public.cult_can_edit() then raise exception 'Only people who set up rooms change a veg room''s tables'; end if;
  select * into m from public.cult_veg_maps where id = p_id for update;
  if m.id is null then raise exception 'No such veg room'; end if;
  if m.layout is null then raise exception 'This veg room has no map yet'; end if;
  tabs := public.cult_veg_tables_ok(m.layout, p_tables);
  pl := public.cult_veg_places_ok(tabs, p_placements);
  was := case when jsonb_typeof(m.layout->'tables') = 'array' then m.layout->'tables' else '[]'::jsonb end;
  if tabs = was and pl = m.placements then return jsonb_build_object('ok', true, 'same', true); end if;
  update public.cult_veg_maps set layout = jsonb_set(m.layout, '{tables}', tabs), placements = pl, updated_by = who, updated_at = now()
   where id = p_id;
  insert into public.cult_veg_map_edits (map_id, site, what, before, after, edited_by)
  values (p_id, m.site, 'save', jsonb_build_object('tables', was, 'placements', m.placements), jsonb_build_object('tables', tabs, 'placements', pl), who);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_veg_map_set(text, jsonb, jsonb) from public, anon;
grant execute on function public.cult_veg_map_set(text, jsonb, jsonb) to authenticated;

-- put a veg room's tables and strains back as they were right after one change (p_edit), or as first traced (0: before its
-- first change). The room's outline and doors stay as they are; the restore is itself a change in the history.
create or replace function public.cult_veg_map_restore(p_id text, p_edit bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text := public.cult_jwt_email(); m public.cult_veg_maps; e public.cult_veg_map_edits; v jsonb; was jsonb;
begin
  if not public.cult_can_edit() then raise exception 'Only people who set up rooms change a veg room''s tables'; end if;
  select * into m from public.cult_veg_maps where id = p_id for update;
  if m.id is null then raise exception 'No such veg room'; end if;
  if m.layout is null then raise exception 'This veg room has no map yet'; end if;
  if coalesce(p_edit, 0) = 0 then
    select * into e from public.cult_veg_map_edits where map_id = p_id order by id limit 1;
    if e.id is null then raise exception 'This map hasn''t been changed'; end if;
    v := e.before;
  else
    select * into e from public.cult_veg_map_edits where map_id = p_id and id = p_edit;
    if e.id is null then raise exception 'No such change'; end if;
    v := e.after;
  end if;
  v := jsonb_build_object('tables', case when jsonb_typeof(v->'tables') = 'array' then v->'tables' else '[]'::jsonb end,
    'placements', case when jsonb_typeof(v->'placements') = 'array' then v->'placements' else '[]'::jsonb end);
  was := case when jsonb_typeof(m.layout->'tables') = 'array' then m.layout->'tables' else '[]'::jsonb end;
  update public.cult_veg_maps set layout = jsonb_set(m.layout, '{tables}', v->'tables'), placements = v->'placements', updated_by = who, updated_at = now()
   where id = p_id;
  insert into public.cult_veg_map_edits (map_id, site, what, restore_of, before, after, edited_by)
  values (p_id, m.site, 'restore', coalesce(p_edit, 0), jsonb_build_object('tables', was, 'placements', m.placements), v, who);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_veg_map_restore(text, bigint) from public, anon;
grant execute on function public.cult_veg_map_restore(text, bigint) to authenticated;
