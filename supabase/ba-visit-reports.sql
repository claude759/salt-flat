-- ============================================================================
--  BA visits: post-visit reports and done tasks count as visits              2026-12-30
-- ----------------------------------------------------------------------------
--  Amanda (12/29): "ZZflux DTLA and Plant Galaxy aren't showing a last store visit, even though we've had recent
--  stop-ins." The sales app only knew a visit once the BA logged the miles or hours for it, which can be a week after
--  the post-visit report was filed. Now a visit is any of:
--    trip     a trip to the store with miles or pay           hours    hours tied to the store
--    expense  an expense charged to the store (kind null)     report   a post-visit report (app or Google Form)
--    task     a visit, Demo / PAD, EDU or training on the Schedule that someone marked done
--  A visit written down more than once is one visit:
--    * the Google Form is often dated the day it was filled in, so a form dated 1 or 2 days after the same person's
--      logged visit to that store, with nothing else of theirs there that day, belongs to that visit's day (the
--      Schedule allows a report the same lag: SCHED_ACT_SLACK in ba/index.html). Some BAs file a week's forms in one
--      sitting, so a form that is dated the very day it was sent reaches back 7 days, but only once it is two weeks
--      old: until then the miles for a visit that day may still be on their way, and the last visit must show at once.
--      A report filed in the app carries the day the BA picked and stays on it;
--    * a task counts only when nothing was logged or reported at that store within 2 days of it.
--  A staff training is an education talk (as in store_visit_summary since 12/22).
--  Every visit count reads public.ba_visit_rows, so the sales app, the BA app's Stores page and a store's own visit
--  list always agree:
--    ba_visit_feed, ba_sales_metrics                     sales app (first names and activity kinds only: anyone with
--                                                        the page's public key can call these); ba_visit_detail and
--                                                        ba_visit_kinds are the same feed for older open pages
--    store_visit_summary, store_visits                   BA app, signed in, own board only
--  These replace the versions in ba-sales-metrics.sql, ba-sales-detail.sql, ba-visit-kinds.sql, ba-expense-events.sql
--  and ba-store-planning.sql (section 3). Dollars in ba_sales_metrics are unchanged.
--  Apply: node ~/claude-sql/run-sql-ca.mjs "supabase/ba-visit-reports.sql". Safe to re-run.
-- ============================================================================

begin;

-- ── 1. the one list of visits (internal: carries ids, so only the functions below may read it) ──────────────────
create or replace function public.ba_visit_rows(p_from date, p_to date)
returns table(src text, rid uuid, disp uuid, d date, ba_id uuid, who text, kind text)
language sql stable security definer set search_path = public
set enable_nestloop = off   -- the planner cannot size the lists below and picks row-by-row joins, 5 times slower
as $$
with
h as (
  select ba_id, work_date as d, coalesce(amount,0) as amount, alloc, dispensary_ids, dispensary_id, kind
  from hours where work_date between p_from - 7 and p_to and status <> 'rejected'
),
h_split as (
  -- alloc present: weight-split, equal split when all weights are 0 (the app's dispSplit rule)
  select h.ba_id, h.d, h.kind, nullif(a.j->>'d','')::uuid as disp,
         h.amount * case when s.tw > 0 then greatest(coalesce((a.j->>'w')::numeric,0),0) / s.tw else 1.0 / s.n end as amt
  from h
  cross join lateral jsonb_array_elements(h.alloc) a(j)
  cross join lateral (select sum(greatest(coalesce((x->>'w')::numeric,0),0)) as tw, count(*) as n
                      from jsonb_array_elements(h.alloc) x) s
  where jsonb_typeof(h.alloc) = 'array' and jsonb_array_length(h.alloc) > 0
  union all
  select h.ba_id, h.d, h.kind, u.disp, h.amount / cardinality(h.dispensary_ids)
  from h cross join lateral unnest(h.dispensary_ids) u(disp)
  where (h.alloc is null or jsonb_typeof(h.alloc) <> 'array' or jsonb_array_length(h.alloc) = 0)
    and h.dispensary_ids is not null and cardinality(h.dispensary_ids) > 0
  union all
  select h.ba_id, h.d, h.kind, h.dispensary_id, h.amount from h
  where (h.alloc is null or jsonb_typeof(h.alloc) <> 'array' or jsonb_array_length(h.alloc) = 0)
    and (h.dispensary_ids is null or cardinality(h.dispensary_ids) = 0)
),
e0 as (
  select ba_id, expense_date as d, coalesce(amount,0) as amount, alloc, dispensary_ids, dispensary_id
  from expenses where expense_date between p_from and p_to and status <> 'rejected'
    and source is distinct from 'books'   -- books: synced from QuickBooks, never a visit
),
e_split as (
  select e.ba_id, e.d, nullif(a.j->>'d','')::uuid as disp,
         e.amount * case when s.tw > 0 then greatest(coalesce((a.j->>'w')::numeric,0),0) / s.tw else 1.0 / s.n end as amt
  from e0 e
  cross join lateral jsonb_array_elements(e.alloc) a(j)
  cross join lateral (select sum(greatest(coalesce((x->>'w')::numeric,0),0)) as tw, count(*) as n
                      from jsonb_array_elements(e.alloc) x) s
  where jsonb_typeof(e.alloc) = 'array' and jsonb_array_length(e.alloc) > 0
  union all
  select e.ba_id, e.d, u.disp, e.amount / cardinality(e.dispensary_ids)
  from e0 e cross join lateral unnest(e.dispensary_ids) u(disp)
  where (e.alloc is null or jsonb_typeof(e.alloc) <> 'array' or jsonb_array_length(e.alloc) = 0)
    and e.dispensary_ids is not null and cardinality(e.dispensary_ids) > 0
  union all
  select e.ba_id, e.d, e.dispensary_id, e.amount from e0 e
  where (e.alloc is null or jsonb_typeof(e.alloc) <> 'array' or jsonb_array_length(e.alloc) = 0)
    and (e.dispensary_ids is null or cardinality(e.dispensary_ids) = 0)
),
logged as (
  select 'trip'::text as src, ba_id, trip_date as d, dispensary_id as disp, kind
  from trips where trip_date between p_from - 7 and p_to and status <> 'rejected' and dispensary_id is not null
    and (coalesce(amount,0) > 0 or coalesce(miles,0) > 0)
  union all
  select 'hours', ba_id, d, disp, kind from h_split where disp is not null and amt > 0
),
-- the word tests are the slow part of this list (every read of it, by anyone, runs them), so each different picked kind
-- and each different "what they did" is judged once, not once per row
kind_is as materialized (
  select q.kind, q.kind ~* 'store visit|demo|\mpads?\M|educat|\medu\M|training|brand event' as visit
  from (select distinct coalesce(kind,'') as kind from logged) q
),
on_day as (    -- anything of theirs at the store that day, and whether what they picked was a visit
  select l.ba_id, l.disp, l.d, bool_or(k.visit) as visit
  from logged l join kind_is k on k.kind = coalesce(l.kind,'') group by l.ba_id, l.disp, l.d
),
act_is as materialized (
  select q.did, case when q.did ~* 'demo|\mpads?\M' and q.did ~* 'educat|\medu\M|training' then 'Demo / PAD,Education talk'
                     when q.did ~* 'demo|\mpads?\M' then 'Demo / PAD'
                     when q.did ~* 'educat|\medu\M|training' then 'Education talk'
                     else 'Store visit' end as kind
  from (select distinct coalesce(activities,'') as did from ba_activity
        where dispensary_id is not null and visit_date between p_from - 7 and p_to + 7) q
),
rep0 as (
  select a.id, a.source = 'form' as form, a.dispensary_id as disp, a.visit_date as d, n.first,
         case when a.visit_date < current_date - 14 and a.visit_date = (a.submitted_at at time zone
                case when a.state in ('NY','FL') then 'America/New_York' else 'America/Los_Angeles' end)::date
              then 7 else 2 end as back,
         coalesce(a.created_by, em.id, public.schedule_person(a.state, n.first)) as ba_id,
         w.kind
  from ba_activity a
  join act_is w on w.did = coalesce(a.activities,'')
  cross join lateral (select initcap(substring(btrim(coalesce(a.rep_name,'')) from '^[[:alpha:]]+')) as first) n
  left join (select distinct on (lower(email)) lower(email) as email, id from profiles
             where email <> '' order by lower(email), active desc nulls last, created_at) em
         on em.email = lower(btrim(a.rep_email))
  where a.dispensary_id is not null and a.visit_date between p_from - 7 and p_to + 7
),
rep_day as (select distinct ba_id, disp, d from rep0),
earlier as (  -- a form's nearest earlier day of theirs at the store that has no report of its own: a visit, else (a week
              -- back only) any miles or hours, since the kinds were not picked before June
  select r.id, max(o.d) filter (where o.visit) as visit, max(o.d) filter (where r.back = 7) as any_day
  from rep0 r
  join on_day o on o.ba_id = r.ba_id and o.disp = r.disp and o.d between r.d - r.back and r.d - 1
  left join rep_day y on y.ba_id = o.ba_id and y.disp = o.disp and y.d = o.d
  where r.form and y.d is null
  group by r.id
),
rep as (  -- the day of the visit a report describes (see the top of this file)
  select r.id, r.disp, r.ba_id, r.first, r.kind,
         case when o.d is not null then r.d else coalesce(e.visit, e.any_day, r.d) end as d
  from rep0 r
  left join on_day  o on o.ba_id = r.ba_id and o.disp = r.disp and o.d = r.d
  left join earlier e on e.id = r.id
),
task0 as (
  select t.id, t.state, lower(btrim(t.account)) as k, coalesce(t.done_on, t.task_date) as d, t.driver, t.done_by,
         case t.kind when 'pad' then 'Demo / PAD' when 'edu' then 'Education talk' when 'training' then 'Education talk'
                     else 'Store visit' end as kind
  from schedule_tasks t
  where t.deleted_at is null and t.done_at is not null and t.done_how = 'marked'   -- the other marks come from a trip, hours or a report
    and coalesce(t.done_on, t.task_date) between p_from and p_to
    and coalesce(t.kind, case when nullif(btrim(coalesce(t.so_num,'')),'') is null then 'visit' else 'delivery' end)
        in ('visit','pad','edu','training')
),
store_name as (  -- what the Schedule may call a store: its name, else its Pistil name or an alias
  select d.id, d.state, lower(btrim(d.name)) as k, 1 as tier from dispensaries d where coalesce(d.active,true)
  union
  select d.id, d.state, lower(btrim(o.n)), 2
  from dispensaries d cross join lateral unnest(coalesce(d.aliases,'{}') || d.pistil_name) o(n)
  where coalesce(d.active,true) and btrim(coalesce(o.n,'')) <> ''
),
task_store as (  -- one store or none: a name two stores answer to is never guessed
  select id, min(disp::text)::uuid as disp from (
    select t.id, n.id as disp, n.tier, min(n.tier) over (partition by t.id) as best
    from task0 t join store_name n on n.state = t.state and n.k = t.k) m
  where tier = best group by id having count(distinct disp) = 1
),
seen as (select disp, d from on_day where visit union select disp, d from rep_day),
task as (
  select t.id, s.disp, t.d, coalesce(public.schedule_person(t.state, t.driver), t.done_by) as ba_id, t.kind
  from task0 t join task_store s on s.id = t.id
  where not exists (select 1 from seen v where v.disp = s.disp and v.d between t.d - 2 and t.d + 2)
),
x as (
  select l.src, null::uuid as rid, l.disp, l.d, l.ba_id, null::text as first, l.kind from logged l
  union all
  select 'expense', null, e.disp, e.d, e.ba_id, null, null from e_split e where e.disp is not null and e.amt > 0
  union all
  select 'report', r.id, r.disp, r.d, r.ba_id, r.first, r.kind from rep r
  union all
  select 'task', t.id, t.disp, t.d, t.ba_id, null, t.kind from task t
)
select x.src, x.rid, x.disp, x.d, x.ba_id,
       coalesce(nullif(split_part(btrim(p.full_name),' ',1),''), nullif(x.first,''), 'BA'), x.kind
from x left join profiles p on p.id = x.ba_id
where x.d between p_from and p_to
$$;
revoke all on function public.ba_visit_rows(date, date) from public, anon, authenticated;

-- ── 2. sales app: who was at which store on which day, and what they picked ────────────────────────────────────────
-- One row per person, store and day. ba_visit_detail: a day with no picked kind (an expense only) reads 'Store visit'.
-- ba_visit_kinds: same rows, activity NULL there, so the Drop-in count can leave those out. disp_id (new here) is the
-- store itself: a sales key can be shared by several stores, and the app links a store to its account by the store's own
-- names. Newest first, in a fixed order: the API returns at most 1,000 rows at once, so the app reads both in pages.
drop function if exists public.ba_visit_detail(date, date);
drop function if exists public.ba_visit_kinds(date, date);
create function public.ba_visit_kinds(p_from date, p_to date)
returns table(sales_key text, disp_state text, d date, ba text, activity text, disp_id uuid)
language sql stable security definer set search_path = public as $$
select dsp.sales_key, dsp.state, v.d, v.who, nullif(string_agg(distinct nullif(btrim(k.k),''), ' · '), ''), v.disp
from public.ba_visit_rows(p_from, p_to) v
left join lateral string_to_table(coalesce(v.kind,''), ',') k(k) on true
join dispensaries dsp on dsp.id = v.disp
where coalesce(dsp.retail,true) and not coalesce(dsp.private,false) and dsp.name not like '* %'
  and dsp.sales_key is not null
group by dsp.sales_key, dsp.state, v.d, v.disp, v.ba_id, v.who
order by v.d desc, dsp.state, dsp.sales_key, v.disp, v.who, v.ba_id
$$;
grant execute on function public.ba_visit_kinds(date, date) to anon, authenticated;

create function public.ba_visit_detail(p_from date, p_to date)
returns table(sales_key text, disp_state text, d date, ba text, activity text, disp_id uuid)
language sql stable security definer set search_path = public as $$
select k.sales_key, k.disp_state, k.d, k.ba, coalesce(k.activity, 'Store visit'), k.disp_id
from public.ba_visit_kinds(p_from, p_to) k
order by k.d desc, k.disp_state, k.sales_key, k.disp_id, k.ba, k.activity
$$;
grant execute on function public.ba_visit_detail(date, date) to anon, authenticated;

-- What the sales app reads: the ba_visit_kinds rows as one JSON list. One answer, so the API's 1,000-row limit cannot cut
-- it, and one run of the list per look-back: read in pages, 12 months ran it four times, and three pages opened together
-- were enough for the database to turn some reads away (2026-12-30). The two above stay for pages still open on an older
-- version.
create or replace function public.ba_visit_feed(p_from date, p_to date) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(k), '[]'::json) from public.ba_visit_kinds(p_from, p_to) k
$$;
grant execute on function public.ba_visit_feed(date, date) to anon, authenticated;

