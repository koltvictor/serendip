-- Public checks on each building (flood zone, landmark, facade, open violations, fines owed, Local Law 97,
-- room to build on the block) and each unit's taxable value and tax breaks, from city data. Plus the
-- starting assumptions for the deal math, shown on the Settings page.

alter table buildings
  add column billing_bbl text,
  add column bins        text[]      not null default '{}',
  add column checks      jsonb       not null default '{}',
  add column checks_at   timestamptz;

-- Taxable value is the Department of Finance's figure the tax bill is computed from, before any
-- abatement (the condo abatement only goes to owners who live there, so it is left out on purpose).
-- Exemptions are property tax programs that stay with the unit when it sells (421-a, J-51, 421-g):
-- program code, start year, length and the amount exempted. Personal exemptions are never fetched.
alter table units
  add column taxable_value numeric,
  add column exemptions    jsonb not null default '[]';

insert into settings (key, value, note) values
  ('offer_below_ask', '0', 'How far below the asking price we expect to buy. 0% assumes we pay full asking'),
  ('buyer_closing_other_pct', '0.0075', 'Buyer''s lawyer, title insurance and recording fees, as a share of the price (starting guess)'),
  ('loan_share', '0', 'Share of the price borrowed. 0% is cash; a loan adds the mortgage recording tax and interest'),
  ('mortgage_rate', '0.065', 'Interest rate on any loan (starting guess)'),
  ('renovation_psf', '{"cosmetic": 150, "kitchen_baths": 275, "gut": 400}',
   'Renovation cost per sq ft by scope, before the cushion. 2026 NYC ranges: refresh $100–200, kitchen and baths $200–350, full gut $300–500'),
  ('renovation_months', '{"cosmetic": 2, "kitchen_baths": 4, "gut": 8}', 'Months of work by scope, board approval included (starting guess)'),
  ('renovated_premium', '{"cosmetic": 0.03, "kitchen_baths": 0.08, "gut": 0.15}',
   'How much more a unit sells for after the work than today''s estimate (starting guess until listings show condition)'),
  ('default_renovation_scope', '"kitchen_baths"', 'Renovation assumed when nobody has picked one for the unit'),
  ('months_to_sell', '4', 'Months from listing the finished unit to closing (starting guess)'),
  ('common_charges_psf', '1.7', 'Monthly common charges per sq ft when the listing doesn''t give them. Manhattan condo sales in mid-2026 averaged $3.37/sq ft a month for charges plus taxes; taxes here run about $1.68'),
  ('broker_commission', '0.055', 'Brokers'' commission when we sell (starting guess)'),
  ('selling_other_pct', '0.0025', 'Seller''s lawyer and other selling costs (starting guess)'),
  ('class2_tax_rate', '0.12423', 'City property tax rate for condos, 2026–27 (Department of Finance)')
on conflict (key) do nothing;

-- A sale can be marked as sold in original or dated condition, the counterpart of "renovated".
alter table flags drop constraint flags_reason_check;
alter table flags add constraint flags_reason_check check (reason in (
  'too_high', 'too_low', 'unit_details', 'not_market', 'wrong_details', 'renovated', 'original', 'other'));
