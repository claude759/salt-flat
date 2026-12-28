-- Cultivation Schedule approvals. Run after cultivation.sql. Installing this file changes no room dates.
begin;
create table if not exists public.cult_schedule_changes (
  id bigint generated always as identity primary key,
  rooms text[] not null,
  changes jsonb not null,
  applied_at timestamptz not null default now(),
  applied_by text not null,
  restored_at timestamptz,
  restored_by text
);
alter table public.cult_schedule_changes enable row level security;
revoke all on public.cult_schedule_changes from public, anon, authenticated;
grant select on public.cult_schedule_changes to authenticated;
drop policy if exists cult_schedule_read on public.cult_schedule_changes;
create policy cult_schedule_read on public.cult_schedule_changes for select to authenticated
  using ((select public.cult_can_edit()) and rooms <@ (select public.cult_my_rooms())::text[]);

-- Read before refreshing the review. Include the whole visible crew calendar so a change in
-- a different room also invalidates the proposal. Return only a comparison token.
create or replace function public.cult_schedule_revision() returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  ids text[] := public.cult_my_rooms();
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if public.cult_can_edit() is not true then raise exception 'Room setup access required'; end if;
  return md5(jsonb_build_array(today,
    (select jsonb_agg(jsonb_build_array(id, active, site, harvest_day, turnover_days, flip_date, tasks, usual) order by id)
       from public.cult_rooms where id = any(ids)),
    (select jsonb_agg(jsonb_build_array(room_id, run_key, updated_at, flip_on) order by room_id, run_key)
       from public.cult_runs where room_id = any(ids) and deleted_at is null),
    (select jsonb_agg(jsonb_build_array(room_id, cycle, task_key, status, moved_to, done_at) order by room_id, cycle, task_key)
       from public.cult_task_done where room_id = any(ids) and cycle >= today - 200
         and task_key !~ '^(RUNOFF|VEG)\|'),
    (select jsonb_agg(jsonb_build_array(license, changed_at) order by license)
       from public.cult_metrc_meta where license in (select license from public.cult_rooms where id = any(ids)))
  )::text);
end $$;

-- One transaction. Use the normal run and task writers so their access checks, note handling,
-- triggers and author attribution stay in effect. Never modify the recurring task template.
create or replace function public.cult_schedule_apply(p_revision text, p_changes jsonb) returns bigint
language plpgsql security definer set search_path = '' set lock_timeout = '4s' as $$
declare
  ids text[] := public.cult_my_rooms();
  today date := (now() at time zone 'America/Los_Angeles')::date;
  item jsonb; rid text; k text; a date; b date; flip date; calendar_day int; matches int;
  rm public.cult_rooms; prior public.cult_task_done; plan public.cult_runs;
  stage text; is_plan boolean; was date;
  saved jsonb := '[]'; changed text[] := '{}'; starts text[] := '{}'; batch bigint;
