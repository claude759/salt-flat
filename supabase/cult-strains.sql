-- Cultivation app: the strain catalog and pheno hunts (Gianni, 2026-12-10, of Scotti's "Can we have a area for strain catalog
-- and pheno hunts that are actively going on": "We need to add a page called strains (it should show all strains currently
-- growing whether that's in flower or veg). But we also need to do something to track pheno hunts").
-- Applied from Gianni's Mac (node ~/claude-sql/run-sql-ca.mjs supabase/cult-strains.sql), never by the Pipeline deploy. Safe to
-- run again. The genetics themselves (the sheet's GENETICS 3.0 list and its hunts) are seeded from ~/claude-sql/pending, never
-- from this repo.
--
-- cult_strains: the catalog, one row per strain the company keeps: its name, Metrc code, cross, finish weeks, status (heavy
--   rotation, light rotation, seasonal, breeding, testing, kill), the other names Metrc and the crew give it, and notes. Every
--   facility shares it; anyone who may open the app reads it; people who set up rooms (cult_can_edit) change it.
-- cult_hunts: a pheno hunt, one row per cross popped from seed (its facility, seeds, the day they were popped, the Metrc names
--   its plants go by, active or done, notes). cult_phenos: its seedlings by number (#1 ...), each growing, rerun, fast track,
--   keeper or kill, with notes and the catalog strain a keeper became. Read by the people of that facility; changed by those
--   who may check off tasks there (cult_can_work: the growers who run the hunt).
-- Every add, change, removal and put back keeps the row as it was before and after in cult_strain_edits (read from Gianni's
-- Mac). Removing hides a row; it can be put back. Nothing is ever deleted.

-- a name as one key: "King Tide 3" = "Kingtide 3" = "KING TIDE #3" (the page's CM.key)
create or replace function public.cult_name_key(s text) returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(s, ''), '[^A-Za-z0-9]', '', 'g'));
$$;
grant execute on function public.cult_name_key(text) to authenticated;

create table if not exists public.cult_strains (
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 1 and 60),
  code text check (code ~ '^\d{3,6}$'),
  cross_of text check (length(cross_of) <= 120),
  finish_weeks numeric(3, 1) check (finish_weeks between 4 and 20),
  status text check (status in ('heavy', 'light', 'seasonal', 'breeding', 'testing', 'kill')),
  aliases text[] not null default '{}',
  notes text check (length(notes) <= 1000),
  created_by text, created_at timestamptz not null default now(),
  updated_by text, updated_at timestamptz,
  deleted_by text, deleted_at timestamptz
);
create unique index if not exists cult_strains_code on public.cult_strains (code) where deleted_at is null and code is not null;
create unique index if not exists cult_strains_name on public.cult_strains (public.cult_name_key(name)) where deleted_at is null;

create table if not exists public.cult_hunts (
  id bigint generated always as identity primary key,
  site text not null,
  name text not null check (length(name) between 1 and 80),
  seeds int check (seeds between 1 and 5000),
  popped date,
  metrc text[] not null default '{}',
  status text not null default 'active' check (status in ('active', 'done')),
  notes text check (length(notes) <= 1000),
  created_by text, created_at timestamptz not null default now(),
  updated_by text, updated_at timestamptz,
  deleted_by text, deleted_at timestamptz
);
create index if not exists cult_hunts_site on public.cult_hunts (site);

create table if not exists public.cult_phenos (
  id bigint generated always as identity primary key,
  hunt_id bigint not null references public.cult_hunts(id),
  site text not null,   -- its hunt's, kept here so the read rule and cult_scope_guard see it
  num int not null check (num between 1 and 999),
  stage text not null default 'growing' check (stage in ('growing', 'rerun', 'fast', 'keeper', 'kill')),
  notes text check (length(notes) <= 1000),
  strain_id bigint references public.cult_strains(id),
  created_by text, created_at timestamptz not null default now(),
  updated_by text, updated_at timestamptz,
  deleted_by text, deleted_at timestamptz
);
create unique index if not exists cult_phenos_num on public.cult_phenos (hunt_id, num) where deleted_at is null;
create index if not exists cult_phenos_hunt on public.cult_phenos (hunt_id);

create table if not exists public.cult_strain_edits (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('strain', 'hunt', 'pheno')),
  row_id bigint not null,
  before jsonb,           -- null: it was added
  after jsonb not null,
  edited_by text,
  edited_at timestamptz not null default now()
);
create index if not exists cult_strain_edits_row on public.cult_strain_edits (kind, row_id);
alter table public.cult_strain_edits enable row level security;   -- no rules: read from Gianni's Mac
revoke all on table public.cult_strain_edits from anon, authenticated;

-- reads: the catalog by anyone who may open the app, hunts and phenos by the people of their facility. A removed row is read
-- only by those who may put it back.
alter table public.cult_strains enable row level security;
revoke all on table public.cult_strains from anon, authenticated;
grant select on table public.cult_strains to authenticated;
drop policy if exists cult_strains_select on public.cult_strains;
create policy cult_strains_select on public.cult_strains for select to authenticated
  using (public.cult_can_view() and (deleted_at is null or public.cult_can_edit()));
alter table public.cult_hunts enable row level security;
revoke all on table public.cult_hunts from anon, authenticated;
grant select on table public.cult_hunts to authenticated;
drop policy if exists cult_hunts_select on public.cult_hunts;
create policy cult_hunts_select on public.cult_hunts for select to authenticated
  using (public.cult_can_view() and site = any((select public.cult_my_sites())::text[]) and (deleted_at is null or public.cult_can_work()));
alter table public.cult_phenos enable row level security;
revoke all on table public.cult_phenos from anon, authenticated;
grant select on table public.cult_phenos to authenticated;
drop policy if exists cult_phenos_select on public.cult_phenos;
create policy cult_phenos_select on public.cult_phenos for select to authenticated
  using (public.cult_can_view() and site = any((select public.cult_my_sites())::text[]) and (deleted_at is null or public.cult_can_work()));
create or replace trigger cult_scope_guard before insert or update or delete on public.cult_hunts
  for each row execute function public.cult_scope_guard();
create or replace trigger cult_scope_guard before insert or update or delete on public.cult_phenos
  for each row execute function public.cult_scope_guard();

-- the change log's copy of a row: what a person typed and decided, not who or when
create or replace function public.cult_strain_snap(j jsonb) returns jsonb language sql immutable as $$
  select j - 'created_by' - 'created_at' - 'updated_by' - 'updated_at' - 'deleted_by';
$$;
revoke all on function public.cult_strain_snap(jsonb) from public, anon, authenticated;

-- a list of names (other names of a strain, a hunt's Metrc names): trimmed, one space, none empty, each key once, the
-- strain's own name left out
create or replace function public.cult_name_list(p jsonb, p_skip text, p_max int, p_what text) returns text[]
language plpgsql immutable as $$
declare a text; k text; seen text[] := '{}'; out_ text[] := '{}';
begin
  if p is null or jsonb_typeof(p) = 'null' then return '{}'; end if;
  if jsonb_typeof(p) <> 'array' then raise exception '% is a list', p_what; end if;
  for a in select regexp_replace(btrim(x), '\s+', ' ', 'g') from jsonb_array_elements_text(p) x loop
    k := public.cult_name_key(a);
    continue when k = '' or k = any(seen) or k = public.cult_name_key(p_skip);
    if length(a) > 80 then raise exception 'Each of the % is up to 80 characters', lower(p_what); end if;
    seen := seen || k; out_ := out_ || a;
  end loop;
  if coalesce(array_length(out_, 1), 0) > p_max then raise exception 'Up to % %', p_max, lower(p_what); end if;
  return out_;
end $$;
revoke all on function public.cult_name_list(jsonb, text, int, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- the catalog
-- a name or another name already on another strain (removed ones aside): its name, else null
create or replace function public.cult_strain_taken(p_names text[], p_code text, p_id bigint) returns text
language plpgsql stable security definer set search_path = public as $$
declare a text; o public.cult_strains;
begin
  if p_code is not null then
    select * into o from public.cult_strains s where s.deleted_at is null and s.id is distinct from p_id and s.code = p_code limit 1;
    if o.id is not null then return format('Code %s is already %s', p_code, o.name); end if;
  end if;
  foreach a in array p_names loop
    select * into o from public.cult_strains s where s.deleted_at is null and s.id is distinct from p_id
       and (public.cult_name_key(s.name) = public.cult_name_key(a) or exists (select 1 from unnest(s.aliases) z where public.cult_name_key(z) = public.cult_name_key(a)))
     limit 1;
    if o.id is not null then
      return case when public.cult_name_key(o.name) = public.cult_name_key(a) then format('%s is already on the list', o.name)
        else format('%s is already another name of %s', a, o.name) end;
    end if;
  end loop;
  return null;
end $$;
revoke all on function public.cult_strain_taken(text[], text, bigint) from public, anon, authenticated;

-- a strain added (no id) or changed (only the fields sent change)
create or replace function public.cult_strain_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  who text := public.cult_jwt_email(); v_id bigint; x public.cult_strains; m jsonb; saved public.cult_strains;
  nm text; cd text; cr text; fw numeric; st text; nt text; al text[]; taken text;
begin
  if not public.cult_can_edit() then raise exception 'Only people who set up rooms change the strain list'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save'; end if;
  if coalesce(p->>'id', '') !~ '^\d*$' then raise exception 'No such strain'; end if;
  v_id := nullif(p->>'id', '')::bigint;
  if v_id is not null then
    select * into x from public.cult_strains where id = v_id and deleted_at is null for update;
    if x.id is null then raise exception 'No such strain (it may have been removed)'; end if;
    m := jsonb_build_object('name', x.name, 'code', x.code, 'cross_of', x.cross_of, 'finish_weeks', x.finish_weeks, 'status', x.status,
      'aliases', to_jsonb(x.aliases), 'notes', x.notes) || (p - 'id');
  else
    m := p - 'id';
  end if;
  nm := regexp_replace(btrim(coalesce(m->>'name', '')), '\s+', ' ', 'g');
  if nm = '' or length(nm) > 60 or public.cult_name_key(nm) = '' then raise exception 'A strain''s name is 1 to 60 characters'; end if;
  cd := nullif(btrim(coalesce(m->>'code', '')), '');
  if cd is not null and cd !~ '^\d{3,6}$' then raise exception 'A Metrc code is 3 to 6 digits'; end if;
  cr := nullif(regexp_replace(btrim(coalesce(m->>'cross_of', '')), '\s+', ' ', 'g'), '');
  if length(cr) > 120 then raise exception 'A cross is up to 120 characters'; end if;
  if m ? 'finish_weeks' and jsonb_typeof(m->'finish_weeks') not in ('number', 'null') then raise exception 'Finish is a number of weeks'; end if;
  fw := round((m->>'finish_weeks')::numeric, 1);
  if fw is not null and (fw < 4 or fw > 20) then raise exception 'Finish is 4 to 20 weeks'; end if;
  st := nullif(btrim(coalesce(m->>'status', '')), '');
  if st is not null and st not in ('heavy', 'light', 'seasonal', 'breeding', 'testing', 'kill') then raise exception 'Not a status on the list'; end if;
  nt := nullif(btrim(coalesce(m->>'notes', '')), '');
  if length(nt) > 1000 then raise exception 'Notes are up to 1,000 characters'; end if;
  al := public.cult_name_list(m->'aliases', nm, 20, 'Other names');
  taken := public.cult_strain_taken(array[nm] || al, cd, v_id);
  if taken is not null then raise exception '%', taken; end if;
  if v_id is null then
    insert into public.cult_strains (name, code, cross_of, finish_weeks, status, aliases, notes, created_by)
    values (nm, cd, cr, fw, st, al, nt, who) returning * into saved;
    insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('strain', saved.id, null, public.cult_strain_snap(to_jsonb(saved)), who);
  else
    update public.cult_strains set name = nm, code = cd, cross_of = cr, finish_weeks = fw, status = st, aliases = al, notes = nt, updated_by = who, updated_at = now()
     where id = v_id returning * into saved;
    if public.cult_strain_snap(to_jsonb(saved)) <> public.cult_strain_snap(to_jsonb(x)) then
      insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('strain', v_id, public.cult_strain_snap(to_jsonb(x)), public.cult_strain_snap(to_jsonb(saved)), who);
    end if;
  end if;
  return to_jsonb(saved);
end $$;
revoke all on function public.cult_strain_save(jsonb) from public, anon;
grant execute on function public.cult_strain_save(jsonb) to authenticated;

-- a strain removed (hidden; its phenos keep pointing at it) or put back (refused when its name or code is another strain's now)
create or replace function public.cult_strain_delete(p_id bigint, p_restore boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text := public.cult_jwt_email(); x public.cult_strains; saved public.cult_strains; taken text;
begin
  if not public.cult_can_edit() then raise exception 'Only people who set up rooms change the strain list'; end if;
  select * into x from public.cult_strains where id = p_id for update;
  if x.id is null then raise exception 'No such strain'; end if;
  if coalesce(p_restore, false) then
    if x.deleted_at is null then return to_jsonb(x); end if;
    taken := public.cult_strain_taken(array[x.name] || x.aliases, x.code, x.id);
    if taken is not null then raise exception 'Can''t put it back: %', taken; end if;
    update public.cult_strains set deleted_at = null, deleted_by = null, updated_by = who, updated_at = now() where id = p_id returning * into saved;
  else
    if x.deleted_at is not null then return to_jsonb(x); end if;
    update public.cult_strains set deleted_at = now(), deleted_by = who where id = p_id returning * into saved;
  end if;
  insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('strain', p_id, public.cult_strain_snap(to_jsonb(x)), public.cult_strain_snap(to_jsonb(saved)), who);
  return to_jsonb(saved);
end $$;
revoke all on function public.cult_strain_delete(bigint, boolean) from public, anon;
grant execute on function public.cult_strain_delete(bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- pheno hunts
-- a Metrc name already another active hunt's: that hunt's name, else null
create or replace function public.cult_hunt_taken(p_names text[], p_id bigint) returns text
language plpgsql stable security definer set search_path = public as $$
declare a text; o public.cult_hunts;
begin
  foreach a in array p_names loop
    select * into o from public.cult_hunts h where h.deleted_at is null and h.status = 'active' and h.id is distinct from p_id
       and exists (select 1 from unnest(h.metrc) z where public.cult_name_key(z) = public.cult_name_key(a)) limit 1;
    if o.id is not null then return format('%s is already the Metrc name of the %s hunt', a, o.name); end if;
  end loop;
  return null;
end $$;
revoke all on function public.cult_hunt_taken(text[], bigint) from public, anon, authenticated;

-- a hunt added (no id) or changed (only the fields sent change; moved to another facility, its phenos go with it)
create or replace function public.cult_hunt_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  who text := public.cult_jwt_email(); la date := (now() at time zone 'America/Los_Angeles')::date;
  v_id bigint; x public.cult_hunts; m jsonb; saved public.cult_hunts;
  s text; nm text; sd numeric; pd date; mt text[]; st text; nt text; taken text;
begin
  if not public.cult_can_work() then raise exception 'Only people who check off tasks record pheno hunts'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save'; end if;
  if coalesce(p->>'id', '') !~ '^\d*$' then raise exception 'No such pheno hunt'; end if;
  v_id := nullif(p->>'id', '')::bigint;
  if v_id is not null then
    select * into x from public.cult_hunts where id = v_id and deleted_at is null for update;
    if x.id is null or not (x.site = any(public.cult_my_sites())) then raise exception 'No such pheno hunt (it may have been removed)'; end if;
    m := jsonb_build_object('site', x.site, 'name', x.name, 'seeds', x.seeds, 'popped', x.popped, 'metrc', to_jsonb(x.metrc), 'status', x.status, 'notes', x.notes) || (p - 'id');
  else
    m := p - 'id';
  end if;
  s := coalesce(m->>'site', '');
  if not (s = any(public.cult_my_sites())) then raise exception 'That facility isn''t one of yours'; end if;
  nm := regexp_replace(btrim(coalesce(m->>'name', '')), '\s+', ' ', 'g');
  if nm = '' or length(nm) > 80 then raise exception 'Name the cross (up to 80 characters)'; end if;
  if m ? 'seeds' and jsonb_typeof(m->'seeds') not in ('number', 'null') then raise exception 'Seeds is a number'; end if;
  sd := (m->>'seeds')::numeric;
  if sd is not null and (sd <> trunc(sd) or sd < 1 or sd > 5000) then raise exception 'Seeds is a whole number, 1 to 5,000'; end if;
  if coalesce(m->>'popped', '') <> '' and m->>'popped' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Not a day'; end if;
  pd := nullif(m->>'popped', '')::date;
  if pd is not null and (pd > la + 1 or pd < la - 3650) then raise exception 'The day they were popped is in the last 10 years'; end if;
  st := coalesce(nullif(m->>'status', ''), 'active');
  if st not in ('active', 'done') then raise exception 'A hunt is active or done'; end if;
  nt := nullif(btrim(coalesce(m->>'notes', '')), '');
  if length(nt) > 1000 then raise exception 'Notes are up to 1,000 characters'; end if;
  mt := public.cult_name_list(m->'metrc', null, 10, 'Metrc names');
  if st = 'active' then
    taken := public.cult_hunt_taken(mt, v_id);
    if taken is not null then raise exception '%', taken; end if;
  end if;
  if v_id is null then
    insert into public.cult_hunts (site, name, seeds, popped, metrc, status, notes, created_by)
    values (s, nm, sd::int, pd, mt, st, nt, who) returning * into saved;
    insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('hunt', saved.id, null, public.cult_strain_snap(to_jsonb(saved)), who);
  else
    update public.cult_hunts set site = s, name = nm, seeds = sd::int, popped = pd, metrc = mt, status = st, notes = nt, updated_by = who, updated_at = now()
     where id = v_id returning * into saved;
    if s <> x.site then update public.cult_phenos set site = s where hunt_id = v_id; end if;
    if public.cult_strain_snap(to_jsonb(saved)) <> public.cult_strain_snap(to_jsonb(x)) then
      insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('hunt', v_id, public.cult_strain_snap(to_jsonb(x)), public.cult_strain_snap(to_jsonb(saved)), who);
    end if;
  end if;
  return to_jsonb(saved);
end $$;
revoke all on function public.cult_hunt_save(jsonb) from public, anon;
grant execute on function public.cult_hunt_save(jsonb) to authenticated;

-- a hunt removed (hidden with its phenos) or put back (refused when another active hunt has taken one of its Metrc names)
create or replace function public.cult_hunt_delete(p_id bigint, p_restore boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text := public.cult_jwt_email(); x public.cult_hunts; saved public.cult_hunts; taken text;
begin
  if not public.cult_can_work() then raise exception 'Only people who check off tasks record pheno hunts'; end if;
  select * into x from public.cult_hunts where id = p_id for update;
  if x.id is null or not (x.site = any(public.cult_my_sites())) then raise exception 'No such pheno hunt'; end if;
  if coalesce(p_restore, false) then
    if x.deleted_at is null then return to_jsonb(x); end if;
    if x.status = 'active' then
      taken := public.cult_hunt_taken(x.metrc, x.id);
      if taken is not null then raise exception 'Can''t put it back: %', taken; end if;
    end if;
    update public.cult_hunts set deleted_at = null, deleted_by = null, updated_by = who, updated_at = now() where id = p_id returning * into saved;
  else
    if x.deleted_at is not null then return to_jsonb(x); end if;
    update public.cult_hunts set deleted_at = now(), deleted_by = who where id = p_id returning * into saved;
  end if;
  insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('hunt', p_id, public.cult_strain_snap(to_jsonb(x)), public.cult_strain_snap(to_jsonb(saved)), who);
  return to_jsonb(saved);
end $$;
revoke all on function public.cult_hunt_delete(bigint, boolean) from public, anon;
grant execute on function public.cult_hunt_delete(bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- phenos
-- a pheno added (no id: hunt_id and num) or changed (only the fields sent change; it stays in its hunt)
create or replace function public.cult_pheno_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  who text := public.cult_jwt_email(); v_id bigint; x public.cult_phenos; h public.cult_hunts; m jsonb; saved public.cult_phenos;
  nb numeric; st text; nt text; sid bigint;
begin
  if not public.cult_can_work() then raise exception 'Only people who check off tasks record pheno hunts'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save'; end if;
  if coalesce(p->>'id', '') !~ '^\d*$' or coalesce(p->>'hunt_id', '') !~ '^\d*$' then raise exception 'No such pheno'; end if;
  v_id := nullif(p->>'id', '')::bigint;
  if v_id is not null then
    select * into x from public.cult_phenos where id = v_id and deleted_at is null for update;
    if x.id is null then raise exception 'No such pheno (it may have been removed)'; end if;
    m := jsonb_build_object('hunt_id', x.hunt_id, 'num', x.num, 'stage', x.stage, 'notes', x.notes, 'strain_id', x.strain_id) || (p - 'id' - 'hunt_id');
  else
    m := p - 'id';
  end if;
  select * into h from public.cult_hunts where id = nullif(m->>'hunt_id', '')::bigint and deleted_at is null;
  if h.id is null or not (h.site = any(public.cult_my_sites())) then raise exception 'No such pheno hunt'; end if;
  if jsonb_typeof(m->'num') is distinct from 'number' then raise exception 'A pheno''s number is 1 to 999'; end if;
  nb := (m->>'num')::numeric;
  if nb <> trunc(nb) or nb < 1 or nb > 999 then raise exception 'A pheno''s number is 1 to 999'; end if;
  if exists (select 1 from public.cult_phenos y where y.hunt_id = h.id and y.num = nb and y.deleted_at is null and y.id is distinct from v_id) then
    raise exception 'This hunt already has a #%', nb::int;
  end if;
  st := coalesce(nullif(m->>'stage', ''), 'growing');
  if st not in ('growing', 'rerun', 'fast', 'keeper', 'kill') then raise exception 'Not a stage on the list'; end if;
  nt := nullif(btrim(coalesce(m->>'notes', '')), '');
  if length(nt) > 1000 then raise exception 'Notes are up to 1,000 characters'; end if;
  if m ? 'strain_id' and jsonb_typeof(m->'strain_id') not in ('number', 'null') then raise exception 'Not a strain on the list'; end if;
  sid := (m->>'strain_id')::bigint;
  if sid is not null and not exists (select 1 from public.cult_strains s where s.id = sid and (s.deleted_at is null or s.id = x.strain_id)) then
    raise exception 'That strain isn''t on the list';
  end if;
  if v_id is null then
    insert into public.cult_phenos (hunt_id, site, num, stage, notes, strain_id, created_by)
    values (h.id, h.site, nb::int, st, nt, sid, who) returning * into saved;
    insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('pheno', saved.id, null, public.cult_strain_snap(to_jsonb(saved)), who);
  else
    update public.cult_phenos set num = nb::int, stage = st, notes = nt, strain_id = sid, updated_by = who, updated_at = now()
     where id = v_id returning * into saved;
    if public.cult_strain_snap(to_jsonb(saved)) <> public.cult_strain_snap(to_jsonb(x)) then
      insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('pheno', v_id, public.cult_strain_snap(to_jsonb(x)), public.cult_strain_snap(to_jsonb(saved)), who);
    end if;
  end if;
  return to_jsonb(saved);
end $$;
revoke all on function public.cult_pheno_save(jsonb) from public, anon;
grant execute on function public.cult_pheno_save(jsonb) to authenticated;

-- the seedlings numbered: #from to #to, growing, each number the hunt doesn't have yet (up to 300 at a time); how many were added
create or replace function public.cult_pheno_number(p_hunt bigint, p_from int, p_to int) returns int
language plpgsql security definer set search_path = public as $$
declare who text := public.cult_jwt_email(); h public.cult_hunts; i int; k int := 0; saved public.cult_phenos;
begin
  if not public.cult_can_work() then raise exception 'Only people who check off tasks record pheno hunts'; end if;
  select * into h from public.cult_hunts where id = p_hunt and deleted_at is null;
  if h.id is null or not (h.site = any(public.cult_my_sites())) then raise exception 'No such pheno hunt'; end if;
  if p_from is null or p_to is null or p_from < 1 or p_to > 999 or p_to < p_from then raise exception 'Number them from 1 to 999'; end if;
  if p_to - p_from >= 300 then raise exception 'Up to 300 at a time'; end if;
  for i in p_from .. p_to loop
    continue when exists (select 1 from public.cult_phenos y where y.hunt_id = h.id and y.num = i and y.deleted_at is null);
    insert into public.cult_phenos (hunt_id, site, num, created_by) values (h.id, h.site, i, who) returning * into saved;
    insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('pheno', saved.id, null, public.cult_strain_snap(to_jsonb(saved)), who);
    k := k + 1;
  end loop;
  return k;
end $$;
revoke all on function public.cult_pheno_number(bigint, int, int) from public, anon;
grant execute on function public.cult_pheno_number(bigint, int, int) to authenticated;

-- a pheno removed or put back (refused when its number has been used again since)
create or replace function public.cult_pheno_delete(p_id bigint, p_restore boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text := public.cult_jwt_email(); x public.cult_phenos; saved public.cult_phenos;
begin
  if not public.cult_can_work() then raise exception 'Only people who check off tasks record pheno hunts'; end if;
  select * into x from public.cult_phenos where id = p_id for update;
  if x.id is null or not (x.site = any(public.cult_my_sites())) then raise exception 'No such pheno'; end if;
  if coalesce(p_restore, false) then
    if x.deleted_at is null then return to_jsonb(x); end if;
    if exists (select 1 from public.cult_phenos y where y.hunt_id = x.hunt_id and y.num = x.num and y.deleted_at is null) then
      raise exception 'Can''t put it back: the hunt has a #% again', x.num;
    end if;
    update public.cult_phenos set deleted_at = null, deleted_by = null, updated_by = who, updated_at = now() where id = p_id returning * into saved;
  else
    if x.deleted_at is not null then return to_jsonb(x); end if;
    update public.cult_phenos set deleted_at = now(), deleted_by = who where id = p_id returning * into saved;
  end if;
  insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('pheno', p_id, public.cult_strain_snap(to_jsonb(x)), public.cult_strain_snap(to_jsonb(saved)), who);
  return to_jsonb(saved);
end $$;
revoke all on function public.cult_pheno_delete(bigint, boolean) from public, anon;
grant execute on function public.cult_pheno_delete(bigint, boolean) to authenticated;