-- ── 3. sales app: visits and spend per store (the spend is exactly what it was) ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ba_sales_metrics(p_from date, p_to date)
 RETURNS TABLE(disp_id uuid, disp_name text, disp_state text, sales_key text, is_store boolean, visits bigint, labor numeric, mileage numeric, expense numeric, card numeric, total numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
with
h as (  -- labor rows in window
  select ba_id, work_date as d, coalesce(amount,0) as amount, alloc, dispensary_ids, dispensary_id, state
  from hours where work_date between p_from and p_to and status <> 'rejected'
),
h_split as (
  -- alloc present → weight-split (equal split when all weights are 0) — the app's dispSplit rule
  select h.ba_id, h.d, h.state, nullif(a.j->>'d','')::uuid as disp,
         h.amount * case when s.tw > 0 then greatest(coalesce((a.j->>'w')::numeric,0),0) / s.tw
                         else 1.0 / s.n end as amt
  from h
  cross join lateral jsonb_array_elements(h.alloc) a(j)
  cross join lateral (select sum(greatest(coalesce((x->>'w')::numeric,0),0)) as tw, count(*) as n
                      from jsonb_array_elements(h.alloc) x) s
  where jsonb_typeof(h.alloc) = 'array' and jsonb_array_length(h.alloc) > 0
  union all
  -- no alloc → even split across dispensary_ids
  select h.ba_id, h.d, h.state, u.disp, h.amount / cardinality(h.dispensary_ids)
  from h cross join lateral unnest(h.dispensary_ids) u(disp)
  where (h.alloc is null or jsonb_typeof(h.alloc) <> 'array' or jsonb_array_length(h.alloc) = 0)
    and h.dispensary_ids is not null and cardinality(h.dispensary_ids) > 0
  union all
  -- no links → single dispensary_id (usually null ⇒ the unlinked bucket)
  select h.ba_id, h.d, h.state, h.dispensary_id, h.amount
  from h
  where (h.alloc is null or jsonb_typeof(h.alloc) <> 'array' or jsonb_array_length(h.alloc) = 0)
    and (h.dispensary_ids is null or cardinality(h.dispensary_ids) = 0)
),
e0 as (  -- expense rows in window (co = paid by the company: card or company bank)
  select ba_id, expense_date as d, coalesce(amount,0) as amount, alloc, dispensary_ids, dispensary_id, state,
         (payment in ('company','company_bank')) as co
  from expenses where expense_date between p_from and p_to and status <> 'rejected'
),
e_split as (
  select e.ba_id, e.d, e.state, e.co, nullif(a.j->>'d','')::uuid as disp,
         e.amount * case when s.tw > 0 then greatest(coalesce((a.j->>'w')::numeric,0),0) / s.tw
                         else 1.0 / s.n end as amt
  from e0 e
  cross join lateral jsonb_array_elements(e.alloc) a(j)
  cross join lateral (select sum(greatest(coalesce((x->>'w')::numeric,0),0)) as tw, count(*) as n
                      from jsonb_array_elements(e.alloc) x) s
  where jsonb_typeof(e.alloc) = 'array' and jsonb_array_length(e.alloc) > 0
  union all
  select e.ba_id, e.d, e.state, e.co, u.disp, e.amount / cardinality(e.dispensary_ids)
  from e0 e cross join lateral unnest(e.dispensary_ids) u(disp)
  where (e.alloc is null or jsonb_typeof(e.alloc) <> 'array' or jsonb_array_length(e.alloc) = 0)
    and e.dispensary_ids is not null and cardinality(e.dispensary_ids) > 0
  union all
  select e.ba_id, e.d, e.state, e.co, e.dispensary_id, e.amount
  from e0 e
  where (e.alloc is null or jsonb_typeof(e.alloc) <> 'array' or jsonb_array_length(e.alloc) = 0)
    and (e.dispensary_ids is null or cardinality(e.dispensary_ids) = 0)
),
t0 as (  -- mileage: whole trip amount to the trip's store (the app's rule)
  select ba_id, trip_date as d, coalesce(amount,0) as amt, dispensary_id as disp, state, coalesce(miles,0) as miles
  from trips where trip_date between p_from and p_to and status <> 'rejected'
),
money as (  -- bstate only matters for unlinked rows (stores carry their own state)
  select disp, case when disp is null then state end as bstate, 'labor'::text as kind, amt from h_split
  union all
  select disp, case when disp is null then state end, case when co then 'card' else 'exp' end, amt from e_split
  union all
  select disp, case when disp is null then state end, 'mileage', amt from t0
),
sums as (
  select disp, bstate,
         coalesce(sum(amt) filter (where kind = 'labor'),   0) as labor,
         coalesce(sum(amt) filter (where kind = 'mileage'), 0) as mileage,
         coalesce(sum(amt) filter (where kind = 'exp'),     0) as expense,
         coalesce(sum(amt) filter (where kind = 'card'),    0) as card
  from money group by disp, bstate
),
vc as (  -- a visit = one person at one store on one day: a trip, hours, an expense, a post-visit report or a
         -- schedule task marked done (ba_visit_rows, the same list every other visit count reads)
  select disp, count(distinct (coalesce(ba_id::text, who), d)) as v
  from public.ba_visit_rows(p_from, p_to) group by disp
)
-- Private (Home) pins are REDACTED, not dropped: this function is security definer + anon-
-- callable, so a BA's private location name must never leave it — but its dollars still have
-- to reconcile, so the row survives with identity nulled ('(private location)', no id/key).
select case when coalesce(d.private,false) then null else d.id end,
       case when coalesce(d.private,false) then '(private location)'
            else coalesce(d.name, '(unlinked — not tied to a store)') end,
       coalesce(d.state, s.bstate),
       case when coalesce(d.private,false) then null else d.sales_key end,
       (d.id is not null and coalesce(d.retail,true) and not coalesce(d.private,false)
        and d.name not like '* %'),
       coalesce(vc.v, 0),
       round(coalesce(s.labor,0), 2), round(coalesce(s.mileage,0), 2), round(coalesce(s.expense,0), 2), round(coalesce(s.card,0), 2),
       round(coalesce(s.labor,0) + coalesce(s.mileage,0) + coalesce(s.expense,0) + coalesce(s.card,0), 2)
