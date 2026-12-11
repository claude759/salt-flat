-- Cultivation app, Pheno hunts: the lab's results for a hunt's Test step (Gianni, 2026-12-10: "Can you not see the test results
-- in my emails?", then "Yes, build 1-3").
-- The Excelbis COA e-mails are already read hourly into pipeline_batch_labs by ~/ar-automation/pipeline-labs-sync.mjs (the
-- Production Pipeline's Batches view, whose readers are pipeline_can_view()'s). This hands the cultivation app the few columns
-- it needs, for the facilities the caller sees: a flower sample's batch number ends in its facility's letter (F1-102926-TB-F:
-- 25th Room 1, harvested 10/29/26, Tidebanger, F = 25th St), a pre-roll's carries it after its day (TB-91526-F-5PK), and a
-- vape's has none (BF11526-AIO): those show to everyone the app lets in. The page matches them to a hunt's runs (CM.runLabs).
-- Read-only. Applied from Gianni's Mac: node ~/claude-sql/run-sql-ca.mjs supabase/cult-hunt-labs.sql. Safe to re-run.
create or replace function public.cult_lab_results()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare my text[];
begin
  if not public.cult_can_view() then raise exception 'not allowed'; end if;
  my := public.cult_my_sites();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', l.sample_id, 'strain', l.strain, 'type', l.product_type, 'batch', l.prod_batch, 'collected', l.collected,
        'completed', l.completed, 'result', l.result, 'thc', l.total_thc, 'total', l.total_canna)
      order by l.collected desc nulls last, l.sample_id)
    from public.pipeline_batch_labs l
    cross join lateral (select coalesce(
        substring(upper(btrim(l.prod_batch)) from '^F[0-9A-Z]{1,2}-.*-([FIOS])$'),
        substring(upper(btrim(l.prod_batch)) from '^[A-Z]{1,4}-?[0-9]{4,6}-([FIOS])(-|$)')) as site) x
    where l.source = 'coa' and l.sample_id is not null and l.strain is not null
      and (x.site is null or x.site = any(my))), '[]'::jsonb);
end $$;
revoke all on function public.cult_lab_results() from public, anon;
grant execute on function public.cult_lab_results() to authenticated;
comment on function public.cult_lab_results() is
  'Cultivation app, Pheno hunts: the Excelbis COAs (pipeline_batch_labs) of the facilities the caller sees, for a hunt''s Test step.';
