-- Rollback-only contract test. No changes to real shifts, approvals, payroll or mail.
begin;
do $$
declare uid uuid; rid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); w date:=ca_period_start(crew_today())-28;
  req jsonb; items jsonb; test_item jsonb; n int;
begin
  if has_function_privilege('anon','public.crew_pay_alerts()','execute') or
     has_table_privilege('authenticated','public.crew_paper_checks','select') or
     has_table_privilege('authenticated','public.crew_pay_decisions','insert') or
     has_function_privilege('authenticated','public.crew_paper_matched(uuid,date,time,time)','execute')
    then raise exception 'unexpected access'; end if;
  if crew_pay_alerts()<>'[]'::jsonb then raise exception 'unexpected public results'; end if;
  select u.id into strict uid from auth.users u join crew_hours_access a on a.email=lower(u.email)
    where a.active and a.can_approve limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',uid,'amr','[{"method":"oauth"}]'::jsonb)::text,true);
  perform set_config('request.jwt.claim.sub',uid::text,true);
  if not coalesce((crew_me()->>'can_approve')::boolean,false) then raise exception 'missing test approver'; end if;
  insert into distro_roster(id,first,last,team,gusto_distro,gusto_distro_from) values(rid,'Test','ZzReview','Test',true,w);
  req:=jsonb_build_array(jsonb_build_object('roster_id',rid,'clock_in','07:00','clock_out','14:00','break_minutes',30));
  if crew_record_paper(w,'Slane',null,req)<>1 or crew_record_paper(w,'Slane',null,req)<>0 then raise exception 'repeat upload'; end if;
  perform crew_record_paper(w+1,'Slane',null,req #- '{0,break_minutes}');
  items:=crew_pay_alerts();
  select value into strict test_item from jsonb_array_elements(items) where value->>'person'='Test ZzReview' and (value->>'hours')::numeric=6.5;
  if not exists(select 1 from jsonb_array_elements(items) where value->>'person'='Test ZzReview' and value->>'hours' is null)
    then raise exception 'unknown lunch was lost'; end if;
  perform crew_resolve_pay(test_item,'Test only');
  if crew_pay_alerts() @> jsonb_build_array(test_item) then raise exception 'resolution failed'; end if;
  -- Use an older unsubmitted period, so the existing guard stays intact.
  w:=ca_period_start(crew_today())-70;
  insert into distro_shifts(id,first,last,company,team,work_date,clock_in,clock_out,break_minutes,rate,category,source)
    values(sid,'Test','ZzReview','Slane','Norma Test',w,'08:00','12:00',0,20,'harvest','manual');
  if not exists(select 1 from jsonb_array_elements(crew_pay_alerts()) where value->>'id'='late:'||sid)
    then raise exception 'late entry not flagged'; end if;
  update distro_shifts set pay_period=ca_period_start(crew_today()) where id=sid;
  if exists(select 1 from jsonb_array_elements(crew_pay_alerts()) where value->>'id'='late:'||sid)
    then raise exception 'carried entry still flagged'; end if;
end $$;
select 'passed' as access_missing_punch_retry_lunch_resolution_and_carry;
rollback;
