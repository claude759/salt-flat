-- Install after cult-evaluations.sql. Schedule visibility is a separate opt-in.
-- This projection never grants access to the room tables or to the general app.
alter table public.cult_eval_reviewers add column if not exists can_schedule boolean not null default false;

create or replace function public.cult_eval_schedule() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  scope jsonb := public.cult_eval_scope();
  today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if scope->'schedule' is distinct from 'true'::jsonb then
    raise exception 'Schedule access required' using errcode = '42501';
  end if;
  return (
    with rooms as materialized (
      select r.id, r.site, r.name, r.sort, r.harvest_day, r.turnover_days, r.flip_date,
        r.tasks, r.license, r.metrc_location, upper(substr(r.id,2)) as rm,
        case r.site when 'F' then '25TH' when 'I' then '15TH' when 'S' then '23RD' when 'O' then 'OLYMPIC' end as sheet
      from public.cult_rooms r where r.active and (scope->'sites') ? r.site
    ),
    -- Reproduce roomPlants' first material flowering day in the newest cycle.
    -- Only the date and the presence of active plants leave the database.
    plants as (
      select r.id, p.day, p.state, sum(p.plants) as n
      from rooms r join public.cult_metrc_plants p on p.license=r.license and p.location=r.metrc_location
      where p.state in ('flowering','left','harvested') and p.plants>0 group by r.id,p.day,p.state
    ), entries as (
      select id, day, sum(n) as n, lead(day) over (partition by id order by day) as later
      from plants where state in ('flowering','left') group by id,day
    ), latest as (
      select id, day, n, sum(n) over (partition by id) as total from entries e
      where day > coalesce((select max(b.day) from entries b where b.id=e.id and b.later-b.day>21), '-infinity'::date)
    ), flips as (
      select id, coalesce(min(day) filter(where 10*n>=total),min(day)) as first_day from latest group by id
    ), activity as (
      select id, bool_or(state='flowering') as flowering, max(day) filter(where state='harvested') as harvested
      from plants group by id
    ),
    -- Calendar text and task keys can contain arbitrary notes. Match the
    -- original keys internally, return only stage labels and local identifiers.
    calendar as (
      select r.id, t.ord, (t.obj->>'day')::int as day,
        coalesce(nullif(t.obj->>'key',''),left((t.obj->>'day')||'|'||
          upper(btrim(regexp_replace(t.obj->>'text','\s+',' ','g'))),200)) as original_key,
        case when btrim(t.obj->>'text') ~* '^HARVEST\M' then 'HARVEST'
             when btrim(t.obj->>'text') ~* '^TRIM\M' then 'TRIM'
             when btrim(t.obj->>'text') ~* '^CUT CLONES\M' then 'CUT CLONES'
             when btrim(t.obj->>'text') ~* '^TRANSPLANT\M' then 'TRANSPLANT'
             when t.obj->>'text' ~* 'deleaf|leaf pull|defoliat' then 'LEAF PULL' end as stage
      from rooms r cross join lateral jsonb_array_elements(r.tasks) with ordinality t(obj,ord)
      where t.obj->>'day' ~ '^[1-9][0-9]{0,2}$'
    ), ticks as (
      select d.room_id, d.cycle, d.moved_to, d.status,
        case when c.ord is not null then 'stage-'||c.ord else d.task_key end as task_key
      from rooms r join public.cult_task_done d on d.room_id=r.id
      left join calendar c on c.id=d.room_id and c.original_key=d.task_key and c.stage is not null
      where c.ord is not null or d.task_key ~ '^SCHEDULE\|(CLEAN|DRY|HARVEST|TRIM|LEAF\|(18|32|45))$'
    ),
    -- Group harvest days like CM.history. The last day with at least ten
    -- percent of a crop determines when its main trim can begin.
    harvests as (
      select r.id, h.start_date as day, h.plant_count, h.strain_code
      from rooms r join public.pipeline_harvests h on h.license=r.license
        and regexp_replace(upper(btrim(split_part(h.name,'-',1))), '^F([0-9A-Z])$', '\1')=r.rm
      where h.archived_date is null and h.wet_weight>0 and h.start_date is not null
    ), days as (
      select id, day, sum(greatest(plant_count,0)) as n,
        day-lag(day) over (partition by id order by day) as gap from harvests group by id,day
    ), cycles as (
      select id, day, n, count(*) filter(where gap>21) over (partition by id order by day) as cycle from days
    ), crops as (
      select id, cycle, min(day) as first_day, max(day) as last_day, array_agg(day order by day) as dates,
        coalesce(max(day) filter(where 10*n>=total),max(day)) as key_day
      from (select c.*,sum(n) over (partition by id,cycle) as total from cycles c) s group by id,cycle
    ),
    -- Resolve sheet rooms and full trims on the server. Sheet references,
    -- cultivar identifiers, staffing, weights and yields stay private.
    sheets as (
      select t.file,t.tab,t.block,t.site,upper(btrim(t.room)) as rm,t.start_date,t.end_date,
        t.lights,t.code,t.strain,greatest(t.bigs_g,0)+greatest(t.littles_g,0) as flower,
        upper(substring(t.strain from '(?i)\mroom\s*([0-9a-z])\M')) as named_room
      from public.pipeline_trims t
      where t.site in (select sheet from rooms) and t.start_date is not null
        and (t.bigs_g>0 or t.littles_g>0 or t.trim_g>0)
    ), blocks as (
      select file,tab,block,site,rm,min(start_date) as a,max(coalesce(end_date,start_date)) as z,
        array_agg(distinct btrim(code)) filter(where btrim(code) ~ '^[0-9]{3,6}$') as codes
      from sheets group by file,tab,block,site,rm
    ), olympic as (
      -- Olympic labels some tabs by trim number. Require a unique best
      -- room at the same site matching at least half the numeric codes.
      select b.file,b.tab,b.block,r.rm,
        count(distinct btrim(k.code)) as score
      from blocks b join rooms r on b.site='OLYMPIC' and r.sheet=b.site
      join harvests h on h.id=r.id and h.day=(select max(d.day) from days d
        where d.id=r.id and d.day between b.a-30 and b.a-3)
      cross join lateral regexp_split_to_table(h.strain_code,',') k(code)
      where btrim(k.code)=any(b.codes)
      group by b.file,b.tab,b.block,r.rm,b.codes
      having 2*count(distinct btrim(k.code))>=cardinality(b.codes)
    ), placed as (
      select b.*,coalesce((
        select o.rm from olympic o where (o.file,o.tab,o.block)=(b.file,b.tab,b.block)
          and not exists (select 1 from olympic u where (u.file,u.tab,u.block)=(o.file,o.tab,o.block)
            and u.rm<>o.rm and u.score>=o.score)
      ),b.rm) as base_room from blocks b
    ), lines as (
      select r.id,b.file,b.tab,b.block,b.a,b.z,s.flower,
        case when r.rm=b.base_room then s.lights end as lights,
        regexp_replace(upper(s.strain),'[^A-Z0-9]','','g') as label
      from placed b join sheets s using(file,tab,block,site)
      left join rooms named on named.sheet=b.site and named.rm=s.named_room and exists (
        select 1 from days d where d.id=named.id and d.day between b.a-30 and b.a-3)
      join rooms r on r.sheet=b.site and r.rm=coalesce(named.rm,b.base_room)
    ), tabs as (
      select id,file,tab,block,a,z,sum(flower) as flower,max(lights) as lights,
        coalesce(max(lights)>0 and sum(flower)>=1.2*453.59237*max(lights),false) as full_tab,
        array_agg(distinct label) filter(where flower>0 and label !~ '^(PHENOS?|FLOOR[A-Z]*)$') as labels
      from lines group by id,file,tab,block,a,z
    ), matches as (
      select t.*,d.day,d.cycle from tabs t cross join lateral (
        select c.day,c.cycle from cycles c where c.id=t.id and c.day between t.a-30 and t.a
        order by (c.day<=t.a-3) desc,c.day desc limit 1
      ) d
    ), chosen as (
      select c.*,m.a,m.z
      from crops c left join lateral (
        select x.a,x.z from matches x where x.id=c.id and x.cycle=c.cycle and x.a>=c.key_day
          and (select case when max(y.lights)>0 then sum(y.flower)>=1.2*453.59237*max(y.lights)
                           else sum(y.flower)>0 end or max(y.a)<=today-21
               from matches y where y.id=c.id and y.cycle=c.cycle)
          and not exists (
            select 1 from matches y join matches z on y.id=z.id and y.day=z.day
              and (y.file,y.tab,y.block)<>(z.file,z.tab,z.block)
            where y.id=c.id and y.cycle=c.cycle and y.full_tab and z.full_tab and y.labels && z.labels
          )
        order by x.full_tab desc,abs(x.a-c.key_day-10),x.a,x.file,x.tab,x.block limit 1
      ) m on true
    )
    select jsonb_build_object('rooms',coalesce(jsonb_agg(jsonb_build_object(
      'room',jsonb_build_object('id',r.id,'name',r.name,'site',r.site,'harvest_day',r.harvest_day,
        'turnover_days',r.turnover_days,'flip_date',r.flip_date,
        'tasks',coalesce((select jsonb_agg(jsonb_build_object('day',c.day,'text',c.stage,'key','stage-'||c.ord) order by c.ord)
          from calendar c where c.id=r.id and c.stage is not null),'[]')),
      'plants',jsonb_build_object('first',f.first_day,'total',case when a.flowering then 1 else 0 end,
        'cropDays','[]'::jsonb,'harvested',case when a.harvested is null then '[]'::jsonb
          else jsonb_build_array(jsonb_build_object('day',a.harvested)) end),
      'done',coalesce((select jsonb_agg(jsonb_build_object('room_id',d.room_id,'cycle',d.cycle,
        'task_key',d.task_key,'moved_to',d.moved_to,'status',d.status) order by d.cycle,d.task_key)
        from ticks d where d.room_id=r.id),'[]'),
      'plans',coalesce((select jsonb_agg(jsonb_build_object(
        'run_key',case when p.run_key ~ '^f[0-9]{8}$' then p.run_key end,
        'flip_on',p.flip_on,'flip_at',p.flip_at,'cut_by',p.cut_by,'transplant_on',p.transplant_on) order by p.flip_on,p.run_key)
        from public.cult_runs p where p.room_id=r.id and p.deleted_at is null),'[]'),
      'crops',coalesce((select jsonb_agg(jsonb_build_object(
        'first',c.first_day,'last',c.last_day,'days',c.dates,
        'state',case when c.a is not null then 'trimmed' when today-c.last_day<=14 then 'drying' else 'waiting' end,
        'mainTab',case when c.a is not null then jsonb_build_object('start',c.a,'end',c.z) end) order by c.first_day)
        from chosen c where c.id=r.id),'[]')
    ) order by r.sort,r.id),'[]')) from rooms r left join flips f on f.id=r.id left join activity a on a.id=r.id
  );
end $$;
revoke all on function public.cult_eval_schedule() from public, anon;
grant execute on function public.cult_eval_schedule() to authenticated;
notify pgrst, 'reload schema';
