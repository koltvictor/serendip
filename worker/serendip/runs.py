"""Every job run is logged to job_runs, so the app can show what ran and what failed."""

from __future__ import annotations

import logging
import traceback
from contextlib import contextmanager

from psycopg.types.json import Jsonb

from .db import connect

log = logging.getLogger("serendip")


@contextmanager
def job_run(database_url: str, job: str):
    """Yields a dict; whatever the job puts in it is saved as the run's detail."""
    detail: dict = {}
    with connect(database_url) as conn:
        run_id = conn.execute(
            "insert into job_runs (job) values (%s) returning id", (job,)
        ).fetchone()["id"]
        conn.commit()
    try:
        yield detail
    except Exception as exc:
        detail["error"] = f"{type(exc).__name__}: {exc}"
        detail["trace"] = traceback.format_exc(limit=8)
        _finish(database_url, run_id, "error", detail)
        log.exception("Job %s failed", job)
        raise
    else:
        _finish(database_url, run_id, "ok", detail)
        log.info("Job %s ok: %s", job, detail)


def _finish(database_url: str, run_id: int, status: str, detail: dict) -> None:
    with connect(database_url) as conn:
        conn.execute(
            "update job_runs set status = %s, finished_at = now(), detail = %s where id = %s",
            (status, Jsonb(detail), run_id),
        )
        conn.commit()
