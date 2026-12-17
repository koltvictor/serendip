"""Turn alert emails into listings.

Each email is read once. What it said goes into facts (append-only, linked to the email);
the listings table is rebuilt from those facts for every listing an email touched, then
every listing is matched to a building and unit in the city records.
"""

from __future__ import annotations

import logging
import os
import re
from dataclasses import asdict
from datetime import date, datetime, timedelta

from psycopg.types.json import Jsonb

from ..city.parse import address_key
from ..db import connect, get_state, set_state
from . import ai_read, outcomes
from .read import READER_VERSION, SITES, Reading, clean_unit, read_alert, split_address, unit_key

log = logging.getLogger("serendip.listings")
RECORDED_BY = f"listing-reader-v{READER_VERSION}"

_STATUS = {"in_contract": "in_contract", "sold": "sold", "off_market": "off_market"}

_ORDINALS = {"FIRST": "1", "SECOND": "2", "THIRD": "3", "FOURTH": "4", "FIFTH": "5", "SIXTH": "6",
             "SEVENTH": "7", "EIGHTH": "8", "NINTH": "9", "TENTH": "10", "ELEVENTH": "11", "TWELFTH": "12"}


def street_key(street: str | None) -> str:
    """address_key after the spellings listings and city records disagree on:
    "Fifth Avenue" / "5 AVENUE" / "5TH AVENUE", "Avenue of the Americas" / "6 AVENUE", "Saint" / "ST"."""
    s = (street or "").upper()
    s = re.sub(r"\bAVENUE OF THE AMER\w*", "6 AVENUE", s)
    s = re.sub(r"\b(" + "|".join(_ORDINALS) + r")\b", lambda m: _ORDINALS[m.group(1)], s)
    s = re.sub(r"\bSAINT\b", "ST", s)
    return address_key(s)


def listing_key(street: str, unit: str | None) -> str:
    return f"{street_key(street)}|{unit_key(unit)}"


def run(database_url: str, storage, reread_failed: bool = False) -> dict:
    counts = {"read": 0, "listings": 0, "ignored": 0, "unreadable": 0, "errors": 0, "ai_read": 0}
    ai_on = ai_read.available()
    ai_left = 0
    statuses = ["archived", "failed"] if reread_failed else ["archived"]
    domains = "|".join(re.escape(d) for d in SITES)
    touched: set[str] = set()
    with connect(database_url) as conn:
        docs = conn.execute(
            # New mail, mail from a site we couldn't read before and now can, and alerts an older reader
            # version read (or failed on): each is read again once per new version. Facts only add up,
            # and a listing is rebuilt from all of them, so a second reading never double counts a price.
            f"""select id, storage_key, received_at, meta->>'header_date' as header_date, parse_status,
                       meta -> 'reader' as reader
                from documents
                where source = 'email'
                  and (parse_status = any(%s)
                       or (parse_status = 'ignored' and meta #>> '{{reader,why}}' = 'sender'
                           and split_part(sender, '@', 2) ~ '({domains})$')
                       or (parse_status in ('parsed', 'failed') and meta #>> '{{reader,why}}' in ('listings', 'unreadable')
                           and coalesce(meta #>> '{{reader,version}}', '1') <> %s)
                       -- mail from no listing site, and a site's newsletters its alert reader doesn't know:
                       -- read once by the AI reader when it's on
                       or (%s and parse_status = 'ignored' and meta #>> '{{reader,why}}' in ('sender', 'not_alert')
                           and coalesce(meta #>> '{{reader,ai}}', '') <> %s))
                order by received_at""",
            (statuses, READER_VERSION, ai_on, ai_read.AI_READER_VERSION),
        ).fetchall()
        if ai_on:
            ai_left = _ai_budget(conn)
        for doc in docs:
            ai_tried = False
            try:
                raw = storage.get(doc["storage_key"])
                reading = read_alert(raw)
                if reading.why in ("sender", "not_alert") and ai_on and ai_read.account_mail(raw):
                    ai_tried = True  # account mail is never sent out; marked so it isn't picked up again
                elif reading.why in ("sender", "not_alert") and ai_on and ai_left > 0:
                    ai_tried = True
                    try:
                        reading = ai_read.read(raw, reading.source if reading.why == "not_alert" else "forward")
                        counts["ai_read"] += 1
                        ai_left -= 1
                        _spend_ai(conn)
                    except ai_read.Unavailable as exc:  # the API is down or the key or model is wrong: next run
                        log.warning("AI reader unavailable (document %s): %s", doc["id"], exc)
                        counts["ai_errors"] = counts.get("ai_errors", 0) + 1
                        ai_left, ai_tried = 0, False
                    except Exception as exc:  # this email: marked so it never blocks the rest, and counted
                        why = str(exc) if isinstance(exc, ai_read.Unreadable) else f"{type(exc).__name__}: {exc}"
                        log.warning("AI reader couldn't read document %s: %s", doc["id"], why)
                        counts["ai_errors"] = counts.get("ai_errors", 0) + 1
                        ai_left -= 1
                        _spend_ai(conn)
                        reading = Reading(source=reading.source, alert=False, observations=[], why=reading.why,
                                          note=f"The AI reader couldn't read it: {why}"[:300])
            except Exception as exc:  # a broken email never stops the rest
                log.exception("Couldn't read document %s", doc["id"])
                if doc["parse_status"] == "parsed":
                    # A second reading that fails keeps the first one's listings; it isn't tried again.
                    _mark(conn, doc["id"], "parsed", {**(doc["reader"] or {}), "reread_error": f"{type(exc).__name__}"})
                else:
                    _mark(conn, doc["id"], "failed", {"why": "error", "note": f"{type(exc).__name__}: {exc}"})
                counts["errors"] += 1
                conn.commit()
                continue
            when = datetime.fromisoformat(doc["header_date"]) if doc["header_date"] else doc["received_at"]
            for o in reading.observations:
                key = listing_key(o.street, o.unit)
                conn.execute(
                    """insert into facts (subject_kind, subject_id, field, value, document_id, effective_at, recorded_by)
                       values ('listing', %s, 'observed', %s, %s, %s, %s)""",
                    (key, Jsonb(asdict(o)), doc["id"], when, RECORDED_BY),
                )
                touched.add(key)
            status = "parsed" if reading.observations else "failed" if reading.why == "unreadable" else "ignored"
            _mark(conn, doc["id"], status, {
                "why": reading.why, "note": reading.note, "site": reading.source,
                "listings": len(reading.observations),
                **({"ai": ai_read.AI_READER_VERSION} if ai_tried else {}),
            })
            counts["read"] += 1
            counts["listings"] += len(reading.observations)
            counts["ignored"] += status == "ignored"
            counts["unreadable"] += status == "failed"
            conn.commit()

        touched |= repair_keys(conn)
        for key in touched:
            refresh(conn, key)
        counts["matched"] = match_all(conn)
        # Serendip values condos only. A listing its site calls a co-op is dropped, unless city records have
        # its building as a condo (a site's label can be wrong). What the alerts said stays as facts.
        counts["co_ops_dropped"] = conn.execute(
            "delete from listings where home_type = 'co-op' and match = 'none'").rowcount
        counts["elsewhere_dropped"] = drop_elsewhere(conn)
        counts.update(outcomes.apply(conn))
        conn.commit()
    return counts


