-- Flags: one of us thinks an estimate, or a past sale, is off.
-- Unit flags are notes to review. Sale flags marked not_market or wrong_details take the sale out of
-- the estimates (the valuation re-runs within minutes) until the flag is removed.
create table flags (
  id            bigserial   primary key,
  kind          text        not null check (kind in ('unit', 'sale')),
  bbl           text        not null references units (bbl),
  sale_id       bigint      references sales (id) on delete cascade,
  reason        text        not null check (reason in (
                  'too_high', 'too_low', 'unit_details',           -- unit flags
                  'not_market', 'wrong_details', 'renovated',      -- sale flags
                  'other')),
  value_usd     numeric     check (value_usd > 0),
  note          text,
  estimate_usd  numeric,
  created_by    text        not null,
  created_at    timestamptz not null default now(),
  closed_at     timestamptz,
  closed_by     text,
  check ((kind = 'sale') = (sale_id is not null))
);
create index flags_bbl on flags (bbl);
create index flags_sale on flags (sale_id) where sale_id is not null;
create index flags_open on flags (created_at) where closed_at is null;

-- Plain-language labels for the Settings page.
update settings set note = v.note from (values
  ('bar_min_profit_usd',    'Smallest profit worth pursuing, after every cost'),
  ('bar_min_profit_pct',    'Smallest profit as a share of everything put in'),
  ('renovation_cushion',    'Extra added to every renovation budget for surprises'),
  ('near_miss_band',        'Deals this close to the bar go on the weekly near-miss list'),
  ('list_a_error_multiple', 'How far below its estimate a listing must be to count as cheap, in multiples of the typical miss'),
  ('min_comparables',       'Recent sales in the building a unit needs before it gets an estimate'),
  ('price_min_usd',         'Lowest asking price we look at'),
  ('price_max_usd',         'Highest asking price we look at'),
  ('neighborhoods',         'Neighborhoods covered'),
  ('gate_median_error',     'Accuracy target: the typical miss should be at or below this'),
  ('backtest_lag_days',     'The accuracy test estimates each sale using only what was public this long before it closed'),
  ('comp_half_life_years',  'A past sale counts half as much after this long'),
  ('comp_max_age_years',    'Sales older than this aren''t used'),
  ('index_max_years',       'Sales older than this still count, at a quarter of their weight')
) as v (key, note)
where settings.key = v.key;
