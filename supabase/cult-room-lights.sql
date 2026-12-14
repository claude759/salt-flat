-- Flower room fixture counts. Apply after cultivation.sql. Null keeps the automatic trim / map count.
begin;
set local lock_timeout = '4s';
alter table public.cult_rooms add column if not exists fixture_counts integer[];

create table if not exists public.cult_fixture_edits (
  id bigint generated always as identity primary key,
  room_id text not null references public.cult_rooms(id),
  before_counts integer[],
  after_counts integer[],
  edited_at timestamptz not null default clock_timestamp(),
  edited_by text not null
);
create index if not exists cult_fixture_edits_room on public.cult_fixture_edits(room_id, id);
alter table public.cult_fixture_edits enable row level security;
revoke all on public.cult_fixture_edits from public, anon, authenticated;
grant select on public.cult_fixture_edits to authenticated;
drop policy if exists cult_fixture_history on public.cult_fixture_edits;
create policy cult_fixture_history on public.cult_fixture_edits for select to authenticated
  using ((select public.cult_can_edit()) and room_id = any((select public.cult_my_rooms())::text[]));
create or replace trigger cult_scope_guard before insert or update or delete on public.cult_fixture_edits
  for each row execute function public.cult_scope_guard();

-- Positional counts follow the physical tables through zone swaps. Check the room version under a row lock.
-- Restoring a version goes through this same save and leaves the original edit in history.
create or replace function public.cult_fixture_set(p_room text, p_version timestamptz, p_counts jsonb)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '4s' as $$
declare
  r public.cult_rooms;
  counts integer[];
  stamp timestamptz;
  actor text := public.cult_jwt_email();
begin
  if public.cult_can_edit() is not true then raise exception 'Room setup access required'; end if;
  select * into r from public.cult_rooms where id=p_room and active and id=any(public.cult_my_rooms()) for update;
  if not found then raise exception 'Room unavailable'; end if;
  if r.updated_at is distinct from p_version then
    raise exception 'Room changed. Refresh and review the lights again.';
  end if;
  if p_counts is not null and p_counts <> 'null'::jsonb then
    if jsonb_typeof(p_counts) <> 'array' then raise exception 'Provide the lights for each table'; end if;
    if jsonb_array_length(p_counts) <> greatest(1, jsonb_array_length(r.layout->'tables')) then
      raise exception 'Check the number of tables';
    end if;
    if exists (select from jsonb_array_elements(p_counts) x
               where jsonb_typeof(x) <> 'number' or x::text !~ '^[0-9]{1,3}$') then
      raise exception 'Use whole numbers for the lights';
    end if;
    counts := array(select x::int from jsonb_array_elements_text(p_counts) x);
    if 200 < any(counts) then raise exception 'Use 0 to 200 lights per table'; end if;
  end if;
  if counts is distinct from r.fixture_counts then
    stamp := clock_timestamp();
    update public.cult_rooms set fixture_counts=counts, updated_at=stamp, updated_by=actor where id=r.id
      returning updated_at into stamp;
    insert into public.cult_fixture_edits(room_id,before_counts,after_counts,edited_by,edited_at)
      values (r.id,r.fixture_counts,counts,actor,stamp);
  end if;
  return jsonb_build_object('fixture_counts',counts,'updated_at',coalesce(stamp,r.updated_at));
end $$;
revoke all on function public.cult_fixture_set(text,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.cult_fixture_set(text,timestamptz,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
