-- Apply with run-sql-ca.mjs after crew-hours.sql and crew-view-auto.sql.
-- Paper evidence is separate from payroll and from the already-paid off-cycle board.
begin;
create table if not exists public.crew_paper_checks (
  id uuid primary key default gen_random_uuid(),
  roster_id uuid not null, work_date date not null, site text not null,
  clock_in time, clock_out time, break_minutes integer check (break_minutes between 0 and 240),
  kind text not null default 'paper' check(kind in ('paper','hold')),
  person text not null, photo_path text, note text, entered_by text not null,
  created_at timestamptz not null default now(),
  unique nulls not distinct (roster_id,work_date,site,clock_in)
);
create table if not exists public.crew_pay_decisions (
  review_key text primary key, evidence jsonb not null,
  reason text not null, decided_by text not null, decided_at timestamptz not null default now()
);
alter table public.crew_paper_checks enable row level security;
alter table public.crew_pay_decisions enable row level security;
revoke all on public.crew_paper_checks, public.crew_pay_decisions from public,anon,authenticated;

-- One unambiguous CA identity and a real overlapping clock-in. A roster start, an
-- empty day, an unrelated shift or a pending edit alone cannot clear a paper line.
create or replace function public.crew_paper_matched(p_roster uuid,p_day date,p_in time,p_out time)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
  with keys as (
    select crew_name_key(concat_ws(' ',r.first,r.last)) as k from distro_roster r
      where r.id=p_roster and crew_name_key(r.last) is not null and crew_name_key(r.first) is not null
    union
    select crew_name_key(case when crew_name_key(a) like '% %' then a else concat_ws(' ',a,r.last) end)
      from distro_roster r cross join lateral unnest(r.aliases) a where r.id=p_roster and crew_name_key(a) is not null
  ), candidates as (
    select distinct p.company,p.employee_uuid
      from ts_people p join ts_companies c on c.key=p.company and c.region='CA'
      join keys on position(' ' in k)>0 and (crew_name_key(p.name)=k or left(crew_name_key(p.name),length(k)+1)=k||' ')
  )
  select exists (
    select 1 from candidates c join ts_days d using(company,employee_uuid)
      cross join lateral jsonb_array_elements(d.shifts) sh
     where (select count(*) from candidates)=1 and d.work_date=p_day and nullif(sh->>'in','') is not null
       and (p_in is null or p_out is null or p_out<=p_in or
          ((sh->>'in')::timestamptz < ((p_day+p_out) at time zone 'America/Los_Angeles')
           and (nullif(sh->>'out','') is null or (sh->>'out')::timestamptz > ((p_day+p_in) at time zone 'America/Los_Angeles'))))
  );
$$;
revoke all on function public.crew_paper_matched(uuid,date,time,time) from public,anon,authenticated;

-- Save the excluded roster lines even for an all-Gusto sheet. Retrying a save
-- cannot multiply hours or clear a decision. Never replace a missing lunch with 0.
create or replace function public.crew_record_paper(p_day date,p_site text,p_photo text,p_lines jsonb)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare me jsonb:=crew_me(); n integer; x record; r distro_roster%rowtype; added integer:=0;
begin
  if not coalesce((me->>'can_enter')::boolean,false) then raise exception 'not_allowed'; end if;
  if p_day is null or p_day>crew_today() or p_site is null or p_site not in ('Slane','Filifera','Imperial','Olympic','Portal')
     or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)>200
     or (p_photo is not null and not exists (select 1 from storage.objects o where o.bucket_id='timesheets' and o.name=p_photo))
    then raise exception 'Check the sheet date, site and photo.'; end if;
  for x in select * from jsonb_to_recordset(p_lines) as t(roster_id uuid,clock_in time,clock_out time,break_minutes integer)
  loop
    select * into r from distro_roster where id=x.roster_id and (gusto_distro or team ilike 'gusto%')
      and (gusto_distro_from is null or gusto_distro_from<=p_day);
    if not found then raise exception 'Roster changed. Reload and check the sheet.'; end if;
    insert into crew_paper_checks(roster_id,work_date,site,clock_in,clock_out,break_minutes,person,photo_path,entered_by)
      values(r.id,p_day,p_site,x.clock_in,x.clock_out,x.break_minutes,concat_ws(' ',r.first,r.last),p_photo,me->>'email')
      on conflict (roster_id,work_date,site,clock_in) do nothing;
    get diagnostics n=row_count;
    added:=added+n;
  end loop;
  return added;
end $$;
revoke all on function public.crew_record_paper(date,text,text,jsonb) from public,anon;
grant execute on function public.crew_record_paper(date,text,text,jsonb) to authenticated;

