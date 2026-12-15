-- Cross-checks between sources, rebuilt after every city refresh: a priced deed with no city sale, a
-- city sale whose price disagrees with its deed, a unit resold fast at a very different price, a size
-- that looks wrong, a building whose sales are far apart. Listed on the Accuracy page for a look.
create table data_issues (
  id           bigserial   primary key,
  kind         text        not null,
  subject_kind text        not null,  -- 'unit' or 'building'
  subject_id   text        not null,
  building_id  bigint      references buildings (id) on delete cascade,
  detail       jsonb       not null default '{}',
  found_at     timestamptz not null default now()
);
create index data_issues_kind on data_issues (kind);
create index data_issues_subject on data_issues (subject_kind, subject_id);
