-- crew-view-auto.sql: the crew who go on Gusto join the Timesheet app's crew views by themselves (Gianni 2026-12-01:
-- "these people should automatically be added to this view when they are added to gusto").
--
-- A view listed in crew_board_views (the saved views that show the crew lines, supabase/crew-hours-board.sql) gets, as a
-- person member {company, employee_uuid}, every active Gusto person (ts_people) whose name is the name of an active crew
-- roster person (distro_roster, the crew team, as crew_row_is_crew reads it):
--   - their first and last name, or an alias: an alias of more than one word is a whole name, an alias of one word stands
--     for the first name with the roster's last name;
--   - in any case and with Spanish accents ignored, and with more words after it (a second last name in Gusto);
--   - unless the view already holds that person or their whole department at that company.
-- Add-only: nobody is ever taken out of a view here. An admin removes a person on the Timesheet app's view editor.
-- A view is a filter that also scopes what its granted managers may see and change (ts_view_grants), so a person added
-- here can have their Gusto time checked and fixed by the view's managers.
--
-- Runs after every change to ts_people names or active flags (the hourly Gusto copy), after every change to the roster's
-- names, aliases, teams or active flags, and once now. A failure is a warning and never stops the write that set it off.
--
-- No names, emails or ids in this file: the repo is public.
-- Not a pipeline_* file: apply from Gianni's Mac with node ~/claude-sql/run-sql-ca.mjs supabase/crew-view-auto.sql
-- Safe to run again.

do $$ begin
  if to_regclass('public.crew_board_views') is null or to_regclass('public.ts_views') is null
     or to_regclass('public.ts_people') is null or to_regclass('public.distro_roster') is null then
    raise exception 'Apply supabase/ts-views.sql and supabase/crew-hours-board.sql first';
  end if;
end $$;

-- a name for matching: lowercase, Spanish accents off, single spaces
create or replace function public.crew_name_key(p text)
returns text language sql immutable set search_path = public as $$
  select nullif(regexp_replace(btrim(translate(lower(coalesce(p, '')), 'áéíóúüñàèìòù', 'aeiouunaeiou')), '\s+', ' ', 'g'), '');
$$;
revoke all on function public.crew_name_key(text) from public, anon, authenticated;

-- the Gusto people the crew views are missing; returns how many members it added
create or replace function public.crew_view_autofill()
returns int language plpgsql security definer set search_path = public as $$
declare
  v_add int := 0;
  v     record;
begin
  for v in
    with keys as (
      select distinct k.key
        from distro_roster r
        cross join lateral (
          select public.crew_name_key(r.first || ' ' || r.last) as key
           where public.crew_name_key(r.first) is not null and public.crew_name_key(r.last) is not null
          union
          select public.crew_name_key(case when public.crew_name_key(a) like '% %' then a else a || ' ' || coalesce(r.last, '') end)
            from unnest(coalesce(r.aliases, '{}'::text[])) a
           where public.crew_name_key(a) is not null
             and (public.crew_name_key(a) like '% %' or public.crew_name_key(r.last) is not null)
        ) k
       where coalesce(r.active, true)
         and coalesce(r.team, '') ilike 'norma%'
         and coalesce(r.team, '') !~* 'gusto'
         and k.key is not null
    ), hits as (
      select distinct p.company, p.employee_uuid, p.department
        from ts_people p
        join keys k on public.crew_name_key(p.name) = k.key
                    or left(public.crew_name_key(p.name), length(k.key) + 1) = k.key || ' '
       where coalesce(p.active, true)
         and coalesce(btrim(p.employee_uuid), '') <> ''
         and exists (select 1 from ts_companies c where c.key = p.company)
    )
    select w.id,
           jsonb_agg(jsonb_build_object('company', h.company, 'employee_uuid', h.employee_uuid)
                     order by h.company, h.employee_uuid) as more
      from ts_views w
      join crew_board_views b on b.view_id = w.id
      cross join hits h
     where not exists (select 1 from jsonb_array_elements(w.members) m
                        where m->>'company' = h.company
                          and (m->>'employee_uuid' = h.employee_uuid or m->>'department' = h.department))
     group by w.id
  loop
    update ts_views
       set members = members || v.more, updated_by = 'auto: crew on Gusto'
     where id = v.id;
    v_add := v_add + jsonb_array_length(v.more);
  end loop;
  return v_add;
end $$;
revoke all on function public.crew_view_autofill() from public, anon, authenticated;

create or replace function public.crew_view_autofill_trg()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform public.crew_view_autofill();
  exception when others then
    raise warning 'crew_view_autofill: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function public.crew_view_autofill_trg() from public, anon, authenticated;

drop trigger if exists crew_view_autofill on public.ts_people;
create trigger crew_view_autofill after insert or update of name, active on public.ts_people
  for each statement execute function public.crew_view_autofill_trg();

drop trigger if exists crew_view_autofill on public.distro_roster;
create trigger crew_view_autofill after insert or update of first, last, aliases, team, active on public.distro_roster
  for each statement execute function public.crew_view_autofill_trg();

select public.crew_view_autofill() as added_now;