-- One pair per collision, including a line carried into another pay period.
-- Only the protected review and the submission check call this helper.
create or replace function public.crew_duplicate_pairs(p_period date) returns setof jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  with lines as materialized (
    select s.id,s.work_date,s.roster_id,crew_name_key(s.first) fk,crew_name_key(s.last) lk,
           concat_ws(' ',s.first,s.last) person,s.company site,s.clock_in,s.clock_out,s.break_minutes,
           s.hours,crew_row_period(s) period,s.photo_path,s.updated_at,
           s.work_date+s.clock_out+(case when s.clock_out<s.clock_in then interval '1 day' else interval '0' end) ends
      from distro_shifts s
     where s.team ilike 'norma%' and s.company <> 'WTNY' and s.people=1 and s.clock_in<>s.clock_out
       and crew_row_is_crew(s)
       and (s.work_date between coalesce(p_period,date '2026-11-07') and coalesce(p_period+13,'infinity'::date)
            or s.work_date in (select t.work_date from distro_shifts t
                where t.pay_period>=coalesce(p_period,date '2026-11-07') and (p_period is null or t.pay_period=p_period)))
  ), pairs as (
    select a,b, a.roster_id is not null and b.roster_id is not null and a.roster_id<>b.roster_id as namesake
      from lines a join lines b on a.work_date=b.work_date and a.id<b.id
       and (a.roster_id=b.roster_id or (a.fk=b.fk and a.lk=b.lk))
       and a.work_date+a.clock_in<b.ends and b.work_date+b.clock_in<a.ends
     where p_period is null or p_period in (a.period,b.period)
  )
  select jsonb_build_object('id','duplicate:'||(a).id||':'||(b).id,'kind','duplicate',
    'exact',not namesake and (a).clock_in=(b).clock_in and (a).clock_out=(b).clock_out,
    'namesake',namesake,'work_date',(a).work_date,'person',(a).person,
    'site',(a).site,'period',(a).period,'shift_id',(a).id,'updated_at',(a).updated_at,'clock_in',(a).clock_in,
    'clock_out',(a).clock_out,'break_minutes',(a).break_minutes,'hours',(a).hours,'photo_path',(a).photo_path,
    'other',jsonb_build_object('person',(b).person,'site',(b).site,'period',(b).period,'shift_id',(b).id,'updated_at',(b).updated_at,
      'clock_in',(b).clock_in,'clock_out',(b).clock_out,'break_minutes',(b).break_minutes,
      'hours',(b).hours,'photo_path',(b).photo_path))
    from pairs;
$$;
revoke all on function public.crew_duplicate_pairs(date) from public,anon,authenticated;

-- Protect both submit and direct approval, including older clients. A warning
-- for a different employee with the same name never locks a period.
create or replace function public.crew_check_submission() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if exists (select 1 from crew_duplicate_pairs(new.pay_period) d where (d->>'exact')::boolean) then
    raise exception 'crew_duplicate_shift: Check the repeated shift in Crew hours before submitting or approving.';
  end if;
  return new;
end $$;
revoke all on function public.crew_check_submission() from public,anon,authenticated;
create or replace trigger crew_check_submission before insert or update of status,summary on public.crew_submissions
  for each row execute function public.crew_check_submission();

