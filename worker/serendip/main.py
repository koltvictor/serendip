"""Worker entry point.

    python -m serendip.main            run migrations, then the scheduler (production)
    python -m serendip.main once intake   run one job now: intake | backup | housekeeping
"""

from __future__ import annotations

import logging
import sys

from apscheduler.schedulers.blocking import BlockingScheduler
from apscheduler.triggers.cron import CronTrigger

from . import backup, housekeeping, intake, migrate
from .config import Config
from .runs import job_run
from .storage import open_storage

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logging.getLogger("apscheduler").setLevel(logging.WARNING)
log = logging.getLogger("serendip")


def make_jobs(config: Config):
    storage = open_storage(config)

    def intake_job():
        with job_run(config.database_url, "intake") as detail:
            detail.update(intake.sweep(config.database_url, storage))

    def backup_job():
        with job_run(config.database_url, "backup") as detail:
            detail.update(backup.run(config.database_url, storage, config.backup_retention_days))

    def housekeeping_job():
        with job_run(config.database_url, "housekeeping") as detail:
            detail.update(housekeeping.run(config.database_url))

    return {"intake": intake_job, "backup": backup_job, "housekeeping": housekeeping_job}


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
    scheduler = BlockingScheduler(timezone=config.market_tz)
    common = {"max_instances": 1, "coalesce": True, "misfire_grace_time": 300}
    scheduler.add_job(jobs["intake"], "interval", minutes=config.intake_interval_minutes, id="intake", **common)
    scheduler.add_job(jobs["backup"], CronTrigger(hour=3, minute=30, timezone=config.market_tz), id="backup", **common)
    scheduler.add_job(jobs["housekeeping"], CronTrigger(hour=4, minute=0, timezone=config.market_tz), id="housekeeping", **common)

    try:
        jobs["intake"]()
    except Exception:
        pass  # already logged to job_runs; the scheduler keeps going
    log.info("Scheduler started (%s)", config.market_tz)
    scheduler.start()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