AI_PER_RUN = 25


def _ai_budget(conn) -> int:
    """How many more emails the AI reader may read in this run: AI_READS_PER_DAY a day, AI_PER_RUN a run."""
    per_day = int(os.environ.get("AI_READS_PER_DAY", "100"))
    used = get_state(conn, f"ai_reads:{date.today().isoformat()}", 0) or 0
    return max(0, min(AI_PER_RUN, per_day - int(used)))


def _spend_ai(conn) -> None:
    key = f"ai_reads:{date.today().isoformat()}"
    set_state(conn, key, int(get_state(conn, key, 0) or 0) + 1)


def _mark(conn, doc_id: int, status: str, reader: dict) -> None:
    reader = {**reader, "version": READER_VERSION}
    conn.execute(
        "update documents set parse_status = %s, meta = meta || jsonb_build_object('reader', %s::jsonb) where id = %s",
        (status, Jsonb(reader), doc_id),
    )


def refresh(conn, key: str) -> None:
    """Rebuild one listing from everything every alert has said about it."""
    rows = conn.execute(
        """select value, effective_at from facts
           where subject_kind = 'listing' and subject_id = %s and field = 'observed'
           order by effective_at, id""",
        (key,),
    ).fetchall()
    if not rows:
        return
    latest: dict = {}
    spellings: dict[str, int] = {}
    sources: dict = {}
    history: list[dict] = []
    status = "active"
    # An alert can say when the listing started ("Listed on Sep 15, 2026"): days on the market count from
    # there, not from the first alert we happened to get.
    stated = [r["value"]["listed_on"] for r in rows if r["value"].get("listed_on")]
    listed_at = datetime.fromisoformat(min(stated) + "T12:00:00-05:00") if stated else None
    first_seen = min(rows[0]["effective_at"], listed_at) if listed_at else rows[0]["effective_at"]
    struck: list[tuple[int, datetime, str]] = []
    for row in rows:
        o, at = row["value"], row["effective_at"]
        if o.get("was_price") and o["was_price"] != o.get("price"):
            struck.append((o["was_price"], at, o["source"]))
        for field in ("street", "unit", "beds", "baths", "sqft", "home_type"):
            if o.get(field) is not None:
                latest[field] = o[field]
        if o.get("unit"):
            spellings[o["unit"]] = spellings.get(o["unit"], 0) + 1
        if o.get("price") and (not history or history[-1]["price"] != o["price"]):
            history.append({"at": at.isoformat(), "price": o["price"], "source": o["source"]})
        if o["event"] in _STATUS:
            status = _STATUS[o["event"]]
        elif o["event"] in ("new", "back_on_market", "price_change"):
            status = "active"
        site = sources.setdefault(o["source"], {"first_seen": at.isoformat()})
        site.update({"last_seen": at.isoformat(), "url": o.get("url") or site.get("url"),
                     "id": o.get("source_id") or site.get("id")})
    history = with_struck_prices(history, struck, listed_at)
    conn.execute(
        """insert into listings (key, street_address, unit_label, ask_price, first_price, beds, baths, sqft, home_type,
                                 status, alert_status, first_seen, last_seen, price_changed_at, sources, history, updated_at)
           values (%(key)s, %(street)s, %(unit)s, %(ask)s, %(first)s, %(beds)s, %(baths)s, %(sqft)s, %(home_type)s,
                   %(status)s, %(status)s, %(first_seen)s, %(last_seen)s, %(changed)s, %(sources)s, %(history)s, now())
           on conflict (key) do update set
             street_address = excluded.street_address, unit_label = excluded.unit_label,
             ask_price = excluded.ask_price, first_price = excluded.first_price, beds = excluded.beds,
             baths = excluded.baths, sqft = excluded.sqft, home_type = excluded.home_type,
             alert_status = excluded.alert_status, first_seen = excluded.first_seen, last_seen = excluded.last_seen,
             price_changed_at = excluded.price_changed_at, sources = excluded.sources,
             history = excluded.history, updated_at = now()""",
        {
            # The unit as most sites write it ("2B" over Citysnap's "2-B"); ties go to the latest.
            "key": key, "street": latest["street"],
            "unit": max(reversed(list(spellings)), key=spellings.get) if spellings else None,
            "ask": history[-1]["price"] if history else None, "first": history[0]["price"] if history else None,
            "beds": latest.get("beds"), "baths": latest.get("baths"), "sqft": latest.get("sqft"),
            "home_type": latest.get("home_type"), "status": status,
            "first_seen": first_seen, "last_seen": rows[-1]["effective_at"],
            "changed": history[-1]["at"] if len(history) > 1 else None,
            "sources": Jsonb(sources), "history": Jsonb(history),
        },
    )


