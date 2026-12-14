"""Nightly database backup: pg_dump to the archive under backups/, keep N days."""

from __future__ import annotations

import re
import subprocess
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

PREFIX = "backups/"
_NAME = re.compile(r"serendip-(\d{8}T\d{6}Z)\.dump$")


def run(database_url: str, storage, retention_days: int) -> dict:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    key = f"{PREFIX}serendip-{stamp}.dump"
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "db.dump"
        subprocess.run(
            ["pg_dump", "--format=custom", "--no-owner", "--file", str(out), database_url],
            check=True,
            capture_output=True,
            text=True,
        )
        data = out.read_bytes()
    storage.put(key, data, "application/octet-stream")

    cutoff = datetime.now(timezone.utc) - timedelta(days=retention_days)
    pruned = 0
    for old in list(storage.list_keys(PREFIX)):
        match = _NAME.search(old)
        if not match:
            continue
        taken = datetime.strptime(match.group(1), "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
        if taken < cutoff:
            storage.delete(old)
            pruned += 1
    return {"key": key, "bytes": len(data), "pruned": pruned}
