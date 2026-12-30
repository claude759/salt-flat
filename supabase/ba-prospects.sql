-- ============================================================================
--  BA app: prospects (the Schedule's Stores page, Prospects)                  2026-12-30
-- ----------------------------------------------------------------------------
--  Amanda (12/29): "I'd also like to track prospects in the app - where each account stands, our last outreach, and the
--  next follow-up. That would help us keep the pipeline organized and moving."
--    prospects         one row per account being worked, per board: stage, who has it, contact, notes. It can be a store
--                      of the store list (dispensary_id) or only a name; a name is never added to the store list, which
--                      also feeds the website's store locator.
--    prospect_touches  every outreach: the day, how, who, what was said
--  Next follow-up = the account's earliest open task on the Schedule, so it is on that person's My tasks and in their
--  9 AM email like any other task; nothing about it is stored here.
--  Last outreach = the latest logged outreach, or the latest visit, lead or sales call a BA logged at its store.
--  Everyone on a board sees and works its prospects (as with the Schedule's tasks); only managers remove one, and a
--  removed one is kept (deleted_at) and can be put back. All writes go through the functions below.
--  Apply: node ~/claude-sql/run-sql-ca.mjs "supabase/ba-prospects.sql". Safe to re-run.
-- ============================================================================
begin;

create table if not exists public.prospects (
  id            uuid primary key default gen_random_uuid(),
  state         text not null,
  name          text not null check (btrim(name) <> ''),
  dispensary_id uuid references public.dispensaries(id) on delete set null,
  address       text,
  stage         text not null default 'new' check (stage in ('new','contacted','samples','talks','won','hold','lost')),
  stage_at      timestamptz not null default now(),
  owner         text,                 -- a schedule name, as on a task or a store's team
  contact       text,
  notes         text,
  created_by    uuid, created_at timestamptz not null default now(),
  updated_by    uuid, updated_at timestamptz not null default now(),
  deleted_at    timestamptz, deleted_by uuid
);
create unique index if not exists prospects_one_name  on public.prospects (state, lower(btrim(name))) where deleted_at is null;
create unique index if not exists prospects_one_store on public.prospects (dispensary_id) where deleted_at is null and dispensary_id is not null;

create table if not exists public.prospect_touches (
  id          uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  on_date     date not null,
  how         text not null check (how in ('call','text','email','visit','samples','meeting','other')),
  note        text,
  closed      uuid[] not null default '{}',   -- the follow-ups (schedule_tasks) it marked done
  who         uuid, created_at timestamptz not null default now(),
  deleted_at  timestamptz, deleted_by uuid
);
create index if not exists prospect_touches_by on public.prospect_touches (prospect_id, on_date desc);

alter table public.prospects enable row level security;
alter table public.prospect_touches enable row level security;
drop policy if exists prospects_select on public.prospects;
create policy prospects_select on public.prospects for select to authenticated using (state = any(public.schedule_states()));
drop policy if exists prospect_touches_select on public.prospect_touches;
create policy prospect_touches_select on public.prospect_touches for select to authenticated
  using (exists (select 1 from public.prospects p where p.id = prospect_id and p.state = any(public.schedule_states())));
revoke all on public.prospects, public.prospect_touches from anon;
revoke insert, update, delete, truncate on public.prospects, public.prospect_touches from authenticated;

-- today on a board's own clock
create or replace function public.prospect_today(p_state text) returns date
language sql stable set search_path = public as $$
  select (now() at time zone case when p_state in ('NY','FL') then 'America/New_York' else 'America/Los_Angeles' end)::date
$$;
revoke all on function public.prospect_today(text) from public, anon;

-- the prospect a signed-in person may work, locked for the change; an error otherwise
create or replace function public.prospect_mine(p_id uuid, p_removed boolean default false) returns public.prospects
language plpgsql security definer set search_path = public as $$
declare r public.prospects;
begin
  select * into r from public.prospects where id = p_id and (deleted_at is not null) = p_removed for update;
  if r.id is null or not (r.state = any(public.schedule_states())) then raise exception 'That prospect isn''t on your board any more.'; end if;
  return r;
end $$;
revoke all on function public.prospect_mine(uuid, boolean) from public, anon, authenticated;

-- ── the page's one read: {prospects: [...], leads: [...]} ───────────────────────────────────────────────────────────
-- leads: stores of the board where someone logged a lead or a sales call in the last 6 months, that have no sales in
-- that time and aren't tracked yet (samples mailed from a FedEx or a post office are logged as sales calls too)
create or replace function public.prospect_board(p_state text) returns jsonb
language sql stable security definer set search_path = public as $$
  with p as (
    select * from public.prospects where state = p_state and p_state = any(public.schedule_states()) and deleted_at is null
  ), v as (
    select r.disp, r.d, coalesce(pr.full_name, r.who) as who, r.kind
      from public.ba_visit_rows(public.prospect_today(p_state) - 365, public.prospect_today(p_state)) r
      left join public.profiles pr on pr.id = r.ba_id
     where p_state = any(public.schedule_states())
       and coalesce(r.kind,'') ~* 'store visit|demo|\mpads?\M|educat|\medu\M|training|brand event|\mlead\M|\msales\M'
  ), day as (
    select v.disp, v.d, v.who, string_agg(distinct btrim(k.k), ' · ') as kinds
      from v cross join lateral regexp_split_to_table(v.kind, ',') k(k)
     where v.disp in (select dispensary_id from p) group by v.disp, v.d, v.who
  ), ld as (
    select v.disp, max(v.d) as last, (array_agg(v.who order by v.d desc))[1] as who
      from v where v.kind ~* '\mlead\M|\msales\M' and v.d >= public.prospect_today(p_state) - 182 group by v.disp
  )
  select jsonb_build_object(
    'prospects', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'dispensary_id', p.dispensary_id,
        'address', p.address, 'stage', p.stage, 'stage_on', (p.stage_at at time zone 'America/Los_Angeles')::date, 'owner', p.owner,
        'contact', p.contact, 'notes', p.notes, 'created_at', p.created_at,
        'touches', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'd', t.on_date, 'how', t.how, 'note', t.note,
              'who', pr.full_name, 'mine', t.who = auth.uid(), 'closed', t.closed) order by t.on_date desc, t.created_at desc)
            from public.prospect_touches t left join public.profiles pr on pr.id = t.who
           where t.prospect_id = p.id and t.deleted_at is null), '[]'),
        'visits', coalesce((select jsonb_agg(jsonb_build_object('d', x.d, 'who', x.who, 'kinds', x.kinds) order by x.d desc)
            from day x where x.disp = p.dispensary_id), '[]')) order by p.name) from p), '[]'),
    'leads', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'address', d.address, 'last', ld.last, 'who', ld.who)
          order by ld.last desc, d.name)
        from ld join public.dispensaries d on d.id = ld.disp
       where d.state = p_state and coalesce(d.active,true) and coalesce(d.retail,true) and not coalesce(d.private,false) and d.name !~ '^\*\s'
         and d.name !~* '^\s*(fed\s?ex|postnet|usps|ups)\M'
         and not exists (select 1 from p where p.dispensary_id = d.id or lower(btrim(p.name)) = lower(btrim(d.name)))
         and not exists (select 1 from public.store_sales s where s.state = p_state
                          and (d.id = any(s.dispensary_ids) or s.sales_key = d.sales_key))), '[]'))
