-- Current decisions on the Pheno hunts list. The paper day may precede the
-- upload, and an unrelated edit (notes, tags, etc.) can follow it.
-- Only the last change to the current decision, never earlier versions or notes.
create or replace function public.cult_call_stamps()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'stage', p.stage, 'at', stamp.edited_at,
    'author', split_part(stamp.edited_by, '@', 1)
  )), '[]'::jsonb)
  from public.cult_phenos p
  join public.cult_hunts h on h.id = p.hunt_id and h.site = p.site
  join lateral (
    select e.edited_at, e.edited_by
      from public.cult_strain_edits e
     where e.kind = 'pheno' and e.row_id = p.id
       and e.after->>'stage' = p.stage
       and (e.before->>'stage' is distinct from p.stage
         or (e.before->>'called' is null and e.after->>'called' is not null))
     order by e.edited_at desc, e.id desc limit 1
  ) stamp on true
  where (select public.cult_can_view())
    and p.site = any((select public.cult_my_sites())::text[])
    and h.status = 'active' and h.deleted_at is null
    and p.deleted_at is null and p.stage <> 'growing';
$$;
revoke all on function public.cult_call_stamps() from public, anon;
grant execute on function public.cult_call_stamps() to authenticated;
