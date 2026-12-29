-- Evaluation sheets. Reads and saves use the caller's identity. A private reviewer
-- assignment grants calls and optionally a read-only schedule, never general room access.
-- Apply after cult-strains.sql and cult-hunt-trace.sql.
-- Verify the transaction-local flag is supported before replacing either trigger.
do $$ begin perform set_config('cult.eval_site','',true); end $$;
create table if not exists public.cult_eval_reviewers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  sites text[] not null check (cardinality(sites) > 0 and sites <@ array['F','I','O','S']::text[])
);
alter table public.cult_eval_reviewers add column if not exists can_schedule boolean not null default false;
alter table public.cult_eval_reviewers enable row level security;
revoke all on public.cult_eval_reviewers from public, anon, authenticated;

create or replace function public.cult_eval_sites() returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null or public.is_staff() is not true or public.cult_session_live() is not true
      or public.cult_preview_site() is not null
      or exists (select 1 from public.cult_removed r where r.user_id = caller)
      or exists (select 1 from public.profiles p where p.id = caller and p.must_change_password)
      then return '{}'; end if;
  if public.cult_can_work() then return public.cult_my_sites(); end if;
  if public.cult_can_view() then
    if public.cult_eval_viewer() and exists (select 1 from public.profiles p join auth.users u on u.id=p.id
        where p.id=caller and p.active is not false and coalesce(u.banned_until<=now(),true))
      then return public.cult_my_sites(); end if;
    return '{}';
  end if;
  return coalesce((select x.sites from public.cult_eval_reviewers x
    join public.profiles p on p.id=x.user_id join auth.users u on u.id=x.user_id
    where x.user_id=caller and p.active is not false and coalesce(u.banned_until<=now(),true)), '{}');
end $$;
revoke all on function public.cult_eval_sites() from public, anon, authenticated;

create or replace function public.cult_eval_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select cardinality(public.cult_eval_sites()) > 0;
$$;
revoke all on function public.cult_eval_allowed() from public, anon;
grant execute on function public.cult_eval_allowed() to authenticated;

-- Limited accounts use a separate gate. A grant of ordinary Cultivation access
-- replaces this path, so changing a person's regular sites cannot silently add sites.
create or replace function public.cult_eval_scope() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('sites',e.sites,'schedule',e.can_schedule)
    from public.cult_eval_reviewers e where e.user_id = auth.uid()
      and public.cult_can_view() is false and cardinality(public.cult_eval_sites()) > 0;
$$;
revoke all on function public.cult_eval_scope() from public, anon;
grant execute on function public.cult_eval_scope() to authenticated;

-- Show the grant on People even before the first visit. Return only the fields
-- needed to label existing logins. Only admins have access to this list.
create or replace function public.cult_eval_people() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.cult_is_admin() is not true then raise exception 'Admin access required'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',e.user_id,'name',coalesce(p.full_name,u.email),'email',u.email,
    'sites',e.sites,'schedule',e.can_schedule,'removed',r.user_id is not null,
    'inactive',coalesce(u.banned_until>now(),false) or p.active is false))
    from public.cult_eval_reviewers e join auth.users u on u.id=e.user_id
    join public.profiles p on p.id=e.user_id
    left join public.cult_removed r on r.user_id=e.user_id
    where not public.cult_admin_of(e.user_id)
      and not exists (select 1 from public.cult_access a where a.email=lower(u.email))), '[]'::jsonb);
end $$;
revoke all on function public.cult_eval_people() from public, anon;
grant execute on function public.cult_eval_people() to authenticated;

-- Keep the normal facility guard on both tables. The extra case is only for
-- reviewed scores and calls at the evaluator's assigned site, never removals
-- or reassignments. The local setting by itself confers no permission.
-- A guest (cult_access.guest: someone outside Wizard Trees who only looks) saves nothing, as in cult_scope_guard.
create or replace function public.cult_eval_scope_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  permitted boolean := false;
  editable text[];
