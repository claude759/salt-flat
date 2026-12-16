-- Cultivation app: photos of the rooms, plants, zones and trim (Victoria, 2026-12-04: "Can we add photo upload somewhere so the
-- techs can upload pics of the rooms or plants, nugs during trim, etc"; Gianni: "they should be able to tag the photo with the room
-- number, grow run, what the pic is [trimmed nugs, plants(with name), whole rooms, room zone, ect]").
-- Applied from Gianni's Mac (node ~/claude-sql/run-sql-ca.mjs supabase/cult-photos.sql), never by the Pipeline deploy. Safe to
-- run again.
--
-- The files: a private bucket, cult-photos, one JPEG (shrunk on the phone to 2048 px) and its thumbnail (_t, 480 px) per photo, at
-- <facility>/<room id, or veg or dry>/<uuid>.jpg. Who sees them is the facility folder: anyone who may open the app and has that
-- facility reads them (signed links) and uploads them (Gianni, 2026-12-05: "Any user should be able to upload photos, but should
-- only be able to see photos for their facility"; never in Grower view or for evaluation viewers). Nothing overwrites or deletes a file.
-- Urgent (Gianni, same day: "tag the photo as urgent ... so when it's uploaded all admins get an email notification"): photos
-- marked urgent, once uploaded, are one cult_photo_alerts row, and cult-notify's 'photos' job emails them, attached, to the
-- admins (cult_photo_alert_to(): this app's admins, and the BA app's admins of every region who have opened this app).
-- The tags: cult_photos, a row per photo, read like the app's other tables (the person's facilities, not removed), written only
-- through cult_photo_add, cult_photo_set and cult_photo_delete (a removed photo is hidden, its file kept, and can be put back).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cult-photos', 'cult-photos', false, 6291456, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists cult_photos_read on storage.objects;
create policy cult_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'cult-photos' and public.cult_can_view() and (storage.foldername(name))[1] = any((select public.cult_my_sites())::text[]));
drop policy if exists cult_photos_upload on storage.objects;
create policy cult_photos_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'cult-photos' and public.cult_can_view() and public.cult_preview_site() is null and not public.cult_eval_viewer()
    and (storage.foldername(name))[1] = any((select public.cult_my_sites())::text[]));

create table if not exists public.cult_photos (
  id bigint generated always as identity primary key,
  site text not null,
  room_id text references public.cult_rooms(id),   -- a flower room, or none for the facility's veg or dry room (place)
  place text check (place in ('veg', 'dry')),
  run_no int check (run_no between 1 and 999),     -- the grow run as the room page numbers it (Run 8)
  run_flip date,                                   -- and its flip day, which keeps it if the numbers ever shift
  kind text not null check (kind in ('room', 'zone', 'plant', 'nugs', 'dry', 'pest', 'other')),
  zone int check (zone between 1 and 20),
  strain text check (length(strain) <= 80),
  note text check (length(note) <= 500),
  taken_on date not null,
  path text not null unique,
  thumb text not null unique,
  width int, height int, bytes int,
  uploaded_by text not null,
  uploaded_at timestamptz not null default now(),
  updated_by text, updated_at timestamptz,
  deleted_at timestamptz, deleted_by text,
  check ((room_id is null) <> (place is null))
);
alter table public.cult_photos add column if not exists urgent boolean not null default false;
alter table public.cult_photos add column if not exists batch uuid;   -- the photos uploaded together
create index if not exists cult_photos_room on public.cult_photos (room_id, taken_on desc) where deleted_at is null;
create index if not exists cult_photos_site on public.cult_photos (site, taken_on desc) where deleted_at is null;

alter table public.cult_photos enable row level security;
revoke all on table public.cult_photos from anon, authenticated;
grant select on table public.cult_photos to authenticated;
drop policy if exists cult_photos_select on public.cult_photos;
create policy cult_photos_select on public.cult_photos for select to authenticated
  using (public.cult_can_view() and deleted_at is null and site = any((select public.cult_my_sites())::text[]));
create or replace trigger cult_scope_guard before insert or update or delete on public.cult_photos
  for each row execute function public.cult_scope_guard();

