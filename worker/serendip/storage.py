"""The raw archive. R2 in production, a local folder in development.

Keys are written so that alphabetical order is time order
(inbox/YYYY/MM/DD/<epoch-ms>-<uuid>.eml), which lets intake resume from a cursor.
"""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

from .config import Config


class LocalStorage:
    def __init__(self, root: Path):
        self.root = root
        self.root.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if self.root.resolve() not in path.parents:
            raise ValueError(f"Key escapes the storage root: {key}")
        return path

    def list_keys(self, prefix: str, start_after: str | None = None) -> Iterator[str]:
        base = self.root / prefix
        if not base.exists():
            return iter(())
        keys = sorted(p.relative_to(self.root).as_posix() for p in base.rglob("*") if p.is_file())
        return iter([k for k in keys if start_after is None or k > start_after])

    def get(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def put(self, key: str, data: bytes, content_type: str | None = None) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)


class R2Storage:
    def __init__(self, config: Config):
        import boto3
        from botocore.config import Config as BotoConfig

        missing = [
            name
            for name, value in (
                ("R2_ACCOUNT_ID", config.r2_account_id),
                ("R2_ACCESS_KEY_ID", config.r2_access_key_id),
                ("R2_SECRET_ACCESS_KEY", config.r2_secret_access_key),
            )
            if not value
        ]
        if missing:
            raise SystemExit("STORAGE_BACKEND=r2 needs " + ", ".join(missing))
        self.bucket = config.r2_bucket
        self.client = boto3.client(
            "s3",
            endpoint_url=f"https://{config.r2_account_id}.r2.cloudflarestorage.com",
            aws_access_key_id=config.r2_access_key_id,
            aws_secret_access_key=config.r2_secret_access_key,
            region_name="auto",
            config=BotoConfig(retries={"max_attempts": 5, "mode": "standard"}),
        )

    def list_keys(self, prefix: str, start_after: str | None = None) -> Iterator[str]:
        paginator = self.client.get_paginator("list_objects_v2")
        kwargs = {"Bucket": self.bucket, "Prefix": prefix}
        if start_after:
            kwargs["StartAfter"] = start_after
        for page in paginator.paginate(**kwargs):
            for item in page.get("Contents", []):
                yield item["Key"]

    def get(self, key: str) -> bytes:
        return self.client.get_object(Bucket=self.bucket, Key=key)["Body"].read()

    def put(self, key: str, data: bytes, content_type: str | None = None) -> None:
        extra = {"ContentType": content_type} if content_type else {}
        self.client.put_object(Bucket=self.bucket, Key=key, Body=data, **extra)

    def delete(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=key)


def open_storage(config: Config):
    if config.storage_backend == "r2":
        return R2Storage(config)
    if config.storage_backend == "local":
        return LocalStorage(config.local_storage_dir)
    raise SystemExit(f"Unknown STORAGE_BACKEND: {config.storage_backend}")
