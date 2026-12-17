"""Worker entry point.

    python -m serendip.main            run migrations, then the scheduler (production)
    python -m serendip.main once intake   run one job now: intake | listings | listings_reread | backup |
                                          housekeeping | city | valuation
"""

from __future__ import annotations

import logging
import sys

import psycopg

from apscheduler.schedulers.blocking import BlockingScheduler
from apscheduler.triggers.cron import CronTrigger

from . import audit, backup, housekeeping, intake, migrate
from .city import checks as city_checks
from .city import load as city_load
from .listings import store as listings
from .valuation import run as valuation_run
from .config import Config
from .db import connect, get_state, set_state
from .runs import job_run, reap
from .storage import open_storage

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logging.getLogger("apscheduler").setLevel(logging.WARNING)
log = logging.getLogger("serendip")


def make_jobs(config: Config):
    storage = open_storage(config)

    def intake_job():
        with job_run(config.database_url, "intake") as detail:
            detail.update(intake.sweep(config.database_url, storage))
            # Read any listing alerts that just arrived, and re-match listings to the city records.
            detail["listings"] = listings.run(config.database_url, storage)

    def listings_job():
        with job_run(config.database_url, "listings") as detail:
            detail.update(listings.run(config.database_url, storage))

    def listings_reread_job():
        """After fixing a site's reader: read again the emails it couldn't read."""
        with job_run(config.database_url, "listings") as detail:
            detail.update(listings.run(config.database_url, storage, reread_failed=True))

    def backup_job():
        with job_run(config.database_url, "backup") as detail:
            detail.update(backup.run(config.database_url, storage, config.backup_retention_days))

    def housekeeping_job():
        with job_run(config.database_url, "housekeeping") as detail:
            detail.update(housekeeping.run(config.database_url))

    def valuation_job():
        with job_run(config.database_url, "valuation") as detail:
            detail.update(valuation_run.run(config.database_url))

    def valuation_if_requested():
        """Flags on sales ask for a fresh valuation; run it here so they take effect within minutes."""
        with connect(config.database_url) as conn:
            requested = get_state(conn, "valuation_requested")
            done = get_state(conn, "valuation_done_for")
        if not requested or requested == done:
            return
        valuation_job()
        with connect(config.database_url) as conn:
            set_state(conn, "valuation_done_for", requested)
            conn.commit()

    def city_job():
        # One city refresh at a time. The lock lives on its own connection, held with no transaction open,
        # and goes away by itself if the worker dies.
        with psycopg.connect(config.database_url, autocommit=True) as lock:
            if not lock.execute("select pg_try_advisory_lock(7311)").fetchone()[0]:
                log.info("city refresh already running; skipped this one")
                return
            with job_run(config.database_url, "city") as detail:
                detail.update(city_load.run(config.database_url))
            checks_job()
            audit_job()
        valuation_job()

    def checks_job():
        with job_run(config.database_url, "checks") as detail:
            detail.update(city_checks.run(config.database_url))

    def audit_job():
        with job_run(config.database_url, "audit") as detail:
            detail.update(audit.run(config.database_url))

    return {"intake": intake_job, "listings": listings_job, "listings_reread": listings_reread_job, "backup": backup_job, "housekeeping": housekeeping_job,
            "city": city_job, "checks": checks_job, "audit": audit_job, "valuation": valuation_job, "valuation_if_requested": valuation_if_requested}


def main(argv: list[str]) -> int:
    config = Config.from_env()

    if len(argv) >= 2 and argv[0] == "once":
        jobs = make_jobs(config)
        if argv[1] not in jobs:
            print(f"Unknown job {argv[1]!r}. Choose from: {', '.join(jobs)}")
            return 2
        jobs[argv[1]]()
        return 0

    applied = migrate.run(config)
    if applied:
        log.info("Applied migrations: %s", ", ".join(applied))

    jobs = make_jobs(config)
    # Runs the last worker was in the middle of died with it (a deploy restarts the worker).
    reap(config.database_url)
    scheduler = BlockingScheduler(timezone=config.market_tz)
    common = {"max_instances": 1, "coalesce": True, "misfire_grace_time": 300}
    scheduler.add_job(jobs["intake"], "interval", minutes=config.intake_interval_minutes, id="intake", **common)
    scheduler.add_job(jobs["valuation_if_requested"], "interval", minutes=config.intake_interval_minutes,
                      id="valuation_if_requested", **common)
    # A one-off run started by hand (docker compose exec) can die without the scheduler restarting.
    scheduler.add_job(lambda: reap(config.database_url), "interval", minutes=30, id="reap", **common)
    scheduler.add_job(jobs["backup"], CronTrigger(hour=3, minute=30, timezone=config.market_tz), id="backup", **common)
    scheduler.add_job(jobs["housekeeping"], CronTrigger(hour=4, minute=0, timezone=config.market_tz), id="housekeeping", **common)
    # City records refresh weekly; ACRIS and DOF update on their own weekly-to-monthly cycles.
    scheduler.add_job(jobs["city"], CronTrigger(day_of_week="sun", hour=1, minute=0, timezone=config.market_tz), id="city", **common)

    try:
        jobs["intake"]()
    except Exception:
        pass  # already logged to job_runs; the scheduler keeps going
    log.info("Scheduler started (%s)", config.market_tz)
    scheduler.start()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
