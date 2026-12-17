"""Every job run is logged to job_runs, so the app can show what ran and what failed.

While a run is going, its own connection holds a lock named after the run. If the process dies (a deploy
restarts the worker, the machine runs out of memory), the lock goes with it, and `reap` marks the run as
stopped instead of leaving it "running" forever. A failure, or a run that was stopped, is emailed (at most
once a day per job).
"""

from __future__ import annotations

import logging
import traceback
from contextlib import contextmanager

from psycopg.types.json import Jsonb

from . import alerts
from .db import connect

log = logging.getLogger("serendip")
RUN_LOCK = 7400  # first key of the per-run advisory lock; the second is the run's id
QUIET_JOBS = {"intake", "listings"}  # rerun every few minutes on their own: a stopped run isn't news
LABELS = {"city": "weekly city refresh", "checks": "building checks", "audit": "data audit",
          "valuation": "valuation", "backup": "nightly backup", "housekeeping": "housekeeping",
          "intake": "inbox check", "listings": "listing reader"}


@contextmanager
def job_run(database_url: str, job: str):
    """Yields a dict; whatever the job puts in it is saved as the run's detail."""
    detail: dict = {}
    holder = connect(database_url)  # stays open for the run: while it is, the run is alive
    try:
        run_id = holder.execute("insert into job_runs (job) values (%s) returning id", (job,)).fetchone()["id"]
        holder.execute("select pg_advisory_lock(%s, %s)", (RUN_LOCK, run_id))
        holder.commit()
        try:
            yield detail
        except Exception as exc:
            detail["error"] = f"{type(exc).__name__}: {exc}"
            detail["trace"] = traceback.format_exc(limit=8)
            _finish(database_url, run_id, "error", detail)
            log.exception("Job %s failed", job)
            _alert(database_url, run_id, job, f"failed: {detail['error'][:300]}")
            raise
        else:
            _finish(database_url, run_id, "ok", detail)
            log.info("Job %s ok: %s", job, detail)
    finally:
        holder.close()


def _finish(database_url: str, run_id: int, status: str, detail: dict) -> None:
    with connect(database_url) as conn:
        conn.execute(
            "update job_runs set status = %s, finished_at = now(), detail = %s where id = %s",
            (status, Jsonb(detail), run_id),
        )
        conn.commit()


def _alert(database_url: str, run_id: int, job: str, what: str) -> None:
    """Email about this run unless this job already sent one in the last day."""
    with connect(database_url) as conn:
        recent = conn.execute(
            "select 1 from job_runs where job = %s and id <> %s and (detail->>'alerted')::boolean"
            " and started_at > now() - interval '1 day' limit 1", (job, run_id)).fetchone()
        if recent:
            return
        label = LABELS.get(job, job)
        sent = alerts.send(f"Serendip: the {label} {what.split(':')[0]}",
                           f"The {label} {what}\n\nRun {run_id}. Nothing else needs doing if the next run succeeds;"
                           " a weekly refresh can be run again by hand (see the README).")
        if sent:
            conn.execute("update job_runs set detail = detail || '{\"alerted\": true}' where id = %s", (run_id,))
            conn.commit()


def reap(database_url: str) -> list[dict]:
    """Mark runs whose process is gone as stopped, and email about the ones that matter."""
    stopped = []
    with connect(database_url) as conn:
        for row in conn.execute("select id, job from job_runs where status = 'running' order by id").fetchall():
            if conn.execute("select pg_try_advisory_lock(%s, %s) as free", (RUN_LOCK, row["id"])).fetchone()["free"]:
                conn.execute("select pg_advisory_unlock(%s, %s)", (RUN_LOCK, row["id"]))
                conn.execute(
                    "update job_runs set status = 'error', finished_at = now(), detail = coalesce(detail, '{}')"
                    " || %s where id = %s",
                    (Jsonb({"error": "Stopped before it finished: the worker restarted or the process was killed"}),
                     row["id"]))
                stopped.append(row)
        conn.commit()
    for row in stopped:
        log.warning("Run %s (%s) had stopped without finishing", row["id"], row["job"])
        if row["job"] not in QUIET_JOBS:
            _alert(database_url, row["id"], row["job"],
                   "was stopped before it finished: the worker restarted (usually a deploy) or the process was killed.")
    return stopped
