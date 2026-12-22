-- Rollback-only check after crew-board-alerts.sql. Only synthetic shifts and
-- evidence are created. No changes to anyone's grants, approvals or pay.
begin;
do $$
declare
  rid uuid := gen_random_uuid();
  tag text := 'ZzAlert' || left(rid::text, 8);
  emp text := gen_random_uuid()::text;
  d date := crew_today() - 3;
  uid uuid;
  manager uuid;
  claims jsonb;
  items jsonb;
  original jsonb;
  pair jsonb;
begin
  if has_function_privilege('anon','public.crew_board_alerts()','execute')
     or not has_function_privilege('authenticated','public.crew_board_alerts()','execute')
     or crew_board_alerts() is distinct from '[]'::jsonb then raise exception 'role access'; end if;

  insert into distro_roster(id,first,last,aliases,team,gusto_distro,gusto_distro_from)
    values (rid,'Paper',tag,array['Payroll '||tag],'Test',true,d);
  insert into crew_paper_checks(roster_id,work_date,site,clock_in,clock_out,break_minutes,person,note,photo_path,entered_by)
    values (rid,d,'Slane','07:00','14:00',30,'Paper '||tag,'private','private','test');
  insert into distro_shifts(roster_id,first,last,work_date,company,team,clock_in,clock_out,source,source_id)
    values (rid,'Paper',tag,d+1,'Slane','Gusto Team','08:00','12:00','manual','gusto-pending:'||rid);
  insert into distro_shifts(first,last,work_date,company,team,clock_in,clock_out)
    values ('Crew',tag,d,'Slane','Norma Test','07:00','12:00'),
           ('Crew',tag,d,'Portal','Norma Test','11:00','15:00');
  insert into ts_people(company,employee_uuid,name,department)
    values ('wtny',gen_random_uuid()::text,'Payroll '||tag,tag);

  select u.id into strict uid from auth.users u join crew_hours_access c on c.email=lower(u.email)
    join ts_access a on a.email=c.email where c.active and c.can_approve and a.active and a.is_admin limit 1;
  claims := jsonb_build_object('role','authenticated','sub',uid,'amr','[{"method":"oauth"}]'::jsonb);
  perform set_config('request.jwt.claim.sub',uid::text,true);
  perform set_config('request.jwt.claims',claims::text,true);
  select x into strict original from jsonb_array_elements(crew_pay_alerts()) x
    where x->>'person'='Paper '||tag and x->>'work_date'=d::text;
  items := crew_board_alerts();
  if exists(select 1 from jsonb_array_elements(items) x where x->>'person'='Paper '||tag)
    then raise exception 'NY namesake matched a CA alert'; end if;
  select x into strict pair from jsonb_array_elements(items) x
    where x->>'kind'='duplicate' and x->>'person'='Crew '||tag;
  if pair->>'crew_only' is distinct from 'true' or pair->'other'->>'site' is null
     or (pair->'other') ?| array['photo_path','shift_id','note','updated_at']
    then raise exception 'crew overlap not safely projected'; end if;

  -- Both paper sources must follow the payroll identity, even with no punch
  -- and a worksite different from the employee's company.
  insert into ts_people(company,employee_uuid,name,department) values ('filifera',emp,'Payroll '||tag,tag);
  items := crew_board_alerts();
  if (select count(*) from jsonb_array_elements(items) x where x->>'employee_uuid'=emp and x->>'company'='filifera'
        and x->>'department'=tag and x->>'kind'='paper' and x->>'site'='Slane') <> 2
    then raise exception 'paper and tracker alias mapping'; end if;
  if exists(select 1 from jsonb_array_elements(items) x where x ?| array[
      'id','note','photo_path','roster_id','shift_id','source_id','entered_by','rate','total','evidence'])
    then raise exception 'private evidence returned'; end if;
  perform set_config('request.jwt.claims',(claims - 'amr')::text,true);
  if crew_board_alerts() is distinct from '[]'::jsonb then raise exception 'non-Google access'; end if;
  -- Check the actual scope of each entering manager without changing grants.
  for manager in
    select u.id from auth.users u join crew_hours_access c on c.email=lower(u.email)
      join ts_access a on a.email=c.email where c.active and c.can_enter and a.active and not a.is_admin
  loop
    perform set_config('request.jwt.claim.sub',manager::text,true);
    perform set_config('request.jwt.claims',jsonb_set(claims,'{sub}',to_jsonb(manager))::text,true);
    if not coalesce((crew_me()->>'can_enter')::boolean,false) then continue; end if;
    items := crew_board_alerts();
    if exists(select 1 from jsonb_array_elements(items) x where x->>'employee_uuid'=emp)
       <> ts_can_view('filifera',tag,emp) then raise exception 'person scope'; end if;
    if exists(select 1 from jsonb_array_elements(items) x where x->>'person'='Crew '||tag)
       <> exists(select 1 from crew_board_views where view_id=any(ts_my_view_ids()))
       then raise exception 'crew scope'; end if;
  end loop;
  perform set_config('request.jwt.claim.sub',uid::text,true);
  perform set_config('request.jwt.claims',claims::text,true);

  perform crew_resolve_pay(original,'Synthetic test only');
  items := crew_board_alerts();
  if (select count(*) from jsonb_array_elements(items) x where x->>'employee_uuid'=emp) <> 1
     or exists(select 1 from jsonb_array_elements(items) x where x->>'employee_uuid'=emp and x->>'work_date'=d::text)
    then raise exception 'resolution did not clear just the original alert'; end if;
  insert into ts_people(company,employee_uuid,name,department,active)
    values ('slane',gen_random_uuid()::text,'Payroll '||tag,tag,false);
  if exists(select 1 from jsonb_array_elements(crew_board_alerts()) x where x->>'person'='Paper '||tag)
    then raise exception 'ambiguous CA identity displayed'; end if;
end $$;
select 'passed' as crew_board_alerts_checks;
rollback;
