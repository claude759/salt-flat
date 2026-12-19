-- Run as the project owner after crew-duplicate-guard.sql. Synthetic rows
-- only. Every failed expectation raises, all data rolls back.
begin;
do $$
declare
  d date := date '2001-01-08';
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  base uuid := gen_random_uuid();
  split uuid := gen_random_uuid();
  tag text := 'Zzcheck' || left(gen_random_uuid()::text,8);
  r record;
  rejected boolean;
begin
  if has_function_privilege('anon','public.crew_duplicate_guard()','execute')
     or has_function_privilege('authenticated','public.crew_duplicate_guard()','execute') then
    raise exception 'The guard may run only as a trigger';
  end if;
  insert into public.distro_roster(id, first, last, team, gusto_distro)
    values (a,'Test',tag,'Test',false),(b,'Test',tag,'Test',false);
  insert into public.distro_shifts(id, roster_id, first, last, work_date, company, team, clock_in, clock_out)
    values (base,a,'Test',tag,d,'Portal','Norma Test','10:10','17:45');

  -- Retry, alternate spelling, unlinked copy, and negative controls.
  for r in select * from (values
    ('duplicate',     a,    'Test',  tag,       'Portal', 'Norma Test', 1, null, true),
    ('same ID',       a,    'Other', 'Name',    'Slane',  'Norma Test', 1, null, true),
    ('missing ID',    null, ' tést ',upper(tag),'Portal', 'Norma Test', 1, null, true),
    ('namesake',      b,    'Test',  tag,       'Portal', 'Norma Test', 1, null, false),
    ('different last',null, 'Test',  tag||'x',  'Portal', 'Norma Test', 1, null, false),
    ('one name',      null, 'Test',  null,      'Portal', 'Norma Test', 1, null, false),
    ('group',         a,    'Test',  tag,       'Portal', 'Norma Test', 3, null, false),
    ('Gusto',         a,    'Test',  tag,       'Portal', 'Gusto Team', 1, null, false),
    ('off cycle',     a,    'Test',  tag,       'Portal', 'Norma Test', 1, 'gusto-missed:'||tag, false),
    ('NY',            a,    'Test',  tag,       'WTNY',   'Norma Test', 1, null, false)
  ) as cases(test, rid, given, family, site, crew, size, src, expect_stop)
  loop
    rejected := false;
    begin
      insert into public.distro_shifts(roster_id, first, last, work_date, company, team, clock_in,
                                       clock_out, break_minutes, category, people, source_id, pay_period)
        values (r.rid,r.given,r.family,d,r.site,r.crew,'10:10','17:45',30,'harvest',r.size,r.src,public.ca_period_start(d)+14);
    exception when sqlstate 'P0001' then
      if sqlerrm not like 'crew_duplicate_shift:%' then raise; end if;
      rejected := true;
    end;
    if rejected <> r.expect_stop then raise exception 'unexpected result for %', r.test; end if;
  end loop;

  -- A retry with the same primary key still uses the tracker's 23505 path.
  begin
    insert into public.distro_shifts(id, roster_id, first, last, work_date, company, team, clock_in, clock_out)
      values (base,a,'Test',tag,d,'Portal','Norma Test','10:10','17:45');
    raise exception 'primary key retry accepted';
  exception when unique_violation then null;
  end;
  update public.distro_shifts set break_minutes=30 where id=base;
  -- Rephotographed paper is still the same shift after a team change.
  insert into public.distro_shifts(roster_id,first,last,work_date,company,team,clock_in,clock_out,source,photo_path)
    values(a,'Test',tag,d+3,'Portal','Norma Test','09:00','17:45','ocr','original.jpg'),
          (a,'Test',tag,d+4,'Portal','Gusto Team','09:00','17:45','ocr','original.jpg');
  for r in select * from (values (d+3,'Gusto Team'),(d+4,'Norma Test')) as cases(day_key,crew) loop
    begin
      insert into public.distro_shifts(roster_id,first,last,work_date,company,team,clock_in,clock_out,source,photo_path)
        values(a,'Test',tag,r.day_key,'Portal',r.crew,'09:00','17:45','ocr','second.jpg');
      raise exception 'saved paper twice under different teams';
    exception when sqlstate 'P0001' then
      if sqlerrm not like 'crew_duplicate_shift:%' then raise; end if;
    end;
  end loop;
  insert into public.distro_shifts(roster_id,first,last,work_date,company,team,clock_in,clock_out,source,source_id)
    values(a,'Test',tag,d+3,'Portal','Gusto Team','09:00','17:45','import','gusto-test-'||tag);
  insert into public.distro_shifts(id, roster_id, first, last, work_date, company, team, clock_in, clock_out)
    values (split,a,'Test',tag,d,'Portal','Norma Test','17:45','19:00'),
           (gen_random_uuid(),a,'Test',tag,d+1,'Portal','Norma Test','10:10','17:45');
  begin
    update public.distro_shifts set clock_in='10:10', clock_out='17:45' where id=split;
    raise exception 'edit created a duplicate';
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'crew_duplicate_shift:%' then raise; end if;
  end;

  -- Two unlinked lines in the same statement must both roll back.
  begin
    insert into public.distro_shifts(first, last, work_date, company, team, clock_in, clock_out)
      values ('Test',tag,d+2,'Portal','Norma Test','22:00','05:00'),
             ('Test',tag,d+2,'Portal','Norma Test','22:00','05:00');
    raise exception 'batch duplicated an overnight shift';
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'crew_duplicate_shift:%' then raise; end if;
  end;
  if exists (select 1 from public.distro_shifts where last=tag and work_date=d+2)
     or not exists (select 1 from public.distro_shifts where id=base and break_minutes=30)
     or not exists (select 1 from public.distro_shifts where id=split and clock_in='17:45') then
    raise exception 'expected rows changed';
  end if;
end $$;
select 'passed' as crew_duplicate_guard;
rollback;
