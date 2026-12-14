"""Weekly refresh of city records for the version 1 neighborhoods.

1. DOF sales (annualized + rolling) for condo units in scope.
2. DOF property values: each unit's square footage, class, condo building and market value.
3. ACRIS deeds on those units: document type, recording date, share transferred, lots covered.
4. ACRIS parties, reduced to flags (developer, executor, foreclosure, same party, owner outside NYC).
5. Upsert buildings, units and sales, each sale with its flags and the date it became public.

A full refresh takes a few minutes and keeps the code simple; nothing is incremental.
"""

from __future__ import annotations

import collections
import logging
from datetime import date, timedelta

from ..db import connect
from . import socrata
from .parse import (
    CORRECTION_TYPES,
    DEED_TYPES,
    EXCLUDING,
    NEIGHBORHOODS,
    NOMINAL_MAX,
    OUTLIER_HIGH,
    OUTLIER_LOW,
    UNIT_CLASSES,
    floor_and_line,
    label_from_address,
    distinct_addresses,
    party_flags,
    scope_where,
    street_address,
    unit_bbl,
)

log = logging.getLogger("serendip.city")
MATCH_WINDOW_DAYS = 45
DEVELOPER_MIN_UNITS = 3


def _d(value: str | None) -> date | None:
    return date.fromisoformat(value[:10]) if value else None


def _num(value: str | None) -> float:
    try:
        return float((value or "0").replace(",", ""))
    except ValueError:
        return 0.0


def _mode(values):
    values = [v for v in values if v not in (None, "", 0)]
    return collections.Counter(values).most_common(1)[0][0] if values else None


def fetch_sales() -> tuple[list[dict], dict[int, str]]:
    nb = socrata.in_list(NEIGHBORHOODS)
    cls = socrata.in_list(UNIT_CLASSES)
    annual = list(socrata.rows(
        socrata.SALES_ANNUAL,
        f"borough='1' AND ({scope_where()}) AND building_class_at_time_of in({cls})",
        "block,lot,neighborhood,apartment_number,address,building_class_at_time_of,sale_price,sale_date",
    ))
    block_nb: dict[int, collections.Counter] = collections.defaultdict(collections.Counter)
    for r in annual:
        block_nb[int(r["block"])][r["neighborhood"]] += 1
    blocks = {b: c.most_common(1)[0][0] for b, c in block_nb.items()}
    rolling = [
        r for r in socrata.rows(
            socrata.SALES_ROLLING,
            f"borough='1' AND neighborhood in({nb}) AND building_class_at_time_of in({cls})",
            "block,lot,neighborhood,address,building_class_at_time_of,sale_price,sale_date",
        )
        if int(r["block"]) in blocks
    ]
    out, seen = [], set()
    for source, group in (("dof_annual", annual), ("dof_rolling", rolling)):
        for r in group:
            bbl = unit_bbl(r["block"], r["lot"])
            key = (bbl, r["sale_date"][:10], _num(r["sale_price"]))
            if key in seen:
                continue
            seen.add(key)
            out.append({
                "bbl": bbl, "block": int(r["block"]), "lot": int(r["lot"]),
                "sale_date": _d(r["sale_date"]), "price": key[2], "source": source,
                "building_class": r["building_class_at_time_of"],
                "label": (r.get("apartment_number") or "").strip() or label_from_address(r.get("address")),
                "street_address": street_address(r.get("address")),
            })
    log.info("DOF sales: %d annual, %d rolling, %d unique, %d blocks", len(annual), len(rolling), len(out), len(blocks))
    return out, blocks


def fetch_units(blocks: dict[int, str]) -> dict[str, dict]:
    latest: dict[str, dict] = {}
    block_list = sorted(blocks)
    cls = socrata.in_list(UNIT_CLASSES)
    for i in range(0, len(block_list), 40):
        chunk = socrata.in_list(block_list[i:i + 40])
        for r in socrata.rows(
            socrata.PROPERTY_VALUES,
            f"boro='1' AND block in({chunk}) AND period='3' AND bldg_class in({cls})",
            "parid,block,lot,year,curmkttot,gross_sqft,condo_number,bldg_class,yrbuilt,bld_story,housenum_lo,street_name",
        ):
            bbl = unit_bbl(r["block"], r["lot"])
            if bbl not in latest or int(r["year"]) > latest[bbl]["fy"]:
                latest[bbl] = {
                    "bbl": bbl, "block": int(r["block"]), "lot": int(r["lot"]), "fy": int(r["year"]),
                    "market_value": _num(r["curmkttot"]) or None, "sqft": _num(r["gross_sqft"]) or None,
                    "condo_number": (r.get("condo_number") or "").strip() or None, "unit_class": r["bldg_class"],
                    "year_built": int(_num(r.get("yrbuilt"))) or None, "stories": _num(r.get("bld_story")) or None,
                    "address": " ".join(x for x in ((r.get("housenum_lo") or "").strip(), (r.get("street_name") or "").strip()) if x) or None,
                }
    log.info("DOF unit values: %d units", len(latest))
    return latest