def with_struck_prices(history: list[dict], struck: list[tuple], listed_at: datetime | None) -> list[dict]:
    """A cut shows the old price struck through. One we never saw ourselves goes in just before the alert
    that showed it, or at the listing date when it is older than anything we saw."""
    out = list(history)
    for was, at, source in struck:
        if any(h["price"] == was and datetime.fromisoformat(h["at"]) < at for h in out):
            continue
        earliest = min((datetime.fromisoformat(h["at"]) for h in out), default=at)
        when = listed_at if listed_at and listed_at < earliest else min(earliest, at) - timedelta(seconds=1)
        out.append({"at": when.isoformat(), "price": was, "source": source, "stated": True})
    out.sort(key=lambda h: datetime.fromisoformat(h["at"]))
    collapsed: list[dict] = []
    for h in out:
        if not collapsed or collapsed[-1]["price"] != h["price"]:
            collapsed.append(h)
    return collapsed


KEY_VERSION = "2"  # 2: "##49E", "#PENTHOUSE-NO" and a bare "PENTHOUSE-NO" split from the street


def repair_keys(conn) -> set[str]:
    """Once per KEY_VERSION: re-split the street and unit of every listing fact with today's rules. A fact
    filed under a wrong key ("111 Murray St. ##49E") is copied to the right one (facts are append-only: the
    original stays, marked by the copy's repaired_from), and the listing under the wrong key goes.
    The email's own words (the label) are unchanged; only our reading of the address is. Returns keys to rebuild."""
    if get_state(conn, "listing_keys") == KEY_VERSION:
        return set()
    rows = conn.execute("""select id, subject_id, value, document_id, effective_at from facts
                           where subject_kind = 'listing' and field = 'observed'""").fetchall()
    copied = {int(r["value"]["repaired_from"]) for r in rows if r["value"].get("repaired_from")}
    touched: set[str] = set()
    moved: dict[str, bool] = {}  # old key -> every one of its facts moved
    for f in rows:
        o = f["value"]
        street, unit_in_street = split_address(o.get("street") or "")
        unit = clean_unit(o.get("unit")) or unit_in_street
        key = listing_key(street, unit)
        if key == f["subject_id"] or o.get("repaired_from"):
            moved[f["subject_id"]] = False
            continue
        moved.setdefault(f["subject_id"], True)
        if f["id"] not in copied:
            conn.execute(
                """insert into facts (subject_kind, subject_id, field, value, document_id, effective_at, recorded_by)
                   values ('listing', %s, 'observed', %s, %s, %s, %s)""",
                (key, Jsonb({**o, "street": street, "unit": unit, "repaired_from": f["id"]}), f["document_id"],
                 f["effective_at"], f"{RECORDED_BY} (address re-read)"))
        touched.add(key)
    for old, all_moved in moved.items():
        if all_moved:
            conn.execute("delete from listings where key = %s", (old,))
    set_state(conn, "listing_keys", KEY_VERSION)
    return touched


