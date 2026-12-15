-- CA Labor/Packaging page: units for the 14g flower pouch (rec), added 2026-12-15. Safe to run again.
alter table public.packaging_units_days add column if not exists pouch14_pack  numeric(12,2);   -- 14g pouch (rec)
alter table public.packaging_units_days add column if not exists pouch14_label numeric(12,2);
notify pgrst, 'reload schema';
