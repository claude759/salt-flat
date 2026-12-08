-- Gusto paid time off (sick pay, vacation) shown on a person's sheet in the BA app (2026-12-08).
-- Written by the Gusto hours sync (~/gusto-sync/pull.mjs) from the time-tracking export's
-- "Paid time off" column. Kept OUT of public.hours on purpose: hours feeds store costs, visit
-- costs, the BA Report and QuickBooks booking, and a sick day belongs to no store. Nothing but
-- the person sheet reads this table.
-- Applied from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs supabase/ba-gusto-pto.sql

create table if not exists public.gusto_pto (
  id         uuid primary key default gen_random_uuid(),
  ba_id      uuid not null references public.profiles(id) on delete cascade,
  work_date  date not null,
  hours      numeric not null check (hours > 0 and hours <= 24),
  rate       numeric,
  amount     numeric,
  period_id  uuid references public.pay_periods(id),
  updated_at timestamptz not null default now(),
  unique (ba_id, work_date)
);

-- pay = hours x the person's rate on that day (the same rate rule as hours); period by date
create or replace function public.trg_gusto_pto_before()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_pid uuid;
begin
  new.rate   := public.effective_hourly_rate(new.ba_id, new.work_date);
  new.amount := round(new.hours * new.rate, 2);
  select id into v_pid from public.pay_periods
   where new.work_date between start_date and end_date order by start_date desc limit 1;
  new.period_id  := v_pid;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists gusto_pto_before on public.gusto_pto;
create trigger gusto_pto_before before insert or update on public.gusto_pto
  for each row execute function public.trg_gusto_pto_before();

-- who sees what: the same rule as hours (the person, and admins who see that person)
alter table public.gusto_pto enable row level security;
drop policy if exists gusto_pto_select on public.gusto_pto;
drop policy if exists gusto_pto_insert on public.gusto_pto;
drop policy if exists gusto_pto_update on public.gusto_pto;
drop policy if exists gusto_pto_delete on public.gusto_pto;
create policy gusto_pto_select on public.gusto_pto for select to authenticated
  using (ba_id = auth.uid() or public.admin_sees_ba(ba_id));
create policy gusto_pto_insert on public.gusto_pto for insert to authenticated
  with check (public.admin_sees_ba(ba_id));
create policy gusto_pto_update on public.gusto_pto for update to authenticated
  using (public.admin_sees_ba(ba_id)) with check (public.admin_sees_ba(ba_id));
create policy gusto_pto_delete on public.gusto_pto for delete to authenticated
  using (public.admin_sees_ba(ba_id));
revoke all on public.gusto_pto from anon;
grant select, insert, update, delete on public.gusto_pto to authenticated;
