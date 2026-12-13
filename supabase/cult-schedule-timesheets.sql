-- Read-only Schedule cross-check. Keep the caller's ts_days policies and the
-- Timesheets board's own permissions for crew sheets and off-cycle entries.
begin;
create or replace function public.cult_schedule_timesheets() returns jsonb
language plpgsql stable security invoker set search_path = pg_catalog, public as $fn$
declare
  last_day date := (now() at time zone 'America/Los_Angeles')::date;
  first_day date := last_day - 28;
  crew jsonb;
begin
  if public.cult_can_view() is not true or public.cult_preview_site() is not null
     or (public.ts_me()->>'active')::boolean is not true then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  crew := public.crew_board(first_day,last_day);
  return (
    with sites(code, label) as (
      values ('S','slane'), ('F','filifera'), ('I','imperial'), ('O','olympic')
    ), shifts as (
      -- Match the job for each shift, never every shift on a mixed workday.
      select d.work_date as day, s,
        regexp_match(lower(coalesce(nullif(btrim(s#>>'{job,title}'),''), btrim(d.job_title))),
                     '^deleaf\s*/\s*harvest(?:\s*-\s*(.+))?$') as job,
        nullif(lower(btrim(s#>>'{place,site}')), '') as place
      from public.ts_days d cross join lateral jsonb_array_elements(d.shifts) s
      where d.region = 'CA' and d.work_date between first_day and last_day
    ), board as (
      select line, 'sheet' as source from jsonb_array_elements(crew->'rows') line
      union all
      select line, 'correction' from jsonb_array_elements(public.crew_board_missed(first_day,last_day)) line
    ), work as (
      select day, coalesce(btrim(job[1]), place) as label,
        case when (job[1] is not null and place <> btrim(job[1]))
                   or nullif(s#>>'{place,other}','') is not null then 'check'
             when nullif(s->>'out','') is null and not coalesce((s->>'hours_only')::boolean,false)
               then case when nullif(s->>'in','') is not null then 'open' end
             when (s->>'worked_min')::numeric > 0 then 'gusto' end as source
      from shifts where job is not null
      union all
      select (line->>'work_date')::date, lower(btrim(line->>'site')), source from board
      where line->>'category' = 'harvest' and (line->>'hours')::numeric > 0
    ), dates as (
      select code, day, array_agg(distinct source order by source) as sources
      from work join sites using(label)
      where code = any(public.cult_my_sites()) and day between first_day and last_day and source is not null
      group by code, day
    )
    select jsonb_build_object('from',first_day,'through',last_day,
      'sheets',coalesce(jsonb_array_length(crew->'views'),0) > 0,'days',
      coalesce(jsonb_agg(jsonb_build_object('site',code,'day',day,'sources',sources) order by day,code),'[]'::jsonb))
    from dates
  );
end $fn$;
revoke all on function public.cult_schedule_timesheets() from public, anon, authenticated;
grant execute on function public.cult_schedule_timesheets() to authenticated;
commit;