begin
  if auth.uid() is not null and not public.cult_admin_of(auth.uid()) then
    if public.cult_guest() then raise exception 'View only: nothing is saved'; end if;
    if tg_op <> 'DELETE' and current_setting('cult.eval_site', true) = new.site
       and new.site = any(public.cult_eval_sites()) and new.deleted_at is null then
      editable := case tg_table_name
        when 'cult_phenos' then array['stage','called','updated_by','updated_at']
        when 'cult_pheno_runs' then array['nose','grind','taste','smooth','uniq','look','terp_notes','traits',
          'starred','dry_g','scored_by','scored_at','updated_by','updated_at'] end;
      permitted := editable is not null and (tg_op = 'INSERT'
        or (to_jsonb(old) - editable) = (to_jsonb(new) - editable));
    end if;
    if not permitted then
      if (tg_op <> 'INSERT' and public.cult_scope_row_ok(tg_table_name, to_jsonb(old)) is not true)
        or (tg_op <> 'DELETE' and public.cult_scope_row_ok(tg_table_name, to_jsonb(new)) is not true)
        then raise exception 'That room or facility isn''t one of yours'; end if;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.cult_eval_scope_guard() from public, anon, authenticated;
create or replace trigger cult_scope_guard before insert or update or delete on public.cult_phenos
  for each row execute function public.cult_eval_scope_guard();
create or replace trigger cult_scope_guard before insert or update or delete on public.cult_pheno_runs
  for each row execute function public.cult_eval_scope_guard();

-- Expose only the fields needed for review. Hash the full record for a stable
-- optimistic concurrency check, including edits made outside the review page.
create or replace function public.cult_eval_context() returns jsonb
language plpgsql stable security definer set search_path = '' set timezone = 'UTC' as $$
declare sites text[] := public.cult_eval_sites();
begin
  if cardinality(sites) = 0 then raise exception 'Evaluation access required'; end if;
  return (
    with hunts as (
      select h.* from public.cult_hunts h
       where h.deleted_at is null and h.status = 'active' and h.site = any(sites)
    ), phenos as (
      select x.* from public.cult_phenos x join hunts h on x.hunt_id = h.id and x.site = h.site
       where x.deleted_at is null
    ), runs as (
      select r.* from public.cult_pheno_runs r join phenos x on r.pheno_id = x.id and r.hunt_id = x.hunt_id and r.site = x.site
       where r.deleted_at is null
    )
    select jsonb_build_object(
      'hunts', coalesce((select jsonb_agg(jsonb_build_object(
        'id', h.id, 'name', h.name, 'site', h.site, 'metrc', h.metrc, 'popped', h.popped, 'version', md5(to_jsonb(h)::text))
        order by h.name, h.id) from hunts h), '[]'),
      'phenos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', x.id, 'hunt_id', x.hunt_id, 'num', x.num, 'stage', x.stage, 'called', x.called,
        'linked', x.strain_id is not null, 'version', md5(to_jsonb(x)::text))
        order by x.hunt_id, x.num) from phenos x), '[]'),
      'runs', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'hunt_id', r.hunt_id, 'pheno_id', r.pheno_id, 'run', r.run,
        'room', r.room, 'flowered', r.flowered, 'harvested', r.harvested, 'dry_g', case when public.cult_can_work() then r.dry_g end,
        'nose', r.nose, 'grind', r.grind, 'taste', r.taste, 'smooth', r.smooth, 'uniq', r.uniq,
        'look', r.look, 'terp_notes', r.terp_notes, 'traits', r.traits, 'starred', r.starred,
        'version', md5(to_jsonb(r)::text)) order by r.pheno_id, r.run) from runs r), '[]')
    )
  );
end $$;
revoke all on function public.cult_eval_context() from public, anon;
grant execute on function public.cult_eval_context() to authenticated;

