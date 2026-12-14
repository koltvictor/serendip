-- Phase 1: city records (DOF sales and property values, ACRIS deeds) and the valuation.
-- Sales carry known_date: the day the sale became public (its ACRIS recording date),
-- so every prediction can be rebuilt with only what was known at the time.

create table buildings (
  id                 bigserial primary key,
  condo_number       text        not null unique,
  address            text,
  block              integer     not null,
  neighborhood       text        not null,
  year_built         integer,
  stories            numeric,
  residential_units  integer     not null default 0,
  legal_use_note     text,       -- SoHo/NoHo loft status, entered by hand
  loud_facades       text,       -- entered by hand, Phase 2
  schedule_a_loaded  boolean     not null default false,
  updated_at         timestamptz not null default now()
);
create index buildings_neighborhood_idx on buildings (neighborhood);

create table units (
  bbl                text primary key,
  building_id        bigint      not null references buildings (id),
  block              integer     not null,
  lot                integer     not null,
  unit_label         text,
  floor              integer,
  line               text,
  sqft               numeric,
  sqft_source        text        not null default 'dof',
  unit_class         text        not null,
  market_value       numeric,
  market_value_fy    integer,
  owner_outside_nyc  boolean,
  updated_at         timestamptz not null default now()
);
create index units_building_idx on units (building_id);

create table sales (
  id                 bigserial primary key,
  bbl                text        not null references units (bbl),
  sale_date          date        not null,
  price              numeric     not null,
  source             text        not null check (source in ('dof_annual', 'dof_rolling')),
  building_class     text,
  acris_document_id  text,
  doc_type           text,
  recorded_date      date,
  known_date         date        not null,
  flags              text[]      not null default '{}',
  excluded           boolean     not null default false,
  observed_at        timestamptz not null default now(),
  unique (bbl, sale_date, price)
);
create index sales_bbl_idx on sales (bbl, sale_date);
create index sales_date_idx on sales (sale_date);

-- Flags derived from each deed's parties. Names and addresses are never stored:
-- only hashed grantor keys (to spot developers selling many units) and booleans.
create table acris_doc_flags (
  document_id          text primary key,
  grantor_keys         text[]      not null default '{}',
  executor             boolean     not null default false,
  referee              boolean     not null default false,
  same_party           boolean     not null default false,
  grantee_outside_nyc  boolean,
  fetched_at           timestamptz not null default now()
);

create table accuracy_runs (
  id             bigserial primary key,
  model_version  text        not null,
  run_at         timestamptz not null default now(),
  params         jsonb       not null default '{}'::jsonb,
  summary        jsonb       not null default '{}'::jsonb,
  gate_pass      boolean
);

create table predictions (
  id                    bigserial primary key,
  kind                  text        not null check (kind in ('backtest', 'live')),
  model_version         text        not null,
  run_id                bigint      references accuracy_runs (id) on delete cascade,
  bbl                   text        not null references units (bbl),
  sale_id               bigint      references sales (id),
  as_of                 date        not null,
  predicted_price       numeric,
  predicted_psf         numeric,
  low_price             numeric,
  high_price            numeric,
  n_comps               integer,
  median_comp_age_days  integer,
  dispersion            numeric,
  confidence            text,
  comps                 jsonb       not null default '[]'::jsonb,
  actual_price          numeric,
  error_pct             numeric,
  segment               jsonb       not null default '{}'::jsonb,
  created_at            timestamptz not null default now()
);
create index predictions_kind_idx on predictions (kind, bbl);
create index predictions_run_idx on predictions (run_id);

insert into settings (key, value, note) values
  ('gate_median_error',      '0.07', 'Phase 1 gate: median error on resales must be at or below this'),
  ('backtest_lag_days',      '120',  'Backtest predicts each sale with what was known this many days before it closed'),
  ('comp_half_life_years',   '1.5',  'A comparable sale loses half its weight every this many years'),
  ('comp_max_age_years',     '5',    'Comparable sales older than this are ignored'),
  ('index_max_years',        '3',    'Sales older than this still count, at a quarter of their weight: price-index adjustments stop being reliable');
