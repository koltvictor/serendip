"""Settings read from the environment. Nothing here is secret by default."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]


def _env(name: str, default: str | None = None) -> str | None:
    value = os.environ.get(name, default)
    return value if value not in ("", None) else default


@dataclass(frozen=True)
class Config:
    database_url: str
    storage_backend: str  # "r2" or "local"
    local_storage_dir: Path
    r2_account_id: str | None
    r2_access_key_id: str | None
    r2_secret_access_key: str | None
    r2_bucket: str
    migrations_dir: Path
    market_tz: str
    intake_interval_minutes: int
    backup_retention_days: int

    @classmethod
    def from_env(cls) -> "Config":
        database_url = _env("DATABASE_URL")
        if not database_url:
            raise SystemExit("DATABASE_URL is not set")
        return cls(
            database_url=database_url,
            storage_backend=_env("STORAGE_BACKEND", "local"),
            local_storage_dir=Path(_env("LOCAL_STORAGE_DIR", str(REPO_ROOT / "data" / "storage"))),
            r2_account_id=_env("R2_ACCOUNT_ID"),
            r2_access_key_id=_env("R2_ACCESS_KEY_ID"),
            r2_secret_access_key=_env("R2_SECRET_ACCESS_KEY"),
            r2_bucket=_env("R2_BUCKET", "serendip-archive"),
            migrations_dir=Path(_env("MIGRATIONS_DIR", str(REPO_ROOT / "db" / "migrations"))),
            market_tz=_env("MARKET_TZ", "America/New_York"),
            intake_interval_minutes=int(_env("INTAKE_INTERVAL_MINUTES", "5")),
            backup_retention_days=int(_env("BACKUP_RETENTION_DAYS", "30")),
        )
