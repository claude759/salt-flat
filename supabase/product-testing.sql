-- California Sales + Field. Inventory and document references never ship in the public bundle.
begin;
create table if not exists public.product_test_catalog (
  id integer primary key check (id=1),
  synced_at timestamptz not null, revision bigint not null,
  catalog jsonb not null
);
alter table public.product_test_catalog enable row level security;
revoke all on table public.product_test_catalog from public, anon, authenticated;

create or replace function public.product_tests_read(p_revision bigint default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare answer jsonb;
begin
  if not exists (
    select 1 from auth.users u
    left join public.profiles p on p.id=u.id
    left join public.app_access a on a.email=lower(u.email)
    where u.id=auth.uid() and u.email_confirmed_at is not null
      and u.deleted_at is null and (u.banned_until is null or u.banned_until < now())
      and (p.id is null or p.active)
      and ((a.states in ('CA','all') and lower(u.email) like '%@wizardtrees.com')
        or (p.active and not p.must_change_password and
          ((p.role='admin' and (p.region is null or p.region='CA'))
           or (p.role='ba' and p.region='CA' and not p.non_ba))))
  ) then raise exception 'California access required' using errcode='42501'; end if;
  select jsonb_build_object('revision',revision,'synced',synced_at,
       'catalog',case when p_revision is distinct from revision then catalog end)
    into answer from public.product_test_catalog where id=1;
  return answer;
end $$;
revoke all on function public.product_tests_read(bigint) from public,anon;
grant execute on function public.product_tests_read(bigint) to authenticated;

-- Same private credential as the existing inventory publisher. Callers cannot select its hash.
create or replace function public.product_tests_save(p_token text,p_catalog jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare prev jsonb; rev bigint; rows_ jsonb := p_catalog->'rows';
begin
  if not exists (select 1 from public.pipeline_inventory_secret
    where token_hash=encode(sha256(convert_to(p_token,'utf8')),'hex'))
    then raise exception 'Invalid publisher' using errcode='42501'; end if;
  if jsonb_typeof(rows_) is distinct from 'array' or jsonb_array_length(rows_)<5
    or p_catalog->>'distru' is null or p_catalog->>'nabis' is null
    or exists(select 1 from jsonb_array_elements(rows_) r where coalesce(r->>'key','')=''
      or coalesce(r->>'group','') not in ('Retail','Samples','History','Review')
      or (r->>'group'='Review') is distinct from (r->>'lab' is null)
      or (r->>'group'='History' and (r->>'n' is not null or r->'d'<>'[]'::jsonb)))
    or (select count(distinct r->>'key') from jsonb_array_elements(rows_) r) <> jsonb_array_length(rows_)
    then raise exception 'Incomplete catalog'; end if;
  select catalog into prev from public.product_test_catalog where id=1 for update;
  if (p_catalog->>'distru')::timestamptz < (prev->>'distru')::timestamptz
     or (p_catalog->>'nabis')::timestamptz < (prev->>'nabis')::timestamptz
    then raise exception 'Inventory moved backwards'; end if;
  -- A missing archive or a partial publish must not erase previously verified batches.
  if exists (select 1 from jsonb_array_elements(prev->'rows') old
    where old->>'group'<>'Review' and not exists (
      select 1 from jsonb_array_elements(rows_) r where r->>'key'=old->>'key'))
    then raise exception 'Missing prior batches'; end if;
  insert into public.product_test_catalog as t values (1,now(),1,p_catalog)
    on conflict(id) do update set synced_at=now(), catalog=excluded.catalog,
      revision=t.revision+case when t.catalog is distinct from excluded.catalog then 1 else 0 end
    returning revision into rev;
  return jsonb_build_object('revision',rev,'rows',jsonb_array_length(rows_));
end $$;
revoke all on function public.product_tests_save(text,jsonb) from public,authenticated;
grant execute on function public.product_tests_save(text,jsonb) to anon;
notify pgrst,'reload schema';
commit;
