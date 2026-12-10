-- Cultivation app: each pheno filled in from Metrc (Gianni, 2026-12-10: "For the pheno hunt, let's try to device a simple
-- workflow for nick and liz, see how much can be automated by pulling from METRC and how much will need to be entered by hand
-- by liz/nick", then "Yes, build it" to filling each tagged pheno's clones, moms, runs and harvests in from Metrc).
-- Applied from Gianni's Mac (node ~/claude-sql/run-sql-ca.mjs supabase/cult-hunt-metrc.sql), never by the Pipeline deploy,
-- after supabase/cult-hunt-trace.sql. Safe to run again.
--
-- cult_metrc_tags: each tagged plant the cultivation jobs on Gianni's Mac have seen at the four licenses, one row per Metrc
--   plant: tag, strain, location, phase, planted, flowering, harvested and destroyed days, its plant batch, and once it is
--   done Metrc's harvest Id and its wet weight in grams, or its destroy note.
-- cult_metrc_pbatches: each plant batch they have seen: name, strain, type, location, planted day, the plant it was cut from
--   (Metrc's SourcePlantLabel, as the crew entered it), its untagged, tagged and destroyed plants, active or not.
-- cult_metrc_trace_meta: when the job last sent, and what it still has to read.
-- Written only by cult_metrc_trace_save() (token-gated: ~/ar-automation/cult-trace-sync.mjs, every 3 hours after the plant and
--   veg jobs) and read by nobody directly: cult_hunt_metrc(p_hunt) answers a hunt's page, for those who may see the hunt, with
--   the plants Metrc lists under the hunt's Metrc names, and for each pheno's tag and its mom's tag the clone batches cut from
--   it, from their plants, and so on 4 deep (each with the batch its source plant was in, so the page can follow only the
--   batches whose strain fits the pheno: the crew's source tags are often another plant's), the plants of those batches by
--   batch, location, flowering day and state, and the harvests they went into (pipeline_harvests by Metrc Id: name, plants,
--   wet, waste and packaged weight).

-- ---------------------------------------------------------------- tables
create table if not exists public.cult_metrc_tags (
  license text not null,
  id bigint not null,
  label text not null,
  strain text,
  location text,
  phase text not null,
  planted date,
  flowering date,
  harvested date,
  destroyed date,
  batch text,
  hid bigint,
  wet numeric(10, 2),
  note text,
  lm timestamptz,
  saved_at timestamptz not null default now(),
  primary key (license, id)
);
alter table public.cult_metrc_tags drop constraint if exists cult_metrc_tags_label_ok;
alter table public.cult_metrc_tags add constraint cult_metrc_tags_label_ok check (label ~ '^1A4[0-9A-Z]{21}$');
alter table public.cult_metrc_tags drop constraint if exists cult_metrc_tags_phase_ok;
alter table public.cult_metrc_tags add constraint cult_metrc_tags_phase_ok check (phase in ('vegetative', 'flowering', 'harvested', 'destroyed', 'inactive'));
create index if not exists cult_metrc_tags_label on public.cult_metrc_tags (label);
create index if not exists cult_metrc_tags_batch on public.cult_metrc_tags (license, batch);
create index if not exists cult_metrc_tags_strain on public.cult_metrc_tags (license, lower(strain));
alter table public.cult_metrc_tags enable row level security;   -- no policies: read only through cult_hunt_metrc()
revoke all on table public.cult_metrc_tags from public, anon, authenticated;

create table if not exists public.cult_metrc_pbatches (
  license text not null,
  id bigint not null,
  name text,
  strain text,
  type text,
  location text,
  planted date,
  src text,
  untracked integer,
  tracked integer,
  destroyed integer,
  active boolean,
  lm timestamptz,
  saved_at timestamptz not null default now(),
  primary key (license, id)
);
create index if not exists cult_metrc_pbatches_name on public.cult_metrc_pbatches (license, name);
create index if not exists cult_metrc_pbatches_src on public.cult_metrc_pbatches (src);
alter table public.cult_metrc_pbatches enable row level security;
revoke all on table public.cult_metrc_pbatches from public, anon, authenticated;

create table if not exists public.cult_metrc_trace_meta (
  k integer primary key default 1 check (k = 1),
  synced_at timestamptz,
  plants integer,
  batches integer,
  note text
);
alter table public.cult_metrc_trace_meta enable row level security;
revoke all on table public.cult_metrc_trace_meta from public, anon, authenticated;

-- ---------------------------------------------------------------- the job's save
-- p_plants / p_batches: up to 5,000 rows each, every row whole (a row replaces the stored one unless that one is newer in
-- Metrc); p_note: what the job still has to read, or null. An empty call only says when the job last ran.
create or replace function public.cult_metrc_trace_save(p_token text, p_plants jsonb, p_batches jsonb, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e jsonb; n_p integer := 0; n_b integer := 0;
begin
  if not exists (select 1 from public.cult_job_secret where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')) then
    raise exception 'bad token';
  end if;
  if jsonb_typeof(p_plants) is distinct from 'array' or jsonb_array_length(p_plants) > 5000 then raise exception 'p_plants must be a list of up to 5000'; end if;
  if jsonb_typeof(p_batches) is distinct from 'array' or jsonb_array_length(p_batches) > 5000 then raise exception 'p_batches must be a list of up to 5000'; end if;
  if length(coalesce(p_note, '')) > 500 then raise exception 'a note is up to 500 characters'; end if;
  for e in select x from jsonb_array_elements(p_plants) x loop
    if jsonb_typeof(e) <> 'object' or coalesce(e->>'license', '') !~ '^[A-Z0-9]{2,6}-[0-9A-Z-]{5,24}$' then raise exception 'a plant''s license is not a license number'; end if;
    if coalesce(e->>'id', '') !~ '^[1-9][0-9]{0,14}$' then raise exception 'a plant''s id is a Metrc Id'; end if;
    if coalesce(e->>'label', '') !~ '^1A4[0-9A-Z]{21}$' then raise exception 'a plant''s label is a Metrc tag'; end if;
    if coalesce(e->>'phase', '') not in ('vegetative', 'flowering', 'harvested', 'destroyed', 'inactive') then raise exception 'a plant''s phase is not one Metrc has'; end if;
    if coalesce(e->>'planted', '1900-01-01') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(e->>'flowering', '1900-01-01') !~ '^\d{4}-\d{2}-\d{2}$'
       or coalesce(e->>'harvested', '1900-01-01') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(e->>'destroyed', '1900-01-01') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'a plant''s days must be days';
    end if;
    if length(coalesce(e->>'strain', '')) > 80 or length(coalesce(e->>'location', '')) > 80 or length(coalesce(e->>'batch', '')) > 100
       or length(coalesce(e->>'note', '')) > 500 then raise exception 'a plant''s names are too long'; end if;
    if coalesce(e->>'hid', '0') !~ '^[0-9]{1,15}$' then raise exception 'a harvest Id is a number'; end if;
    if coalesce(e->>'wet', '0') !~ '^\d{1,8}(\.\d{1,4})?$' then raise exception 'a wet weight is grams'; end if;
    if coalesce(e->>'lm', '') <> '' and e->>'lm' !~ '^\d{4}-\d{2}-\d{2}T' then raise exception 'lm must be a time'; end if;
  end loop;
  for e in select x from jsonb_array_elements(p_batches) x loop
    if jsonb_typeof(e) <> 'object' or coalesce(e->>'license', '') !~ '^[A-Z0-9]{2,6}-[0-9A-Z-]{5,24}$' then raise exception 'a batch''s license is not a license number'; end if;
    if coalesce(e->>'id', '') !~ '^[1-9][0-9]{0,14}$' then raise exception 'a batch''s id is a Metrc Id'; end if;
    if coalesce(e->>'src', '') <> '' and e->>'src' !~ '^1A4[0-9A-Z]{21}$' then raise exception 'a batch''s source plant is a Metrc tag'; end if;
    if coalesce(e->>'planted', '1900-01-01') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'a batch''s planted day must be a day'; end if;
    if length(coalesce(e->>'name', '')) > 100 or length(coalesce(e->>'strain', '')) > 80 or length(coalesce(e->>'location', '')) > 80
       or length(coalesce(e->>'type', '')) > 40 then raise exception 'a batch''s names are too long'; end if;
    if coalesce(e->>'untracked', '0') !~ '^\d{1,6}$' or coalesce(e->>'tracked', '0') !~ '^\d{1,6}$' or coalesce(e->>'destroyed', '0') !~ '^\d{1,6}$' then
      raise exception 'a batch''s counts are whole numbers';
    end if;
    if coalesce(jsonb_typeof(e->'active'), 'null') not in ('boolean', 'null') then raise exception 'active is true or false'; end if;
    if coalesce(e->>'lm', '') <> '' and e->>'lm' !~ '^\d{4}-\d{2}-\d{2}T' then raise exception 'lm must be a time'; end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_plants)) <> (select count(distinct (x->>'license', x->>'id')) from jsonb_array_elements(p_plants) x) then
    raise exception 'a plant is listed twice';
  end if;
  if (select count(*) from jsonb_array_elements(p_batches)) <> (select count(distinct (x->>'license', x->>'id')) from jsonb_array_elements(p_batches) x) then
    raise exception 'a batch is listed twice';
  end if;
  insert into public.cult_metrc_tags as t (license, id, label, strain, location, phase, planted, flowering, harvested, destroyed, batch, hid, wet, note, lm, saved_at)
  select x->>'license', (x->>'id')::bigint, x->>'label', nullif(btrim(x->>'strain'), ''), nullif(btrim(x->>'location'), ''), x->>'phase',
         (x->>'planted')::date, (x->>'flowering')::date, (x->>'harvested')::date, (x->>'destroyed')::date, nullif(btrim(x->>'batch'), ''),
         nullif(x->>'hid', '')::bigint, nullif(x->>'wet', '')::numeric, nullif(btrim(x->>'note'), ''), nullif(x->>'lm', '')::timestamptz, now()
    from jsonb_array_elements(p_plants) x
  on conflict (license, id) do update set label = excluded.label, strain = excluded.strain, location = excluded.location, phase = excluded.phase,
    planted = excluded.planted, flowering = excluded.flowering, harvested = excluded.harvested, destroyed = excluded.destroyed,
    batch = excluded.batch, hid = excluded.hid, wet = excluded.wet, note = excluded.note, lm = excluded.lm, saved_at = now()
   where t.lm is null or excluded.lm is null or excluded.lm >= t.lm;
  get diagnostics n_p = row_count;
  insert into public.cult_metrc_pbatches as t (license, id, name, strain, type, location, planted, src, untracked, tracked, destroyed, active, lm, saved_at)
  select x->>'license', (x->>'id')::bigint, nullif(btrim(x->>'name'), ''), nullif(btrim(x->>'strain'), ''), nullif(btrim(x->>'type'), ''),
         nullif(btrim(x->>'location'), ''), (x->>'planted')::date, nullif(x->>'src', ''), (x->>'untracked')::integer, (x->>'tracked')::integer,
         (x->>'destroyed')::integer, (x->>'active')::boolean, nullif(x->>'lm', '')::timestamptz, now()
    from jsonb_array_elements(p_batches) x
  on conflict (license, id) do update set name = excluded.name, strain = excluded.strain, type = excluded.type, location = excluded.location,
    planted = excluded.planted, src = excluded.src, untracked = excluded.untracked, tracked = excluded.tracked, destroyed = excluded.destroyed,
    active = excluded.active, lm = excluded.lm, saved_at = now()
   where t.lm is null or excluded.lm is null or excluded.lm >= t.lm;
  get diagnostics n_b = row_count;
  insert into public.cult_metrc_trace_meta as m (k, synced_at, plants, batches, note)
  values (1, now(), (select count(*) from public.cult_metrc_tags), (select count(*) from public.cult_metrc_pbatches), nullif(btrim(coalesce(p_note, '')), ''))
  on conflict (k) do update set synced_at = now(), plants = excluded.plants, batches = excluded.batches, note = excluded.note;
  return jsonb_build_object('ok', true, 'v', 1, 'plants', n_p, 'batches', n_b);
end $$;
revoke all on function public.cult_metrc_trace_save(text, jsonb, jsonb, text) from public;
grant execute on function public.cult_metrc_trace_save(text, jsonb, jsonb, text) to anon, authenticated;

-- ---------------------------------------------------------------- a hunt's page
-- plants: the plants Metrc lists under the hunt's Metrc names at its facility's license, and the plants its phenos' tags and
--   moms' tags name (600 at most, the earliest into flower first). cuts: the batches cut from a root tag (gen 1), from a plant
--   of those (gen 2), and so on to gen 4, each with the tag it was cut from. groups: the plants of those batches by root, gen,
--   batch, location, flowering day and phase (count, harvest days, wet grams, harvest Ids; a mom location's tags). harvests:
--   the harvests those plants went into, by Metrc Id.
create or replace function public.cult_hunt_metrc(p_hunt bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h public.cult_hunts; lics text[]; names text[]; roots text[]; res jsonb;
begin
  if not public.cult_can_view() then raise exception 'Not allowed'; end if;
  select * into h from public.cult_hunts z where z.id = p_hunt;
  if h.id is null or not (h.site = any(public.cult_my_sites())) or (h.deleted_at is not null and not public.cult_can_work()) then
    raise exception 'No such pheno hunt';
  end if;
  select coalesce(array_agg(distinct r.license), '{}') into lics from public.cult_rooms r where r.site = h.site and r.license is not null;
  select coalesce(array_agg(distinct lower(btrim(x))), '{}') into names from unnest(coalesce(h.metrc, '{}'::text[])) x where btrim(x) <> '';
  select coalesce(array_agg(distinct q.t), '{}') into roots from (
      select y.tag t from public.cult_phenos y where y.hunt_id = h.id and y.deleted_at is null and y.tag is not null
      union select y.mom_tag from public.cult_phenos y where y.hunt_id = h.id and y.deleted_at is null and y.mom_tag is not null) q;
  with recursive tree(root, gen, label) as (
      select r, 0, r from unnest(roots) r
      union
      select tr.root, tr.gen + 1, q.label
        from tree tr
        join public.cult_metrc_pbatches b on b.src = tr.label and b.license = any(lics)
        join public.cult_metrc_tags q on q.license = b.license and q.batch = b.name
       where tr.gen < 4),
    cuts as (
      select distinct tr.root, tr.gen + 1 as gen, tr.label as src, sp.batch as sb, b.license, b.name, b.strain, b.type, b.location, b.planted,
             b.untracked, b.tracked, b.destroyed, b.active
        from tree tr join public.cult_metrc_pbatches b on b.src = tr.label and b.license = any(lics)
        left join public.cult_metrc_tags sp on sp.label = tr.label and sp.license = b.license
       where tr.gen < 4),
    grp as (
      select tr.root, tr.gen, t.batch, t.location, t.flowering, t.phase, count(*)::integer as n, min(t.harvested) as hv1, max(t.harvested) as hv2,
             min(t.destroyed) as ds, sum(t.wet) as wet, coalesce(array_agg(distinct t.hid) filter (where t.hid is not null), '{}') as hids,
             coalesce(t.location ~* '\mmoms?\M|mother', false) as mom,
             (array_agg(t.label order by t.label))[1:12] as tags, (array_agg(t.note) filter (where t.note is not null))[1] as note
        from tree tr join public.cult_metrc_tags t on t.label = tr.label and t.license = any(lics)
       where tr.gen >= 1
       group by tr.root, tr.gen, t.batch, t.location, t.flowering, t.phase),
    pl as (
      (select t.* from public.cult_metrc_tags t
        where t.license = any(lics) and lower(btrim(t.strain)) = any(names)
        order by t.flowering nulls last, t.label
        limit 600)
      union
      select t.* from public.cult_metrc_tags t where t.license = any(lics) and t.label = any(roots)),
    hids as (
      select distinct x from (select p.hid as x from pl p union all select unnest(g.hids) from grp g) z where x is not null)
  select jsonb_build_object(
      'licenses', to_jsonb(lics), 'names', to_jsonb(names),
      'synced', (select m.synced_at from public.cult_metrc_trace_meta m where m.k = 1),
      'plants', coalesce((select jsonb_agg(jsonb_build_object('tag', p.label, 'strain', p.strain, 'location', p.location, 'phase', p.phase,
          'planted', p.planted, 'flowering', p.flowering, 'harvested', p.harvested, 'destroyed', p.destroyed, 'batch', p.batch,
          'hid', p.hid, 'wet', p.wet, 'note', p.note) order by p.flowering nulls last, p.label) from pl p), '[]'::jsonb),
      'cuts', coalesce((select jsonb_agg(jsonb_build_object('root', c.root, 'gen', c.gen, 'src', c.src, 'sb', c.sb, 'license', c.license, 'name', c.name, 'strain', c.strain,
          'type', c.type, 'location', c.location, 'planted', c.planted, 'untracked', c.untracked, 'tracked', c.tracked,
          'destroyed', c.destroyed, 'active', c.active) order by c.root, c.planted, c.name) from cuts c), '[]'::jsonb),
      'groups', coalesce((select jsonb_agg(jsonb_build_object('root', g.root, 'gen', g.gen, 'batch', g.batch, 'location', g.location,
          'flowering', g.flowering, 'phase', g.phase, 'n', g.n, 'harvested', g.hv1, 'harvested_to', g.hv2, 'destroyed', g.ds,
          'wet', g.wet, 'hids', to_jsonb(g.hids), 'mom', g.mom, 'tags', case when g.mom then to_jsonb(g.tags) end, 'note', g.note)
          order by g.root, g.flowering nulls last, g.location) from grp g), '[]'::jsonb),
      'harvests', coalesce((select jsonb_object_agg(v.metrc_id::text, jsonb_build_object('name', v.name, 'plants', v.plant_count,
          'wet', v.wet_weight, 'waste', v.waste_weight, 'packaged', v.packaged_weight, 'unit', v.unit, 'start', v.start_date,
          'finished', v.finished_date))
          from (select distinct on (ph.metrc_id) ph.* from public.pipeline_harvests ph
                 where ph.metrc_id in (select x from hids) order by ph.metrc_id, ph.last_modified desc nulls last) v), '{}'::jsonb))
    into res;
  return res;
end $$;
revoke all on function public.cult_hunt_metrc(bigint) from public, anon;
grant execute on function public.cult_hunt_metrc(bigint) to authenticated;
