-- Cultivation: the growers' daily opening and closing checklists, one of each per facility per day (Gianni, 2026-12-01:
-- "I would like to start building in these as a thing the growers are supposed to complete each day for each location.
-- ... some of the grows have multiple-growers and I want them to be able to work on the lists simultaneously (like a google
-- sheet). I want it to track who checked off which part and when. I want it to be submitted and it sends a little email
-- Like the BA app mileage submissions"). Applied from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs supabase/cult-checklists.sql
-- (not pipeline_* tables, so never by the Pipeline deploy). Safe to run again.
--
-- A day's list copies its template's items when the first person opens it (cult_checklist_open), so editing a template
-- never changes a list already started. Each item's tick is its own row (cult_checklist_ticks: who and when), so several
-- people can work one list at once; the page follows changes live (Supabase Realtime) and every 20 seconds besides.
-- Submit (cult_checklist_submit) locks the list and asks the cult-notify edge function to email it (its Vault secret is
-- made here). Anyone who may check it off at its facility can reopen it; every change is kept (cult_checklist_changes), and
-- an editor can put a list back as it was at any earlier point (cult_checklist_restore).

create table if not exists public.cult_checklist_templates (
  kind       text primary key check (kind in ('open', 'close')),
  title      text not null check (length(title) between 1 and 80),
  items      jsonb not null default '[]'::jsonb,   -- [{key, step, text}]
  updated_at timestamptz not null default now(),
  updated_by text
);
create table if not exists public.cult_checklists (
  id           bigint generated always as identity primary key,
  site         text not null check (site in ('S', 'F', 'I', 'O')),
  day          date not null,
  kind         text not null check (kind in ('open', 'close')),
  title        text not null,
  items        jsonb not null,                    -- the template's items when the day's list was started
  status       text not null default 'open' check (status in ('open', 'submitted')),
  note         text check (length(note) <= 2000),
  submitted_by text,
  submitted_at timestamptz,
  created_at   timestamptz not null default now(),
  created_by   text,
  unique (site, day, kind)
);
create table if not exists public.cult_checklist_ticks (
  list_id  bigint not null references public.cult_checklists(id) on delete cascade,
  item_key text not null check (length(item_key) between 1 and 60),
  done     boolean not null default true,         -- false: unticked again (the row stays, saying who and when)
  note     text check (length(note) <= 500),
  done_by  text,
  done_at  timestamptz not null default now(),
  primary key (list_id, item_key)
);
alter table public.cult_checklist_ticks replica identity full;   -- live changes carry list_id
-- who gets the submitted email (service role only; seeded from Gianni's Mac, never in this repo), and what was sent
create table if not exists public.cult_checklist_recipients (
  email  text primary key check (position('@' in email) > 1),
  active boolean not null default true
);
-- cc: copied on the email instead of sent it (Gianni, 2026-12-02, of Misty's opening checklist email: "raul should be cc'd on these")
alter table public.cult_checklist_recipients add column if not exists cc boolean not null default false;
create table if not exists public.cult_checklist_mail_log (
  list_id bigint primary key references public.cult_checklists(id) on delete cascade,
  sent_at timestamptz not null default now(),
  sent_to text[]
);
-- one rollover email a submit of a closing checklist (a list reopened and submitted again sends again); the email function's own
create table if not exists public.cult_rollover_mail_log (
  list_id bigint not null references public.cult_checklists(id) on delete cascade,
  submitted_at timestamptz not null,
  sent_at timestamptz not null default now(),
  sent_to text[] not null default '{}',
  tasks int not null default 0,
  note text,
  primary key (list_id, submitted_at)
);
alter table public.cult_rollover_mail_log enable row level security;
revoke all on table public.cult_rollover_mail_log from anon, authenticated;

alter table public.cult_checklist_templates enable row level security;
alter table public.cult_checklists enable row level security;
alter table public.cult_checklist_ticks enable row level security;
alter table public.cult_checklist_recipients enable row level security;
alter table public.cult_checklist_mail_log enable row level security;
drop policy if exists cult_checklist_templates_select on public.cult_checklist_templates;
create policy cult_checklist_templates_select on public.cult_checklist_templates for select to authenticated using (public.cult_can_view());
drop policy if exists cult_checklists_select on public.cult_checklists;
create policy cult_checklists_select on public.cult_checklists for select to authenticated using (public.cult_can_view() and site = any((select public.cult_my_sites())::text[]));
drop policy if exists cult_checklist_ticks_select on public.cult_checklist_ticks;
create policy cult_checklist_ticks_select on public.cult_checklist_ticks for select to authenticated using (public.cult_can_view() and exists (select 1 from public.cult_checklists l where l.id = list_id and l.site = any((select public.cult_my_sites())::text[])));
revoke insert, update, delete on table public.cult_checklist_templates, public.cult_checklists, public.cult_checklist_ticks from anon, authenticated;
revoke all on table public.cult_checklist_recipients, public.cult_checklist_mail_log from anon, authenticated;
grant select on table public.cult_checklist_templates, public.cult_checklists, public.cult_checklist_ticks to authenticated;

-- live changes for the page (the Realtime publication Supabase keeps)
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.cult_checklists; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.cult_checklist_ticks; exception when duplicate_object then null; end;
  end if;
end $$;

-- the starting templates, from the Opening and Closing Checklist SOPs (only when there is none yet)
insert into public.cult_checklist_templates (kind, title, items, updated_by) values
('open', 'Opening checklist', '[
  {"key": "o1", "step": "Facility walkthrough", "text": "Unlock facility and disarm alarms"},
  {"key": "o2", "step": "Facility walkthrough", "text": "Walk all rooms (Veg, Flower, Dry, Cure, Hallways)"},
  {"key": "o3", "step": "Facility walkthrough", "text": "Look for wilted or dry plants and let Raul or Scott know immediately"},
  {"key": "o4", "step": "Facility walkthrough", "text": "Check for overnight alerts, leaks, or equipment alarms (ACs, dehumidifiers, controllers)"},
  {"key": "o5", "step": "Environmental check", "text": "Verify temperature, humidity, and CO2 levels on controllers"},
  {"key": "o6", "step": "Environmental check", "text": "Check sensor calibration if needed"},
  {"key": "o7", "step": "Environmental check", "text": "Confirm lights are on as scheduled (Veg/Flower)"},
  {"key": "o8", "step": "Irrigation & nutrients", "text": "Inspect reservoirs/stock tanks: check water level"},
  {"key": "o9", "step": "Irrigation & nutrients", "text": "Mix fresh feed if needed"},
  {"key": "o10", "step": "Irrigation & nutrients", "text": "Record pH and EC/ppm in daily log"},
  {"key": "o11", "step": "Irrigation & nutrients", "text": "Confirm dosatron/injectors are primed and running correctly"},
  {"key": "o12", "step": "Irrigation & nutrients", "text": "Check RO tanks and refill if low"},
  {"key": "o13", "step": "Plant & room inspection", "text": "Look for signs of pests, PM, or stress"},
  {"key": "o14", "step": "Plant & room inspection", "text": "Confirm fans, airflow, and dehumidifiers are on"}
]'::jsonb, 'claude'),
('close', 'Closing checklist', '[
  {"key": "c1", "step": "Final room check", "text": "Walk all rooms (Veg, Flower, Dry, Cure, Hallways)"},
  {"key": "c2", "step": "Final room check", "text": "Confirm no wilted or dry plants left unwatered"},
  {"key": "c3", "step": "Final room check", "text": "Check for leaks, spills, or equipment alarms (ACs, dehumidifiers, controllers)"},
  {"key": "c4", "step": "Final room check", "text": "Ensure all tools, hoses, and equipment are put away properly"},
  {"key": "c5", "step": "Environmental & equipment", "text": "Verify all lights are off/on schedule"},
  {"key": "c6", "step": "Environmental & equipment", "text": "Check that dehumidifiers, fans, and ACs are running as needed overnight"},
  {"key": "c7", "step": "Environmental & equipment", "text": "Confirm CO2 is off (if applicable to your SOP)"},
  {"key": "c8", "step": "Irrigation & nutrients", "text": "Close/respect feed lines and valves if maintenance was performed"},
  {"key": "c9", "step": "Irrigation & nutrients", "text": "Check reservoir/stock tank levels for tomorrow"},
  {"key": "c10", "step": "Irrigation & nutrients", "text": "Secure lids on all tanks"},
  {"key": "c11", "step": "Cleaning & sanitation", "text": "Sweep and mop walkways and common areas"},
  {"key": "c12", "step": "Cleaning & sanitation", "text": "Clean and sanitize tools, buckets, and trays used during the day"},
  {"key": "c13", "step": "Cleaning & sanitation", "text": "Empty trash and waste into designated bins"},
  {"key": "c14", "step": "Facility security", "text": "Turn off non-essential equipment (if not on automation)"},
  {"key": "c15", "step": "Facility security", "text": "Lock all rooms and secure entry points"},
  {"key": "c16", "step": "Facility security", "text": "Set alarms and lock main entrance"}
]'::jsonb, 'claude')
on conflict (kind) do nothing;

-- the email job's shared secret (made here, never leaves the database), and the call to the cult-notify edge function
select vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'cult_notify_secret',
                           'cult-notify: cult_checklist_submit proves itself with this')
 where not exists (select 1 from vault.secrets where name = 'cult_notify_secret');
create or replace function public.cult_notify_authorized(candidate text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(candidate, '') <> '' and exists (
    select 1 from vault.decrypted_secrets where name = 'cult_notify_secret' and decrypted_secret = candidate);
$$;
revoke all on function public.cult_notify_authorized(text) from public, anon, authenticated;
grant execute on function public.cult_notify_authorized(text) to service_role;
create or replace function public.cult_notify(p_job text, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://dhiqhgtmelxwelyoowle.supabase.co/functions/v1/cult-notify',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-notify-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cult_notify_secret')),
    body := jsonb_build_object('job', p_job, 'id', p_id));
exception when others then
  raise warning 'cult_notify % failed: %', p_job, sqlerrm;   -- an email failure never undoes a submit
end $$;
revoke all on function public.cult_notify(text, bigint) from public, anon, authenticated;

-- a facility's list for a day and kind: made from the template the first time anyone opens it (today or the 7 days before)
create or replace function public.cult_checklist_open(p_site text, p_day date, p_kind text) returns bigint
language plpgsql security definer set search_path = public as $$
declare t public.cult_checklist_templates; id_ bigint; today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if p_site not in ('S', 'F', 'I', 'O') or p_kind not in ('open', 'close') then raise exception 'no such facility or checklist'; end if;
  select id into id_ from public.cult_checklists where site = p_site and day = p_day and kind = p_kind;
  if id_ is not null then return id_; end if;
  if p_day is null or p_day > today or p_day < today - 7 then raise exception 'a checklist can be started for today or the 7 days before'; end if;
  select * into t from public.cult_checklist_templates where kind = p_kind;
  if t.kind is null then raise exception 'no template for this checklist'; end if;
  insert into public.cult_checklists (site, day, kind, title, items, created_by)
  values (p_site, p_day, p_kind, t.title, t.items, public.cult_jwt_email())
  on conflict (site, day, kind) do nothing returning id into id_;
  if id_ is null then select id into id_ from public.cult_checklists where site = p_site and day = p_day and kind = p_kind; end if;
  return id_;
end $$;
revoke all on function public.cult_checklist_open(text, date, text) from public, anon;
grant execute on function public.cult_checklist_open(text, date, text) to authenticated;

-- one item ticked or unticked, or its note: p_set {done?: boolean, note?: text}; never on a submitted list
create or replace function public.cult_checklist_tick(p_list bigint, p_item text, p_set jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.cult_checklists; who text := public.cult_jwt_email();
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  select * into l from public.cult_checklists where id = p_list;
  if l.id is null then raise exception 'no such checklist'; end if;
  if l.status <> 'open' then raise exception 'this checklist was already submitted'; end if;
  if not exists (select 1 from jsonb_array_elements(l.items) i where i->>'key' = p_item) then raise exception 'no such item'; end if;
  if jsonb_typeof(p_set) is distinct from 'object' or exists (select 1 from jsonb_object_keys(p_set) k where k not in ('done', 'note')) then
    raise exception 'only done and note';
  end if;
  if p_set ? 'done' and jsonb_typeof(p_set->'done') <> 'boolean' then raise exception 'done is true or false'; end if;
  if p_set ? 'note' and (jsonb_typeof(p_set->'note') not in ('string', 'null') or length(coalesce(p_set->>'note', '')) > 500) then
    raise exception 'a note is up to 500 characters';
  end if;
  insert into public.cult_checklist_ticks as k (list_id, item_key, done, note, done_by, done_at)
  values (p_list, p_item, coalesce((p_set->>'done')::boolean, false), nullif(btrim(coalesce(p_set->>'note', '')), ''), who, now())
  on conflict (list_id, item_key) do update set
    done = case when p_set ? 'done' then excluded.done else k.done end,
    note = case when p_set ? 'note' then excluded.note else k.note end,
    done_by = case when p_set ? 'done' then who else k.done_by end,
    done_at = case when p_set ? 'done' then now() else k.done_at end;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_checklist_tick(bigint, text, jsonb) from public, anon;
grant execute on function public.cult_checklist_tick(bigint, text, jsonb) to authenticated;

-- submitted: locked, and emailed (cult-notify 'checklist'). A closing checklist also emails what its facility's Notes list leaves
-- undone that day, which rolls over to the next day (cult-notify 'rollover'; Gianni, 2026-12-03: "if a room closeout checklist is
-- submitted and there are still unfinished tasks, they should automatically roll over to the next day ... and me, raul, and the
-- facilities growers should get an email notification of the list of incomplete tasks")
create or replace function public.cult_checklist_submit(p_list bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.cult_checklists;
begin
  if not public.cult_can_work() then raise exception 'not allowed'; end if;
  if length(coalesce(p_note, '')) > 2000 then raise exception 'a note is up to 2000 characters'; end if;
  update public.cult_checklists set status = 'submitted', submitted_by = public.cult_jwt_email(), submitted_at = now(),
    note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_list and status = 'open' returning * into l;
  if l.id is null then raise exception 'this checklist was already submitted'; end if;
  perform public.cult_notify('checklist', l.id);
  if l.kind = 'close' then perform public.cult_notify('rollover', l.id); end if;
  return jsonb_build_object('ok', true, 'submitted_at', l.submitted_at);
end $$;
revoke all on function public.cult_checklist_submit(bigint, text) from public, anon;
grant execute on function public.cult_checklist_submit(bigint, text) to authenticated;

-- a submitted list opened again: by anyone who may check it off at its facility (cult_scope_guard keeps them to theirs) or an
-- editor (Gianni, 2026-12-09: "Yes, let them"; until then editors only). Its email goes again when it is submitted again.
create or replace function public.cult_checklist_reopen(p_list bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (public.cult_can_work() or public.cult_can_lists()) then raise exception 'not allowed'; end if;
  update public.cult_checklists set status = 'open', submitted_by = null, submitted_at = null where id = p_list and status = 'submitted';
  if not found then raise exception 'this checklist is not submitted'; end if;
  delete from public.cult_checklist_mail_log where list_id = p_list;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_checklist_reopen(bigint) from public, anon;
grant execute on function public.cult_checklist_reopen(bigint) to authenticated;

-- every change to a list kept (Gianni, 2026-12-09, letting growers reopen: "but we should keep a history of changes so we can
-- always restore to a previous point"): each check, uncheck and note (the item's row before and after), each submit and reopen
-- (the list's status, note and submit before and after) and each restore, with who and when. Written by triggers, so nothing
-- that changes a list can skip it; read by whoever sees the list. cult_checklist_restore puts a list back as it was at any
-- point of it.
create table if not exists public.cult_checklist_changes (
  id         bigint generated always as identity primary key,
  list_id    bigint not null references public.cult_checklists(id) on delete cascade,
  item_key   text,                -- null: the list itself
  what       text not null check (what in ('check', 'uncheck', 'note', 'submit', 'reopen', 'restore')),
  before     jsonb,               -- the row before (null: there was none)
  after      jsonb,               -- the row after (null: removed by a restore)
  restore_of bigint,              -- a restore: the change it went back to (0: before this history began)
  at         timestamptz not null default now(),
  by         text
);
create index if not exists cult_checklist_changes_list on public.cult_checklist_changes (list_id, id);
alter table public.cult_checklist_changes enable row level security;
revoke all on table public.cult_checklist_changes from anon, authenticated;
grant select on table public.cult_checklist_changes to authenticated;
drop policy if exists cult_checklist_changes_select on public.cult_checklist_changes;
create policy cult_checklist_changes_select on public.cult_checklist_changes for select to authenticated using (public.cult_can_view()
  and exists (select 1 from public.cult_checklists l where l.id = list_id and l.site = any((select public.cult_my_sites())::text[])));

create or replace function public.cult_checklist_log_tg() returns trigger
language plpgsql security definer set search_path = public as $$
declare b jsonb; a jsonb; lid bigint; w text; r bigint := nullif(current_setting('cult.restore_of', true), '')::bigint;
begin
  if tg_op <> 'INSERT' then b := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then a := to_jsonb(new); end if;
  if tg_table_name = 'cult_checklist_ticks' then
    lid := coalesce(a->>'list_id', b->>'list_id')::bigint;
    if b = a then return null; end if;
    if a is null and not exists (select 1 from public.cult_checklists where id = lid) then return null; end if;   -- the list itself went
    w := case when r is not null then 'restore'
              when a is null then 'uncheck'
              when coalesce((b->>'done')::boolean, false) <> coalesce((a->>'done')::boolean, false)
                then case when (a->>'done')::boolean then 'check' else 'uncheck' end
              when b->>'note' is distinct from a->>'note' then 'note'
              when (a->>'done')::boolean then 'check' else 'uncheck' end;
    insert into public.cult_checklist_changes (list_id, item_key, what, before, after, restore_of, by)
    values (lid, coalesce(a->>'item_key', b->>'item_key'), w, b, a, r, nullif(public.cult_jwt_email(), ''));
  else
    if r is not null then return null; end if;   -- a restore writes its own line
    if b->>'status' is not distinct from a->>'status' and b->>'note' is not distinct from a->>'note'
       and b->>'submitted_by' is not distinct from a->>'submitted_by' and b->>'submitted_at' is not distinct from a->>'submitted_at' then
      return null;
    end if;
    insert into public.cult_checklist_changes (list_id, item_key, what, before, after, by)
    values ((a->>'id')::bigint, null, case when a->>'status' = 'submitted' then 'submit' else 'reopen' end,
            b - 'items' - 'title', a - 'items' - 'title', nullif(public.cult_jwt_email(), ''));
  end if;
  return null;
end $$;
revoke all on function public.cult_checklist_log_tg() from public, anon, authenticated;
create or replace trigger cult_checklist_log after insert or update or delete on public.cult_checklist_ticks
  for each row execute function public.cult_checklist_log_tg();
create or replace trigger cult_checklist_log after update on public.cult_checklists
  for each row execute function public.cult_checklist_log_tg();

-- an editor puts a list back as it was right after one of its changes (p_change), or as it was before its history began (0):
-- each item changed since takes its row from before the first of those changes (who checked it and when included), and the
-- list its status, note and submit. The restore is itself a change, so it can be undone the same way. No email: a list put
-- back open emails again when it is submitted.
create or replace function public.cult_checklist_restore(p_list bigint, p_change bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.cult_checklists; was jsonb; h jsonb; todo jsonb; x jsonb;
begin
  if not public.cult_can_lists() then raise exception 'not allowed'; end if;
  select * into l from public.cult_checklists where id = p_list for update;
  if l.id is null then raise exception 'no such checklist'; end if;
  if not (l.site = any(public.cult_my_sites())) then raise exception 'That room or facility isn''t one of yours'; end if;
  if p_change is null or p_change < 0 or (p_change > 0 and not exists (select 1 from public.cult_checklist_changes where id = p_change and list_id = p_list)) then
    raise exception 'no such point in this checklist''s history';
  end if;
  if not exists (select 1 from public.cult_checklist_changes where list_id = p_list and id > p_change) then raise exception 'nothing has changed since then'; end if;
  was := to_jsonb(l) - 'items' - 'title';
  select coalesce(jsonb_agg(jsonb_build_object('k', s.item_key, 'b', s.before)), '[]'::jsonb) into todo
    from (select distinct on (c.item_key) c.item_key, c.before from public.cult_checklist_changes c
           where c.list_id = p_list and c.item_key is not null and c.id > p_change order by c.item_key, c.id) s;
  select c.before into h from public.cult_checklist_changes c where c.list_id = p_list and c.item_key is null and c.id > p_change order by c.id limit 1;
  perform set_config('cult.restore_of', p_change::text, true);
  for x in select * from jsonb_array_elements(todo) loop
    if x->'b' is null or jsonb_typeof(x->'b') = 'null' then
      delete from public.cult_checklist_ticks where list_id = p_list and item_key = x->>'k';
    else
      insert into public.cult_checklist_ticks (list_id, item_key, done, note, done_by, done_at)
      values (p_list, x->>'k', coalesce((x->'b'->>'done')::boolean, false), x->'b'->>'note', x->'b'->>'done_by', (x->'b'->>'done_at')::timestamptz)
      on conflict (list_id, item_key) do update set done = excluded.done, note = excluded.note, done_by = excluded.done_by, done_at = excluded.done_at;
    end if;
  end loop;
  if h is not null then
    update public.cult_checklists set status = h->>'status', note = h->>'note', submitted_by = h->>'submitted_by',
      submitted_at = (h->>'submitted_at')::timestamptz where id = p_list returning * into l;
  end if;
  perform set_config('cult.restore_of', '', true);
  insert into public.cult_checklist_changes (list_id, item_key, what, before, after, restore_of, by)
  values (p_list, null, 'restore', was, to_jsonb(l) - 'items' - 'title', p_change, nullif(public.cult_jwt_email(), ''));
  if l.status = 'open' then delete from public.cult_checklist_mail_log where list_id = p_list; end if;
  return jsonb_build_object('ok', true, 'status', l.status);
end $$;
revoke all on function public.cult_checklist_restore(bigint, bigint) from public, anon;
grant execute on function public.cult_checklist_restore(bigint, bigint) to authenticated;

-- an editor changes a template: up to 80 items {key, step, text}; lists already started keep theirs
create or replace function public.cult_checklist_template_set(p_kind text, p_title text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.cult_can_lists() then raise exception 'not allowed'; end if;
  if p_kind not in ('open', 'close') then raise exception 'no such checklist'; end if;
  if length(btrim(coalesce(p_title, ''))) not between 1 and 80 then raise exception 'the title is 1 to 80 characters'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 80 then raise exception 'a checklist has 1 to 80 items'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) i
             where jsonb_typeof(i) <> 'object' or length(coalesce(i->>'key', '')) not between 1 and 60
                or length(btrim(coalesce(i->>'text', ''))) not between 1 and 300 or length(coalesce(i->>'step', '')) > 80) then
    raise exception 'each item needs a key and words (up to 300 characters)';
  end if;
  if (select count(distinct i->>'key') from jsonb_array_elements(p_items) i) <> jsonb_array_length(p_items) then raise exception 'two items share a key'; end if;
  insert into public.cult_checklist_templates (kind, title, items, updated_at, updated_by)
  values (p_kind, btrim(p_title), p_items, now(), public.cult_jwt_email())
  on conflict (kind) do update set title = excluded.title, items = excluded.items, updated_at = now(), updated_by = excluded.updated_by;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_checklist_template_set(text, text, jsonb) from public, anon;
grant execute on function public.cult_checklist_template_set(text, text, jsonb) to authenticated;

-- saves stay inside the saver's facilities (cult_scope_guard, in cultivation.sql)
do $$ declare t text; begin
  foreach t in array array['cult_checklists', 'cult_checklist_ticks'] loop
    execute format('create or replace trigger cult_scope_guard before insert or update or delete on public.%I for each row execute function public.cult_scope_guard()', t);
  end loop;
end $$;

notify pgrst, 'reload schema';
