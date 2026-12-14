"""Put an .eml file into the archive as if the Email Worker had received it.

    python -m serendip.inject path/to/message.eml

Useful locally (no Cloudflare needed) and for testing intake on the droplet.
"""

from __future__ import annotations

import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

from .config import Config
from .storage import open_storage


def main(paths: list[str]) -> int:
    if not paths:
        print(__doc__)
        return 2
    storage = open_storage(Config.from_env())
    for name in paths:
        data = Path(name).read_bytes()
        now = datetime.now(timezone.utc)
        key = f"inbox/{now:%Y/%m/%d}/{int(now.timestamp() * 1000)}-{uuid.uuid4()}.eml"
        storage.put(key, data, "message/rfc822")
        print(f"Archived {name} as {key}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
