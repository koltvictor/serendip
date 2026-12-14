from __future__ import annotations

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb


def connect(database_url: str) -> psycopg.Connection:
    return psycopg.connect(database_url, row_factory=dict_row)


def get_state(conn: psycopg.Connection, key: str, default=None):
    row = conn.execute("select value from job_state where key = %s", (key,)).fetchone()
    return row["value"] if row else default


def set_state(conn: psycopg.Connection, key: str, value) -> None:
    conn.execute(
        """
        insert into job_state (key, value, updated_at) values (%s, %s, now())
        on conflict (key) do update set value = excluded.value, updated_at = now()
        """,
        (key, Jsonb(value)),
    )
