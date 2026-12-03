-- Checklist reminders from the clock (Gianni, 2026-12-03: "maybe there should be some kind of connection between this app and
-- the timesheet app so we can see who clocked in, and if they haven't completed (or haven't started) the opening checklist, they
-- receive a reminder email?", then "Yes, build it" to the defaults, and "Nick and Liz don't do the checklists only the hourly
-- employees"). The hourly growers are the people with check-off access to a facility who can't change room setup and who
-- clocked in on Gusto that day (the Timesheet app's ts_days, copied from Gusto every 15 minutes, matched by their name).
-- 30 minutes after a grower's first clock-in, if their facility's opening list for the day isn't submitted, they get one email;
-- from 4 PM, anyone still clocked in whose facility's closing list isn't submitted gets one too. Once per person, kind and day
-- (cult_ck_reminders), copying cult_ck_remind_cc (Raul; set from Gianni's Mac, never in this repo). Sent by the cult-notify edge
-- function (job 'remind'), which checks the list again first; checked every 10 minutes by cron. Switched on from a day
-- (cult_ck_remind_settings.emails_from; null: off). Applied from Gianni's Mac with run-sql-ca.mjs, never by the Pipeline deploy.
create table if not exists public.cult_ck_remind_settings (
  id             boolean primary key default true check (id),
  emails_from    date,
  open_after_min int not null default 30 check (open_after_min between 5 and 240),
  close_at       time not null default '16:00'
);
insert into public.cult_ck_remind_settings (id) values (true) on conflict (id) do nothing;
create table if not exists public.cult_ck_remind_cc (
  email text primary key check (email ~ '^[a-z0-9._%+-]+@wizardtrees\.com$')
);
create table if not exists public.cult_ck_reminders (
  id       bigserial primary key,
  day      date not null,
  email    text not null,
  kind     text not null check (kind in ('open', 'close')),
  site     text not null,
  first_in timestamptz,
  made_at  timestamptz not null default now(),
  sent_at  timestamptz,
  tries    int not null default 0,
  note     text,
  unique (day, email, kind)
);
alter table public.cult_ck_remind_settings enable row level security;
alter table public.cult_ck_remind_cc enable row level security;
alter table public.cult_ck_reminders enable row level security;
revoke all on table public.cult_ck_remind_settings, public.cult_ck_remind_cc, public.cult_ck_reminders from anon, authenticated;

-- who is due a reminder now: an hourly grower clocked in today whose facility's list isn't submitted, not reminded yet
create or replace function public.cult_ck_remind_due()
returns table (day date, email text, name text, site text, kind text, first_in timestamptz)
language sql stable security definer set search_path = public, auth as $$
  with st as (select s.emails_from, s.open_after_min, s.close_at from public.cult_ck_remind_settings s where s.id),
  la as (select (now() at time zone 'America/Los_Angeles') as t),
  g as (
    select a.email, p.full_name, unnest(a.sites) as site
      from public.cult_access a join auth.users u on lower(u.email) = a.email join public.profiles p on p.id = u.id
     where a.can_work and not a.can_setup and coalesce(btrim(p.full_name), '') <> ''
       and not exists (select 1 from public.cult_removed r where r.user_id = u.id)
       and not exists (select 1 from public.cult_deleted d where d.user_id = u.id)),
  c as (
    select g.email, g.full_name, g.site, min(d.first_in) as first_in, bool_or(d.open) as on_clock
      from g join public.ts_days d on d.work_date = (select la.t::date from la) and lower(btrim(d.employee_name)) = lower(btrim(g.full_name))
     where d.first_in is not null
     group by g.email, g.full_name, g.site)
  select (select la.t::date from la), c.email, c.full_name, c.site, k.kind, c.first_in
    from c cross join (values ('open'), ('close')) as k(kind) cross join st
   where st.emails_from is not null and (select la.t::date from la) >= st.emails_from
     and ((k.kind = 'open' and c.first_in <= now() - make_interval(mins => st.open_after_min))
       or (k.kind = 'close' and c.on_clock and (select la.t::time from la) >= st.close_at))
     and not exists (select 1 from public.cult_checklists l where l.site = c.site and l.day = (select la.t::date from la)
                       and l.kind = k.kind and l.status = 'submitted')
     and not exists (select 1 from public.cult_ck_reminders x where x.day = (select la.t::date from la) and x.email = c.email and x.kind = k.kind);
$$;
revoke all on function public.cult_ck_remind_due() from public, anon, authenticated;

-- every 10 minutes: a reminder row for each one due, and its email; a send that failed is tried again that day, 3 times at most
create or replace function public.cult_ck_remind_check() returns int
language plpgsql security definer set search_path = public as $$
declare d record; nid bigint; n int := 0;
begin
  if (select s.emails_from from public.cult_ck_remind_settings s where s.id) is null then return 0; end if;   -- switched off
  for d in select * from public.cult_ck_remind_due() loop
    nid := null;
    insert into public.cult_ck_reminders (day, email, kind, site, first_in) values (d.day, d.email, d.kind, d.site, d.first_in)
    on conflict (day, email, kind) do nothing returning id into nid;
    if nid is not null then perform public.cult_notify('remind', nid); n := n + 1; end if;
  end loop;
  for nid in select x.id from public.cult_ck_reminders x
              where x.sent_at is null and x.note is null and x.day = (now() at time zone 'America/Los_Angeles')::date
                and (x.tries between 1 and 2 or (x.tries = 0 and x.made_at < now() - interval '15 minutes')) loop
    perform public.cult_notify('remind', nid); n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.cult_ck_remind_check() from public, anon, authenticated;
select cron.schedule('cult-ck-reminders', '*/10 * * * *', $cron$select public.cult_ck_remind_check()$cron$);
