-- Apply after cult-evaluations.sql. A sheet is shared by the approved rows on it.
-- Keep the actual JPEG outside ordinary record reads, history and room photos.
begin;
create table if not exists public.cult_eval_sheets (
  id bigint generated always as identity primary key,
  sites text[] not null check (cardinality(sites)>0 and sites <@ array['F','I','O','S']::text[]),
  jpeg bytea not null check (octet_length(jpeg) between 4 and 4194304
    and substring(jpeg from 1 for 3)=decode('ffd8ff','hex') and substring(jpeg from octet_length(jpeg)-1)=decode('ffd9','hex')),
  digest bytea generated always as (sha256(jpeg)) stored,
  saved_at timestamptz not null default now(),
  saved_by text not null,
  unique (sites,digest)
);
create table if not exists public.cult_eval_links (
  id bigint generated always as identity primary key,
  sheet_id bigint not null references public.cult_eval_sheets(id),
  run_id bigint not null references public.cult_pheno_runs(id),
  num integer not null,
  sheet_day date not null,
  score_hash text not null,
  linked_at timestamptz not null default now(),
  linked_by text not null
);
create index if not exists cult_eval_link_run on public.cult_eval_links(run_id,sheet_id,id desc);
alter table public.cult_eval_sheets enable row level security;
alter table public.cult_eval_links enable row level security;
revoke all on public.cult_eval_sheets,public.cult_eval_links from public, anon, authenticated;

-- A source remains available if the typed record changes. Do not imply that a
-- revised score or transcription is what the photo originally supported.
create or replace function public.cult_eval_hash(r public.cult_pheno_runs) returns text
language sql stable set search_path = '' as $$
  select md5(jsonb_build_array(r.pheno_id,r.run,r.nose,r.grind,r.taste,r.smooth,r.uniq,
    r.look,r.terp_notes,r.traits,r.starred)::text);
$$;
revoke all on function public.cult_eval_hash(public.cult_pheno_runs) from public, anon, authenticated;

-- The caller must have access to the current run AND every site on the page.
-- Recheck for the image request too, including any assignment changes.
create or replace function public.cult_eval_source_rows()
returns table(run_id bigint,sheet_id bigint,num integer,sheet_day date,changed boolean,link_id bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  full_view boolean := public.cult_can_view() is true;
  allowed_sites text[] := case when full_view then public.cult_my_sites() else public.cult_eval_sites() end;
begin
  if coalesce(cardinality(allowed_sites),0)=0 then return; end if;
  return query
    select distinct on (l.run_id,l.sheet_id) l.run_id,l.sheet_id,l.num,l.sheet_day,
      (l.num<>p.num or l.score_hash<>public.cult_eval_hash(r)),l.id
    from public.cult_eval_links l
    join public.cult_eval_sheets s on s.id=l.sheet_id
    join public.cult_pheno_runs r on r.id=l.run_id
    join public.cult_phenos p on p.id=r.pheno_id and p.hunt_id=r.hunt_id and p.site=r.site
    join public.cult_hunts h on h.id=p.hunt_id and h.site=p.site
    where r.site=any(allowed_sites) and s.sites <@ allowed_sites
      and r.deleted_at is null and p.deleted_at is null and h.deleted_at is null
      and (full_view or h.status='active')
    order by l.run_id,l.sheet_id,l.id desc;
end $$;
revoke all on function public.cult_eval_source_rows() from public, anon, authenticated;

create or replace function public.cult_eval_sources() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x)-'link_id' order by x.link_id desc),'[]'::jsonb)
    from public.cult_eval_source_rows() x;
$$;
revoke all on function public.cult_eval_sources() from public, anon;
grant execute on function public.cult_eval_sources() to authenticated;

create or replace function public.cult_eval_photo(p_sheet bigint,p_run bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(replace(encode(s.jpeg,'base64'),chr(10),''))
    from public.cult_eval_sheets s where s.id=p_sheet and exists
      (select 1 from public.cult_eval_source_rows() x where x.run_id=p_run and x.sheet_id=s.id);
$$;
revoke all on function public.cult_eval_photo(bigint,bigint) from public, anon;
grant execute on function public.cult_eval_photo(bigint,bigint) to authenticated;

-- Use the same confirmation, version checks and audit trail as manual scoring.
-- Images, links and all scores commit together. Numeric page references are
-- local to this request. Never accept a client-supplied stored sheet or run ID.
create or replace function public.cult_eval_confirm_sheets(p jsonb,sheets jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  who text := public.cult_jwt_email();
  result jsonb; page jsonb; i integer; scope text[]; bytes bytea; sid bigint; n integer;
begin
  if public.cult_eval_allowed() is not true then raise exception 'Evaluation access required'; end if;
  if jsonb_typeof(sheets) is distinct from 'array' or jsonb_array_length(sheets) not between 1 and 6
    or exists (select 1 from jsonb_array_elements(p) j where coalesce(j->>'sheet','') !~ '^[1-6]$'
      or (j->>'sheet')::int>jsonb_array_length(sheets))
    then raise exception 'Check the photo for each sample'; end if;
  result := public.cult_eval_confirm(p);
  for i in 1..jsonb_array_length(sheets) loop
    page := sheets->(i-1);
    if jsonb_typeof(page->'jpeg') is distinct from 'string' or length(page->>'jpeg')>5592408
      or jsonb_typeof(page->'sites') is distinct from 'array'
      then raise exception 'Check sheet % and try again',i; end if;
    -- Include sites of held rows too. If any row is unidentified the app
    -- supplies all sites. Confirmed rows always use server-resolved sites.
    select array_agg(site order by site) into scope from (
      select h.site from jsonb_array_elements(p) j join public.cult_hunts h on h.id=(j->>'hunt_id')::bigint
        where (j->>'sheet')::int=i
      union select jsonb_array_elements_text(page->'sites')
    ) x;
    bytes := decode(page->>'jpeg','base64');
    insert into public.cult_eval_sheets(sites,jpeg,saved_by) values(scope,bytes,who)
      on conflict (sites,digest) do nothing returning id into sid;
    if sid is null then
      select s.id into strict sid from public.cult_eval_sheets s where s.sites=scope and s.digest=sha256(bytes);
    end if;
    insert into public.cult_eval_links(sheet_id,run_id,num,sheet_day,score_hash,linked_by)
      select sid,r.id,x.num,(j->>'date')::date,public.cult_eval_hash(r),who
      from jsonb_array_elements(p) j
      join public.cult_phenos x on x.hunt_id=(j->>'hunt_id')::bigint and x.num=(j->>'num')::int and x.deleted_at is null
      join public.cult_pheno_runs r on r.pheno_id=x.id and r.hunt_id=x.hunt_id and r.site=x.site
        and r.run=(j->>'run')::int and r.deleted_at is null
      where (j->>'sheet')::int=i;
    get diagnostics n = row_count;
    if n=0 or n<>(select count(*) from jsonb_array_elements(p) j where (j->>'sheet')::int=i)
      then raise exception 'Could not link sheet % to its samples',i; end if;
  end loop;
  return result;
end $$;
revoke all on function public.cult_eval_confirm_sheets(jsonb,jsonb) from public, anon;
grant execute on function public.cult_eval_confirm_sheets(jsonb,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