begin
  if public.cult_can_edit() is not true then raise exception 'Room setup access required'; end if;
  if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) not between 1 and 250 then
    raise exception 'Expected a list of schedule changes';
  end if;
  perform set_config('cult.schedule_save','1',true);   -- these dates are kept in cult_schedule_changes, not in cult_task_changes too
  -- Serialize with ordinary edits, including inserts where no row exists yet.
  lock table public.cult_rooms in share row exclusive mode;
  lock table public.cult_runs, public.cult_task_done in share row exclusive mode;
  if p_revision is distinct from public.cult_schedule_revision() then
    raise exception 'Schedule changed. Refresh and review again.';
  end if;
  for item in select value from jsonb_array_elements(p_changes) loop
    rid := item->>'room'; k := item->>'key'; a := (item->>'from')::date; b := (item->>'to')::date;
    select * into rm from public.cult_rooms where id = rid and id = any(ids) and active;
    if not found then raise exception 'Room unavailable or outside your facilities'; end if;
    stage := item->>'kind';
    if stage in ('cut','transplant') then
      -- Veg Schedule (Liz, 2026-12-23): the next round's clone cut or transplant, one date a save. The day may be past:
      -- the growers correct when they cut.
      if a is null or b is null or k is null or a = b or jsonb_array_length(p_changes) <> 1
         or b not between today - 120 and today + 400 then
        raise exception 'Choose another date';
      end if;
    elsif a is null or b is null or k is null or a = b or b > today + 400 or a < today or b < today
       or (stage in ('start','plan','flip') and least(a,b) <= today) or (stage = 'pull' and a <= today) then
      raise exception 'Invalid or expired schedule dates';
    end if;
    -- Card edits are explicit room-editor decisions. The automatic proposal limits below
    -- still apply to start/pull. Keep previous overrides so a restore never erases an older plan.
    if stage = 'flip' then
      if k <> 'flip_date' or rm.flip_date is distinct from a then
        raise exception 'Check the flower start date';
      end if;
      perform public.cult_room_set(rid,jsonb_build_object('flip_date',b));
      saved := saved || jsonb_build_array(jsonb_build_object('room',rid,'kind',stage,'key',k,'from',a,'to',b,'previous',rm.flip_date));
    elsif stage = 'plan' then
      select * into plan from public.cult_runs where room_id=rid and run_key=k and deleted_at is null;
      is_plan := found;
      if (not is_plan and k !~ '^f[0-9]{8}$') or (is_plan and plan.flip_on is not null and plan.flip_on <> a) then
        raise exception 'Plan changed. Refresh and review again.';
      end if;
      perform public.cult_run_save(rid,jsonb_build_object('run_key',k,'flip_on',b));
      saved := saved || jsonb_build_array(jsonb_build_object('room',rid,'kind',stage,'key',k,
        'from',a,'to',b,'existing',is_plan,'previous',plan.flip_on));
    elsif stage in ('cut','transplant') and item ? 'cycle' then
      -- The room calendar holds the day: move its TRANSPLANT, CUT CLONES or a cut of its own (CUT ZANGBANGER, a week
      -- ahead; Gianni, 2026-12-23), as Move to does on the room's page.
      flip := (item->>'cycle')::date;
      if flip is null or flip < today - 200 or flip > today + 400 or b < flip or b > flip + 200 then
        raise exception 'Choose a date in this cycle';
      end if;
      select count(*) into matches from jsonb_array_elements(rm.tasks) t
        where t->>'text' ~* (case stage when 'cut' then '^\s*cut\M' else '^\s*transplant\M' end)
        and left(coalesce(nullif(t->>'key',''),(t->>'day') || '|' ||
          upper(btrim(regexp_replace(t->>'text','\s+',' ','g')))),200) = k;
      if matches <> 1 then raise exception 'Calendar task changed. Refresh and review again.'; end if;
      select * into prior from public.cult_task_done where room_id=rid and task_key=k and abs(cycle-flip)<=21
        order by abs(cycle-flip),cycle limit 1;
      if found and (prior.status = 'done' or prior.moved_to <> a or exists (
        select from public.cult_task_done where room_id=rid and task_key=k and abs(cycle-flip)<=21 and cycle<>prior.cycle
      )) then raise exception 'This date has changed or the task is done. Refresh and try again.'; end if;
      perform public.cult_task_set(rid,coalesce(prior.cycle,flip),k,jsonb_build_object('moved_to',b));
      saved := saved || jsonb_build_array(jsonb_build_object('room',rid,'kind',stage,'key',k,'cycle',flip,
        'anchor',coalesce(prior.cycle,flip),'from',a,'to',b,'previous',prior.moved_to));
    elsif stage in ('cut','transplant') then
      -- Otherwise the day goes on the run going into the room. A plan made here holds no flower start, so the run still
      -- follows the harvest before it.
      select * into plan from public.cult_runs where room_id=rid and run_key=k and deleted_at is null;
      is_plan := found; was := case stage when 'cut' then plan.cut_by else plan.transplant_on end;
      if (not is_plan and k !~ '^f[0-9]{8}$') or was <> a then
        raise exception 'Plan changed. Refresh and review again.';
      end if;
      perform public.cult_run_save(rid,jsonb_build_object('run_key',k,
        case stage when 'cut' then 'cut_by' else 'transplant_on' end,b));
      saved := saved || jsonb_build_array(jsonb_build_object('room',rid,'kind',stage,'key',k,'from',a,'to',b,'previous',was));
    elsif stage in ('leaf','clean','dry','harvest','trim') then
      flip := (item->>'cycle')::date;
      if flip is null or flip < today - 200 or flip > today + 400 or b < flip or b > flip + 200 then
        raise exception 'Choose a date in this cycle';
      end if;
      if stage in ('clean','dry') then
        if k <> 'SCHEDULE|' || upper(stage) then raise exception 'Invalid stage'; end if;
      else
        select count(*) into matches from jsonb_array_elements(rm.tasks) t
          where t->>'text' ~* (case stage when 'leaf' then 'deleaf|leaf pull|defoliat'
            when 'harvest' then '^\s*harvest\M' else '^\s*trim\M' end)
          and left(coalesce(nullif(t->>'key',''),(t->>'day') || '|' ||
            upper(btrim(regexp_replace(t->>'text','\s+',' ','g')))),200) = k;
        if matches <> 1 and not (matches = 0 and
            ((stage = 'leaf' and k ~ '^SCHEDULE\|LEAF\|(18|32|45)$') or
             (stage in ('harvest','trim') and k = 'SCHEDULE|' || upper(stage)))) then
          raise exception 'Calendar task changed. Refresh and review again.';
        end if;
      end if;
      select * into prior from public.cult_task_done where room_id=rid and task_key=k and abs(cycle-flip)<=21
        order by abs(cycle-flip),cycle limit 1;
      if found and (prior.status <> 'open' or prior.moved_to < today or exists (
        select from public.cult_task_done where room_id=rid and task_key=k and abs(cycle-flip)<=21 and cycle<>prior.cycle
      )) then raise exception 'This task has started, closed or has multiple records.'; end if;
      perform public.cult_task_set(rid,coalesce(prior.cycle,flip),k,jsonb_build_object('moved_to',b));
      saved := saved || jsonb_build_array(jsonb_build_object('room',rid,'kind',stage,'key',k,'cycle',flip,
        'anchor',coalesce(prior.cycle,flip),'from',a,'to',b,'previous',prior.moved_to));
    elsif item->>'kind' = 'start' then
      if b - a not between 1 and 3 or rid = any(starts) or k !~ '^f[0-9]{8}$'
        or abs(to_date(substr(k,2),'YYYYMMDD') - a) > 21 then
        raise exception 'Use one automatic start per room, delayed by one to three days';
      end if;
      if exists (select from public.cult_runs r where r.room_id = rid and r.deleted_at is null
        and (r.run_key = k or r.flip_on >= a - 21 or r.run_key ~ '^f[0-9]{8}$' and r.run_key >= 'f' || to_char(a-21,'YYYYMMDD'))) then
        raise exception 'This room already has a plan. Refresh and review again.';
      end if;
      perform public.cult_run_save(rid, jsonb_build_object('run_key',k,'flip_on',b));
      starts := array_append(starts, rid);
      saved := saved || jsonb_build_array(jsonb_build_object('room',rid,'kind','start','key',k,'from',a,'to',b));
    elsif item->>'kind' = 'pull' then
      flip := (item->>'cycle')::date;
      -- Match the stable calendar key, including one retained after a template edit.
      select count(*), min((t->>'day')::int) into matches, calendar_day
        from jsonb_array_elements(rm.tasks) t
        where t->>'text' ~* 'deleaf|leaf pull|defoliat'
          and left(coalesce(nullif(t->>'key',''),(t->>'day') || '|' ||
            upper(btrim(regexp_replace(t->>'text','\s+',' ','g')))),200) = k;
      if matches <> 1 or calendar_day is null or flip is null or a <> flip + (calendar_day-1)
        or abs(b-a) > 2 or b < flip or b + (case when rm.site in ('S','O') then 1 else 0 end) >= flip + (rm.harvest_day-1) then
        raise exception 'Check the leaf pull task and its two-day limit';
      end if;
      -- A corrected flip may still have an open note under its previous cycle date.
      select * into prior from public.cult_task_done where room_id = rid and task_key = k and abs(cycle-flip) <= 21
        order by abs(cycle-flip), cycle limit 1;
      if found and (prior.status <> 'open' or prior.moved_to is not null or exists (
        select from public.cult_task_done where room_id = rid and task_key = k and abs(cycle-flip) <= 21 and cycle <> prior.cycle
      )) then raise exception 'Leaf pull already changed. Refresh and review again.'; end if;
      perform public.cult_task_set(rid, coalesce(prior.cycle,flip), k, jsonb_build_object('moved_to',b));
      saved := saved || jsonb_build_array(jsonb_build_object('room',rid,'kind','pull','key',k,
        'cycle',flip,'anchor',coalesce(prior.cycle,flip),'from',a,'to',b));
    else raise exception 'Unknown schedule change';
    end if;
    if not rid = any(changed) then changed := array_append(changed,rid); end if;
  end loop;
  insert into public.cult_schedule_changes(rooms, changes, applied_by)
    values(changed, saved, public.cult_jwt_email()) returning id into batch;
  perform set_config('cult.schedule_save','',true);
  return batch;
