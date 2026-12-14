"""Apply db/migrations/*.sql in order, once each. Safe to run on every start."""

from __future__ import annotations

import sys

from .config import Config
from .db import connect

LOCK_ID = 7_420_101  # arbitrary, constant: only one migrator at a time


def run(config: Config) -> list[str]:
    files = sorted(config.migrations_dir.glob("*.sql"))
    if not files:
        raise SystemExit(f"No migrations found in {config.migrations_dir}")
    applied_now: list[str] = []
    with connect(config.database_url) as conn:
        conn.execute("select pg_advisory_lock(%s)", (LOCK_ID,))
        try:
            conn.execute(
                """
                create table if not exists schema_migrations (
                  version text primary key,
                  applied_at timestamptz not null default now()
                )
                """
            )
            conn.commit()
            done = {r["version"] for r in conn.execute("select version from schema_migrations")}
            for path in files:
                version = path.stem
                if version in done:
                    continue
                with conn.transaction():
                    conn.execute(path.read_text())
                    conn.execute("insert into schema_migrations (version) values (%s)", (version,))
                applied_now.append(version)
        finally:
            conn.execute("select pg_advisory_unlock(%s)", (LOCK_ID,))
            conn.commit()
    return applied_now


if __name__ == "__main__":
    applied = run(Config.from_env())
    print("Applied: " + ", ".join(applied) if applied else "Database is up to date.")
    sys.exit(0)
