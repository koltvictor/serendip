-- Estimates and flags keyed the way facts are: by what kind of thing they are about, and its id.
-- Condo units are subject_kind 'unit' with the unit's BBL as id; recorded sales are 'sale' with the
-- sale's id. Design and art lots can use the same tables later without another migration.

-- Estimates
alter table predictions drop constraint predictions_bbl_fkey;
alter table predictions rename column bbl to subject_id;
alter table predictions add column subject_kind text not null default 'unit';
-- Which method produced the estimate: 'comps' (same-building sales) or 'rough' (a building's few sales).
alter table predictions add column method text not null default 'comps';
drop index predictions_kind_idx;
create index predictions_subject on predictions (kind, subject_kind, subject_id);

-- Accuracy is graded per category of asset.
alter table accuracy_runs add column category text not null default 'nyc_condo';

-- Flags: the subject is what was flagged (an estimate's unit, or a recorded sale); the asset is the
-- unit it concerns, so a unit's page can list every flag about it.
alter table flags
  add column subject_kind text,
  add column subject_id   text,
  add column asset_kind   text,
  add column asset_id     text;
update flags set
  subject_kind = kind,
  subject_id   = case when kind = 'sale' then sale_id::text else bbl end,
  asset_kind   = 'unit',
  asset_id     = bbl;
alter table flags
  alter column subject_kind set not null,
  alter column subject_id   set not null,
  alter column asset_kind   set not null,
  alter column asset_id     set not null,
  drop constraint flags_check,
  drop constraint flags_kind_check,
  drop column kind,
  drop column bbl,
  drop column sale_id;
create index flags_subject on flags (subject_kind, subject_id);
create index flags_asset on flags (asset_kind, asset_id);