def fetch_billing_lots(blocks: dict[int, str]) -> dict[str, dict]:
    """Year built and floors from each condo's billing lot (class R0); the unit lots often leave them blank."""
    out: dict[str, dict] = {}
    block_list = sorted(blocks)
    for i in range(0, len(block_list), 40):
        chunk = socrata.in_list(block_list[i:i + 40])
        for r in socrata.rows(
            socrata.PROPERTY_VALUES,
            f"boro='1' AND block in({chunk}) AND period='3' AND bldg_class='R0'",
            "condo_number,year,yrbuilt,bld_story",
        ):
            condo = (r.get("condo_number") or "").strip()
            if not condo or (condo in out and int(r["year"]) <= out[condo]["fy"]):
                continue
            out[condo] = {"fy": int(r["year"]), "year_built": int(_num(r.get("yrbuilt"))) or None,
                          "stories": _num(r.get("bld_story")) or None}
    log.info("DOF billing lots: %d buildings", len(out))
    return out


def fetch_deeds(blocks: dict[int, str], unit_lots: set[tuple[int, int]]):
    """Returns (deeds by unit lot, lot count per document, unit label per lot)."""
    docs_by_lot: dict[tuple[int, int], list[str]] = collections.defaultdict(list)
    lots_by_doc: dict[str, set] = collections.defaultdict(set)
    label_by_lot: dict[tuple[int, int], collections.Counter] = collections.defaultdict(collections.Counter)
    partial_lot: dict[tuple[str, tuple[int, int]], str] = {}
    block_list = sorted(blocks)
    for i in range(0, len(block_list), 60):
        chunk = socrata.in_list(block_list[i:i + 60])
        for r in socrata.rows(socrata.ACRIS_LEGALS, f"borough='1' AND block in({chunk})", "document_id,block,lot,partial_lot,unit"):
            key = (int(r["block"]), int(r["lot"]))
            lots_by_doc[r["document_id"]].add(key)
            if key in unit_lots:
                docs_by_lot[key].append(r["document_id"])
                partial_lot[(r["document_id"], key)] = r.get("partial_lot") or ""
                if r.get("unit"):
                    label_by_lot[key][r["unit"].strip()] += 1
    wanted = {d for docs in docs_by_lot.values() for d in docs}
    masters: dict[str, dict] = {}
    for r in socrata.rows(
        socrata.ACRIS_MASTER,
        f"recorded_borough='1' AND doc_type in({socrata.in_list(DEED_TYPES)}) AND document_date >= '2015-01-01'",
        "document_id,doc_type,document_date,document_amt,recorded_datetime,percent_trans",
    ):
        if r["document_id"] in wanted:
            masters[r["document_id"]] = {
                "doc_type": r["doc_type"], "document_date": _d(r["document_date"]),
                "amount": _num(r["document_amt"]), "recorded_date": _d(r["recorded_datetime"]),
                "percent": _num(r["percent_trans"]),
            }
    deeds_by_lot = {
        lot: [(d, masters[d], partial_lot.get((d, lot), "")) for d in docs if d in masters]
        for lot, docs in docs_by_lot.items()
    }
    log.info("ACRIS: %d documents on unit lots, %d deeds", len(wanted), len(masters))
    return deeds_by_lot, {d: len(v) for d, v in lots_by_doc.items()}, label_by_lot


def match_deed(sale: dict, deeds: list) -> tuple | None:
    best = None
    for doc_id, m, part in deeds:
        if not m["document_date"]:
            continue
        days = abs((m["document_date"] - sale["sale_date"]).days)
        if days > MATCH_WINDOW_DAYS:
            continue
        score = days + (0 if abs(m["amount"] - sale["price"]) <= max(1.0, 0.01 * sale["price"]) else 30)
        if best is None or score < best[0]:
            best = (score, doc_id, m, part)
    return best[1:] if best else None


