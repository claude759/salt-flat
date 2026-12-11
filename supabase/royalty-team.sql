-- The royalty board on the sales app's All page (Gianni, 2026-12-11: "Can we also merge this royalty tracker in here,
-- maybe as a subpage?"). The All page's Royalties subpage reads the board with the viewer's own Google sign-in instead
-- of a #key= link: royalty_read_team() answers only a Wizard Trees Google session (public.ts_google_email(),
-- supabase/ts-app-signin.sql) whose email royalty_team names, at that row's scope, with the same slice royalty_read
-- gives that scope ('admin' = the whole snapshot, 'all' = the team board without the intercompany detail, the config
-- and the realm id). royalty.html and its key links (partners, the producer, the team links) are unchanged.
-- royalty_team holds email addresses, so its rows are added from Gianni's Mac (~/claude-sql/pending), never in this
-- repo. RLS on with no policies, like royalty_snapshot: only the functions below read it.
-- Applied from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs supabase/royalty-team.sql. Safe to run again.

create table if not exists public.royalty_team (
  email text primary key check (email = lower(email)),
  scope text not null check (scope in ('all', 'admin')),
  added_at timestamptz not null default now()
);
alter table public.royalty_team enable row level security;   -- RLS on, NO policies
revoke all on table public.royalty_team from anon, authenticated;

-- The caller's scope, or null: their verified Google email looked up in royalty_team. Internal only.
create or replace function public.royalty_team_scope()
returns text language sql security definer set search_path = public stable as $$
  select t.scope from public.royalty_team t where t.email = public.ts_google_email()
$$;
revoke all on function public.royalty_team_scope() from public, anon, authenticated;

create or replace function public.royalty_read_team()
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare s text; snap public.royalty_snapshot%rowtype;
begin
  s := public.royalty_team_scope();
  if s is null then raise exception 'not allowed'; end if;
  select * into snap from public.royalty_snapshot where id = 'main';
  if s = 'admin' then
    return jsonb_build_object('ok', true, 'scope', s, 'rev', snap.rev, 'generated_at', snap.generated_at,
                              'data', snap.data, 'config', snap.config);
  end if;
  return jsonb_build_object('ok', true, 'scope', s, 'rev', snap.rev, 'generated_at', snap.generated_at,
    'data', jsonb_set(jsonb_set(snap.data - 'config', '{team}', coalesce(snap.data->'team', '{}'::jsonb) - 'intercompany'),
                      '{meta}', coalesce(snap.data->'meta', '{}'::jsonb) - 'realm_id'),
    'config', '{}'::jsonb);
end $$;
revoke all on function public.royalty_read_team() from public, anon;
grant execute on function public.royalty_read_team() to authenticated;

-- Cheap freshness probe for the open subpage (rev + generated_at, a few bytes): the ~150 KB snapshot is read again
-- only when rev moved. Same rule as royalty_read_team.
create or replace function public.royalty_rev_team()
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare s text; r bigint; g timestamptz;
begin
  s := public.royalty_team_scope();
  if s is null then raise exception 'not allowed'; end if;
  select rev, generated_at into r, g from public.royalty_snapshot where id = 'main';
  return jsonb_build_object('ok', true, 'scope', s, 'rev', r, 'generated_at', g);
end $$;
revoke all on function public.royalty_rev_team() from public, anon;
grant execute on function public.royalty_rev_team() to authenticated;

-- Post-apply checks: royalty_team rowsecurity = true with 0 policies; anon rpc/royalty_read_team -> 401/permission
-- denied; a signed-in Wizard Trees account not in royalty_team -> 400 'not allowed'.
