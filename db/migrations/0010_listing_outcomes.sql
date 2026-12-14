-- How each listing ended: sold (a deed or a city sale after it was listed), or withdrawn
-- (no new alert and no deed for listing_quiet_days). Worked out again on every run from the
-- facts, the deeds and the sales, so these columns can always be rebuilt.

-- A deed's price, kept only when the deed covers this one unit, whole (package and partial
-- deeds carry one price for several units or a share). Filled from the next city refresh.
alter table unit_events add column amount numeric;

alter table listings
  add column ended_on              date,
  add column ended_reason          text check (ended_reason in ('deed', 'city_sale', 'alert', 'quiet')),
  add column sold_price            numeric,
  add column ask_at_sale           numeric,
  add column estimate_at_listing   numeric,
  add column estimate_method       text,
  add column estimate_as_of        date;

insert into settings (key, value, note) values
  ('listing_quiet_days', '135',
   'A listing with no new alert and no recorded sale for this many days counts as withdrawn');

-- What the alerts alone say (active, in contract, sold, off the market); status adds the records.
alter table listings add column alert_status text not null default 'active';