def fetch_party_flags(conn, doc_ids: set[str]) -> dict[str, dict]:
    known = {r["document_id"]: r for r in conn.execute(
        "select * from acris_doc_flags where document_id = any(%s)", (list(doc_ids),)
    )}
    missing = sorted(doc_ids - set(known))
    for i in range(0, len(missing), 250):
        chunk = missing[i:i + 250]
        parties: dict[str, dict[str, list]] = collections.defaultdict(lambda: {"1": [], "2": []})
        for r in socrata.rows(
            socrata.ACRIS_PARTIES, f"document_id in({socrata.in_list(chunk)})",
            "document_id,party_type,name,state,zip",
        ):
            if r["party_type"] in ("1", "2"):
                parties[r["document_id"]][r["party_type"]].append(r)
        for doc_id in chunk:
            f = party_flags(parties[doc_id]["1"], parties[doc_id]["2"])
            conn.execute(
                """
                insert into acris_doc_flags (document_id, grantor_keys, executor, referee, same_party, grantee_outside_nyc)
                values (%s, %s, %s, %s, %s, %s) on conflict (document_id) do nothing
                """,
                (doc_id, f["grantor_keys"], f["executor"], f["referee"], f["same_party"], f["grantee_outside_nyc"]),
            )
            known[doc_id] = {"document_id": doc_id, **f}
        conn.commit()
    log.info("Party flags: %d cached, %d fetched", len(doc_ids) - len(missing), len(missing))
    return known


