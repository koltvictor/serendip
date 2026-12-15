"""Minimal client for NYC Open Data (Socrata). Pages through a query as CSV rows."""

from __future__ import annotations

import csv
import io
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Iterator

BASE = "https://data.cityofnewyork.us/resource"
PAGE = 50_000

# Dataset ids on data.cityofnewyork.us
SALES_ANNUAL = "w2pb-icbu"     # DOF annualized sales, 2016 to last full year
SALES_ROLLING = "usep-8jbt"    # DOF rolling sales, last 12 months
PROPERTY_VALUES = "8y4t-faws"  # DOF property valuation and assessment (per condo unit)
ACRIS_MASTER = "bnx9-e6tj"
ACRIS_LEGALS = "8h5j-fqxa"
ACRIS_PARTIES = "636b-3b5g"
PLUTO = "64uk-42ks"            # DCP tax lots: flood flags, landmarks, zoning room
FOOTPRINTS = "5zhs-2jue"       # building footprints: BINs per tax lot
DOB_VIOLATIONS = "3h2n-5cm9"
ECB_VIOLATIONS = "6bgk-3dad"   # DOB violations heard at OATH, with penalties owed
FACADES = "xubg-57si"          # facade inspection filings (Local Law 11)
LL84 = "5zyy-y8am"             # energy and water reports, 2023 on
EXEMPTIONS = "muvi-b6kx"       # DOF property exemption detail


def _open(url: str, timeout: int = 600) -> str:
    headers = {"Accept": "text/csv"}
    token = os.environ.get("SOCRATA_APP_TOKEN")
    if token:
        headers["X-App-Token"] = token
    last: Exception | None = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as res:
                return res.read().decode("utf-8")
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            last = exc
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"NYC Open Data request failed after retries: {last}")


def rows(dataset: str, where: str, select: str, order: str = ":id") -> Iterator[dict]:
    """Yield every row matching `where`, page by page."""
    offset = 0
    while True:
        query = {"$where": where, "$select": select, "$order": order, "$limit": PAGE, "$offset": offset}
        text = _open(f"{BASE}/{dataset}.csv?" + urllib.parse.urlencode(query))
        page = list(csv.DictReader(io.StringIO(text)))
        yield from page
        if len(page) < PAGE:
            return
        offset += PAGE


def in_list(values) -> str:
    return ",".join("'" + str(v).replace("'", "''") + "'" for v in values)
