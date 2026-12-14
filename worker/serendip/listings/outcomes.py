"""How each listing ended, from the city's records and the alerts.

Sold: a deed (ACRIS, within days of closing) or a city sale (DOF, weeks later) dated on or after
the day the listing first appeared. A deed and a city sale within 45 days of each other are one
sale; the city's price is preferred, the deed's used until the city publishes.
Withdrawn: still showing as for sale, but no new alert and no sale for listing_quiet_days.
Everything here is worked out again on every run, so it corrects itself as records arrive.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta

SAME_SALE_DAYS = 45      # a deed and a city sale this close together are one transaction
RELISTED_AFTER_DAYS = 14  # an alert this long after a sale means the unit is for sale again


def decide(alert_status: str, first_seen: datetime, last_seen: datetime, history: list[dict],
           deeds: list[tuple[date, float | None]], sales: list[tuple[date, float]],
           quiet_days: int, today: date) -> dict:
    start = first_seen.date()
    deed = min((d for d in deeds if d[0] >= start), default=None, key=lambda d: d[0])
    sale = min((s for s in sales if s[0] >= start), default=None, key=lambda s: s[0])
    if deed and sale and abs((deed[0] - sale[0]).days) > SAME_SALE_DAYS:
        # Two different transactions: the earlier one ended this listing.
        deed, sale = (deed, None) if deed[0] < sale[0] else (None, sale)
    if deed or sale:
        when = deed[0] if deed else sale[0]
        if (last_seen.date() - when).days <= RELISTED_AFTER_DAYS:
            return {
                "status": "sold", "ended_on": when, "ended_reason": "deed" if deed else "city_sale",
                "sold_price": sale[1] if sale else deed[1], "ask_at_sale": ask_on(history, when),
            }
    if alert_status in ("sold", "off_market"):
        return _ended(alert_status, last_seen.date(), "alert")
    if alert_status == "active" and (today - last_seen.date()).days >= quiet_days:
        return _ended("off_market", last_seen.date(), "quiet")
    return {"status": alert_status, "ended_on": None, "ended_reason": None, "sold_price": None, "ask_at_sale": None}


def _ended(status: str, on: date, reason: str) -> dict:
    return {"status": status, "ended_on": on, "ended_reason": reason, "sold_price": None, "ask_at_sale": None}


def ask_on(history: list[dict], when: date) -> float | None:
    """The asking price as it stood on a date: the last one shown on or before it."""
    shown = [h for h in history if datetime.fromisoformat(h["at"]).date() <= when]
    return (shown[-1] if shown else history[0])["price"] if history else None


def apply(conn, today: date | None = None) -> dict:
    today = today or date.today()
    row = conn.execute("select value from settings where key = 'listing_quiet_days'").fetchone()
    quiet_days = int(row["value"]) if row else 135
    listings = conn.execute(
        """select id, bbl, alert_status, status, first_seen, last_seen, history, ended_on, ended_reason,
                  sold_price, ask_at_sale, estimate_at_listing from listings"""
    ).fetchall()
    bbls = [l["bbl"] for l in listings if l["bbl"]]
    deeds: dict[str, list] = {}
    for r in conn.execute("select bbl, happened_on, amount from unit_events where kind = 'deed' and bbl = any(%s)", (bbls,)):
        deeds.setdefault(r["bbl"], []).append((r["happened_on"], float(r["amount"]) if r["amount"] is not None else None))
    sales: dict[str, list] = {}
    for r in conn.execute("select bbl, sale_date, price from sales where not excluded and bbl = any(%s)", (bbls,)):
        sales.setdefault(r["bbl"], []).append((r["sale_date"], float(r["price"])))
    estimates = {
        r["subject_id"]: r
        for r in conn.execute(
            """select subject_id, predicted_price, method, as_of from predictions
               where kind = 'live' and subject_kind = 'unit' and subject_id = any(%s)""",
            (bbls,),
        )
    }

    counts = {"sold": 0, "withdrawn": 0, "changed": 0}
    for l in listings:
        out = decide(l["alert_status"], l["first_seen"], l["last_seen"], l["history"] or [],
                     deeds.get(l["bbl"], []), sales.get(l["bbl"], []), quiet_days, today)
        counts["sold"] += out["status"] == "sold"
        counts["withdrawn"] += out["ended_reason"] == "quiet"
        current = {k: l[k] for k in ("status", "ended_on", "ended_reason", "sold_price", "ask_at_sale")}
        current["sold_price"] = float(current["sold_price"]) if current["sold_price"] is not None else None
        current["ask_at_sale"] = float(current["ask_at_sale"]) if current["ask_at_sale"] is not None else None
        if out != current:
            conn.execute(
                """update listings set status = %(status)s, ended_on = %(ended_on)s, ended_reason = %(ended_reason)s,
                          sold_price = %(sold_price)s, ask_at_sale = %(ask_at_sale)s where id = %(id)s""",
                {**out, "id": l["id"]},
            )
            counts["changed"] += 1
        # The estimate while the unit was on the market, kept once and never after it sells:
        # by then the live estimate includes the sale itself.
        e = estimates.get(l["bbl"])
        if l["estimate_at_listing"] is None and e and e["predicted_price"] is not None and out["ended_on"] is None:
            conn.execute(
                "update listings set estimate_at_listing = %s, estimate_method = %s, estimate_as_of = %s where id = %s",
                (e["predicted_price"], e["method"], e["as_of"], l["id"]),
            )
    return counts