-- Read across pay periods, independently of the page's filters. For periods
-- without submissions use Saturday 11 AM Pacific. Before the submission
-- workflow existed, weekend entries were often paid. Use payday for those.
create or replace function public.crew_pay_alerts() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare me jsonb:=crew_me();
begin
  if not (coalesce((me->>'can_enter')::boolean,false) or coalesce((me->>'can_approve')::boolean,false)) then return '[]'::jsonb; end if;
  return (
    with roster as materialized (
      select r.id,r.first,r.last,r.team,r.gusto_distro,r.gusto_distro_from,
             crew_name_key(r.first) fk,crew_name_key(r.last) lk from distro_roster r
    ), paper as materialized (
      select 'paper:'||p.id as id,p.roster_id,p.work_date,p.site,p.clock_in,p.clock_out,p.break_minutes,
             p.person,p.note,p.photo_path,p.kind
        from crew_paper_checks p
      union all
      -- The CA tracker also has its own manual and photo entry path.
      select 'tracker:'||s.id,r.id,s.work_date,s.company,s.clock_in,s.clock_out,s.break_minutes,
             concat_ws(' ',s.first,s.last),case when s.source_id like 'gusto-pending:%' then s.note end,s.photo_path,'paper'
        from distro_shifts s join roster r on r.id=coalesce(s.roster_id,(
          select (array_agg(z.id))[1] from roster z where z.fk=crew_name_key(s.first)
            and z.lk=crew_name_key(s.last) having count(*)=1))
       where s.source in ('manual','ocr') and s.company<>'WTNY'
         and (coalesce(s.source_id,'') !~ '^gusto-' or s.source_id like 'gusto-pending:%')
         and s.work_date>=date '2026-11-07' and s.clock_in is not null
         and (s.team ilike 'gusto%' or r.team ilike 'gusto%' or r.gusto_distro)
         and (r.gusto_distro_from is null or r.gusto_distro_from<=s.work_date)
         and coalesce(s.note,'') !~* '\[crew pay\]'
         and not exists(select 1 from crew_paper_checks x where x.roster_id=r.id and x.work_date=s.work_date
                         and x.site=s.company and x.clock_in=s.clock_in)
    ), alerts as (
      select p.id,p.kind,p.person,p.work_date,p.site,p.clock_in,p.clock_out,p.break_minutes,
             case when p.break_minutes is not null and p.clock_out>p.clock_in
                    and extract(epoch from p.clock_out-p.clock_in)>60*p.break_minutes
                  then round((extract(epoch from p.clock_out-p.clock_in)/60-p.break_minutes)/60,3) end as hours,
             p.note,ca_period_start(p.work_date) as period,p.photo_path
        from paper p
       where not crew_paper_matched(p.roster_id,p.work_date,p.clock_in,p.clock_out)
         and not (p.kind='hold' and exists (select 1 from distro_shifts d where d.roster_id=p.roster_id
             and d.work_date=p.work_date and d.company=p.site and d.clock_in=p.clock_in and crew_row_is_crew(d)))
         and not exists (select 1 from distro_shifts d where d.roster_id=p.roster_id and d.work_date=p.work_date
                           and d.company=p.site and d.source_id like 'gusto-missed:%' and d.clock_in=p.clock_in)
      union all
      select 'late:'||s.id,case when s.note ilike '%[missed review]%' then 'hold' else 'late' end,
             concat_ws(' ',s.first,s.last),s.work_date,s.company,s.clock_in,s.clock_out,s.break_minutes,s.hours,
             case when s.note ilike '%[missed review]%' then left(s.note,400) end,crew_row_period(s),s.photo_path
        from distro_shifts s left join crew_submissions c on c.pay_period=crew_row_period(s)
       where s.company<>'WTNY' and s.team ilike 'norma%' and crew_row_is_crew(s) and s.created_at>='2026-11-07 00:00:00-08'::timestamptz
         and s.created_at > coalesce(c.submitted_at,c.approved_at,
           (case when crew_row_period(s)<date '2026-11-21' then (crew_row_period(s)+18)::timestamp
                 else (crew_row_period(s)+14)+time '11:00' end) at time zone 'America/Los_Angeles')
    ), items as (
      select to_jsonb(a) item from alerts a
      union all select * from crew_duplicate_pairs(null)
    )
    select coalesce(jsonb_agg(item order by coalesce((item->>'exact')::boolean,false) desc,
      item->>'work_date',item->>'person',item->>'id'),'[]'::jsonb) from items
      where item->>'exact'='true' or not exists(
        select 1 from crew_pay_decisions d where d.review_key=item->>'id' and d.evidence=item)
  );
end $$;
revoke all on function public.crew_pay_alerts() from public,anon;
grant execute on function public.crew_pay_alerts() to authenticated;

-- Only an approver may record an external resolution. A new version of
-- the evidence reopens review. This action never edits pay or sends a message.
create or replace function public.crew_resolve_pay(p_item jsonb,p_reason text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare me jsonb:=crew_me();
begin
  if not coalesce((me->>'can_approve')::boolean,false) then raise exception 'not_allowed'; end if;
  if p_item->>'kind'='duplicate' and p_item->>'exact'='true' then
    raise exception 'Correct the repeated line before continuing.';
  end if;
  if coalesce(length(btrim(p_reason)),0) not between 5 and 500 then raise exception 'Enter a resolution (5 to 500 characters).'; end if;
  if not exists(select 1 from jsonb_array_elements(crew_pay_alerts()) a where a=p_item)
    then raise exception 'This item changed. Refresh the review.'; end if;
  insert into crew_pay_decisions(review_key,evidence,reason,decided_by)
    values(p_item->>'id',p_item,btrim(p_reason),me->>'email')
    on conflict(review_key) do update set evidence=excluded.evidence,reason=excluded.reason,
      decided_by=excluded.decided_by,decided_at=now();
end $$;
revoke all on function public.crew_resolve_pay(jsonb,text) from public,anon;
grant execute on function public.crew_resolve_pay(jsonb,text) to authenticated;
notify pgrst,'reload schema';
commit;