def run(database_url: str) -> dict:
    sales, blocks = fetch_sales()
    units = fetch_units(blocks)
    billing_lots = fetch_billing_lots(blocks)
    unit_lots = {(u["block"], u["lot"]) for u in units.values()}
    deeds_by_lot, lots_per_doc, legal_labels = fetch_deeds(blocks, unit_lots)

    matched: dict[int, tuple] = {}
    for i, s in enumerate(sales):
        m = match_deed(s, deeds_by_lot.get((s["block"], s["lot"]), []))
        if m:
            matched[i] = m

    with connect(database_url) as conn:
        flags_by_doc = fetch_party_flags(conn, {m[0] for m in matched.values()})

        # Developer = an entity grantor on deeds for at least N units of the same building.
        grantor_units: dict[tuple, set] = collections.defaultdict(set)
        for i, (doc_id, _m, _p) in matched.items():
            u = units.get(sales[i]["bbl"])
            if u and u["condo_number"]:
                for k in flags_by_doc[doc_id]["grantor_keys"]:
                    grantor_units[(u["condo_number"], k)].add(sales[i]["bbl"])

        # Buildings
        by_condo: dict[str, list] = collections.defaultdict(list)
        for u in units.values():
            if u["condo_number"] and u["block"] in blocks:
                by_condo[u["condo_number"]].append(u)
        sale_addresses: dict[str, set] = collections.defaultdict(set)
        for s in sales:
            if s.get("street_address"):
                sale_addresses[s["bbl"]].add(s["street_address"])
        building_ids: dict[str, int] = {}
        for condo, us in by_condo.items():
            nb = NEIGHBORHOODS[blocks[us[0]["block"]]]
            primary = _mode(u["address"] for u in us)
            addresses = distinct_addresses(
                [primary, *(u["address"] for u in us), *(a for u in us for a in sorted(sale_addresses.get(u["bbl"], ())))]
            )
            billing = billing_lots.get(condo, {})
            row = conn.execute(
                """
                insert into buildings (condo_number, address, addresses, block, neighborhood, year_built, stories,
                                       residential_units, updated_at)
                values (%s, %s, %s, %s, %s, %s, %s, %s, now())
                on conflict (condo_number) do update set
                  address = excluded.address, addresses = excluded.addresses, block = excluded.block,
                  neighborhood = excluded.neighborhood,
                  year_built = excluded.year_built, stories = excluded.stories,
                  residential_units = excluded.residential_units, updated_at = now()
                returning id
                """,
                (condo, primary, addresses, us[0]["block"], nb,
                 _mode(u["year_built"] for u in us) or billing.get("year_built"),
                 max((u["stories"] or 0) for u in us) or billing.get("stories"), len(us)),
            ).fetchone()
            building_ids[condo] = row["id"]

        # Units
        label_by_bbl: dict[str, str] = {}
        for s in sorted(sales, key=lambda s: s["sale_date"]):
            if s["label"]:
                label_by_bbl[s["bbl"]] = s["label"]
        outside_by_bbl: dict[str, bool | None] = {}
        for i in sorted(matched, key=lambda i: sales[i]["sale_date"]):
            outside_by_bbl[sales[i]["bbl"]] = flags_by_doc[matched[i][0]]["grantee_outside_nyc"]
        unit_rows = []
        for u in units.values():
            if u["condo_number"] not in building_ids:
                continue
            legal = legal_labels.get((u["block"], u["lot"]))
            label = label_by_bbl.get(u["bbl"]) or (legal.most_common(1)[0][0] if legal else None)
            floor, line = floor_and_line(label)
            unit_rows.append(
                (u["bbl"], building_ids[u["condo_number"]], u["block"], u["lot"], label, floor, line, u["sqft"],
                 u["unit_class"], u["market_value"], u["fy"], outside_by_bbl.get(u["bbl"])))
        conn.cursor().executemany(
                """
                insert into units (bbl, building_id, block, lot, unit_label, floor, line, sqft, unit_class,
                                   market_value, market_value_fy, owner_outside_nyc, updated_at)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())
                on conflict (bbl) do update set
                  building_id = excluded.building_id, unit_label = excluded.unit_label, floor = excluded.floor,
                  line = excluded.line, sqft = case when units.sqft_source = 'dof' then excluded.sqft else units.sqft end,
                  unit_class = excluded.unit_class, market_value = excluded.market_value,
                  market_value_fy = excluded.market_value_fy, owner_outside_nyc = excluded.owner_outside_nyc,
                  updated_at = now()
                """,
                unit_rows,
        )
        n_units = len(unit_rows)
        conn.commit()

        # Sales
        counts = collections.Counter()
        sale_rows = []
        for i, s in enumerate(sales):
            u = units.get(s["bbl"])
            if not u or u["condo_number"] not in building_ids:
                counts["skipped_no_unit"] += 1
                continue
            flags: list[str] = []
            doc_id = doc_type = recorded = None
            if s["price"] <= NOMINAL_MAX:
                flags.append("nominal")
            m = matched.get(i)
            if m:
                doc_id, deed, part = m
                doc_type, recorded = deed["doc_type"], deed["recorded_date"]
                pf = flags_by_doc[doc_id]
                if 0 < deed["percent"] < 100 or part == "P":
                    flags.append("partial")
                if lots_per_doc.get(doc_id, 1) > 1:
                    flags.append("multi_lot")
                if doc_type in CORRECTION_TYPES:
                    flags.append("correction")
                if pf["same_party"]:
                    flags.append("same_party")
                if pf["referee"]:
                    flags.append("referee")
                if pf["executor"]:
                    flags.append("executor")
                if any(len(grantor_units[(u["condo_number"], k)]) >= DEVELOPER_MIN_UNITS for k in pf["grantor_keys"]):
                    flags.append("developer")
            elif "nominal" not in flags:
                flags.append("no_deed")  # usually a developer sale recorded before units got their own lots
            known = recorded or (s["sale_date"] + timedelta(days=30))
            sale_rows.append([s["bbl"], s["sale_date"], s["price"], s["source"], s["building_class"], doc_id, doc_type,
                              recorded, known, flags, u])

        # Prices far outside the building's range are data errors or non-market deals.
        psf_by_condo = collections.defaultdict(list)
        for r in sale_rows:
            u, flags = r[10], r[9]
            if u["sqft"] and not any(f in EXCLUDING for f in flags):
                psf_by_condo[u["condo_number"]].append(r[2] / u["sqft"])
        medians = {c: sorted(v)[len(v) // 2] for c, v in psf_by_condo.items() if len(v) >= 3}
        for r in sale_rows:
            u, flags = r[10], r[9]
            m = medians.get(u["condo_number"])
            if m and u["sqft"] and not any(f in EXCLUDING for f in flags):
                ratio = r[2] / u["sqft"] / m
                if ratio < OUTLIER_LOW or ratio > OUTLIER_HIGH:
                    flags.append("outlier")
            excluded = any(f in EXCLUDING for f in flags)
            r[10] = excluded
            counts["sales"] += 1
            counts["excluded" if excluded else "usable"] += 1
            for f in flags:
                counts[f] += 1
        conn.cursor().executemany(
                """
                insert into sales (bbl, sale_date, price, source, building_class, acris_document_id, doc_type,
                                   recorded_date, known_date, flags, excluded)
                values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                on conflict (bbl, sale_date, price) do update set
                  acris_document_id = excluded.acris_document_id, doc_type = excluded.doc_type,
                  recorded_date = excluded.recorded_date, known_date = excluded.known_date,
                  flags = excluded.flags, excluded = excluded.excluded
                """,
                sale_rows,
        )
        conn.commit()

    return {"buildings": len(building_ids), "units": n_units, "deeds_matched": len(matched), **counts}
