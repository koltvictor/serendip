-- Serendip, Phase 0: the shared core.
-- Facts are append-only and carry two timestamps: when the fact was true
-- (effective_at) and when we learned it (observed_at). Everything else is
-- derived from them and can be rebuilt.

-- Raw documents: every email, page, PDF and photo, exactly as received.
create table documents (
  id            bigserial primary key,
  source        text        not null check (source in ('email', 'clip', 'city', 'upload')),
  storage_key   text        not null unique,
  sha256        text        not null,
  size_bytes    integer     not null,
  content_type  text,
  sender        text,
  subject       text,
  received_at   timestamptz not null,
  observed_at   timestamptz not null default now(),
  meta          jsonb       not null default '{}'::jsonb,
  parse_status  text        not null default 'archived'
                check (parse_status in ('archived', 'parsed', 'failed', 'duplicate', 'ignored')),
  duplicate_of  bigint      references documents (id),
  text_preview  text
);
create index documents_received_idx on documents (received_at desc);
create index documents_sha256_idx   on documents (sha256);

-- Facts: append-only observations about anything (a unit, a building, a sale).
create table facts (
  id            bigserial primary key,
  subject_kind  text        not null,
  subject_id    text        not null,
  field         text        not null,
  value         jsonb       not null,
  document_id   bigint      references documents (id),
  effective_at  timestamptz,
  observed_at   timestamptz not null default now(),
  recorded_by   text        not null
);
create index facts_subject_idx on facts (subject_kind, subject_id, field, observed_at desc);

create function forbid_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name;
end
$$;
create trigger facts_append_only
  before update or delete on facts
  for each row execute function forbid_change();

-- Settings: the bar, cushions, thresholds. Changing one re-ranks; nothing is recalculated.
create table settings (
  key         text primary key,
  value       jsonb       not null,
  note        text,
  updated_at  timestamptz not null default now(),
  updated_by  text        not null default 'migration'
);
insert into settings (key, value, note) values
  ('bar_min_profit_usd',     '250000',  'Minimum net profit per deal, in dollars'),
  ('bar_min_profit_pct',     '0.15',    'Minimum net profit as a share of all-in cost'),
  ('renovation_cushion',     '0.20',    'Cushion added to every renovation budget'),
  ('near_miss_band',         '0.20',    'Deals within this share of the bar go on the weekly near-miss list'),
  ('list_a_error_multiple',  '1.5',     'List A cutoff = this multiple of the segment''s median error'),
  ('min_comparables',        '3',       'Fewer good comparables than this means no score'),
  ('price_min_usd',          '1500000', 'Lowest purchase price in scope'),
  ('price_max_usd',          '5000000', 'Highest purchase price in scope'),
  ('neighborhoods',          '["TriBeCa", "SoHo", "NoHo", "West Village"]', 'Version 1 scope');

-- Scheduler bookkeeping.
create table job_runs (
  id           bigserial primary key,
  job          text        not null,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  status       text        not null default 'running' check (status in ('running', 'ok', 'error')),
  detail       jsonb       not null default '{}'::jsonb
);
create index job_runs_job_idx on job_runs (job, started_at desc);

create table job_state (
  key         text primary key,
  value       jsonb       not null,
  updated_at  timestamptz not null default now()
);

-- Sign-in: magic links for the owner allowlist only.
create table users (
  email          text primary key,
  created_at     timestamptz not null default now(),
  last_login_at  timestamptz
);

create table login_tokens (
  token_hash  text primary key,
  email       text        not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz
);
create index login_tokens_email_idx on login_tokens (email, created_at desc);

create table sessions (
  id_hash       text primary key,
  email         text        not null references users (email),
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  last_seen_at  timestamptz not null default now(),
  user_agent    text
);
