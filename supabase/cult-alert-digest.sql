-- Open alerts, kept where the growers work and emailed at the end of the day (Gianni, 2026-12-09: "63 alerts is too many, we
-- need to figure out a way to get employees to actually address these so they don't build up"; "Yes, build all" to one runoff
-- alert a zone, each facility's open alerts at the top of its Notes list, and an end-of-day email of what is still open to the
-- facility's growers, copying him, with anything open more than 2 days going to Raul too).
--
-- The alerts are worked out on the page (cultivation.html: tasks, runoff, Growlink, veg), so the page keeps each room's list here:
-- cult_alert_live, one row a room, written through cult_alert_live_set by anyone who may check off tasks there (never Grower
-- view, never a veg-only login), when the list changes and every 30 minutes while the page is open. It holds the alerts every
-- grower of the room's facility sees (tasks not marked complete, runoff out of range or not logged, Growlink, veg), never the
-- room setup ones (those go to whoever sets up rooms), with the day each began and who has it in progress.
-- Every 15 minutes cult_alert_digest_check() looks at the Los Angeles clock: from cult_alert_digest_settings.at_time (4:30 PM)
-- each facility's digest for the day is logged once (cult_alert_digest_log) and sent by the cult-notify edge function (job
-- 'digest'): to the facility's growers (cult_notes_growers), copying cult_alert_digest_recipients' rows not marked late (Gianni),
-- and the ones marked late too when an alert has been open more than 2 days (Raul). Nothing open: nothing sent. emails_from: the
-- first day sent; null: off. Who is on it is set from Gianni's Mac, never in this repo. Applied from his Mac with run-sql-ca.mjs,
-- never by the Pipeline deploy.
create table if not exists public.cult_alert_live (
  room_id  text primary key references public.cult_rooms(id) on delete cascade,
  items    jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  at       timestamptz not null default now(),
  by_email text
);
alter table public.cult_alert_live enable row level security;
drop policy if exists cult_alert_live_select on public.cult_alert_live;
create policy cult_alert_live_select on public.cult_alert_live for select to authenticated using (public.cult_can_view() and room_id = any((select public.cult_my_rooms())::text[]));
revoke insert, update, delete on table public.cult_alert_live from anon, authenticated;
grant select on table public.cult_alert_live to authenticated;

-- p_rows: [{ room, items: [{ k, t: the words, s: the day it began, p: who has it in progress }] }], the caller's own rooms only
create or replace function public.cult_alert_live_set(p_rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0; mine text[] := public.cult_my_rooms(); it jsonb;
begin
  if not public.cult_may('work') then raise exception 'not allowed'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 40 then raise exception 'a list of at most 40 rooms'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    if not (r->>'room' = any(mine)) then continue; end if;
    if jsonb_typeof(r->'items') <> 'array' or jsonb_array_length(r->'items') > 200 then raise exception 'at most 200 alerts a room'; end if;
    for it in select * from jsonb_array_elements(r->'items') loop
      if jsonb_typeof(it) <> 'object' or coalesce(length(it->>'t'), 0) not between 1 and 600 or coalesce(length(it->>'k'), 0) not between 1 and 20
         or coalesce(length(it->>'p'), 0) > 80 or (it ? 's' and it->>'s' is not null and it->>'s' !~ '^\d{4}-\d{2}-\d{2}$') then
        raise exception 'an alert is { k, t, s, p }';
      end if;
    end loop;
    insert into public.cult_alert_live (room_id, items, at, by_email) values (r->>'room', r->'items', now(), public.cult_jwt_email())
    on conflict (room_id) do update set items = excluded.items, at = excluded.at, by_email = excluded.by_email;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.cult_alert_live_set(jsonb) from public, anon;
grant execute on function public.cult_alert_live_set(jsonb) to authenticated;

create table if not exists public.cult_alert_digest_settings (
  id          boolean primary key default true check (id),
  emails_from date,                                   -- the first day emailed; null: off
  at_time     time not null default '16:30',          -- Los Angeles time
  late_days   int not null default 2 check (late_days between 1 and 14)
);
insert into public.cult_alert_digest_settings (id) values (true) on conflict (id) do nothing;
alter table public.cult_alert_digest_settings enable row level security;
revoke all on table public.cult_alert_digest_settings from anon, authenticated;

-- copied on every digest (late false), or when an alert has been open more than late_days (late true); set from Gianni's Mac
create table if not exists public.cult_alert_digest_recipients (
  email text primary key check (email ~ '^[a-z0-9._%+-]+@wizardtrees\.com$'),
  late  boolean not null default false
);
alter table public.cult_alert_digest_recipients enable row level security;
revoke all on table public.cult_alert_digest_recipients from anon, authenticated;

create table if not exists public.cult_alert_digest_log (
  id         bigserial primary key,
  site       text not null check (site in ('S', 'F', 'I', 'O')),
  day        date not null,
  made_at    timestamptz not null default now(),
  tries      int not null default 0,
  emailed_at timestamptz,
  alerts     int,
  sent_to    text[],
  note       text,
  unique (site, day)
);
alter table public.cult_alert_digest_log enable row level security;
revoke all on table public.cult_alert_digest_log from anon, authenticated;

-- every 15 minutes: from at_time on, each facility with a room switched on gets the day's row, and a row not emailed yet is sent
-- (3 tries at most, that day only)
create or replace function public.cult_alert_digest_check() returns int
language plpgsql security definer set search_path = public as $$
declare g public.cult_alert_digest_settings; la timestamp := now() at time zone 'America/Los_Angeles'; d date; r record; n int := 0;
begin
  select * into g from public.cult_alert_digest_settings where id;
  d := la::date;
  if not found or g.emails_from is null or d < g.emails_from or la::time < g.at_time then return 0; end if;
  insert into public.cult_alert_digest_log (site, day)
  select distinct site, d from public.cult_rooms where active and site in ('S', 'F', 'I', 'O')
  on conflict (site, day) do nothing;
  for r in select id from public.cult_alert_digest_log where day = d and emailed_at is null and note is null and tries < 3 loop
    update public.cult_alert_digest_log set tries = tries + 1 where id = r.id;
    perform public.cult_notify('digest', r.id); n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.cult_alert_digest_check() from public, anon, authenticated;
select cron.schedule('cult-alert-digest', '*/15 * * * *', $cron$select public.cult_alert_digest_check()$cron$);

-- who each alert is for, by name (Gianni, 2026-12-10: "can we make it more clear who these alerts belong to?"): each of the
-- caller's facilities' growers (cult_notes_growers) for what they handle, and the people the harvest emails go to
-- (cult_harvest_recipients) for room setup. Names only, never addresses; for anyone who can open the app.
create or replace function public.cult_alert_owners() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not public.cult_can_view() then null else jsonb_build_object(
    'growers', coalesce((select jsonb_object_agg(x.site, x.names) from (select g.site, jsonb_agg(g.name order by g.name) names
        from public.cult_notes_growers(public.cult_my_sites()) g group by g.site) x), '{}'::jsonb),
    'setup', coalesce((select jsonb_agg(initcap(btrim(regexp_replace(split_part(r.email, '@', 1), '[._-]+', ' ', 'g'))) order by r.email)
        from public.cult_harvest_recipients r where r.active), '[]'::jsonb)) end;
$$;
revoke all on function public.cult_alert_owners() from public, anon;
grant execute on function public.cult_alert_owners() to authenticated;

notify pgrst, 'reload schema';
