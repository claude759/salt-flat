-- crew-hours-board.sql: the Timesheet app shows Norma's Team crew lines that are not on Gusto beside the Gusto hours, in
-- the saved views listed here (Gianni 2026-11-28: "I want to give them a way to check everyone's hours easily in one
-- place", "norma/diana view only", "norma can fix too"). Hours only, never pay: the page asks crew_board() and gets no
-- rate or total. The lines stay in distro_shifts (crew-hours.sql); this file adds which views show them and the read.
-- Applied from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs supabase/crew-hours-board.sql
-- Safe to run again. Which views show the crew is data (crew_board_views), set from Gianni's Mac, never in this repo.

-- 1. the saved views (ts_views ids) that show the crew lines ----------------------------------------------------------
create table if not exists public.crew_board_views (
  view_id    text primary key,
  note       text,
  created_at timestamptz not null default now()
);
alter table public.crew_board_views enable row level security;
-- no policies: the page asks crew_board()

-- Approved display text only. Each row points at exactly one existing record.
-- Keep names and IDs out of the public files. No client can write these labels.
create table if not exists public.timesheet_display_names (
  id uuid primary key default gen_random_uuid(),
  roster_id uuid unique references public.distro_roster(id) on delete cascade,
  shift_id uuid unique references public.distro_shifts(id) on delete cascade,
  shift_name text,
  company text,
  employee_uuid text,
  display_name text not null check (length(trim(display_name)) between 1 and 120),
  foreign key (company,employee_uuid) references public.ts_people(company,employee_uuid) on delete cascade,
  unique (company,employee_uuid),
  check (num_nonnulls(roster_id,shift_id,employee_uuid) = 1),
  check ((company is null) = (employee_uuid is null)),
  check ((shift_id is null) = (shift_name is null))
);
alter table public.timesheet_display_names enable row level security;
revoke all on public.timesheet_display_names from public, anon, authenticated;
grant select on public.timesheet_display_names to authenticated;
-- Source relations enforce their own row policies. An unlinked manual shift
-- loses its old label if the name changes or someone assigns a roster ID.
drop policy if exists timesheet_display_read on public.timesheet_display_names;
create policy timesheet_display_read on public.timesheet_display_names for select to authenticated using (
  exists (select 1 from public.distro_roster r where r.id = timesheet_display_names.roster_id)
  or exists (select 1 from public.distro_shifts s where s.id = timesheet_display_names.shift_id
             and s.roster_id is null and concat_ws(' ', s.first, s.last) = timesheet_display_names.shift_name)
  or exists (select 1 from public.ts_people p where p.company = timesheet_display_names.company
             and p.employee_uuid = timesheet_display_names.employee_uuid)
);

-- 2. the read: the crew lines between two days for whoever may open one of those views --------------------------------
-- views: the listed views this sign-in has (an active Timesheet admin has all of them; anyone else the ones given to
-- them, ts_view_grants). rows: crew lines (crew_row_is_crew, never WTNY), hours only (people: a harvest line's crew size).
-- periods: the submitted or approved pay periods of the range and of the lines' own periods (no row = still open). me: may
-- this sign-in open the Crew hours page (crew_me: a Google sign-in only). The views are the Timesheet sign-in's (ts_my_email:
-- a Google sign-in, or since supabase/ts-app-signin.sql one marked app_signin inside the Cultivation app).
create or replace function public.crew_board(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  em  text := public.ts_my_email();   -- the Timesheet sign-in (null otherwise: nothing shows)
  adm boolean;
  vs  text[];
  me  jsonb := public.crew_me();
  worked jsonb;
  corrections jsonb;
begin
  if not is_staff() then raise exception 'not_allowed'; end if;
  em := coalesce(em, '');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception 'bad_range: from % to %', p_from, p_to;
  end if;
  adm := public.ts_is_admin();   -- a Google sign-in only (ts-app-signin.sql), like the Timesheet app's Admin

  select coalesce(array_agg(v.view_id order by v.view_id), '{}') into vs
    from crew_board_views v
   where adm or exists (select 1 from ts_view_grants g join ts_access a on lower(a.email) = lower(g.email) and a.active
                         where lower(g.email) = em and g.view_id = v.view_id);
  if cardinality(vs) = 0 then
    return jsonb_build_object('views', '[]'::jsonb, 'rows', '[]'::jsonb, 'corrections', '[]'::jsonb, 'periods', '[]'::jsonb,
                              'me', jsonb_build_object('can_enter', false, 'can_approve', false));
  end if;
  -- Keep work-date rows unchanged. A separate summary can show a prior shift
  -- in its assigned pay period without adding it to hours worked that week.
  -- Both arrays use the same field list. Never expose notes or pay here.
  with eligible as (
    select s.*, public.crew_row_period(s) as assigned,
           (coalesce(s.pay_period > s.work_date, false) or coalesce(s.note,'') ilike '%[missed]%')
             and coalesce(s.note,'') not ilike '%[missed review]%' as corrected
      from distro_shifts s
     where s.company <> 'WTNY' and public.crew_row_is_crew(s)
       and (s.work_date between p_from and p_to
            or s.pay_period between public.ca_period_start(p_from) and p_to
            or (s.work_date between public.ca_period_start(p_from) and public.ca_period_start(p_to) + 13
                and s.note ilike '%[missed]%'))
  ), lines as (
    select s.work_date,s.last,s.first,s.clock_in,s.id,s.assigned,s.corrected,
           jsonb_build_object('id', s.id, 'work_date', s.work_date, 'first', s.first, 'last', s.last, 'team', s.team,
             'site', s.company, 'category', s.category,
             'clock_in', to_char(s.clock_in, 'HH24:MI'), 'clock_out', to_char(s.clock_out, 'HH24:MI'),
             'break_minutes', s.break_minutes, 'hours', s.hours, 'people', s.people, 'period', s.assigned,
             'correction', s.corrected)
           || case when n.display_name is null then '{}'::jsonb
                   else jsonb_build_object('display_name',n.display_name) end as item
      from eligible s
      left join public.timesheet_display_names n on n.roster_id = s.roster_id
        or (s.roster_id is null and n.shift_id = s.id and n.shift_name = concat_ws(' ', s.first, s.last))
  )
  select jsonb_agg(item order by work_date,last,first,clock_in,id) filter (where work_date between p_from and p_to),
         jsonb_agg(item order by assigned,work_date,last,first,clock_in,id)
           filter (where corrected and assigned between public.ca_period_start(p_from) and p_to)
    into worked, corrections from lines;
  return jsonb_build_object(
    'views', to_jsonb(vs),
    'me', jsonb_build_object('can_enter', coalesce((me ->> 'can_enter')::boolean, false),
                             'can_approve', coalesce((me ->> 'can_approve')::boolean, false)),
    'rows', coalesce(worked, '[]'::jsonb),
    'corrections', coalesce(corrections, '[]'::jsonb),
    'periods', coalesce((
      select jsonb_agg(jsonb_build_object('pay_period', c.pay_period, 'status', c.status,
                                          'submitted_at', c.submitted_at, 'approved_at', c.approved_at)
             order by c.pay_period)
        from crew_submissions c
       -- the range's periods, and any later one a line was paid with ("missed, paid here")
       where c.pay_period between public.ca_period_start(p_from) and p_to
          or c.pay_period in (select public.crew_row_period(s) from distro_shifts s
                               where s.work_date between p_from and p_to and public.crew_row_is_crew(s) and s.company <> 'WTNY')), '[]'::jsonb));
end $$;
revoke all on function public.crew_board(date, date) from public, anon;
grant execute on function public.crew_board(date, date) to authenticated;
