"""Signals about a unit's situation, worked out from its recorded history (deeds, liens, mortgages).

Each one was tested against 2023-26 resales before it was kept: units carrying it sold below their
estimates more often than other units. The same functions grade them on every valuation run.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

EVENTS_FROM = date(2003, 1, 1)  # how far back the deed history goes
LIEN_LIFE_YEARS = 6  # a common-charge lien lapses after six years unless renewed
LONG_HELD_YEARS = 15
NO_MORTGAGE_YEARS = 10
DEVELOPER_MIN_AGE_YEARS = 4  # unsold developer units in buildings at least this old


@dataclass
class History:
    deeds: list[date] = field(default_factory=list)  # market transfers (over $10,000)
    liens: list[tuple[date, str]] = field(default_factory=list)  # (date, 'lien' | 'lien_renewal' | 'release')
    mortgages: list[date] = field(default_factory=list)


def _years(a: date, b: date) -> float:
    return (b - a).days / 365.25


def open_lien_since(h: History, as_of: date) -> date | None:
    """Start of the common-charge lien still open on `as_of`, if any. A release closes it; a renewal
    restarts its six years; otherwise it lapses six years after filing."""
    since = None
    for when, kind in sorted(h.liens):
        if when > as_of:
            break
        if kind == "release":
            since = None
        elif kind == "lien_renewal" or since is None:
            since = when
    if since and _years(since, as_of) <= LIEN_LIFE_YEARS:
        return since
    return None


def held_since(h: History, as_of: date, year_built: int | None, before: date | None = None) -> tuple[date | None, bool] | None:
    """When the current owner bought, and whether that is only known as 'before the records start'.
    `before` excludes transfers on or after it (the sale being predicted in a backtest)."""
    prior = [d for d in h.deeds if d <= as_of and (before is None or d < before)]
    if prior:
        return max(prior), False
    if year_built and year_built < EVENTS_FROM.year:
        return EVENTS_FROM, True  # bought before 2003; at least this long
    return None


def unit_signals(h: History, as_of: date, year_built: int | None, owner_kind: str | None = None,
                 before: date | None = None, use_owner: bool = True) -> dict[str, dict]:
    """Signals for one unit on `as_of`. `use_owner=False` drops the owner test (backtests can't know the
    seller's kind: the city's owner field shows today's owner)."""
    out: dict[str, dict] = {}
    lien = open_lien_since(h, as_of)
    if lien:
        out["common_charge_lien"] = {"since": lien}
    held = held_since(h, as_of, year_built, before)
    mortgages = [m for m in h.mortgages if m <= as_of]
    no_mortgage = not mortgages or _years(max(mortgages), as_of) >= NO_MORTGAGE_YEARS
    owner_ok = not use_owner or owner_kind in ("individual", "trust")
    if held and _years(held[0], as_of) >= LONG_HELD_YEARS and no_mortgage and owner_ok:
        out["long_held"] = {"since": held[0], "before_records": held[1],
                            "last_mortgage": max(mortgages) if mortgages else None}
    if (use_owner and owner_kind == "company" and not h.deeds and year_built
            and EVENTS_FROM.year <= year_built <= as_of.year - DEVELOPER_MIN_AGE_YEARS):
        out["developer_unsold"] = {"since": date(year_built, 1, 1)}
    return out
