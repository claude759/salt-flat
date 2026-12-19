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
-- A change to roster eligibility can uncover an older duplicate. This
-- reproduces the case without bypassing or disabling any live triggers.
do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid();
  tag text:='Test'||left(a::text,8); w date:=ca_period_start(crew_today())+42;
  item jsonb; seen jsonb; p date;
begin
  if has_function_privilege('authenticated','public.crew_duplicate_pairs(date)','execute')
     or has_function_privilege('anon','public.crew_remove_checked(uuid,jsonb)','execute')
    then raise exception 'review access'; end if;
  insert into distro_roster(id,first,last,team,gusto_distro) values(rid,'Sample',tag,'Test',true);
  insert into distro_shifts(id,roster_id,first,last,work_date,company,team,clock_in,clock_out,pay_period)
    values(a,rid,'Sample',tag,w,'Portal','Norma Test','10:10','17:45',null),
          (b,null,'Sample',tag,w,'Slane','Norma Test','10:10','17:45',w+14);
  update distro_roster set gusto_distro=false where id=rid;
  select x into strict item from jsonb_array_elements(crew_pay_alerts()) x
    where x->>'kind'='duplicate' and x->>'person'='Sample '||tag;
  if (item->>'exact')::boolean is not true or item->'other'->>'period'=item->>'period'
    then raise exception 'cross-period duplicate'; end if;
  begin
    perform crew_resolve_pay(item,'Test only');
    raise exception 'exact repeat dismissed';
  exception when others then
    if sqlerrm not like 'Correct the repeated line%' then raise; end if;
  end;
  foreach p in array array[w,w+14] loop
    begin
      insert into crew_submissions(pay_period,status) values(p,case when p=w then 'submitted' else 'approved' end);
      raise exception 'allowed duplicate submission';
    exception when others then
      if sqlerrm not like 'crew_duplicate_shift:%' then raise; end if;
    end;
  end loop;
  if exists(select 1 from crew_duplicate_pairs(w+28)) then raise exception 'unrelated period'; end if;
  update distro_shifts set clock_out='16:00' where id=b;
  select x into strict item from jsonb_array_elements(crew_pay_alerts()) x
    where x->>'kind'='duplicate' and x->>'person'='Sample '||tag;
  if (item->>'exact')::boolean is not false then raise exception 'partial overlap'; end if;
  perform crew_resolve_pay(item,'Reviewed the paper shifts in test');
  if crew_pay_alerts() @> jsonb_build_array(item) then raise exception 'reviewed overlap still flagged'; end if;
  update distro_shifts set clock_in='17:45',clock_out='18:45' where id=b;
  if exists(select 1 from crew_duplicate_pairs(w) x where x->>'person'='Sample '||tag)
    then raise exception 'split shift flagged'; end if;
  update distro_shifts set clock_in='17:00' where id=b;
  if not exists(select 1 from jsonb_array_elements(crew_pay_alerts()) x where x->>'kind'='duplicate' and x->>'person'='Sample '||tag)
    then raise exception 'changed overlap did not reopen'; end if;
  select jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at)) into seen from distro_shifts where id in (a,b);
  set local role authenticated;
  perform crew_remove_checked(b,seen);
  begin
    perform crew_remove_checked(a,seen);
    raise exception 'removed the remaining line';
  exception when others then
    if sqlerrm not like 'The lines changed.%' then raise; end if;
  end;
  reset role;
  if not exists(select 1 from distro_shifts where id=a) or exists(select 1 from distro_shifts where id=b)
    then raise exception 'wrong shift removed'; end if;
end $$;
select 'passed' as crew_review_and_duplicate_checks;
rollback;
