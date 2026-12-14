-- What a unit's recorded history says about its owner's situation. Dates and document ids only:
-- no names, no mailing addresses.
create table unit_events (
  bbl          text not null references units (bbl),
  kind         text not null check (kind in ('deed', 'lien', 'lien_renewal', 'release', 'mortgage')),
  happened_on  date not null,
  document_id  text not null,
  primary key (document_id, bbl, kind)
);
create index unit_events_bbl on unit_events (bbl, happened_on);

-- Who owns the unit, as a kind only. The name in the city's records is read and discarded.
alter table units add column owner_kind text check (owner_kind in ('individual', 'trust', 'company'));

-- Signals worked out from the history, refreshed weekly. Keyed like facts and estimates.
create table signals (
  subject_kind  text        not null,
  subject_id    text        not null,
  kind          text        not null,
  since         date,
  detail        jsonb       not null default '{}',
  updated_at    timestamptz not null default now(),
  primary key (subject_kind, subject_id, kind)
);
create index signals_kind on signals (kind);