_BUILDING_NAME = re.compile(r"(LOFTS?|CONDOMINIUMS?|CONDOS?|RESIDENCES?|THERESIDENCES)$")
_STREET_TYPE = re.compile(r"(ST|AVENUE|AVE|PLACE|PL|SLIP|ALLEY|PLAZA|SQ|ROW|LN|WAY|BLVD|DR|TER)$")


def _street_name(key: str) -> str:
    """ "111MURRAYST" -> "MURRAYST"; "18-20PINEST" -> "PINEST"."""
    return re.sub(r"^[\d-]+", "", key)


def drop_elsewhere(conn) -> int:
    """Drop listings on a street none of our condos is on (355 West 39th Street, from a broker's blast
    that didn't name the neighborhood). What the emails said stays as facts."""
    def bare(street: str | None) -> str:  # "355 West 39th Street" -> "WEST39"; "59 John Lofts" -> "JOHNLOFTS"
        return _STREET_TYPE.sub("", _street_name(street_key(street)))

    ours = {bare(a) for (a,) in conn.execute(
        "select unnest(array_append(coalesce(addresses, '{}'), address)) from buildings").fetchall() if a}
    ours.discard("")

    def on_our_streets(name: str) -> bool:
        # The same street, or ours with words after it ("JOHN" + "LOFTS"); a number after it is another street.
        return any(name == n or (name.startswith(n) and name[len(n)].isalpha()) for n in ours)

    gone = 0
    for row in conn.execute("select id, street_address from listings where match = 'none'").fetchall():
        name = bare(row["street_address"])
        if name and not on_our_streets(name):
            conn.execute("delete from listings where id = %s", (row["id"],))
            gone += 1
    return gone


def match_all(conn) -> int:
    """Match every listing to a building and unit. Cheap enough to redo each run, so a building the
    city refresh adds later picks up its listings without anything else happening."""
    exact: dict[str, int] = {}
    ranges: dict[str, list[tuple[int, int, int]]] = {}
    for b in conn.execute("select id, address, addresses from buildings").fetchall():
        for a in {b["address"], *(b["addresses"] or [])}:
            if not a:
                continue
            k = street_key(a)
            exact.setdefault(k, b["id"])
            m = re.match(r"^(\d+)-(\d+)(\D.*)$", k)
            if m:
                ranges.setdefault(m.group(3), []).append((int(m.group(1)), int(m.group(2)), b["id"]))

    units: dict[int, dict[str, str]] = {}
    for u in conn.execute("select bbl, building_id, unit_label from units where unit_label is not null").fetchall():
        units.setdefault(u["building_id"], {}).setdefault(unit_key(u["unit_label"]), u["bbl"])

    matched = 0
    for row in conn.execute("select id, key, street_address, unit_label, building_id, bbl, match from listings").fetchall():
        k = street_key(row["street_address"])
        building = exact.get(k)
        if building is None and _BUILDING_NAME.search(k):
            # "59 John Lofts": a building's name in place of its street; the number and street name decide.
            base = _BUILDING_NAME.sub("", k)
            hits = {b for key, b in exact.items() if _STREET_TYPE.sub("", key) == base}
            building = hits.pop() if len(hits) == 1 else None
        if building is None:
            m = re.match(r"^(\d+)(\D.*)$", k)
            if m:
                n = int(m.group(1))
                # "99-101 Wall" covers 99 and 101: same side of the street only (odd or even).
                building = next((b for lo, hi, b in ranges.get(m.group(2), [])
                                 if lo <= n <= hi and n % 2 == lo % 2), None)
        bbl = units.get(building, {}).get(unit_key(row["unit_label"])) if building and row["unit_label"] else None
        match = "unit" if bbl else "building" if building else "none"
        matched += match == "unit"
        if (building, bbl, match) != (row["building_id"], row["bbl"], row["match"]):
            conn.execute("update listings set building_id = %s, bbl = %s, match = %s where id = %s",
                         (building, bbl, match, row["id"]))
    return matched
