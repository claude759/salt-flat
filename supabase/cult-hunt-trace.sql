-- Cultivation app: pheno hunts traced step by step (Gianni, 2026-12-10: "So we need to be able to link every seed to mother,
-- every clone to a seed (and specific plant in veg->flower->harvest->trim->testing?). Can we make the current pheno hunt page
-- more clear about the order of operation and tracing keeper, reruns, and kills back to the mother plant and clone cut ect?",
-- then "Yes, build it" to the mockup). Every cross is made here: a hunt's name is "Mom x Dad".
-- Applied from Gianni's Mac (node ~/claude-sql/run-sql-ca.mjs supabase/cult-hunt-trace.sql), never by the Pipeline deploy, after
-- supabase/cult-strains.sql. Safe to run again.
--
-- cult_phenos gains its seedling's Metrc plant tag, the day its clones were cut, where its mom (the clone kept) lives and that
--   mom's Metrc tag (added 2026-12-10 with the Metrc fill-in, supabase/cult-hunt-metrc.sql), and the day its call (rerun, fast
--   track, keeper, kill) was made (set by the save when the call changes, or as typed). A plant is one live pheno's seedling
--   or mom, never two.
-- cult_hunts gains how many of its seeds sprouted (added 2026-12-10, Nick via Gianni: "if we pop 30 seeds and only 20 pop it
--   could be useful for germination which 66% would be good to maybe note that data each time"): with seeds (the seeds
--   popped) it gives the germination rate. Only with seeds, never more than seeds.
-- cult_pheno_runs: each time a pheno flowered, run 1 the seedling run, 2 on its reruns and fast tracks: where, how many plants,
--   the days it went into flower and was harvested, its dry flower in grams, its test (THC and terpene percents, the lab or
--   smoke test in words). Read by the people of its facility; changed by those who check off tasks there (cult_can_work),
--   only through cult_pheno_run_save and cult_pheno_run_delete (cult_run_save and cult_run_delete are the room runs').
--   Its smoke test too (added 2026-12-11, Gianni of Carlos's pheno log: "carlos sent me this, we should save the data, this is
--   what the call section will look like"; Victoria: "Testing=smoking all of them. Different from lab testing"): after the run
--   is trimmed each pheno is rolled up and smoked and scored 1 to 5 in half points on its nose, grind, taste, smoothness and
--   uniqueness (out of 25), with notes on its look, its terpenes and its traits and a star; scored_by and scored_at say who
--   scored it and when (set by the save when a score changes). Its weight is dry_g; the call it led to is the pheno's (stage).
-- Every add, change, removal and put back keeps the row before and after in cult_strain_edits (kind 'run' joins 'strain',
--   'hunt' and 'pheno'); cult_hunt_history reads a hunt's (itself, its phenos, their runs) to those who record hunts there, and
--   cult_hunt_restore puts any of them back as it was after one of those edits, through the same saves (their checks, a new
--   edit of its own). Nothing is ever deleted.

-- ---------------------------------------------------------------- the phenos' new facts
alter table public.cult_phenos add column if not exists tag text;
alter table public.cult_phenos add column if not exists cloned date;
alter table public.cult_phenos add column if not exists mom_loc text;
alter table public.cult_phenos add column if not exists called date;
alter table public.cult_phenos drop constraint if exists cult_phenos_tag_ok;
alter table public.cult_phenos add constraint cult_phenos_tag_ok check (tag is null or tag ~ '^1A4[0-9A-Z]{21}$');
alter table public.cult_phenos drop constraint if exists cult_phenos_mom_loc_ok;
alter table public.cult_phenos add constraint cult_phenos_mom_loc_ok check (mom_loc is null or length(mom_loc) between 1 and 80);
create unique index if not exists cult_phenos_tag on public.cult_phenos (tag) where deleted_at is null and tag is not null;
alter table public.cult_phenos add column if not exists mom_tag text;
alter table public.cult_phenos drop constraint if exists cult_phenos_mom_tag_ok;
alter table public.cult_phenos add constraint cult_phenos_mom_tag_ok check (mom_tag is null or mom_tag ~ '^1A4[0-9A-Z]{21}$');
create unique index if not exists cult_phenos_mom_tag on public.cult_phenos (mom_tag) where deleted_at is null and mom_tag is not null;

-- ---------------------------------------------------------------- the hunt's seeds that sprouted (of seeds, the seeds popped)
alter table public.cult_hunts add column if not exists sprouted int;
alter table public.cult_hunts drop constraint if exists cult_hunts_sprouted_ok;
alter table public.cult_hunts add constraint cult_hunts_sprouted_ok check (sprouted is null or (seeds is not null and sprouted between 0 and seeds));

-- ---------------------------------------------------------------- runs
create table if not exists public.cult_pheno_runs (
  id bigint generated always as identity primary key,
  pheno_id bigint not null references public.cult_phenos(id),
  hunt_id bigint not null references public.cult_hunts(id),
  site text not null,   -- its hunt's, kept here so the read rule and cult_scope_guard see it
  run int not null check (run between 1 and 50),   -- 1: the seedling run; 2 on: reruns and fast tracks
  room text check (length(room) between 1 and 80),
  plants int check (plants between 1 and 5000),
  flowered date,
  harvested date,
  dry_g numeric(10,1) check (dry_g >= 0 and dry_g <= 1000000),
  thc numeric(5,2) check (thc >= 0 and thc <= 100),
  terps numeric(5,2) check (terps >= 0 and terps <= 100),
  test text check (length(test) <= 500),
  created_by text, created_at timestamptz not null default now(),
  updated_by text, updated_at timestamptz,
  deleted_by text, deleted_at timestamptz
);
create unique index if not exists cult_pheno_runs_num on public.cult_pheno_runs (pheno_id, run) where deleted_at is null;
-- the smoke test (added 2026-12-11)
alter table public.cult_pheno_runs add column if not exists nose numeric(2,1);
alter table public.cult_pheno_runs add column if not exists grind numeric(2,1);
alter table public.cult_pheno_runs add column if not exists taste numeric(2,1);
alter table public.cult_pheno_runs add column if not exists smooth numeric(2,1);
alter table public.cult_pheno_runs add column if not exists uniq numeric(2,1);
alter table public.cult_pheno_runs add column if not exists look text;
alter table public.cult_pheno_runs add column if not exists terp_notes text;
alter table public.cult_pheno_runs add column if not exists traits text;
alter table public.cult_pheno_runs add column if not exists starred boolean not null default false;
alter table public.cult_pheno_runs add column if not exists scored_by text;
alter table public.cult_pheno_runs add column if not exists scored_at timestamptz;
alter table public.cult_pheno_runs drop constraint if exists cult_pheno_runs_scores_ok;
alter table public.cult_pheno_runs add constraint cult_pheno_runs_scores_ok check (
  (nose is null or (nose between 1 and 5 and nose * 2 = trunc(nose * 2))) and (grind is null or (grind between 1 and 5 and grind * 2 = trunc(grind * 2)))
  and (taste is null or (taste between 1 and 5 and taste * 2 = trunc(taste * 2))) and (smooth is null or (smooth between 1 and 5 and smooth * 2 = trunc(smooth * 2)))
  and (uniq is null or (uniq between 1 and 5 and uniq * 2 = trunc(uniq * 2))));
alter table public.cult_pheno_runs drop constraint if exists cult_pheno_runs_notes_ok;
alter table public.cult_pheno_runs add constraint cult_pheno_runs_notes_ok check (length(look) <= 500 and length(terp_notes) <= 500 and length(traits) <= 500);
create index if not exists cult_pheno_runs_hunt on public.cult_pheno_runs (hunt_id);
alter table public.cult_pheno_runs enable row level security;
revoke all on table public.cult_pheno_runs from anon, authenticated;
grant select on table public.cult_pheno_runs to authenticated;
drop policy if exists cult_pheno_runs_select on public.cult_pheno_runs;
create policy cult_pheno_runs_select on public.cult_pheno_runs for select to authenticated
  using (public.cult_can_view() and site = any((select public.cult_my_sites())::text[]) and (deleted_at is null or public.cult_can_work()));
create or replace trigger cult_scope_guard before insert or update or delete on public.cult_pheno_runs
  for each row execute function public.cult_scope_guard();

-- the change log takes runs too
alter table public.cult_strain_edits drop constraint if exists cult_strain_edits_kind_check;
alter table public.cult_strain_edits add constraint cult_strain_edits_kind_check check (kind in ('strain', 'hunt', 'pheno', 'run'));

-- ---------------------------------------------------------------- a hunt saved (as before, plus how many sprouted; moved to another
-- facility, its phenos and their runs go with it)
create or replace function public.cult_hunt_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  who text := public.cult_jwt_email(); la date := (now() at time zone 'America/Los_Angeles')::date;
  v_id bigint; x public.cult_hunts; m jsonb; saved public.cult_hunts;
  s text; nm text; sd numeric; up numeric; pd date; mt text[]; st text; nt text; taken text;
begin
  if not public.cult_can_work() then raise exception 'Only people who check off tasks record pheno hunts'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save'; end if;
  if coalesce(p->>'id', '') !~ '^\d*$' then raise exception 'No such pheno hunt'; end if;
  v_id := nullif(p->>'id', '')::bigint;
  if v_id is not null then
    select * into x from public.cult_hunts where id = v_id and deleted_at is null for update;
    if x.id is null or not (x.site = any(public.cult_my_sites())) then raise exception 'No such pheno hunt (it may have been removed)'; end if;
    m := jsonb_build_object('site', x.site, 'name', x.name, 'seeds', x.seeds, 'sprouted', x.sprouted, 'popped', x.popped, 'metrc', to_jsonb(x.metrc), 'status', x.status, 'notes', x.notes) || (p - 'id');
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
  if m ? 'sprouted' and jsonb_typeof(m->'sprouted') not in ('number', 'null') then raise exception 'Sprouted is a number'; end if;
  up := (m->>'sprouted')::numeric;
  if up is not null and (up <> trunc(up) or up < 0 or up > 5000) then raise exception 'Sprouted is a whole number, 0 to 5,000'; end if;
  if up is not null and sd is null then raise exception 'Sprouted needs how many seeds were popped'; end if;
  if up > sd then raise exception 'More sprouted than seeds popped'; end if;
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
    insert into public.cult_hunts (site, name, seeds, sprouted, popped, metrc, status, notes, created_by)
    values (s, nm, sd::int, up::int, pd, mt, st, nt, who) returning * into saved;
    insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('hunt', saved.id, null, public.cult_strain_snap(to_jsonb(saved)), who);
  else
    update public.cult_hunts set site = s, name = nm, seeds = sd::int, sprouted = up::int, popped = pd, metrc = mt, status = st, notes = nt, updated_by = who, updated_at = now()
     where id = v_id returning * into saved;
    if s <> x.site then
      update public.cult_phenos set site = s where hunt_id = v_id;
      update public.cult_pheno_runs set site = s where hunt_id = v_id;
    end if;
    if public.cult_strain_snap(to_jsonb(saved)) <> public.cult_strain_snap(to_jsonb(x)) then
      insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('hunt', v_id, public.cult_strain_snap(to_jsonb(x)), public.cult_strain_snap(to_jsonb(saved)), who);
    end if;
  end if;
  return to_jsonb(saved);
end $$;
revoke all on function public.cult_hunt_save(jsonb) from public, anon;
grant execute on function public.cult_hunt_save(jsonb) to authenticated;

-- ---------------------------------------------------------------- a pheno saved: as before, plus its tag, the day its clones were
-- cut, where its mom lives and the day of its call (a new call sets it to today unless one is sent; back to growing clears it)
create or replace function public.cult_pheno_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  who text := public.cult_jwt_email(); la date := (now() at time zone 'America/Los_Angeles')::date;
  v_id bigint; x public.cult_phenos; h public.cult_hunts; m jsonb; saved public.cult_phenos;
  nb numeric; st text; nt text; sid bigint; tg text; mt text; cl date; ml text; cd date; o public.cult_phenos;
begin
  if not public.cult_can_work() then raise exception 'Only people who check off tasks record pheno hunts'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save'; end if;
  if coalesce(p->>'id', '') !~ '^\d*$' or coalesce(p->>'hunt_id', '') !~ '^\d*$' then raise exception 'No such pheno'; end if;
  v_id := nullif(p->>'id', '')::bigint;
  if v_id is not null then
    select * into x from public.cult_phenos where id = v_id and deleted_at is null for update;
    if x.id is null then raise exception 'No such pheno (it may have been removed)'; end if;
    m := jsonb_build_object('hunt_id', x.hunt_id, 'num', x.num, 'stage', x.stage, 'notes', x.notes, 'strain_id', x.strain_id,
      'tag', x.tag, 'cloned', x.cloned, 'mom_loc', x.mom_loc, 'mom_tag', x.mom_tag, 'called', x.called) || (p - 'id' - 'hunt_id');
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
  -- the seedling's Metrc plant tag: 24 characters from 1A4, one pheno's at a time
  tg := nullif(upper(regexp_replace(coalesce(m->>'tag', ''), '\s', '', 'g')), '');
  if tg is not null and tg !~ '^1A4[0-9A-Z]{21}$' then raise exception 'A Metrc tag is 24 letters and numbers, starting 1A4'; end if;
  if tg is not null then
    select * into o from public.cult_phenos y where tg in (y.tag, y.mom_tag) and y.deleted_at is null and y.id is distinct from v_id limit 1;
    if o.id is not null then
      raise exception 'Tag % is #%''s % in %', right(tg, 6), o.num, case when o.tag = tg then 'seedling' else 'mom' end,
        (select z.name from public.cult_hunts z where z.id = o.hunt_id);
    end if;
  end if;
  -- its mom's Metrc plant tag: the same, and not its own seedling's
  mt := nullif(upper(regexp_replace(coalesce(m->>'mom_tag', ''), '\s', '', 'g')), '');
  if mt is not null and mt !~ '^1A4[0-9A-Z]{21}$' then raise exception 'A Metrc tag is 24 letters and numbers, starting 1A4'; end if;
  if mt is not null and mt = tg then raise exception 'The mom''s tag is the seedling''s own tag'; end if;
  if mt is not null then
    o := null;
    select * into o from public.cult_phenos y where mt in (y.tag, y.mom_tag) and y.deleted_at is null and y.id is distinct from v_id limit 1;
    if o.id is not null then
      raise exception 'Tag % is #%''s % in %', right(mt, 6), o.num, case when o.tag = mt then 'seedling' else 'mom' end,
        (select z.name from public.cult_hunts z where z.id = o.hunt_id);
    end if;
  end if;
  if coalesce(m->>'cloned', '') <> '' and m->>'cloned' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Not a day'; end if;
  cl := nullif(m->>'cloned', '')::date;
  if cl is not null and (cl > la + 1 or cl < la - 3650) then raise exception 'The day the clones were cut is in the last 10 years'; end if;
  ml := nullif(regexp_replace(btrim(coalesce(m->>'mom_loc', '')), '\s+', ' ', 'g'), '');
  if length(ml) > 80 then raise exception 'Where the mom lives is up to 80 characters'; end if;
  if coalesce(m->>'called', '') <> '' and m->>'called' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Not a day'; end if;
  cd := nullif(m->>'called', '')::date;
  if st = 'growing' then cd := null;
  elsif x.id is null or st is distinct from x.stage then
    if not (p ? 'called') then cd := la; end if;
  end if;
  if cd is not null and (cd > la + 1 or cd < la - 3650) then raise exception 'The day of the call is in the last 10 years'; end if;
  if v_id is null then
    insert into public.cult_phenos (hunt_id, site, num, stage, notes, strain_id, tag, cloned, mom_loc, mom_tag, called, created_by)
    values (h.id, h.site, nb::int, st, nt, sid, tg, cl, ml, mt, cd, who) returning * into saved;
    insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('pheno', saved.id, null, public.cult_strain_snap(to_jsonb(saved)), who);
  else
    update public.cult_phenos set num = nb::int, stage = st, notes = nt, strain_id = sid, tag = tg, cloned = cl, mom_loc = ml, mom_tag = mt, called = cd,
      updated_by = who, updated_at = now()
     where id = v_id returning * into saved;
    if public.cult_strain_snap(to_jsonb(saved)) <> public.cult_strain_snap(to_jsonb(x)) then
      insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('pheno', v_id, public.cult_strain_snap(to_jsonb(x)), public.cult_strain_snap(to_jsonb(saved)), who);
    end if;
  end if;
  return to_jsonb(saved);
end $$;
revoke all on function public.cult_pheno_save(jsonb) from public, anon;
grant execute on function public.cult_pheno_save(jsonb) to authenticated;

-- ---------------------------------------------------------------- a run added (no id: pheno_id, and run, else the next number)
-- or changed (only the fields sent change; it stays with its pheno)
create or replace function public.cult_pheno_run_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  who text := public.cult_jwt_email(); la date := (now() at time zone 'America/Los_Angeles')::date;
  v_id bigint; x public.cult_pheno_runs; ph public.cult_phenos; h public.cult_hunts; m jsonb; saved public.cult_pheno_runs;
  rn numeric; rm text; pl numeric; fd date; hd date; dg numeric; th numeric; tp numeric; ts text; k text;
  sc numeric[]; lk text; tn text; tr text; st boolean; sby text; sat timestamptz;
begin
  if not public.cult_can_work() then raise exception 'Only people who check off tasks record pheno hunts'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save'; end if;
  if coalesce(p->>'id', '') !~ '^\d*$' or coalesce(p->>'pheno_id', '') !~ '^\d*$' then raise exception 'No such run'; end if;
  v_id := nullif(p->>'id', '')::bigint;
  if v_id is not null then
    select * into x from public.cult_pheno_runs where id = v_id and deleted_at is null for update;
    if x.id is null then raise exception 'No such run (it may have been removed)'; end if;
    m := jsonb_build_object('pheno_id', x.pheno_id, 'run', x.run, 'room', x.room, 'plants', x.plants, 'flowered', x.flowered,
      'harvested', x.harvested, 'dry_g', x.dry_g, 'thc', x.thc, 'terps', x.terps, 'test', x.test)
      || jsonb_build_object('nose', x.nose, 'grind', x.grind, 'taste', x.taste, 'smooth', x.smooth, 'uniq', x.uniq, 'look', x.look,
        'terp_notes', x.terp_notes, 'traits', x.traits, 'starred', x.starred) || (p - 'id' - 'pheno_id');
  else
    m := p - 'id';
  end if;
  select * into ph from public.cult_phenos where id = nullif(m->>'pheno_id', '')::bigint and deleted_at is null;
  if ph.id is null then raise exception 'No such pheno (it may have been removed)'; end if;
  select * into h from public.cult_hunts where id = ph.hunt_id and deleted_at is null;
  if h.id is null or not (h.site = any(public.cult_my_sites())) then raise exception 'No such pheno hunt'; end if;
  foreach k in array array['run', 'plants', 'dry_g', 'thc', 'terps', 'nose', 'grind', 'taste', 'smooth', 'uniq'] loop
    if m ? k and jsonb_typeof(m->k) not in ('number', 'null') then
      raise exception '% is a number', case k when 'run' then 'The run' when 'plants' then 'Plants' when 'dry_g' then 'Dry flower' when 'thc' then 'THC'
        when 'terps' then 'Terpenes' when 'nose' then 'Nose' when 'grind' then 'Grind' when 'taste' then 'Taste' when 'smooth' then 'Smoothness' else 'Uniqueness' end;
    end if;
  end loop;
  if m ? 'starred' and jsonb_typeof(m->'starred') not in ('boolean', 'null') then raise exception 'The star is on or off'; end if;
  -- the smoke test: each score 1 to 5 in half points, all five or none
  sc := array[(m->>'nose')::numeric, (m->>'grind')::numeric, (m->>'taste')::numeric, (m->>'smooth')::numeric, (m->>'uniq')::numeric];
  if exists (select 1 from unnest(sc) v where v is not null and (v < 1 or v > 5 or v * 2 <> trunc(v * 2))) then
    raise exception 'A score is 1 to 5, in half points';
  end if;
  if (select count(*) from unnest(sc) v where v is not null) not in (0, 5) then
    raise exception 'Score all five (nose, grind, taste, smoothness, uniqueness), or none';
  end if;
  lk := nullif(btrim(coalesce(m->>'look', '')), ''); tn := nullif(btrim(coalesce(m->>'terp_notes', '')), ''); tr := nullif(btrim(coalesce(m->>'traits', '')), '');
  if length(lk) > 500 or length(tn) > 500 or length(tr) > 500 then raise exception 'Each note is up to 500 characters'; end if;
  st := coalesce((m->>'starred')::boolean, false);
  -- who scored it and when: kept until a score changes
  sby := x.scored_by; sat := x.scored_at;
  if sc is distinct from array[x.nose, x.grind, x.taste, x.smooth, x.uniq] then
    if sc[1] is null then sby := null; sat := null; else sby := who; sat := now(); end if;
  end if;
  rn := (m->>'run')::numeric;
  if rn is null then
    select coalesce(max(r.run), 0) + 1 into rn from public.cult_pheno_runs r where r.pheno_id = ph.id and r.deleted_at is null;
  end if;
  if rn <> trunc(rn) or rn < 1 or rn > 50 then raise exception 'A run is 1 (the seedling run) to 50'; end if;
  if exists (select 1 from public.cult_pheno_runs y where y.pheno_id = ph.id and y.run = rn and y.deleted_at is null and y.id is distinct from v_id) then
    raise exception '#% has a run % already', ph.num, rn::int;
  end if;
  rm := nullif(regexp_replace(btrim(coalesce(m->>'room', '')), '\s+', ' ', 'g'), '');
  if length(rm) > 80 then raise exception 'Where it flowered is up to 80 characters'; end if;
  pl := (m->>'plants')::numeric;
  if pl is not null and (pl <> trunc(pl) or pl < 1 or pl > 5000) then raise exception 'Plants is a whole number, 1 to 5,000'; end if;
  if coalesce(m->>'flowered', '') <> '' and m->>'flowered' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Not a day'; end if;
  if coalesce(m->>'harvested', '') <> '' and m->>'harvested' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Not a day'; end if;
  fd := nullif(m->>'flowered', '')::date; hd := nullif(m->>'harvested', '')::date;
  if fd is not null and (fd > la + 1 or fd < la - 3650) then raise exception 'The day it went into flower is in the last 10 years'; end if;
  if hd is not null and (hd > la + 1 or hd < la - 3650) then raise exception 'The harvest day is in the last 10 years'; end if;
  if fd is not null and hd is not null and hd < fd then raise exception 'The harvest comes after it went into flower'; end if;
  dg := (m->>'dry_g')::numeric; th := (m->>'thc')::numeric; tp := (m->>'terps')::numeric;
  if dg is not null and (dg < 0 or dg > 1000000) then raise exception 'Dry flower is 0 to 1,000,000 grams'; end if;
  if th is not null and (th < 0 or th > 100) then raise exception 'THC is a percent, 0 to 100'; end if;
  if tp is not null and (tp < 0 or tp > 100) then raise exception 'Terpenes are a percent, 0 to 100'; end if;
  ts := nullif(btrim(coalesce(m->>'test', '')), '');
  if length(ts) > 500 then raise exception 'The test notes are up to 500 characters'; end if;
  if v_id is null then
    insert into public.cult_pheno_runs (pheno_id, hunt_id, site, run, room, plants, flowered, harvested, dry_g, thc, terps, test,
      nose, grind, taste, smooth, uniq, look, terp_notes, traits, starred, scored_by, scored_at, created_by)
    values (ph.id, h.id, h.site, rn::int, rm, pl::int, fd, hd, round(dg, 1), round(th, 2), round(tp, 2), ts,
      sc[1], sc[2], sc[3], sc[4], sc[5], lk, tn, tr, st, sby, sat, who) returning * into saved;
    insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('run', saved.id, null, public.cult_strain_snap(to_jsonb(saved)), who);
  else
    update public.cult_pheno_runs set run = rn::int, room = rm, plants = pl::int, flowered = fd, harvested = hd, dry_g = round(dg, 1),
      thc = round(th, 2), terps = round(tp, 2), test = ts, nose = sc[1], grind = sc[2], taste = sc[3], smooth = sc[4], uniq = sc[5],
      look = lk, terp_notes = tn, traits = tr, starred = st, scored_by = sby, scored_at = sat, updated_by = who, updated_at = now()
     where id = v_id returning * into saved;
    if public.cult_strain_snap(to_jsonb(saved)) <> public.cult_strain_snap(to_jsonb(x)) then
      insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('run', v_id, public.cult_strain_snap(to_jsonb(x)), public.cult_strain_snap(to_jsonb(saved)), who);
    end if;
  end if;
  return to_jsonb(saved);
end $$;
revoke all on function public.cult_pheno_run_save(jsonb) from public, anon;
grant execute on function public.cult_pheno_run_save(jsonb) to authenticated;

-- a run removed or put back (refused when its pheno has that run number again, or the pheno is removed)
create or replace function public.cult_pheno_run_delete(p_id bigint, p_restore boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text := public.cult_jwt_email(); x public.cult_pheno_runs; saved public.cult_pheno_runs;
begin
  if not public.cult_can_work() then raise exception 'Only people who check off tasks record pheno hunts'; end if;
  select * into x from public.cult_pheno_runs where id = p_id for update;
  if x.id is null or not (x.site = any(public.cult_my_sites())) then raise exception 'No such run'; end if;
  if coalesce(p_restore, false) then
    if x.deleted_at is null then return to_jsonb(x); end if;
    if not exists (select 1 from public.cult_phenos y where y.id = x.pheno_id and y.deleted_at is null) then
      raise exception 'Can''t put it back: its pheno is removed';
    end if;
    if exists (select 1 from public.cult_pheno_runs y where y.pheno_id = x.pheno_id and y.run = x.run and y.deleted_at is null) then
      raise exception 'Can''t put it back: the pheno has a run % again', x.run;
    end if;
    update public.cult_pheno_runs set deleted_at = null, deleted_by = null, updated_by = who, updated_at = now() where id = p_id returning * into saved;
  else
    if x.deleted_at is not null then return to_jsonb(x); end if;
    update public.cult_pheno_runs set deleted_at = now(), deleted_by = who where id = p_id returning * into saved;
  end if;
  insert into public.cult_strain_edits (kind, row_id, before, after, edited_by) values ('run', p_id, public.cult_strain_snap(to_jsonb(x)), public.cult_strain_snap(to_jsonb(saved)), who);
  return to_jsonb(saved);
end $$;
revoke all on function public.cult_pheno_run_delete(bigint, boolean) from public, anon;
grant execute on function public.cult_pheno_run_delete(bigint, boolean) to authenticated;

-- this file's first version (applied 2026-12-10) named these two cult_run_save(jsonb) and cult_run_delete(bigint, boolean), beside
-- the room runs' cult_run_save(text, jsonb) and cult_run_delete(text, text): only those first-version ones go
drop function if exists public.cult_run_save(jsonb);
drop function if exists public.cult_run_delete(bigint, boolean);

-- ---------------------------------------------------------------- history
-- a hunt's changes (itself, its phenos, their runs), newest first, to those who record hunts at its facility
create or replace function public.cult_hunt_history(p_hunt bigint)
returns table (id bigint, kind text, row_id bigint, before jsonb, after jsonb, edited_by text, edited_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare h public.cult_hunts;
begin
  if not public.cult_can_work() then raise exception 'Only people who check off tasks see a hunt''s history'; end if;
  select * into h from public.cult_hunts z where z.id = p_hunt;
  if h.id is null or not (h.site = any(public.cult_my_sites())) then raise exception 'No such pheno hunt'; end if;
  return query
    select e.id, e.kind, e.row_id, e.before, e.after, e.edited_by, e.edited_at
      from public.cult_strain_edits e
     where (e.kind = 'hunt' and e.row_id = h.id)
        or (e.kind = 'pheno' and e.row_id in (select y.id from public.cult_phenos y where y.hunt_id = h.id))
        or (e.kind = 'run' and e.row_id in (select r.id from public.cult_pheno_runs r where r.hunt_id = h.id))
     order by e.edited_at desc, e.id desc
     limit 500;
end $$;
revoke all on function public.cult_hunt_history(bigint) from public, anon;
grant execute on function public.cult_hunt_history(bigint) to authenticated;

-- one of those put back as it was after that change: through the hunt, pheno or run save (their checks; a new change of its own).
-- A removed one comes back with Put back, not here.
create or replace function public.cult_hunt_restore(p_edit bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.cult_strain_edits; a jsonb;
begin
  if not public.cult_can_work() then raise exception 'Only people who check off tasks record pheno hunts'; end if;
  select * into e from public.cult_strain_edits z where z.id = p_edit and z.kind in ('hunt', 'pheno', 'run');
  if e.id is null then raise exception 'No such change'; end if;
  a := e.after;
  if a->>'deleted_at' is not null then raise exception 'That change removed it: Put back brings it back'; end if;
  if e.kind = 'hunt' then
    return public.cult_hunt_save(jsonb_build_object('id', e.row_id) || jsonb_strip_nulls(jsonb_build_object('site', a->'site')) || jsonb_build_object(
      'name', a->'name', 'seeds', a->'seeds', 'sprouted', a->'sprouted', 'popped', a->'popped', 'metrc', coalesce(a->'metrc', '[]'::jsonb), 'status', a->'status', 'notes', a->'notes'));
  elsif e.kind = 'pheno' then
    return public.cult_pheno_save(jsonb_build_object('id', e.row_id, 'num', a->'num', 'stage', a->'stage', 'notes', a->'notes', 'strain_id', a->'strain_id',
      'tag', a->'tag', 'cloned', a->'cloned', 'mom_loc', a->'mom_loc', 'mom_tag', a->'mom_tag', 'called', a->'called'));
  else
    return public.cult_pheno_run_save(jsonb_build_object('id', e.row_id, 'run', a->'run', 'room', a->'room', 'plants', a->'plants', 'flowered', a->'flowered',
      'harvested', a->'harvested', 'dry_g', a->'dry_g', 'thc', a->'thc', 'terps', a->'terps', 'test', a->'test')
      || jsonb_build_object('nose', a->'nose', 'grind', a->'grind', 'taste', a->'taste', 'smooth', a->'smooth', 'uniq', a->'uniq', 'look', a->'look',
        'terp_notes', a->'terp_notes', 'traits', a->'traits', 'starred', coalesce(a->'starred', 'false'::jsonb)));
  end if;
end $$;
revoke all on function public.cult_hunt_restore(bigint) from public, anon;
grant execute on function public.cult_hunt_restore(bigint) to authenticated;
