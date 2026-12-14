"""Daily cleanup of expired sign-in links and sessions."""

from __future__ import annotations

from .db import connect


def run(database_url: str) -> dict:
    with connect(database_url) as conn:
        tokens = conn.execute(
            "delete from login_tokens where expires_at < now() - interval '1 day'"
        ).rowcount
        sessions = conn.execute("delete from sessions where expires_at < now()").rowcount
        runs = conn.execute(
            "delete from job_runs where started_at < now() - interval '90 days'"
        ).rowcount
        conn.commit()
    return {"login_tokens": tokens, "sessions": sessions, "job_runs": runs}