$$;
revoke all on function public.prospect_board(text) from public, anon;
grant execute on function public.prospect_board(text) to authenticated;

-- ── add one, or change the fields sent ─────────────────────────────────────────────────────────────────────────────
create or replace function public.prospect_save(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.prospects; v_id uuid := nullif(p->>'id','')::uuid; v_state text; v_name text; v_disp uuid; v_old text; v_dup text;
begin
  if v_id is null then
    v_state := p->>'state';
    if v_state is null or not (v_state = any(public.schedule_states())) then raise exception 'That board isn''t yours.'; end if;
  else
    r := public.prospect_mine(v_id); v_state := r.state;
  end if;
  v_disp := case when p ? 'dispensary_id' then nullif(p->>'dispensary_id','')::uuid else r.dispensary_id end;
  if v_disp is not null and not exists (select 1 from public.dispensaries where id = v_disp and state = v_state and not coalesce(private,false)) then
    raise exception 'That store isn''t on this board.'; end if;
  v_name := left(btrim(regexp_replace(coalesce(case when p ? 'name' then p->>'name' else r.name end, ''), '\s+', ' ', 'g')), 160);
  if v_disp is not null then select name into v_name from public.dispensaries where id = v_disp; end if;   -- a store goes by its own name
  if v_name = '' then raise exception 'Give the prospect a name.'; end if;
  select x.name into v_dup from public.prospects x where x.deleted_at is null and x.id is distinct from v_id
     and (x.dispensary_id = v_disp or (x.state = v_state and lower(btrim(x.name)) = lower(v_name))) limit 1;
  if v_dup is not null then raise exception '% is already on the list.', v_dup; end if;
  if v_id is null then
    insert into public.prospects (state, name, dispensary_id, address, stage, owner, contact, notes, created_by, updated_by)
    values (v_state, v_name, v_disp, nullif(btrim(p->>'address'),''), coalesce(nullif(p->>'stage',''),'new'), nullif(btrim(p->>'owner'),''),
            nullif(btrim(p->>'contact'),''), nullif(btrim(p->>'notes'),''), auth.uid(), auth.uid())
    returning id into v_id;
    return v_id;
  end if;
  v_old := r.name;
  update public.prospects set name = v_name, dispensary_id = v_disp,
    address = case when p ? 'address' then nullif(btrim(p->>'address'),'') else address end,
    stage    = coalesce(nullif(p->>'stage',''), stage),
    stage_at = case when coalesce(nullif(p->>'stage',''), stage) <> stage then now() else stage_at end,
    owner   = case when p ? 'owner'   then nullif(btrim(p->>'owner'),'')   else owner end,
    contact = case when p ? 'contact' then nullif(btrim(p->>'contact'),'') else contact end,
    notes   = case when p ? 'notes'   then nullif(btrim(p->>'notes'),'')   else notes end,
    updated_by = auth.uid(), updated_at = now()
  where id = v_id;
  -- its open follow-ups are found by the account's name, so they follow a new name
  if lower(btrim(v_old)) <> lower(btrim(v_name)) then
    update public.schedule_tasks set account = v_name, updated_at = now()
     where state = v_state and kind = 'followup' and deleted_at is null and done_at is null and lower(btrim(account)) = lower(btrim(v_old));
  end if;
  return v_id;
end $$;
revoke all on function public.prospect_save(jsonb) from public, anon;
grant execute on function public.prospect_save(jsonb) to authenticated;

-- ── log an outreach, and in the same save: the new stage, the follow-ups it closes, the next one ───────────────────
-- p = {id, on, how, note, stage, done: [task ids], next: {on, what, who}}; how may be left out to only set a follow-up
create or replace function public.prospect_log(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.prospects := public.prospect_mine(nullif(p->>'id','')::uuid); v_today date := public.prospect_today(r.state);
  v_on date := nullif(p->>'on','')::date; v_note text := left(nullif(btrim(p->>'note'),''), 4000); v_touch uuid; v_task uuid; v_closed uuid[] := '{}';
  n jsonb := p->'next'; v_next date := nullif(p->'next'->>'on','')::date;
begin
  if nullif(p->>'how','') is not null then
    if v_on is null or v_on > v_today or v_on < v_today - 730 then raise exception 'Pick the day it happened (today or earlier).'; end if;
    insert into public.prospect_touches (prospect_id, on_date, how, note, who) values (r.id, v_on, p->>'how', v_note, auth.uid()) returning id into v_touch;
  end if;
  if nullif(p->>'stage','') is not null and p->>'stage' <> r.stage then
    update public.prospects set stage = p->>'stage', stage_at = now(), updated_by = auth.uid(), updated_at = now() where id = r.id;
  end if;
  if jsonb_typeof(p->'done') = 'array' then
    with c as (
      update public.schedule_tasks t set done_at = now(), done_by = auth.uid(), done_how = 'marked', done_note = coalesce(v_note, t.done_note), updated_at = now()
       where t.id::text in (select jsonb_array_elements_text(p->'done')) and t.state = r.state and t.kind = 'followup'
         and t.deleted_at is null and t.done_at is null returning t.id)
    select coalesce(array_agg(c.id), '{}') into v_closed from c;
    update public.prospect_touches set closed = v_closed where id = v_touch and v_closed <> '{}';
  end if;
  if v_next is not null then
    if v_next < v_today then raise exception 'The next follow-up is in the past.'; end if;
    insert into public.schedule_tasks (task_date, account, driver, kind, title, state, created_by)
    values (v_next, r.name, nullif(btrim(n->>'who'),''), 'followup', left(nullif(btrim(n->>'what'),''), 200), r.state, auth.uid()) returning id into v_task;
  end if;
  if v_touch is null and v_task is null and v_closed = '{}' and coalesce(nullif(p->>'stage',''), r.stage) = r.stage then raise exception 'Nothing to save.'; end if;
  return jsonb_build_object('touch', v_touch, 'task', v_task, 'done', cardinality(v_closed));
end $$;
revoke all on function public.prospect_log(jsonb) from public, anon;
grant execute on function public.prospect_log(jsonb) to authenticated;

-- take back an outreach logged by mistake (its author or a manager), and put it back; the follow-ups it marked done open
-- again with it, unless someone has changed them since
create or replace function public.prospect_touch_remove(p_id uuid, p_undo boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare v_who uuid; v_state text; v_at timestamptz; v_note text; v_closed uuid[];
begin
  select t.who, x.state, t.created_at, t.note, t.closed into v_who, v_state, v_at, v_note, v_closed
    from public.prospect_touches t join public.prospects x on x.id = t.prospect_id where t.id = p_id;
  if v_state is null or not (v_state = any(public.schedule_states())) or not (v_who = auth.uid() or public.is_admin()) then
    raise exception 'Only the person who logged it, or a manager, can remove it.'; end if;
  update public.prospect_touches set deleted_at = case when p_undo then null else now() end, deleted_by = case when p_undo then null else auth.uid() end where id = p_id;
  update public.schedule_tasks t set done_at = case when p_undo then v_at end, done_by = case when p_undo then v_who end,
    done_how = case when p_undo then 'marked' else 'reopened' end, done_note = case when p_undo then v_note end, updated_at = now()
   where t.id = any(v_closed) and t.state = v_state and t.kind = 'followup' and t.deleted_at is null
     and case when p_undo then t.done_at is null else t.done_at = v_at end;
end $$;
revoke all on function public.prospect_touch_remove(uuid, boolean) from public, anon;
grant execute on function public.prospect_touch_remove(uuid, boolean) to authenticated;

-- take a prospect off the list, or put it back (managers)
create or replace function public.prospect_remove(p_id uuid, p_undo boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare r public.prospects := public.prospect_mine(p_id, p_undo);
begin
  if not public.is_admin() then raise exception 'Only a manager can remove a prospect.'; end if;
  update public.prospects set deleted_at = case when p_undo then null else now() end, deleted_by = case when p_undo then null else auth.uid() end,
    updated_by = auth.uid(), updated_at = now() where id = r.id;
end $$;
revoke all on function public.prospect_remove(uuid, boolean) from public, anon;
grant execute on function public.prospect_remove(uuid, boolean) to authenticated;

commit;
notify pgrst, 'reload schema';
