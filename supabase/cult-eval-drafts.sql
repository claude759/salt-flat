-- Apply after cult-evaluations.sql and cult-eval-sheets.sql. Unconfirmed work
-- is private to the original reviewer, even when two accounts cover the same sites.
begin;
create table if not exists public.cult_eval_drafts (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  sites text[] not null,
  worker boolean not null,
  rev integer not null default 1,
  body jsonb not null,
  photos jsonb not null default '{}',
  touched timestamptz not null default now()
);
alter table public.cult_eval_drafts enable row level security;
revoke all on public.cult_eval_drafts from public, anon, authenticated;
create index if not exists cult_eval_drafts_owner on public.cult_eval_drafts(owner_id,touched desc);

-- Send the image bytes only once per sheet or rotation. List never returns images,
-- samples or the reviewer's identity. Editing a second tab cannot clobber the first.
create or replace function public.cult_eval_draft(
  op text, draft uuid default null, revision integer default null,
  content jsonb default null, images jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  allowed text[] := public.cult_eval_sites();
  staff boolean := coalesce(public.cult_can_work(),false);
  d public.cult_eval_drafts;
  keep text[];
  pics jsonb;
begin
  if me is null or coalesce(cardinality(allowed),0)=0 then raise exception 'Evaluation access required'; end if;
  if op='list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'rev',x.rev,'at',x.touched,
      'title',x.body->>'title','direct',x.body->'direct','remaining',x.body->'remaining','held',x.body->'held')
      order by x.touched desc) from public.cult_eval_drafts x
      where x.owner_id=me and x.sites <@ allowed and x.worker=staff),'[]');
  end if;
  if draft is null then raise exception 'Missing draft'; end if;
  select * into d from public.cult_eval_drafts x
    where x.id=draft and x.owner_id=me and x.sites <@ allowed and x.worker=staff for update;
  if op='open' and d.id is not null then
    return jsonb_build_object('body',d.body,'rev',d.rev,'photos',d.photos);
  end if;
  if revision is distinct from coalesce(d.rev,0) then raise exception 'Draft changed. Reopen the latest draft.'; end if;
  if op='discard' and d.id is not null then
    delete from public.cult_eval_drafts where id=draft and owner_id=me;
    return jsonb_build_object('rev',0);
  end if;
  if op is distinct from 'save' or jsonb_typeof(content->'pages') is distinct from 'array'
      or jsonb_array_length(content->'pages') not between 1 and 6 or octet_length(content::text)>1048576
      or jsonb_typeof(images) is distinct from 'object' then raise exception 'Check the draft'; end if;
  select coalesce(array_agg(t->>'photo') filter(where t->>'photo' is not null),'{}')
    into keep from jsonb_array_elements(content->'pages') t;
  if exists(select 1 from jsonb_each_text(images) x where x.key <> all(keep)
    or x.value is null or length(x.value)>5592408 or left(x.value,4)<>'/9j/') then raise exception 'Check draft photos'; end if;
  if d.id is null or images <> '{}' or exists(select 1 from jsonb_object_keys(d.photos) k where k <> all(keep)) then
    select coalesce(jsonb_object_agg(x.key,x.value),'{}') into pics
      from jsonb_each(coalesce(d.photos,'{}') || images) x where x.key=any(keep);
  end if;
  if not coalesce(pics,d.photos) ?& keep then raise exception 'Missing draft photos'; end if;
  if d.id is null then
    insert into public.cult_eval_drafts(id,owner_id,sites,worker,body,photos)
      values(draft,me,allowed,staff,content,pics);
  else
    update public.cult_eval_drafts set body=content, photos=coalesce(pics,photos), touched=now(), rev=revision+1
      where id=draft and owner_id=me;
  end if;
  return jsonb_build_object('rev',revision+1);
end $$;
revoke all on function public.cult_eval_draft(text,uuid,integer,jsonb,jsonb) from public, anon;
grant execute on function public.cult_eval_draft(text,uuid,integer,jsonb,jsonb) to authenticated;

-- Commit the confirmed subset and retire it from the draft in the same transaction.
-- A failed confirmation leaves the saved draft intact, including held samples.
create or replace function public.cult_eval_finish(
  draft uuid, revision integer, entries jsonb, sheets jsonb, remaining jsonb, decision boolean default false
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare d public.cult_eval_drafts; result jsonb; pages jsonb; saved jsonb;
begin
  select * into d from public.cult_eval_drafts x where x.id=draft and x.owner_id=auth.uid()
    and x.worker=coalesce(public.cult_can_work(),false) and x.sites <@ public.cult_eval_sites() for update;
  if d.id is null or revision is distinct from d.rev then raise exception 'Draft changed. Reopen the latest draft.'; end if;
  if decision then
    result := public.cult_eval_call(entries);
  elsif jsonb_array_length(sheets)>0 then
    select jsonb_agg(jsonb_build_object('jpeg',d.photos->(x.page->>'photo'),'sites',x.page->'sites') order by x.n)
      into pages from jsonb_array_elements(sheets) with ordinality x(page,n);
    result := public.cult_eval_confirm_sheets(entries,pages);
  else
    result := public.cult_eval_confirm(entries);
  end if;
  saved := public.cult_eval_draft(case when remaining is null then 'discard' else 'save' end,draft,revision,remaining);
  return result || saved;
end $$;
revoke all on function public.cult_eval_finish(uuid,integer,jsonb,jsonb,jsonb,boolean) from public, anon;
grant execute on function public.cult_eval_finish(uuid,integer,jsonb,jsonb,jsonb,boolean) to authenticated;

-- Two people can be working through the same labels. Lock and check the original
-- sample before passing the missing fields through the standard audited save.
create or replace function public.cult_pheno_missing_tags(p jsonb, expected jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare x public.cult_phenos;
begin
  if public.cult_can_work() is not true or public.cult_preview_site() is not null then raise exception 'Check editing access'; end if;
  select * into x from public.cult_phenos where id=(p->>'id')::bigint and deleted_at is null
    and site=any(public.cult_my_sites()) for update;
  if x.id is null or (p - 'id' - 'tag' - 'mom_tag') <> '{}' or not (p ?| array['tag','mom_tag'])
     or x.hunt_id is distinct from (expected->>'hunt')::bigint or x.num is distinct from (expected->>'num')::int
     or x.updated_at is distinct from (expected->>'at')::timestamptz or x.site is distinct from expected->>'site'
     or (p ? 'tag' and x.tag is not null) or (p ? 'mom_tag' and x.mom_tag is not null)
     or not exists (select 1 from public.cult_hunts h where h.id=x.hunt_id and h.site=x.site and h.deleted_at is null and h.status='active')
  then raise exception 'This request changed. Refresh and check the label again.'; end if;
  return public.cult_pheno_save(p);
end $$;
revoke all on function public.cult_pheno_missing_tags(jsonb,jsonb) from public, anon;
grant execute on function public.cult_pheno_missing_tags(jsonb,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