from sums s
full join vc on vc.disp = s.disp          -- a store visited with no cost logged yet still has its visit
left join dispensaries d on d.id = coalesce(s.disp, vc.disp)
where abs(coalesce(s.labor,0)) + abs(coalesce(s.mileage,0)) + abs(coalesce(s.expense,0)) + abs(coalesce(s.card,0)) > 0.005
   or coalesce(vc.v,0) > 0
order by 11 desc
$function$;
grant execute on function public.ba_sales_metrics(date, date) to anon, authenticated;

-- ── 4. BA app, Stores page: last visit, EDU and PAD days per store ──────────────────────────────────────────────────
create or replace function public.store_visit_summary(p_state text, p_since date default null)
returns table(dispensary_id uuid, last_visit date, visits integer, last_edu date, edu integer,
              last_pad date, pad integer, last_by text)
language sql stable security definer set search_path = public as $$
  with b as (
    select (now() at time zone case when p_state in ('NY','FL') then 'America/New_York'
                                    else 'America/Los_Angeles' end)::date as today
  ), j as (
    select v.disp, v.d, lower(coalesce(v.kind,'')) as kind, coalesce(p.full_name, v.who) as by_name
      from b cross join lateral public.ba_visit_rows(coalesce(p_since, current_date - 365), b.today) v
      join public.dispensaries d on d.id = v.disp
      left join public.profiles p on p.id = v.ba_id
     where p_state = any(public.schedule_states()) and d.state = p_state and d.name !~ '^\*\s'
       -- a trip or hours count when a visit was picked (not a delivery, a drive or admin time)
       and coalesce(v.kind,'') ~* 'store visit|demo|\mpads?\M|educat|\medu\M|training|brand event'
  )
  select j.disp, max(j.d), count(distinct j.d)::int,
         max(j.d) filter (where j.kind ~ 'educat|\medu\M|training'),
         (count(distinct j.d) filter (where j.kind ~ 'educat|\medu\M|training'))::int,
         max(j.d) filter (where j.kind ~ '\mpads?\M|demo'),
         (count(distinct j.d) filter (where j.kind ~ '\mpads?\M|demo'))::int,
         (array_agg(j.by_name order by j.d desc) filter (where j.by_name is not null))[1]
    from j group by j.disp;
