-- Cultivation: the history of what people add and change by hand (Gianni, 2026-12-23, of Veg Schedule: "I feel like we should
-- have a add button? what if they want to add something directly here?", then "Can we try to predict whatever features they
-- might need so they can handle all the scheduling and task themselves"; and his standing rule: "we should keep a history of
-- changes so we can always restore to a previous point"). Applied from Gianni's Mac after cultivation.sql and cult-notes.sql
-- (node ~/claude-sql/run-sql-ca.mjs supabase/cult-task-history.sql), never by the Pipeline deploy. Safe to run again.
--
-- A row is one thing changed: a room's added task (tbl room), a facility's (note), a room's own calendars, usual days and flip
-- date (cal), or a run plan's flip (run). before and after hold its fields, not its status: checking off has its own Undo.
-- What one save changed together (a weekly task's rows) shares a batch. The runoff check's and the meeting notes job's rows are not people's, so not kept here.
create table if not exists public.cult_task_changes (
  id          bigint generated always as identity primary key,
  batch       bigint not null,
  tbl         text not null check (tbl in ('room', 'note', 'cal', 'run')),
  task_id     bigint,                                             -- none for a room's calendar or a run
  site        text not null,
  room_id     text,
  what        text not null check (what in ('add', 'edit', 'delete', 'back')),   -- back: a deleted task put back
  before      jsonb,
  after       jsonb,
  at          timestamptz not null default now(),
  saved_by    text,
  restored_at timestamptz,
  restored_by text
);
alter table public.cult_task_changes drop constraint if exists cult_task_changes_tbl_check;   -- run: 2026-12-28
alter table public.cult_task_changes add constraint cult_task_changes_tbl_check check (tbl in ('room', 'note', 'cal', 'run'));
create sequence if not exists public.cult_task_batch;   -- a save's number
revoke all on sequence public.cult_task_batch from public, anon, authenticated;
create index if not exists cult_task_changes_batch on public.cult_task_changes (batch);
create index if not exists cult_task_changes_task on public.cult_task_changes (tbl, task_id, id desc);
create index if not exists cult_task_changes_site on public.cult_task_changes (site, id desc);
alter table public.cult_task_changes enable row level security;
revoke all on table public.cult_task_changes from public, anon, authenticated;
grant select on table public.cult_task_changes to authenticated;
drop policy if exists cult_task_changes_select on public.cult_task_changes;
create policy cult_task_changes_select on public.cult_task_changes for select to authenticated using (public.cult_can_view()
  and site = any((select public.cult_my_sites())::text[]) and (room_id is null or room_id = any((select public.cult_my_rooms())::text[])));

-- the fields kept, of a task's row
create or replace function public.cult_task_fields(p_tbl text, j jsonb) returns jsonb language sql immutable set search_path = public as $$
  select case p_tbl
    when 'room' then jsonb_build_object('due', j->'due', 'kind', j->'kind', 'text', j->'text', 'note', j->'note', 'veg', j->'veg')
    else jsonb_build_object('day', j->'day', 'section', j->'section', 'text', j->'text', 'room_id', j->'room_id', 'place', j->'place',
      'who', j->'who', 'daily', j->'daily', 'note', j->'note', 'dated', j->'dated') end;   -- dated: Add a task's, which History & restore shows
$$;
revoke all on function public.cult_task_fields(text, jsonb) from public, anon, authenticated;

-- one change; nothing when the fields are the same. The same person changing the same thing again within 5 minutes is one
-- change (a line typed on the Notes page saves as it is typed).
create or replace function public.cult_task_log(p_batch bigint, p_tbl text, p_id bigint, p_site text, p_room text, p_what text, p_before jsonb, p_after jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me text := public.cult_jwt_email(); l public.cult_task_changes;
begin
  if p_before is not distinct from p_after then return; end if;
  if p_what = 'edit' and p_tbl not in ('cal', 'run') then
    select * into l from public.cult_task_changes c where c.tbl = p_tbl and c.task_id = p_id order by c.id desc limit 1;
    if l.id is not null and l.saved_by = me and l.restored_at is null and l.what in ('add', 'edit') and l.at > now() - interval '5 minutes'
       and not exists (select 1 from public.cult_task_changes o where o.batch = l.batch and o.id <> l.id) then
      if l.what = 'edit' and l.before is not distinct from p_after then delete from public.cult_task_changes where id = l.id;   -- changed back
      else update public.cult_task_changes set after = p_after, at = now() where id = l.id; end if;
      return;
    end if;
  end if;
  insert into public.cult_task_changes (batch, tbl, task_id, site, room_id, what, before, after, saved_by)
  values (p_batch, p_tbl, p_id, p_site, p_room, p_what, p_before, p_after, me);
end $$;
revoke all on function public.cult_task_log(bigint, text, bigint, text, text, text, jsonb, jsonb) from public, anon, authenticated;

-- put a save back as it was before it: what it added goes, what it deleted comes back, what it changed returns to what it was,
-- while nothing has changed it since (else nothing is put back). By whoever may make that change; it is a change of its own.
create or replace function public.cult_task_restore(p_batch bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.cult_task_changes; t public.cult_room_tasks; x public.cult_notes_tasks; r public.cult_rooms; p public.cult_runs;
  me text := public.cult_jwt_email(); n int := 0; now_is jsonb; ids bigint[]; bt bigint;
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  select array_agg(id order by id desc) into ids from public.cult_task_changes where batch = p_batch and restored_at is null
    and site = any(public.cult_my_sites()) and (room_id is null or room_id = any(public.cult_my_rooms()));
  if ids is null then raise exception 'That change isn''t there, or it was already put back.'; end if;
  update public.cult_task_changes set restored_at = now(), restored_by = me where id = any(ids);
  bt := nextval('public.cult_task_batch');
  for c in select * from public.cult_task_changes where id = any(ids) order by id desc loop
    if c.tbl = 'cal' then
      if not public.cult_can_edit() then raise exception 'Only someone who sets up rooms can put this back.'; end if;
      select * into r from public.cult_rooms where id = c.room_id for update;
      select jsonb_object_agg(k, to_jsonb(r)->k) into now_is from jsonb_object_keys(c.after) k;
      if r.id is null or now_is is distinct from c.after then raise exception 'It has changed again since. Nothing was put back.'; end if;
      perform public.cult_room_set(c.room_id, (select jsonb_object_agg(k, case when v = 'null' and k <> 'flip_date' then '[]' else v end) from jsonb_each(c.before) b(k, v)));   -- a calendar never filled in is an empty one
    elsif c.tbl = 'run' then
      if not public.cult_can_edit() then raise exception 'Only someone who sets up rooms can put this back.'; end if;
      select * into p from public.cult_runs where room_id = c.room_id and run_key = c.after->>'run_key' and deleted_at is null for update;
      if p.run_key is null or p.flip_on is distinct from (c.after->>'flip_on')::date then raise exception 'It has changed again since. Nothing was put back.'; end if;
      perform public.cult_run_save(c.room_id, c.before);
      -- a plan left with nothing on it goes too, so the run is unplanned again
      if c.before->>'flip_on' is null and p.cut_by is null and p.transplant_on is null and p.plants_per_light is null and p.note is null and p.zones = '[]' then
        perform public.cult_run_delete(c.room_id, p.run_key);
      end if;
    elsif c.tbl = 'room' then
      select * into t from public.cult_room_tasks where id = c.task_id for update;
      if t.id is null then raise exception 'That task is gone.'; end if;
      if c.what in ('add', 'back') then
        if t.deleted_at is null then
          if not (public.cult_can_edit() or t.created_by = me) then raise exception 'only whoever added it, or an editor, can delete it'; end if;
          update public.cult_room_tasks set deleted_at = now(), deleted_by = me where id = t.id;
          perform public.cult_task_log(bt, 'room', t.id, c.site, t.room_id, 'delete', public.cult_task_fields('room', to_jsonb(t)), null);
        end if;
      elsif c.what = 'delete' then
        if t.deleted_at is not null then
          update public.cult_room_tasks set deleted_at = null, deleted_by = null where id = t.id;
          perform public.cult_task_log(bt, 'room', t.id, c.site, t.room_id, 'back', null, public.cult_task_fields('room', to_jsonb(t)));
        end if;
      else
        if t.deleted_at is not null or public.cult_task_fields('room', to_jsonb(t)) is distinct from c.after then
          raise exception 'It has changed again since. Nothing was put back.';
        end if;
        update public.cult_room_tasks set due = (c.before->>'due')::date, kind = c.before->>'kind', text = c.before->>'text',
          note = c.before->>'note', veg = coalesce((c.before->>'veg')::boolean, false) where id = t.id;
        perform public.cult_task_log(bt, 'room', t.id, c.site, t.room_id, 'edit', c.after, c.before);
      end if;
    else
      select * into x from public.cult_notes_tasks where id = c.task_id for update;
      if x.id is null then raise exception 'That task is gone.'; end if;
      if c.what in ('add', 'back') then
        if x.deleted_at is null then
          update public.cult_notes_tasks set deleted_at = now(), deleted_by = me where id = x.id;
          perform public.cult_task_log(bt, 'note', x.id, x.site, x.room_id, 'delete', public.cult_task_fields('note', to_jsonb(x)), null);
        end if;
      elsif c.what = 'delete' then
        if x.deleted_at is not null then
          update public.cult_notes_tasks set deleted_at = null, deleted_by = null, updated_by = me, updated_at = now() where id = x.id;
          perform public.cult_task_log(bt, 'note', x.id, x.site, x.room_id, 'back', null, public.cult_task_fields('note', to_jsonb(x)));
        end if;
      else
        if x.deleted_at is not null or public.cult_task_fields('note', to_jsonb(x)) is distinct from c.after then
          raise exception 'It has changed again since. Nothing was put back.';
        end if;
        update public.cult_notes_tasks set day = (c.before->>'day')::date, section = c.before->>'section', text = c.before->>'text',
          room_id = c.before->>'room_id', place = c.before->>'place', who = array(select jsonb_array_elements_text(c.before->'who')),
          daily = coalesce((c.before->>'daily')::boolean, false), note = c.before->>'note', updated_by = me, updated_at = now() where id = x.id;
        perform public.cult_task_log(bt, 'note', x.id, x.site, x.room_id, 'edit', c.after, c.before);
      end if;
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'n', n, 'batch', bt);
end $$;
revoke all on function public.cult_task_restore(bigint) from public, anon;
grant execute on function public.cult_task_restore(bigint) to authenticated;
notify pgrst, 'reload schema';