-- the tags a photo may carry, checked the same way when it is added and when they are changed; returns them cleaned
create or replace function public.cult_photo_tags(p_site text, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  la date := (now() at time zone 'America/Los_Angeles')::date;
  r text := nullif(btrim(coalesce(p->>'room_id', '')), ''); pl text := nullif(btrim(coalesce(p->>'place', '')), '');
  k text := coalesce(p->>'kind', ''); z int; st text; nt text; d date; rn int; rf date;
begin
  if r is not null then
    if not exists (select 1 from public.cult_rooms x where x.id = r and x.site = p_site) then raise exception 'That room isn''t at this facility'; end if;
    pl := null;
  elsif coalesce(pl, '') not in ('veg', 'dry') then raise exception 'A photo is of a room, the veg or the dry room';
  end if;
  if k not in ('room', 'zone', 'plant', 'nugs', 'dry', 'pest', 'other') then raise exception 'Say what the photo is of'; end if;
  if p ? 'zone' and jsonb_typeof(p->'zone') not in ('number', 'null') then raise exception 'A zone is a number'; end if;
  z := (p->>'zone')::int;
  if z is not null and (z < 1 or z > 20 or r is null) then raise exception 'A zone is 1 to 20, in a room'; end if;
  if k = 'zone' and z is null then raise exception 'Pick the zone'; end if;
  st := nullif(btrim(coalesce(p->>'strain', '')), '');
  if length(st) > 80 then raise exception 'A strain name is up to 80 characters'; end if;
  if k = 'plant' and st is null then raise exception 'Pick the plant''s strain'; end if;
  nt := nullif(btrim(coalesce(p->>'note', '')), '');
  if length(nt) > 500 then raise exception 'A note is up to 500 characters'; end if;
  if coalesce(p->>'taken_on', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Pick the day it was taken'; end if;
  d := (p->>'taken_on')::date;
  if d > la + 1 or d < la - 400 then raise exception 'The day it was taken is in the last year'; end if;
  if p ? 'run_no' and jsonb_typeof(p->'run_no') not in ('number', 'null') then raise exception 'A run is a number'; end if;
  rn := (p->>'run_no')::int;
  if rn is not null and (rn < 1 or rn > 999 or r is null) then raise exception 'A run is a room''s'; end if;
  if coalesce(p->>'run_flip', '') <> '' and p->>'run_flip' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Not a flip day'; end if;
  rf := case when r is not null then nullif(p->>'run_flip', '')::date end;
  return jsonb_build_object('room_id', r, 'place', pl, 'kind', k, 'zone', z, 'strain', st, 'note', nt, 'taken_on', d, 'run_no', rn, 'run_flip', rf);
end $$;
revoke all on function public.cult_photo_tags(text, jsonb) from public, anon, authenticated;

-- a photo the caller just uploaded (both files, theirs), with its tags
create or replace function public.cult_photo_add(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  who text := public.cult_jwt_email(); s text := coalesce(p->>'site', ''); t jsonb; pa text := coalesce(p->>'path', ''); th text;
  saved public.cult_photos;
begin
  if not public.cult_can_view() or public.cult_preview_site() is not null or public.cult_eval_viewer() then raise exception 'not allowed'; end if;
  if not (s = any(public.cult_my_sites())) then raise exception 'That facility isn''t one of yours'; end if;
  if p ? 'urgent' and jsonb_typeof(p->'urgent') <> 'boolean' then raise exception 'Urgent is yes or no'; end if;
  if coalesce(p->>'batch', '') !~ '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$' then raise exception 'Not a batch'; end if;
  t := public.cult_photo_tags(s, p);
  th := regexp_replace(pa, '\.jpg$', '_t.jpg');
  if pa !~ ('^' || s || '/' || coalesce(t->>'room_id', t->>'place') || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$')
     or coalesce(p->>'thumb', '') <> th then raise exception 'Not a photo of this room'; end if;
  if (select count(*) from storage.objects o where o.bucket_id = 'cult-photos' and o.name in (pa, th)
        and (o.owner = auth.uid() or o.owner_id = auth.uid()::text)) <> 2 then raise exception 'The photo isn''t uploaded yet'; end if;
  insert into public.cult_photos (site, room_id, place, run_no, run_flip, kind, zone, strain, note, taken_on, path, thumb, width, height, bytes, uploaded_by, urgent, batch)
  values (s, t->>'room_id', t->>'place', (t->>'run_no')::int, (t->>'run_flip')::date, t->>'kind', (t->>'zone')::int, t->>'strain', t->>'note',
    (t->>'taken_on')::date, pa, th,
    case when jsonb_typeof(p->'width') = 'number' then least(greatest((p->>'width')::int, 1), 20000) end,
    case when jsonb_typeof(p->'height') = 'number' then least(greatest((p->>'height')::int, 1), 20000) end,
    case when jsonb_typeof(p->'bytes') = 'number' then least(greatest((p->>'bytes')::int, 0), 100000000) end, who,
    coalesce((p->>'urgent')::boolean, false), nullif(p->>'batch', '')::uuid)
  returning * into saved;
  return to_jsonb(saved);
end $$;
revoke all on function public.cult_photo_add(jsonb) from public, anon;
grant execute on function public.cult_photo_add(jsonb) to authenticated;

-- every change to a photo (its tags, Urgent, removed or put back) keeps it as it was before and after (Gianni, 2026-12-09, of
-- checklists: "we should keep a history of changes so we can always restore to a previous point"); read from Gianni's Mac
create table if not exists public.cult_photo_edits (
  id        bigint generated always as identity primary key,
  photo_id  bigint not null references public.cult_photos(id) on delete cascade,
  before    jsonb not null,
  after     jsonb not null,
  edited_by text,
  edited_at timestamptz not null default now()
);
create index if not exists cult_photo_edits_photo on public.cult_photo_edits (photo_id);
alter table public.cult_photo_edits enable row level security;
revoke all on table public.cult_photo_edits from anon, authenticated;
create or replace function public.cult_photo_tagset(x public.cult_photos) returns jsonb language sql immutable as $$
  select jsonb_build_object('room_id', x.room_id, 'place', x.place, 'run_no', x.run_no, 'run_flip', x.run_flip, 'kind', x.kind, 'zone', x.zone,
    'strain', x.strain, 'note', x.note, 'taken_on', x.taken_on, 'urgent', x.urgent, 'removed', x.deleted_at is not null);
$$;
revoke all on function public.cult_photo_tagset(public.cult_photos) from public, anon, authenticated;

-- a photo's tags changed: by whoever uploaded it, or someone who may set up rooms (the facility stays: its files sit under it).
-- Urgent too (Gianni, 2026-12-09: "make sure other stuff that is input manually by the employees can also be edited"): marked
-- urgent after it was added, the admins are emailed it then, once (never twice for a photo); unmarked, only its tag goes
create or replace function public.cult_photo_set(p_id bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text := public.cult_jwt_email(); x public.cult_photos; t jsonb; saved public.cult_photos; aid bigint;
begin
  if not public.cult_can_view() or public.cult_preview_site() is not null or public.cult_eval_viewer() then raise exception 'not allowed'; end if;
  if p ? 'urgent' and jsonb_typeof(p->'urgent') <> 'boolean' then raise exception 'Urgent is yes or no'; end if;
  select * into x from public.cult_photos where id = p_id and deleted_at is null for update;
  if x.id is null or not (x.site = any(public.cult_my_sites())) then raise exception 'No such photo'; end if;
  if lower(x.uploaded_by) <> lower(coalesce(who, '')) and not public.cult_can_edit() then raise exception 'Only who added a photo, or someone who sets up rooms, changes it'; end if;
  t := public.cult_photo_tags(x.site, p);   -- another room, the veg or the dry room of the same facility
  update public.cult_photos set room_id = t->>'room_id', place = t->>'place', run_no = (t->>'run_no')::int, run_flip = (t->>'run_flip')::date,
    kind = t->>'kind', zone = (t->>'zone')::int, strain = t->>'strain', note = t->>'note', taken_on = (t->>'taken_on')::date,
    urgent = coalesce((p->>'urgent')::boolean, x.urgent),
    updated_by = who, updated_at = now()
   where id = p_id returning * into saved;
  if public.cult_photo_tagset(saved) <> public.cult_photo_tagset(x) then
    insert into public.cult_photo_edits (photo_id, before, after, edited_by) values (p_id, public.cult_photo_tagset(x), public.cult_photo_tagset(saved), who);
  end if;
  if saved.urgent and not x.urgent and not exists (select 1 from public.cult_photo_alerts a where a.photo_ids && array[p_id]) then
    insert into public.cult_photo_alerts (site, photo_ids, sent_by) values (x.site, array[p_id], who) returning id into aid;
    perform public.cult_notify('photos', aid);
  end if;
  return to_jsonb(saved);
end $$;
revoke all on function public.cult_photo_set(bigint, jsonb) from public, anon;
grant execute on function public.cult_photo_set(bigint, jsonb) to authenticated;

-- removed (hidden; its file kept) or put back, by the same people
create or replace function public.cult_photo_delete(p_id bigint, p_restore boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text := public.cult_jwt_email(); x public.cult_photos;
begin
  if not public.cult_can_view() or public.cult_preview_site() is not null or public.cult_eval_viewer() then raise exception 'not allowed'; end if;
  select * into x from public.cult_photos where id = p_id for update;
  if x.id is null or not (x.site = any(public.cult_my_sites())) then raise exception 'No such photo'; end if;
  if lower(x.uploaded_by) <> lower(coalesce(who, '')) and not public.cult_can_edit() then raise exception 'Only who added a photo, or someone who sets up rooms, removes it'; end if;
  if p_restore then
    update public.cult_photos set deleted_at = null, deleted_by = null, updated_by = who, updated_at = now() where id = p_id;
  else
    update public.cult_photos set deleted_at = now(), deleted_by = who where id = p_id and deleted_at is null;
  end if;
  insert into public.cult_photo_edits (photo_id, before, after, edited_by)
    select p_id, public.cult_photo_tagset(x), public.cult_photo_tagset(y), who from public.cult_photos y
     where y.id = p_id and public.cult_photo_tagset(y) <> public.cult_photo_tagset(x);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.cult_photo_delete(bigint, boolean) from public, anon;
grant execute on function public.cult_photo_delete(bigint, boolean) to authenticated;

-- the urgent email: who gets it (this app's admins, and the BA app's admins of every region who have opened this app; never a
-- login removed or deleted here), read only by the email function
create or replace function public.cult_photo_alert_to() returns table (email text)
language sql stable security definer set search_path = public, auth as $$
  select distinct lower(u.email) from auth.users u
   where public.cult_admin_of(u.id)
     and (exists (select 1 from public.cult_admins a where a.email = lower(u.email)) or exists (select 1 from public.cult_seen s where s.user_id = u.id))
     and not exists (select 1 from public.cult_removed r where lower(r.email) = lower(u.email))
     and not exists (select 1 from public.cult_deleted d where lower(d.email) = lower(u.email))
   order by 1;
$$;
revoke all on function public.cult_photo_alert_to() from public, anon, authenticated;

create table if not exists public.cult_photo_alerts (
  id bigint generated always as identity primary key,
  site text not null,
  photo_ids bigint[] not null,
  sent_by text not null,
  created_at timestamptz not null default now(),
  emailed_at timestamptz,
  sent_to text[],
  tries int not null default 0,
  error text
);
alter table public.cult_photo_alerts add column if not exists tried_at timestamptz;   -- the email function's last try
alter table public.cult_photo_alerts enable row level security;   -- the email function's own (service role); no rules
revoke all on table public.cult_photo_alerts from anon, authenticated;

-- the caller's photos just uploaded and marked urgent: one email to the admins, with the photos attached
create or replace function public.cult_photo_alert(p_ids bigint[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text := public.cult_jwt_email(); s text; n int; aid bigint;
begin
  if not public.cult_can_view() or public.cult_preview_site() is not null or public.cult_eval_viewer() then raise exception 'not allowed'; end if;
  if p_ids is null or cardinality(p_ids) not between 1 and 20 then raise exception '1 to 20 photos'; end if;
  select min(site), count(distinct site), count(*) into s, n, aid from public.cult_photos
   where id = any(p_ids) and deleted_at is null and urgent and lower(uploaded_by) = lower(coalesce(who, '')) and uploaded_at > now() - interval '1 hour';
  if aid <> cardinality(p_ids) or n <> 1 then raise exception 'Only urgent photos you just added'; end if;
  if not (s = any(public.cult_my_sites())) then raise exception 'That facility isn''t one of yours'; end if;
  if exists (select 1 from public.cult_photo_alerts a where a.photo_ids && p_ids) then raise exception 'These were already sent'; end if;
  insert into public.cult_photo_alerts (site, photo_ids, sent_by) values (s, p_ids, who) returning id into aid;
  perform public.cult_notify('photos', aid);
  return jsonb_build_object('ok', true, 'id', aid);
end $$;
revoke all on function public.cult_photo_alert(bigint[]) from public, anon;
grant execute on function public.cult_photo_alert(bigint[]) to authenticated;

-- an urgent email that didn't go is tried again every 5 minutes, 4 tries in all, for 6 hours (never while a try may still be
-- running: 4 minutes after the last)
create or replace function public.cult_photo_alert_check() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select a.id from public.cult_photo_alerts a
            where a.emailed_at is null and a.tries < 4 and a.created_at > now() - interval '6 hours'
              and coalesce(a.tried_at, a.created_at) < now() - interval '4 minutes' loop
    perform public.cult_notify('photos', r.id); n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.cult_photo_alert_check() from public, anon, authenticated;
select cron.schedule('cult-photo-alerts', '*/5 * * * *', $cron$select public.cult_photo_alert_check()$cron$);