$$;
revoke all on function public.store_visit_summary(text, date) from public, anon;
grant execute on function public.store_visit_summary(text, date) to authenticated;

-- ── 5. BA app, a store's profile: the visits behind those counts, newest first ─────────────────────────────────────
-- One row per person per day: what they did, the ids of their post-visit reports (the page reads the reports themselves
-- under ba_activity's own access rules) and what they wrote on the trip or hours, only for those who may read that
-- BA's trips and hours (the BA, and the managers who see that BA: trips_select, hours_select).
drop function if exists public.store_visits(uuid, date);
create function public.store_visits(p_store uuid, p_since date default null)
returns table(d date, who text, kinds text, reports uuid[], logged boolean, note text)
language sql stable security definer set search_path = public as $$
  with s as (
    select id, state, (now() at time zone case when state in ('NY','FL') then 'America/New_York'
                                               else 'America/Los_Angeles' end)::date as today
      from public.dispensaries where id = p_store and state = any(public.schedule_states())
  ), v as (
    select r.*, coalesce(p.full_name, r.who) as by_name
      from s cross join lateral public.ba_visit_rows(coalesce(p_since, current_date - 365), s.today) r
      left join public.profiles p on p.id = r.ba_id
     where r.disp = s.id
       and coalesce(r.kind,'') ~* 'store visit|demo|\mpads?\M|educat|\medu\M|training|brand event'
  ), g as (
    select v.d, v.ba_id, v.by_name, string_agg(distinct nullif(btrim(k.k),''), ' · ') as kinds,
           coalesce(array_agg(distinct v.rid) filter (where v.src = 'report'), '{}') as reports,
           bool_or(v.src in ('trip','hours')) as logged
      from v left join lateral regexp_split_to_table(v.kind, ',') k(k) on true
     group by v.d, v.ba_id, v.by_name
  )
  select g.d, g.by_name, g.kinds, g.reports, g.logged,
         case when g.ba_id = auth.uid() or public.admin_sees_ba(g.ba_id) then (
           select string_agg(distinct n.note, ' · ') from (
             select nullif(btrim(t.note),'') as note from public.trips t
              where t.ba_id = g.ba_id and t.dispensary_id = p_store and t.trip_date = g.d and t.status <> 'rejected'
             union all
             select nullif(btrim(h.note),'') from public.hours h
              where h.ba_id = g.ba_id and h.work_date = g.d and h.status <> 'rejected'
                and (h.dispensary_id = p_store or p_store = any(h.dispensary_ids))) n) end
    from g order by g.d desc, g.by_name;
$$;
revoke all on function public.store_visits(uuid, date) from public, anon;
grant execute on function public.store_visits(uuid, date) to authenticated;

commit;
notify pgrst, 'reload schema';
