-- Apply after crew-hours.sql and crew-view-auto.sql. No scan or rewrite of past pay.
-- A new crew line must not repeat the same person's exact work interval, even
-- with a different site, lunch, upload, or assigned pay period. Review less
-- certain overlaps in the app. Never infer identity from a display label.
create or replace function public.crew_duplicate_guard()
returns trigger language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $$
declare
  given_key text;
  family_key text;
  crew boolean;
  photo boolean;
begin
  if new.company is null or new.company = 'WTNY' or new.people <> 1
     or new.clock_in is null or new.clock_out is null or new.clock_in = new.clock_out then
    return new;
  end if;
  crew := public.crew_row_is_crew(new);
  -- The same paper can be photographed again after a roster change. Check
  -- photo against photo even if the new copy now carries a Gusto team label.
  photo := new.source='ocr' and nullif(btrim(new.photo_path),'') is not null and coalesce(new.source_id,'') !~* '^gusto-';
  if not (crew or photo) then return new; end if;

  -- Editing a note, rate, pay period or lunch on an existing line does
  -- not create another shift. Still check any change into crew pay.
  if tg_op = 'UPDATE' and old.company <> 'WTNY' and old.people = 1
     and (old.work_date, old.clock_in, old.clock_out, old.roster_id, old.first, old.last)
       is not distinct from (new.work_date, new.clock_in, new.clock_out, new.roster_id, new.first, new.last)
     and crew = public.crew_row_is_crew(old)
     and photo = (old.source='ocr' and nullif(btrim(old.photo_path),'') is not null and coalesce(old.source_id,'') !~* '^gusto-') then
    return new;
  end if;

  given_key := public.crew_name_key(new.first);
  family_key := public.crew_name_key(new.last);
  if new.roster_id is null and (given_key is null or family_key is null) then return new; end if;

  -- Serialize writers by work date, including linked vs unlinked copies.
  -- Under the app's READ COMMITTED isolation the following separate query
  -- gets a fresh snapshot after waiting. AFTER also sees a whole batch and
  -- preserves the normal primary-key conflict for a retry of the same ID.
  perform pg_advisory_xact_lock(hashtext('crew_duplicate_guard'), new.work_date - date '2000-01-01');
  if exists (
    select 1 from public.distro_shifts s
     where s.work_date = new.work_date and s.id <> new.id
       and s.clock_in = new.clock_in and s.clock_out = new.clock_out
       and s.people = 1 and s.company <> 'WTNY'
       and ((crew and public.crew_row_is_crew(s)) or (photo and s.source='ocr'
            and (crew or public.crew_row_is_crew(s))
            and nullif(btrim(s.photo_path),'') is not null and coalesce(s.source_id,'') !~* '^gusto-'))
       and (s.roster_id = new.roster_id or (
          (s.roster_id is null or new.roster_id is null)
          and public.crew_name_key(s.first) = given_key
          and public.crew_name_key(s.last) = family_key))
  ) then
    raise exception 'crew_duplicate_shift: A shift for % already exists on % from % to %. Refresh and check the existing line.',
      coalesce(nullif(btrim(concat_ws(' ', new.first, new.last)), ''), 'this person'),
      to_char(new.work_date, 'Mon FMDD, YYYY'), to_char(new.clock_in, 'FMHH12:MI AM'), to_char(new.clock_out, 'FMHH12:MI AM')
      using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.crew_duplicate_guard() from public, anon, authenticated;

create or replace trigger crew_duplicate_guard
  after insert or update on public.distro_shifts
  for each row execute function public.crew_duplicate_guard();

-- Two managers may see the same duplicate. Lock the rows they saw in a
-- consistent order and refuse the second removal if either one has changed.
-- The caller's normal row policies and the existing period lock still apply.
create or replace function public.crew_remove_checked(p_id uuid, p_seen jsonb)
returns void language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare
  me jsonb := public.crew_me();
  matched integer;
begin
  if not (coalesce((me->>'can_enter')::boolean,false) or coalesce((me->>'can_approve')::boolean,false))
    then raise exception 'not_allowed'; end if;
  if p_id is null or jsonb_typeof(p_seen) is distinct from 'array'
     or not exists (select 1 from jsonb_array_elements(p_seen) x where x->>'id'=p_id::text)
    then raise exception 'Reload the shift list before removing a line.'; end if;
  select count(*) into matched from (
    select s.id from public.distro_shifts s
      join jsonb_to_recordset(p_seen) as v(id uuid,updated_at timestamptz)
        on s.id=v.id and s.updated_at=v.updated_at
     where s.company<>'WTNY' and public.crew_row_is_crew(s)
     order by s.id for update of s
  ) locked;
  if matched<>jsonb_array_length(p_seen) then
    raise exception 'The lines changed. Nothing was removed. Check the refreshed list.';
  end if;
  delete from public.distro_shifts where id=p_id;
  if not found then raise exception 'The line is no longer available.'; end if;
end $$;
revoke all on function public.crew_remove_checked(uuid,jsonb) from public,anon;
grant execute on function public.crew_remove_checked(uuid,jsonb) to authenticated;
