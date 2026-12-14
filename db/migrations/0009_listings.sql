-- Listings read from saved-search alerts.
-- What each alert said is kept as facts (subject_kind 'listing', field 'observed', one row per
-- listing per email, linked to the email). The listings table below is built from those facts
-- and can be rebuilt from them at any time.
create table listings (
  id                bigserial primary key,
  key               text        not null unique,   -- address key | unit key, the same across sites
  street_address    text        not null,
  unit_label        text,
  building_id       bigint      references buildings (id),
  bbl               text        references units (bbl),
  match             text        not null default 'none' check (match in ('unit', 'building', 'none')),
  ask_price         numeric,
  first_price       numeric,
  beds              numeric,
  baths             numeric,
  sqft              integer,
  home_type         text,
  status            text        not null default 'active'
                    check (status in ('active', 'in_contract', 'sold', 'off_market')),
  first_seen        timestamptz not null,
  last_seen         timestamptz not null,
  price_changed_at  timestamptz,
  sources           jsonb       not null default '{}'::jsonb,  -- site -> {url, id, first_seen, last_seen}
  history           jsonb       not null default '[]'::jsonb,  -- every asking price, in order: {at, price, source}
  updated_at        timestamptz not null default now()
);
create index listings_bbl_idx on listings (bbl);
create index listings_building_idx on listings (building_id);
create index listings_status_idx on listings (status, first_seen desc);
