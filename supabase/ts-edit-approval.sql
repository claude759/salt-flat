-- Missed punch requests: a change a lead sends that waits for an admin's OK before the worker may send it to Gusto
-- (Gianni 2026-12-09, after a lead texted that someone forgot to clock in: "do all that").
-- Needs supabase/ts-edits.sql, ts-edits-clear.sql and ts-edit-run-on-shift.sql (the live ts_edit_submit).
-- Apply from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs supabase/ts-edit-approval.sql   (safe to run again)
--
--   ts_edits.needs_ok, ok_by, ok_at   a request (needs_ok) waits until an admin approves it (ok_at set)
--   ts_edit_request(...)              the same arguments as ts_edit_submit; the row it stores waits for an admin
--                                     (an admin's own request is approved at once). Notes are refused (they need no OK).
--   ts_edit_approve(p_id)             admins only: the request may go to Gusto at the next run
--   denying a request                 the existing ts_edit_cancel (admins may cancel any edit)
--   ts_edits_pending, ts_edit_mark    the worker's only read and claim: a request not yet approved is never listed and
--                                     can never be claimed, so nothing reaches Gusto before the OK (any worker copy)

alter table public.ts_edits add column if not exists needs_ok boolean not null default false;
alter table public.ts_edits add column if not exists ok_by text;
alter table public.ts_edits add column if not exists ok_at timestamptz;
create index if not exists ts_edits_awaiting_ok on public.ts_edits (created_at) where needs_ok and ok_at is null and cancelled_at is null;

-- ---------------------------------------------------------------------------------------------
-- ts_edit_request: ts_edit_submit, then the stored row waits for an admin (one transaction: the worker never sees it unflagged)
-- ---------------------------------------------------------------------------------------------
create or replace function public.ts_edit_request(p_day_id text, p_shift_id text, p_action text, p_after jsonb, p_note text,
                                                   p_expect jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_res jsonb;
  v_row public.ts_edits%rowtype;
begin
  if lower(btrim(coalesce(p_action, ''))) = 'note' then
    raise exception 'A note needs no approval: add it from the day itself';
  end if;
  if nullif(btrim(coalesce(p_note, '')), '') is null then
    raise exception 'Say what happened (the reason goes to Gianni with the request)';
  end if;
  v_res := public.ts_edit_submit(p_day_id, p_shift_id, p_action, p_after, p_note, p_expect);
  if public.ts_is_admin() then
    update public.ts_edits e set needs_ok = true, ok_by = public.ts_my_email(), ok_at = now()
     where e.id = (v_res->>'id')::uuid returning * into v_row;
  else
    update public.ts_edits e set needs_ok = true
     where e.id = (v_res->>'id')::uuid returning * into v_row;
  end if;
  return to_jsonb(v_row);
end $$;
revoke all on function public.ts_edit_request(text, text, text, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.ts_edit_request(text, text, text, jsonb, text, jsonb) to authenticated;   -- ts_edit_submit checks the caller

-- ---------------------------------------------------------------------------------------------
-- ts_edit_approve: an admin's OK (Google sign-in, as ts_is_admin requires)
-- ---------------------------------------------------------------------------------------------
create or replace function public.ts_edit_approve(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_day text;
  v_row public.ts_edits%rowtype;
begin
  if not public.ts_is_admin() then
    raise exception 'Only an admin can approve a request' using errcode = '42501';
  end if;
  select e.day_id into v_day from public.ts_edits e where e.id = p_id;
  if not found then
    raise exception 'No such request';
  end if;
  perform pg_advisory_xact_lock(hashtext('ts_edit:' || v_day));   -- the same lock as ts_edit_submit, _cancel and _mark
  select * into v_row from public.ts_edits e where e.id = p_id for update;
  if not v_row.needs_ok then
    raise exception 'This change needs no approval';
  end if;
  if v_row.ok_at is not null then
    return to_jsonb(v_row);   -- already approved (a second tap): nothing to do
  end if;
  if v_row.cancelled_at is not null or not (v_row.times_status = 'pending' or v_row.breaks_status = 'pending') then
    raise exception 'This request is no longer waiting (it was cancelled or replaced)';
  end if;
  update public.ts_edits e set ok_by = public.ts_my_email(), ok_at = now()
   where e.id = p_id returning * into v_row;
  return to_jsonb(v_row);
end $$;
revoke all on function public.ts_edit_approve(uuid) from public, anon, authenticated;
grant execute on function public.ts_edit_approve(uuid) to authenticated;   -- body checks the caller

-- ---------------------------------------------------------------------------------------------
-- The worker's gate: as live before, plus "not a request still waiting for its OK"
-- ---------------------------------------------------------------------------------------------
create or replace function public.ts_edits_pending(p_part text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_part text := lower(btrim(coalesce(p_part, '')));
begin
  perform public.ts_edit_worker_gate('ts_edits_pending');
  if v_part not in ('times', 'breaks') then
    raise exception 'The part must be times or breaks';
  end if;
  -- pending parts, and claims older than 15 minutes (a worker that stopped half way: take it again); never a request
  -- still waiting for an admin's OK (ts-edit-approval.sql)
  return coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at, e.id)
                     from public.ts_edits e
                    where not (e.needs_ok and e.ok_at is null)
                      and ((v_part = 'times' and (e.times_status = 'pending'
                             or (e.times_status = 'applying' and e.times_claimed_at < now() - interval '15 minutes')))
                       or (v_part = 'breaks' and (e.breaks_status = 'pending'
                             or (e.breaks_status = 'applying' and e.breaks_claimed_at < now() - interval '15 minutes'))))), '[]'::jsonb);
end $$;

create or replace function public.ts_edit_mark(p_id uuid, p_part text, p_status text, p_error text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_part    text := lower(btrim(coalesce(p_part, '')));
  v_status  text := lower(btrim(coalesce(p_status, '')));
  v_error   text := left(nullif(btrim(coalesce(p_error, '')), ''), 1000);
  v_day     text;
  v_row     public.ts_edits%rowtype;
  v_cur     text;
  v_claimed timestamptz;
begin
  perform public.ts_edit_worker_gate('ts_edit_mark');
  if v_part not in ('times', 'breaks') then
    raise exception 'The part must be times or breaks';
  end if;
  if v_status not in ('applying', 'applied', 'conflict', 'failed') then
    raise exception 'The status must be applying, applied, conflict or failed';
  end if;
  select e.day_id into v_day from public.ts_edits e where e.id = p_id;
  if not found then
    raise exception 'No such edit: %', p_id;
  end if;
  perform pg_advisory_xact_lock(hashtext('ts_edit:' || v_day));   -- the same lock as ts_edit_submit
  select * into v_row from public.ts_edits e where e.id = p_id for update;
  v_cur     := case v_part when 'times' then v_row.times_status else v_row.breaks_status end;
  v_claimed := case v_part when 'times' then v_row.times_claimed_at else v_row.breaks_claimed_at end;
  if v_status = 'applying' then
    -- a request still waiting for an admin's OK is never claimed (ts-edit-approval.sql)
    if v_row.needs_ok and v_row.ok_at is null then
      raise exception 'Edit % waits for an admin to approve it', p_id using errcode = '55000';
    end if;
    -- the claim, before anything is written to Gusto
    if v_cur = 'applying' and v_claimed < now() - interval '15 minutes' then
      null;   -- a claim left behind by a worker that stopped: taken again
    elsif v_cur <> 'pending' then
      raise exception 'The % part of edit % is %, not pending', v_part, p_id, v_cur using errcode = '55000';
    end if;
    if v_part = 'times' then
      update public.ts_edits e set times_status = 'applying', times_claimed_at = now(), times_error = null
       where e.id = p_id returning * into v_row;
    else
      update public.ts_edits e set breaks_status = 'applying', breaks_claimed_at = now(), breaks_error = null
       where e.id = p_id returning * into v_row;
    end if;
    return to_jsonb(v_row);
  end if;
  if v_cur <> 'applying' then
    raise exception 'The % part of edit % is %, not applying (claim it with the status applying first)', v_part, p_id, v_cur
      using errcode = '55000';
  end if;
  if v_status <> 'applied' and v_error is null then
    v_error := 'No details given';
  end if;
  if v_part = 'times' then
    update public.ts_edits e
       set times_status = v_status, times_error = v_error,
           times_applied_at = case when v_status = 'applied' then now() end
     where e.id = p_id returning * into v_row;
  else
    update public.ts_edits e
       set breaks_status = v_status, breaks_error = v_error,
           breaks_applied_at = case when v_status = 'applied' then now() end
     where e.id = p_id returning * into v_row;
  end if;
  return to_jsonb(v_row);
end $$;
