-- crew-hours-pay.sql: pay on the Crew hours page (crew-hours.html) (Gianni 2026-12-04: "We should probably add pay to this page
-- and an ability to sort by location"; then "yes" to Diana and Norma seeing it too). Pay goes to every account on the crew hours
-- access list that may enter or approve (crew_hours_access, active, through crew_me's Google sign-in).
--
-- A line's pay is the CA tracker's own figure for the row: distro_shifts.total, which the table's trigger (distro_shift_calc)
-- works out on every save as hours x rate x people, to the cent, with the row's own rate. It is the number the tracker's
-- Combined page adds up for Norma's Team (labor-calculator.html), so the page and the tracker agree to the cent. The lines are
-- a pay period's crew lines by crew-hours.sql's rule (crew_row_is_crew, crew_row_period, never WTNY): the rows the page
-- lists and crew_period_summary() counts.
--
-- The page asks crew_hours_pay() for those accounts, and the function answers nobody else (crew_me: an active row on the
-- access list with can_enter or can_approve, through a Google sign-in). The reminder emails still carry people and hours only.
--
-- Applied from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs supabase/crew-hours-pay.sql (never by the Pipeline deploy).
-- Then supabase/crew-hours-pay-verify.sql, which rolls back: every row must say pass. Safe to run again.

create or replace function public.crew_hours_pay(p_period date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me jsonb := public.crew_me();
begin
  if not (coalesce((me ->> 'can_approve')::boolean, false) or coalesce((me ->> 'can_enter')::boolean, false)) then
    raise exception 'not_allowed: only the people on the crew hours list see their pay';
  end if;
  if p_period is null or p_period is distinct from public.ca_period_start(p_period) then
    raise exception 'bad_period: % does not start a pay period', p_period;
  end if;
  -- each line: its id (the page puts the pay on its own line), the row's rate and crew size, and its total
  return (
    select jsonb_build_object(
             'pay_period', p_period,
             'lines', count(*),
             'total', round(coalesce(sum(s.total), 0), 2),
             'rows', coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'rate', s.rate, 'people', s.people, 'total', s.total)
                                        order by s.work_date, s.id), '[]'::jsonb))
      from distro_shifts s
     where public.crew_row_is_crew(s) and public.crew_row_period(s) = p_period and s.company <> 'WTNY');
end $$;
revoke all on function public.crew_hours_pay(date) from public, anon;
grant execute on function public.crew_hours_pay(date) to authenticated;
