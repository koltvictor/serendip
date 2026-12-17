-- A sale the city's sales file doesn't have (usually a developer's sale it filed under the building's
-- billing lot), taken from the unit's own deed in ACRIS: one unit, whole, with a price.
alter table sales drop constraint if exists sales_source_check;
alter table sales add constraint sales_source_check check (source in ('dof_annual', 'dof_rolling', 'acris_deed'));