-- The entire selection is a single transaction. Lock by hunt then number.
-- Missing/stale versions, invalid scores or conflicts cancel every row.
create or replace function public.cult_eval_confirm(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  sites text[] := public.cult_eval_sites();
  who text := public.cult_jwt_email();
  today date := (now() at time zone 'America/Los_Angeles')::date;
  h public.cult_hunts; ph public.cult_phenos; r public.cult_pheno_runs;
  old_ph jsonb; old_run jsonb;
  j jsonb; k text; sc numeric[]; n integer; rn integer; d date; st text; dg numeric;
  lk text; aroma text; flavor text; traits_ text;
  prev text := ''; saved integer := 0;
begin
  if cardinality(sites) = 0 or coalesce(who,'') = '' then raise exception 'Evaluation access required'; end if;
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) not between 1 and 80
    then raise exception 'Select 1 to 80 reviewed samples'; end if;
  for j in select value from jsonb_array_elements(p) order by value->>'hunt_id', value->>'num'
  loop
    if jsonb_typeof(j) is distinct from 'object' or j->'confirmed' is distinct from 'true'::jsonb
       or coalesce(j->>'hunt_id','') !~ '^[1-9][0-9]{0,17}$'
       or coalesce(j->>'num','') !~ '^[1-9][0-9]{0,2}$'
       or coalesce(j->>'run','') !~ '^([1-9]|[1-4][0-9]|50)$'
       or not (j ?& array['hunt_version','pheno_version','run_version','stage'])
       then raise exception 'Confirm the hunt, number, run and call for each sample'; end if;
    n := (j->>'num')::integer; rn := (j->>'run')::integer;
    if prev = (j->>'hunt_id') || ':' || n then raise exception 'Review #% only once per hunt per confirmation', n; end if;
    prev := (j->>'hunt_id') || ':' || n;
    foreach k in array array['nose','grind','taste','smooth','uniq'] loop
      if jsonb_typeof(j->k) is distinct from 'number' or (j->>k)::numeric not between 1 and 5
         or mod((j->>k)::numeric, 0.5) <> 0 then raise exception 'Score all five categories in half points from 1 to 5'; end if;
    end loop;
    sc := array[(j->>'nose')::numeric,(j->>'grind')::numeric,(j->>'taste')::numeric,
                (j->>'smooth')::numeric,(j->>'uniq')::numeric];
    if coalesce(j->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      then raise exception 'Check the evaluation date'; end if;
    d := (j->>'date')::date;
    if d > today or d < today - 3650 then raise exception 'Check the evaluation date'; end if;
    st := j->>'stage';
    if st is not null and st not in ('keeper','rerun','kill') then raise exception 'Choose one call or leave it unchanged'; end if;
    if jsonb_typeof(j->'starred') is distinct from 'boolean' or coalesce(j->>'blic','') !~ '^[YN-]{4}$'
      then raise exception 'Check the star and BLIC marks'; end if;
    if j->>'grams' is not null and (jsonb_typeof(j->'grams') <> 'number'
       or (j->>'grams')::numeric not between 0 and 1000000 or mod((j->>'grams')::numeric, 0.1) <> 0)
      then raise exception 'Enter the weight in grams, up to one decimal'; end if;
    if j->'apply_weight' = 'true'::jsonb and public.cult_can_work() is not true
      then raise exception 'A reviewer can record paper weights in notes only'; end if;
    if j->'apply_weight' = 'true'::jsonb and j->>'grams' is null then raise exception 'Dry flower needs a weight'; end if;
    foreach k in array array['look','aroma','flavor'] loop
      if j->>k is not null and jsonb_typeof(j->k) <> 'string' then raise exception 'Check the written notes'; end if;
    end loop;
    select * into h from public.cult_hunts x where x.id = (j->>'hunt_id')::bigint
      and x.site = any(sites) and x.deleted_at is null and x.status='active' for update;
    if h.id is null or md5(to_jsonb(h)::text) is distinct from j->>'hunt_version'
      then raise exception 'Hunt unavailable or changed. Refresh and review again.'; end if;
    if h.popped > d then raise exception 'Evaluation predates this hunt'; end if;
    perform set_config('cult.eval_site',h.site,true);
    select * into ph from public.cult_phenos x where x.hunt_id=h.id and x.num=n and x.deleted_at is null for update;
    if ph.id is null then
      if j->>'pheno_version' is not null or j->'create_number' is distinct from 'true'::jsonb
         or exists (select 1 from public.cult_phenos x where x.hunt_id=h.id and x.num=n)
        then raise exception 'Check the missing or removed number #%',n; end if;
    elsif ph.site <> h.site or md5(to_jsonb(ph)::text) is distinct from j->>'pheno_version' then
      raise exception '#% changed. Refresh and review again.',n;
    end if;
    if st is not null and ph.stage is distinct from st then
      if ph.strain_id is not null and st <> 'keeper' then raise exception 'Keep the linked strain on #% or leave its call unchanged',n; end if;
      if ph.stage <> 'growing' and j->'change_call' is distinct from 'true'::jsonb then raise exception 'Confirm the change to the existing call on #%',n; end if;
      if ph.called > d then raise exception '#% has a newer call. Leave it unchanged.',n; end if;
    end if;
    select * into r from public.cult_pheno_runs x where x.pheno_id=ph.id and x.run=rn and x.deleted_at is null for update;
    if (r.id is not null and (r.site <> h.site or r.hunt_id <> h.id or md5(to_jsonb(r)::text) is distinct from j->>'run_version'))
       or (r.id is null and (j->>'run_version' is not null or exists (
         select 1 from public.cult_pheno_runs x where x.pheno_id=ph.id and x.run=rn)))
       then raise exception 'Run % on #% changed or was removed. Refresh and review again.',rn,n; end if;
    if d < greatest(r.flowered,r.harvested) then raise exception 'Evaluation predates run % on #%',rn,n; end if;
    if (r.nose is not null or r.grind is not null or r.taste is not null or r.smooth is not null or r.uniq is not null
      or r.look is not null or r.terp_notes is not null or r.traits is not null or r.starred)
      and j->'replace_score' is distinct from 'true'::jsonb
      then raise exception 'Confirm replacement of the existing evaluation on #%',n; end if;
    dg := case when j->'apply_weight' = 'true'::jsonb then (j->>'grams')::numeric else r.dry_g end;
    lk := coalesce(nullif(btrim(j->>'look'),''),r.look);
    aroma := coalesce(nullif(btrim(j->>'aroma'),''),r.terp_notes);
    flavor := nullif(btrim(j->>'flavor'),'');
    traits_ := concat_ws(E'\n',
      case when flavor is not null then flavor else nullif(regexp_replace(r.traits,
        E'(^|\n)Sheet [0-9-]{10} · BLIC [YN-]{4}( · [0-9.]+ g on paper)?$', ''),'') end,
      'Sheet ' || (j->>'date') || ' · BLIC ' || (j->>'blic') ||
      case when j->>'grams' is not null then ' · ' || (j->>'grams') || ' g on paper' else '' end);
    if length(lk)>500 or length(aroma)>500 or length(traits_)>500 then raise exception 'Shorten the notes for #%',n; end if;

    old_ph := case when ph.id is not null then public.cult_strain_snap(to_jsonb(ph)) end;
    old_run := case when r.id is not null then public.cult_strain_snap(to_jsonb(r)) end;
    if ph.id is null then
      insert into public.cult_phenos(hunt_id,site,num,stage,called,created_by)
      values (h.id,h.site,n,coalesce(st,'growing'),case when st is not null then d end,who) returning * into ph;
    elsif st is not null and (ph.stage <> st or ph.called is null) then
      update public.cult_phenos set stage=st, called=d, updated_by=who, updated_at=now() where id=ph.id returning * into ph;
    end if;
    if old_ph is distinct from public.cult_strain_snap(to_jsonb(ph)) then
      insert into public.cult_strain_edits(kind,row_id,before,after,edited_by)
      values ('pheno',ph.id,old_ph,public.cult_strain_snap(to_jsonb(ph)),who);
    end if;
    if r.id is null then
      insert into public.cult_pheno_runs(pheno_id,hunt_id,site,run,nose,grind,taste,smooth,uniq,
                                           look,terp_notes,traits,starred,dry_g,scored_by,scored_at,created_by)
      values(ph.id,h.id,h.site,rn,sc[1],sc[2],sc[3],sc[4],sc[5],lk,aroma,traits_,(j->>'starred')::boolean,dg,who,now(),who)
      returning * into r;
    else
      if sc is distinct from array[r.nose,r.grind,r.taste,r.smooth,r.uniq] then r.scored_by := who; r.scored_at := now(); end if;
      update public.cult_pheno_runs set nose=sc[1], grind=sc[2], taste=sc[3], smooth=sc[4], uniq=sc[5],
        look=lk, terp_notes=aroma, traits=traits_, starred=(j->>'starred')::boolean, dry_g=dg,
        scored_by=r.scored_by, scored_at=r.scored_at, updated_by=who, updated_at=now() where id=r.id returning * into r;
    end if;
    if old_run is distinct from public.cult_strain_snap(to_jsonb(r)) then
      insert into public.cult_strain_edits(kind,row_id,before,after,edited_by)
      values ('run',r.id,old_run,public.cult_strain_snap(to_jsonb(r)),who);
    end if;
    saved := saved + 1;
  end loop;
  perform set_config('cult.eval_site','',true);
  return jsonb_build_object('saved',saved);
end $$;
revoke all on function public.cult_eval_confirm(jsonb) from public, anon;
grant execute on function public.cult_eval_confirm(jsonb) to authenticated;
-- A direct call changes only an existing number's decision. It cannot add a
-- run, change the score, edit a keeper's catalog link or alter any room data.
create or replace function public.cult_eval_call(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  h public.cult_hunts; ph public.cult_phenos; before_ jsonb;
  who text := public.cult_jwt_email();
  today date := (now() at time zone 'America/Los_Angeles')::date;
  d date; decision text := p->>'stage';
begin
  if public.cult_eval_scope() is null or coalesce(who,'')='' then raise exception 'Reviewer access required'; end if;
  if p->'confirmed' is distinct from 'true'::jsonb
     or coalesce(p->>'hunt_id','') !~ '^[1-9][0-9]{0,17}$'
     or coalesce(p->>'pheno_id','') !~ '^[1-9][0-9]{0,17}$'
     or coalesce(p->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     or coalesce(decision,'') not in ('keeper','kill','rerun','fast')
     then raise exception 'Review the call, sample and date before confirming'; end if;
  d := (p->>'date')::date;
  select * into h from public.cult_hunts x where x.id=(p->>'hunt_id')::bigint
    and x.site=any(public.cult_eval_sites()) and x.deleted_at is null and x.status='active' for update;
  if h.id is null or md5(to_jsonb(h)::text) is distinct from p->>'hunt_version'
    then raise exception 'Hunt unavailable or changed. Refresh and review again.'; end if;
  select * into ph from public.cult_phenos x where x.id=(p->>'pheno_id')::bigint
    and x.hunt_id=h.id and x.site=h.site and x.deleted_at is null for update;
  if ph.id is null or md5(to_jsonb(ph)::text) is distinct from p->>'pheno_version'
    then raise exception 'Sample unavailable or changed. Refresh and review again.'; end if;
  if ph.strain_id is not null then raise exception 'This keeper is linked to the catalog'; end if;
  if d>today or d<today-3650 or d<h.popped or d<ph.called then raise exception 'Check the call date'; end if;
  if ph.stage=decision and ph.called is not null then raise exception 'This call is already recorded'; end if;
  before_ := public.cult_strain_snap(to_jsonb(ph));
  perform set_config('cult.eval_site',h.site,true);
  update public.cult_phenos set stage=decision,called=d,updated_by=who,updated_at=now()
    where id=ph.id returning * into ph;
  perform set_config('cult.eval_site','',true);
  insert into public.cult_strain_edits(kind,row_id,before,after,edited_by)
    values ('pheno',ph.id,before_,public.cult_strain_snap(to_jsonb(ph)),who);
  return jsonb_build_object('saved',1);
end $$;
revoke all on function public.cult_eval_call(jsonb) from public, anon;
grant execute on function public.cult_eval_call(jsonb) to authenticated;

notify pgrst, 'reload schema';
