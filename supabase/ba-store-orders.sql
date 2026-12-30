-- ============================================================================
--  BA app: the orders behind a store's 6-month sales                          2026-12-30
-- ----------------------------------------------------------------------------
--  Amanda (12/29): "can we make the activity shown on each account's profile clickable so we can open the details and
--  quickly see what's been done and what's been ordered recently?" The profile's sales line opens these.
--  store_orders   one row per order of the last 6 months, with its products. Written by the same feed as store_sales
--                 (~/ar-automation/lib/store-sales-feed.mjs), from the same orders the sales app counts, so a store's
--                 orders add up to its 6-month sales; is_open marks an order not delivered yet, which that figure
--                 leaves out. Managers only, by the same rule as store_sales.
--  Needs supabase/ba-store-planning.sql (store_sales_secret holds the feed's token hash).
--  Apply: node ~/claude-sql/run-sql-ca.mjs "supabase/ba-store-orders.sql". Safe to re-run.
-- ============================================================================
begin;

create table if not exists public.store_orders (
  state      text not null,
  okey       text not null,           -- the sales app's own key for the order (source and number)
  sales_key  text not null,           -- store_sales.sales_key of the account it is billed to
  ref        text,                    -- order or invoice number
  source     text,                    -- Distru, Nabis or LeafLink
  order_date date,                    -- the day the sales app counts it on; for an open order, its delivery day once set
  placed_on  date,                    -- the day it was ordered, where the source says
  net        numeric,                 -- after discounts and credits
  is_open    boolean not null default false,
  lines      jsonb not null default '[]',   -- [{p: product, u: units, s: true for samples}]
  updated_at timestamptz not null default now(),
  primary key (state, okey)
);
create index if not exists store_orders_account on public.store_orders (state, sales_key, order_date desc);
alter table public.store_orders enable row level security;
drop policy if exists store_orders_select on public.store_orders;
create policy store_orders_select on public.store_orders for select to authenticated
  using (public.is_universal_admin() or (public.is_admin() and state = public.admin_region()));
revoke all on public.store_orders from anon;
revoke insert, update, delete, truncate on public.store_orders from authenticated;

-- The feed sends one state's orders whole: changed ones are written, ones no longer sent are taken out. An empty list
-- is refused (a read problem, not "no orders").
create or replace function public.store_orders_save(p_token text, p_state text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_w int; v_d int; v_n int;
begin
  if not exists (select 1 from public.store_sales_secret
                 where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'utf8')), 'hex')) then
    raise exception 'bad token';
  end if;
  if p_state not in ('CA','NY','FL') then raise exception 'unknown state %', p_state; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'no rows: refusing to empty %', p_state; end if;
  with i as (
    select distinct on (r->>'okey') r->>'okey' as okey, r->>'sales_key' as sales_key, nullif(r->>'ref','') as ref, nullif(r->>'source','') as source,
           nullif(r->>'date','')::date as order_date, nullif(r->>'placed','')::date as placed_on, nullif(r->>'net','')::numeric as net, coalesce((r->>'open')::boolean, false) as is_open,
           case when jsonb_typeof(r->'lines') = 'array' then r->'lines' else '[]'::jsonb end as lines
      from jsonb_array_elements(p_rows) r
     where coalesce(r->>'okey','') <> '' and coalesce(r->>'sales_key','') <> ''
     order by r->>'okey'
  ), up as (
    insert into public.store_orders as o (state, okey, sales_key, ref, source, order_date, placed_on, net, is_open, lines)
    select p_state, i.okey, i.sales_key, i.ref, i.source, i.order_date, i.placed_on, i.net, i.is_open, i.lines from i
    on conflict (state, okey) do update set sales_key = excluded.sales_key, ref = excluded.ref, source = excluded.source,
        order_date = excluded.order_date, placed_on = excluded.placed_on, net = excluded.net, is_open = excluded.is_open, lines = excluded.lines, updated_at = now()
      where (o.sales_key, o.ref, o.source, o.order_date, o.placed_on, o.net, o.is_open, o.lines)
         is distinct from (excluded.sales_key, excluded.ref, excluded.source, excluded.order_date, excluded.placed_on, excluded.net, excluded.is_open, excluded.lines)
    returning 1
  ), del as (
    delete from public.store_orders o where o.state = p_state and exists (select 1 from i) and not exists (select 1 from i where i.okey = o.okey)
    returning 1
  )
  select (select count(*) from i), (select count(*) from up), (select count(*) from del) into v_n, v_w, v_d;
  if v_n = 0 then raise exception 'no usable rows for %', p_state; end if;
  return jsonb_build_object('ok', true, 'state', p_state, 'rows', v_n, 'written', v_w, 'removed', v_d);
end $$;
revoke all on function public.store_orders_save(text, text, jsonb) from public;
grant execute on function public.store_orders_save(text, text, jsonb) to anon, authenticated;

commit;
notify pgrst, 'reload schema';
