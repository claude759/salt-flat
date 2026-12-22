-- Apply after crew-pay-review.sql, crew-hours-board.sql and ts-view-grants.sql.
-- The Timesheets banner needs view membership, not the private evidence used
-- by Crew Hours to resolve an alert. Keep that evidence and its keys unchanged.
begin;
create or replace function public.crew_board_alerts() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare
  me jsonb := public.crew_me();
  crew_access boolean;
begin
  if not (coalesce((me->>'can_enter')::boolean,false) or coalesce((me->>'can_approve')::boolean,false))
     or not exists (select 1 from ts_access where email=public.ts_my_email() and active)
    then return '[]'::jsonb; end if;
  select exists (select 1 from crew_board_views v
                  where public.ts_is_admin() or v.view_id=any(public.ts_my_view_ids())) into crew_access;

  return (
    with items as (
      select a,ord,split_part(a->>'id',':',1) src,split_part(a->>'id',':',2)::uuid line_id
        from jsonb_array_elements(public.crew_pay_alerts()) with ordinality as x(a,ord)
    ), evidence as (
      -- Use the same roster link (including the unique unlinked tracker
      -- fallback) as crew_pay_alerts. A worksite isn't a payroll company.
      select i.*,src in ('late','duplicate') crew_only,
             coalesce(p.roster_id,s.roster_id,
               (select (array_agg(r.id))[1] from distro_roster r
                 where crew_name_key(r.first)=crew_name_key(s.first)
                   and crew_name_key(r.last)=crew_name_key(s.last) having count(*)=1)) rid
        from items i
        left join crew_paper_checks p on src='paper' and p.id=line_id
        left join distro_shifts s on src='tracker' and s.id=line_id
       where src in ('paper','tracker','late','duplicate') and a->>'site'<>'WTNY'
    ), matches as (
      -- Match crew_paper_matched, including inactive namesakes. Count all
      -- candidates before checking access so a partial view cannot break a tie.
      select distinct e.ord,p.company,p.employee_uuid,p.department
        from evidence e join distro_roster r on r.id=e.rid
        cross join lateral (
          select crew_name_key(r.first||' '||r.last) k
           where crew_name_key(r.first) is not null and crew_name_key(r.last) is not null
          union
          select crew_name_key(case when crew_name_key(a1) like '% %' then a1 else concat_ws(' ',a1,r.last) end)
            from unnest(r.aliases) a1 where crew_name_key(a1) is not null
        ) keys
        join ts_people p on position(' ' in k)>0 and
          (crew_name_key(p.name)=k or left(crew_name_key(p.name),length(k)+1)=k||' ')
        join ts_companies c on c.key=p.company and c.region='CA'
    ), identities as (
      select m.*,count(*) over (partition by ord) n from matches m
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'kind',a->'kind','person',a->'person','site',a->'site','work_date',a->'work_date','hours',a->'hours',
      'crew_only',e.crew_only,'company',g.company,'employee_uuid',g.employee_uuid,'department',g.department,
      'exact',a->'exact','namesake',a->'namesake','clock_in',a->'clock_in','clock_out',a->'clock_out',
      'other',case when a->>'kind'='duplicate' then jsonb_build_object(
        'site',a#>'{other,site}','clock_in',a#>'{other,clock_in}','clock_out',a#>'{other,clock_out}') end
    ) order by e.ord),'[]'::jsonb)
    from evidence e left join identities g on g.ord=e.ord and g.n=1
    where (e.crew_only and crew_access) or
          (not e.crew_only and nullif(g.employee_uuid,'') is not null
            and public.ts_can_view(g.company,g.department,g.employee_uuid))
  );
end $$;
revoke all on function public.crew_board_alerts() from public,anon;
grant execute on function public.crew_board_alerts() to authenticated;
commit;