end $$;

-- Undo only an untouched approval, including any new start plans it created.
create or replace function public.cult_schedule_restore(p_id bigint) returns bigint
language plpgsql security definer set search_path = '' set lock_timeout = '4s' as $$
declare
  batch public.cult_schedule_changes; item jsonb; rid text; k text; b date; plan public.cult_runs; cut boolean;
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if public.cult_can_edit() is not true then raise exception 'Room setup access required'; end if;
  lock table public.cult_rooms in share row exclusive mode;
  lock table public.cult_runs, public.cult_task_done in share row exclusive mode;
  select * into batch from public.cult_schedule_changes where id = p_id and restored_at is null
    and rooms <@ public.cult_my_rooms() for update;
  if not found then raise exception 'Approval unavailable or already restored'; end if;
  perform set_config('cult.schedule_save','1',true);
  for item in select value from jsonb_array_elements(batch.changes) loop
    rid := item->>'room'; k := item->>'key'; b := (item->>'to')::date;
    if item->>'kind' in ('cut','transplant') then
      -- One date, put back while it is still the one saved, past or not and whatever else the plan or task has since.
      cut := item->>'kind' = 'cut';
      if not exists(select from public.cult_rooms where id=rid and active) then raise exception 'This room is inactive'; end if;
      if item ? 'anchor' then
        if not exists(select from public.cult_task_done where room_id=rid and task_key=k and cycle=(item->>'anchor')::date
          and moved_to=b and status<>'done') then
          raise exception 'The date has changed since or the task is done. Nothing restored.';
        end if;
        perform public.cult_task_set(rid,(item->>'anchor')::date,k,jsonb_build_object('moved_to',item->'previous'));
        continue;
      end if;
      select * into plan from public.cult_runs where room_id=rid and run_key=k and deleted_at is null;
      if not found or (case when cut then plan.cut_by else plan.transplant_on end) is distinct from b then
        raise exception 'The date has changed since. Nothing restored.';
      end if;
      -- A plan left with nothing on it goes too, so the run is unplanned again.
      if coalesce(item->'previous','null') = 'null' and (case when cut then plan.transplant_on else plan.cut_by end) is null
         and plan.flip_on is null and plan.plants_per_light is null and plan.note is null and plan.zones = '[]' then
        perform public.cult_run_delete(rid,k);
      else
        perform public.cult_run_save(rid,jsonb_build_object('run_key',k,
          case when cut then 'cut_by' else 'transplant_on' end,item->'previous'));
      end if;
      continue;
    end if;
    if least(b,(item->>'from')::date) < today
       or (item->>'kind' in ('start','plan','flip') and least(b,(item->>'from')::date) <= today)
       or not exists(select from public.cult_rooms where id=rid and active) then
      raise exception 'This schedule has already started or a room is inactive';
    end if;
    if item->>'kind' = 'flip' then
      if not exists(select from public.cult_rooms where id=rid and flip_date=b and updated_at=batch.applied_at) then
        raise exception 'The room has changed since approval. No dates restored.';
      end if;
      perform public.cult_room_set(rid,jsonb_build_object('flip_date',item->'previous'));
    elsif item->>'kind' in ('start','plan') then
      if not exists(select from public.cult_runs where room_id=rid and run_key=k and flip_on=b
        and updated_at=batch.applied_at and deleted_at is null) then
        raise exception 'A run has changed since approval. No dates restored.';
      end if;
      if item->>'existing' = 'true' then
        perform public.cult_run_save(rid,jsonb_build_object('run_key',k,'flip_on',item->'previous'));
      else
        perform public.cult_run_delete(rid,k);
      end if;
    else
      if not exists(select from public.cult_task_done where room_id=rid and task_key=k and cycle=(item->>'anchor')::date
        and moved_to=b and status='open' and done_at=batch.applied_at) then
        raise exception 'A task has changed since approval. No dates restored.';
      end if;
      perform public.cult_task_set(rid,(item->>'anchor')::date,k,jsonb_build_object('moved_to',item->'previous'));
    end if;
  end loop;
  update public.cult_schedule_changes set restored_at=now(), restored_by=public.cult_jwt_email() where id=p_id;
  perform set_config('cult.schedule_save','',true);
  return p_id;
end $$;

revoke all on function public.cult_schedule_revision() from public, anon;
revoke all on function public.cult_schedule_apply(text,jsonb) from public, anon;
revoke all on function public.cult_schedule_restore(bigint) from public, anon;
grant execute on function public.cult_schedule_revision() to authenticated;
grant execute on function public.cult_schedule_apply(text,jsonb) to authenticated;
grant execute on function public.cult_schedule_restore(bigint) to authenticated;
notify pgrst, 'reload schema';
commit;
