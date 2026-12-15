"""Public checks on each building, and the tax breaks on each unit, from NYC Open Data.

- PLUTO: the condo's billing lot, flood zone flags, landmark and historic district, and for every lot on
  the same block how much zoning lets it build against what is built there now.
- Building footprints: the building ids (BINs) that Buildings Department records use.
- DOB violations, ECB violations (penalties owed) and facade inspection filings.
- Energy reports (Local Law 84), turned into a Local Law 97 estimate with the law's own coefficients.
- Property exemptions: 421-a, J-51, 421-g and the like, which stay with a unit when it sells.

No names are fetched: not owners, not people named on violations, not exemption holders. Personal
exemptions (veterans, seniors, STAR) are filtered out in the query itself.

Each check carries a level: "watch" (could cost money or limit a deal), "note" (worth knowing),
"clear" (looked, nothing found) or "unknown" (no data). The pages turn these into words.
"""

from __future__ import annotations

import collections
import logging
import re
from datetime import date

from psycopg.types.json import Jsonb

from ..db import connect
from . import socrata

log = logging.getLogger("serendip.checks")

RECENT_YEARS = 5

# Local Law 97, multifamily housing. Limits in tCO2e per sq ft; the fine is $268 a ton over the limit.
# Coefficients are the law's (Admin Code 28-320.3.1.1 for 2024-29, 1 RCNY 103-14 for 2030-34).
LL97_FINE_PER_TON = 268.0
LL97_LIMIT = {"2024": 0.00675, "2030": 0.00407}
LL97_COEF = {
    "2024": {"kwh": 0.000288962, "gas": 0.00005311, "steam": 0.00004493, "oil2": 0.00007421, "oil4": 0.00007529},
    "2030": {"kwh": 0.000145, "gas": 0.00005311, "steam": 0.0000432, "oil2": 0.00007421, "oil4": 0.00007529},
}
LL97_MIN_SQFT = 25_000
MULTIFAMILY_SHARE = 0.8  # below this the building's limit mixes several uses; no estimate

FACADE_MIN_STORIES = 7  # facade inspections apply to buildings taller than six stories
FACADE_RANK = {"UNSAFE": 3, "NO REPORT FILED": 2, "SWARMP": 1, "SAFE": 0}

SOFT_SITE_MIN_ROOM = 20_000  # sq ft of unbuilt zoning room before a lot counts
SOFT_SITE_MAX_BUILT = 0.5    # built to no more than half of what zoning allows

LL84_FUELS = {
    "kwh": ["electricity_use_grid_purchase_1"],
    "gas": ["natural_gas_use_kbtu"],
    "steam": ["district_steam_use_kbtu"],
    "oil2": ["fuel_oil_2_use_kbtu", "diesel_2_use_kbtu", "kerosene_use_kbtu", "fuel_oil_1_use_kbtu"],
    "oil4": ["fuel_oil_4_use_kbtu", "fuel_oil_5_6_use_kbtu"],
}


# --- small helpers ----------------------------------------------------------------------------------

def num(value) -> float | None:
    if value is None:
        return None
    try:
        return float(str(value).replace(",", "").strip())
    except ValueError:
        return None


def condo_number(condono: str | None) -> str | None:
    """PLUTO writes condo 1137 as '1137'; DOF and our buildings table as '101137' (borough first)."""
    c = (condono or "").strip()
    return f"1{int(c):05d}" if c.isdigit() and int(c) > 0 else None


def short(text: str | None, limit: int = 160) -> str:
    t = re.sub(r"\s+", " ", text or "").strip()
    return t if len(t) <= limit else t[: limit - 1].rstrip() + "…"


def ymd(value: str | None) -> str | None:
    """'20261029' or '2022-12-27T00:00:00.000' to '2026-10-29'."""
    v = (value or "").strip()
    if re.fullmatch(r"\d{8}", v):
        return f"{v[:4]}-{v[4:6]}-{v[6:]}"
    if re.match(r"\d{4}-\d{2}-\d{2}", v):
        return v[:10]
    return None


def recent(day: str | None, today: date, years: int = RECENT_YEARS) -> bool:
    return bool(day) and date.fromisoformat(day) >= date(today.year - years, today.month, min(today.day, 28))


# --- judgments (pure, tested) -----------------------------------------------------------------------

def flood_check(lot: dict) -> dict:
    in07 = (lot.get("firm07_flag") or "").strip() == "1"
    in15 = (lot.get("pfirm15_flag") or "").strip() == "1"
    return {"level": "watch" if in07 or in15 else "clear", "map_2007": in07, "map_2015": in15}


def landmark_check(lot: dict) -> dict:
    landmark = short(lot.get("landmark"), 60) or None
    district = short(lot.get("histdist"), 80) or None
    return {"level": "note" if landmark or district else "clear", "landmark": landmark, "district": district}


def max_far(lot: dict) -> float:
    return max(num(lot.get(k)) or 0.0 for k in ("residfar", "commfar", "facilfar"))


def soft_sites(block_lots: list[dict], own_bbl: str) -> dict:
    """Lots on the same block that zoning lets grow a lot more than they are now: possible new building
    next door. Condos, landmarks, lots in historic districts and public land are left out; they almost
    never get rebuilt much bigger."""
    out = []
    for lot in block_lots:
        bbl = lot["bbl"]
        lot_no = int(bbl[-4:])
        if bbl == own_bbl or lot_no >= 7501 or (lot.get("bldgclass") or "").startswith("R"):
            continue
        if (lot.get("landmark") or "").strip() or (lot.get("histdist") or "").strip():
            continue
        if (lot.get("ownertype") or "").strip() in {"C", "O", "X", "M"}:
            continue
        area, built, allowed = num(lot.get("lotarea")) or 0.0, num(lot.get("builtfar")) or 0.0, max_far(lot)
        room = (allowed - built) * area
        if allowed <= 0 or room < SOFT_SITE_MIN_ROOM or built > SOFT_SITE_MAX_BUILT * allowed:
            continue
        out.append({
            "bbl": bbl, "address": short(lot.get("address"), 60), "room_sqft": round(room),
            "built_far": round(built, 2), "max_far": round(allowed, 2),
        })
    out.sort(key=lambda s: -s["room_sqft"])
    return {"level": "note" if out else "clear", "lots": out[:3], "count": len(out)}


FACADE_WORDS = re.compile(r"FACADE|MASONRY|\bEWO\b|UNSAFE|PARAPET|CORNICE|COPING", re.I)


def dob_check(rows: list[dict], today: date) -> dict:
    """Open Buildings Department violations. Many decades-old ones were never formally closed, so the
    level goes by those issued in the last five years."""
    active = [r for r in rows if (r.get("violation_category") or "").startswith("V-")]
    items = sorted(
        ({"date": ymd(r.get("issue_date")), "type": (r.get("violation_type_code") or "").strip(),
          "text": short(r.get("description"))} for r in active),
        key=lambda i: i["date"] or "", reverse=True,
    )
    fresh = [i for i in items if recent(i["date"], today)]
    facade = [i for i in fresh if FACADE_WORDS.search(i["text"] or "")]
    level = "watch" if facade or len(fresh) >= 3 else "note" if fresh else "clear"
    return {"level": level, "open": len(active), "open_recent": len(fresh), "facade_recent": len(facade),
            "items": fresh[:3]}


def ecb_check(rows: list[dict], today: date) -> dict:
    active = [r for r in rows if (r.get("ecb_violation_status") or "").upper() == "ACTIVE"]
    owed = sum(num(r.get("balance_due")) or 0.0 for r in active)
    items = sorted(
        ({"date": ymd(r.get("issue_date")), "severity": (r.get("severity") or "").strip(),
          "owed": num(r.get("balance_due")) or 0.0, "text": short(r.get("violation_description"))} for r in active),
        key=lambda i: i["date"] or "", reverse=True,
    )
    # Old violations written off with nothing owed stay "active" on paper; they say nothing about today.
    live = [i for i in items if i["owed"] > 0 or recent(i["date"], today)]
    hazardous = [i for i in live if recent(i["date"], today) and "1" in i["severity"]]
    level = "watch" if owed >= 10_000 or hazardous else "note" if live else "clear"
    return {"level": level, "open": len(live), "owed": round(owed), "hazardous_recent": len(hazardous),
            "items": live[:3]}


def facade_check(rows: list[dict], stories: float | None) -> dict:
    if not rows:
        if stories is not None and stories < FACADE_MIN_STORIES:
            return {"level": "clear", "status": None, "required": False}
        return {"level": "unknown", "status": None, "required": None}
    by_bin: dict[str, list[dict]] = collections.defaultdict(list)
    for r in rows:
        by_bin[r.get("bin") or ""].append(r)
    worst = None
    for bin_rows in by_bin.values():
        cycle = max(int(num(r.get("cycle")) or 0) for r in bin_rows)
        latest = [r for r in bin_rows if int(num(r.get("cycle")) or 0) == cycle]
        latest.sort(key=lambda r: ymd(r.get("filing_date")) or ymd(r.get("submitted_on")) or "", reverse=True)
        status = (latest[0].get("current_status") or "").strip().upper()
        filed = next((ymd(r.get("filing_date")) for r in latest if ymd(r.get("filing_date"))), None)
        entry = {"status": status, "cycle": cycle, "filed": filed}
        if worst is None or FACADE_RANK.get(status, 0) > FACADE_RANK.get(worst["status"], 0):
            worst = entry
    level = {"UNSAFE": "watch", "NO REPORT FILED": "watch", "SWARMP": "note", "SAFE": "clear"}.get(worst["status"], "unknown")
    return {"level": level, "required": True, **worst}


def ll97_estimate(reports: list[dict], building_sqft: float | None) -> dict:
    """Local Law 97 from the building's latest energy reports. Only reports that are mostly apartments
    get an estimate: a mixed building's limit blends several uses."""
    if not reports:
        if building_sqft is not None and building_sqft <= LL97_MIN_SQFT:
            return {"level": "clear", "covered": False}
        return {"level": "unknown", "covered": None}
    year = max(int(num(r.get("report_year")) or 0) for r in reports)
    gfa = emissions_24 = emissions_30 = 0.0
    mixed = 0
    for r in reports:
        area = num(r.get("property_gfa_calculated")) or num(r.get("property_gfa_self_reported")) or 0.0
        apartments = num(r.get("multifamily_housing_gross")) or 0.0
        use = {k: sum(num(r.get(f)) or 0.0 for f in fields) for k, fields in LL84_FUELS.items()}
        if area <= 0 or apartments / area < MULTIFAMILY_SHARE or not any(use.values()):
            mixed += 1
            continue
        gfa += area
        emissions_24 += sum(use[k] * c for k, c in LL97_COEF["2024"].items())
        emissions_30 += sum(use[k] * c for k, c in LL97_COEF["2030"].items())
    if gfa == 0:
        return {"level": "unknown", "covered": True, "year": year, "mixed": mixed, "estimated": False}
    out = {"covered": True, "estimated": True, "year": year, "mixed": mixed, "sqft": round(gfa)}
    for period in ("2024", "2030"):
        e = emissions_24 if period == "2024" else emissions_30
        limit = gfa * LL97_LIMIT[period]
        over = max(0.0, e - limit)
        out[f"emissions_{period}"] = round(e)
        out[f"limit_{period}"] = round(limit)
        out[f"fine_{period}"] = round(over * LL97_FINE_PER_TON)
    out["level"] = "watch" if out["fine_2024"] > 0 else "note" if out["fine_2030"] > 0 else "clear"
    return out


PROGRAMS = (
    (re.compile(r"^5111"), "421-b"),
    (re.compile(r"^51(2[4-9]|3[01])"), "467-m"),
    (re.compile(r"^513[2-9]"), "485-x"),
    (re.compile(r"^51"), "421-a"),
    (re.compile(r"^1920"), "J-51"),
    (re.compile(r"^1925"), "421-g"),
)


def program(code: str) -> str | None:
    for pattern, name in PROGRAMS:
        if pattern.match(code or ""):
            return name
    return None


def unit_exemptions(rows: list[dict]) -> dict[str, list[dict]]:
    """Each unit lot's tax programs in the latest fiscal year on the roll. A program that no longer
    appears in that year has ended and is left out."""
    years = [int(r["year"]) for r in rows if (r.get("year") or "").isdigit()]
    if not years:
        return {}
    roll = max(years)
    latest: dict[tuple[str, str], dict] = {}
    for r in rows:
        if int(r.get("year") or 0) != roll:
            continue
        code = (r.get("exmp_code") or "").strip()
        name = program(code)
        if not name or (r.get("status") or "A").strip() != "A":
            continue
        key = (r["parid"], code)
        if key not in latest or int(r["year"]) > int(latest[key]["year"]):
            latest[key] = r
    out: dict[str, list[dict]] = collections.defaultdict(list)
    for (parid, code), r in latest.items():
        start = int(num((r.get("benftstart") or "").lstrip("+")) or 0) or None
        years = int(num(r.get("no_years")) or 0) or None
        out[parid].append({
            "program": program(code), "code": code, "fy": int(r["year"]), "start": start, "years": years,
            "ends": start + years if start and years else None,
            "exempt_value": round(num(r.get("curexmptxbl")) or 0.0),
        })
    for v in out.values():
        v.sort(key=lambda e: e["ends"] or 9999)
    return dict(out)


def bbl_tokens(value: str | None) -> list[str]:
    """LL84 BBL and BIN fields sometimes hold several ids: '1000907503;1000907504' or '1-00090-07503'."""
    out = []
    for part in re.split(r"[;,\s]+", value or ""):
        dashed = re.fullmatch(r"(\d)-(\d{1,5})-(\d{1,5})", part)
        if dashed:
            out.append(f"{dashed[1]}{int(dashed[2]):05d}{int(dashed[3]):04d}")
        elif re.sub(r"\D", "", part):
            out.append(re.sub(r"\D", "", part))
    return out


def pick_reports(reports: list[dict]) -> list[dict]:
    """The building's reports for its latest year, without double counting: a campus files a parent
    report that adds up its children, so children whose parent is also here are dropped, and a property
    that stopped reporting (merged into another) is left behind with its old year."""
    if not reports:
        return []
    year = max(int(num(r.get("report_year")) or 0) for r in reports)
    same: dict[str, dict] = {}
    for r in reports:
        if int(num(r.get("report_year")) or 0) == year:
            same.setdefault(r.get("property_id") or str(id(r)), r)
    ids = set(same)
    return [
        r for pid, r in same.items()
        if not ((r.get("parent_property_id") or "") in ids and r.get("parent_property_id") != pid)
    ]


# --- fetching ---------------------------------------------------------------------------------------

def _chunks(values: list, n: int):
    for i in range(0, len(values), n):
        yield values[i:i + n]


def fetch_pluto(blocks: list[int]) -> list[dict]:
    out = []
    for chunk in _chunks(sorted(blocks), 60):
        out.extend(socrata.rows(
            socrata.PLUTO, f"borough='MN' AND block in({socrata.in_list(chunk)})",
            "bbl,address,condono,bldgclass,ownertype,histdist,landmark,firm07_flag,pfirm15_flag,"
            "builtfar,residfar,commfar,facilfar,lotarea,bldgarea,numfloors",
        ))
    for r in out:
        r["bbl"] = str(int(float(r["bbl"])))
    return out


def fetch_bins(billing: list[str]) -> dict[str, list[str]]:
    out: dict[str, list[str]] = collections.defaultdict(list)
    for chunk in _chunks(billing, 100):
        for r in socrata.rows(socrata.FOOTPRINTS, f"mappluto_bbl in({socrata.in_list(chunk)})", "bin,mappluto_bbl"):
            b = str(int(float(r["mappluto_bbl"])))
            if r.get("bin") and r["bin"] not in out[b]:
                out[b].append(r["bin"])
    return dict(out)


def fetch_by_bin(dataset: str, bins: list[str], where: str, select: str) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = collections.defaultdict(list)
    for chunk in _chunks(sorted(bins), 100):
        for r in socrata.rows(dataset, f"bin in({socrata.in_list(chunk)})" + (f" AND {where}" if where else ""), select):
            out[r["bin"]].append(r)
    return dict(out)


def fetch_ll84() -> list[dict]:
    fields = ["report_year", "property_id", "parent_property_id", "nyc_borough_block_and_lot", "nyc_building_identification",
              "property_gfa_calculated", "property_gfa_self_reported", "multifamily_housing_gross",
              *[f for fs in LL84_FUELS.values() for f in fs]]
    rows = list(socrata.rows(socrata.LL84, "starts_with(nyc_borough_block_and_lot, '1')", ",".join(fields)))
    if not rows:
        return []
    last = max(int(num(r["report_year"]) or 0) for r in rows)
    return [r for r in rows if int(num(r["report_year"]) or 0) >= last - 1]


def fetch_exemptions(blocks: list[int]) -> list[dict]:
    out = []
    codes = "(starts_with(exmp_code, '51') OR starts_with(exmp_code, '192'))"
    for chunk in _chunks(sorted(blocks), 40):
        out.extend(socrata.rows(
            socrata.EXEMPTIONS,
            f"boro='1' AND block in({socrata.in_list(chunk)}) AND period='3' AND {codes}",
            "parid,year,exmp_code,no_years,benftstart,curexmptxbl,status",
        ))
    return out


def _safe(name: str, fn, *args, default=None):
    try:
        return fn(*args)
    except Exception:  # a dataset being down should not stop the other checks
        log.exception("check source %s failed; keeping earlier results", name)
        return default


def run(database_url: str, today: date | None = None) -> dict:
    today = today or date.today()
    with connect(database_url) as conn:
        buildings = conn.execute("select id, condo_number, block, stories, checks from buildings").fetchall()
        blocks = sorted({b["block"] for b in buildings})

        pluto = _safe("pluto", fetch_pluto, blocks, default=[])
        lots_by_block: dict[int, list[dict]] = collections.defaultdict(list)
        billing_by_condo: dict[str, dict] = {}
        for lot in pluto:
            lots_by_block[int(lot["bbl"][1:6])].append(lot)
            c = condo_number(lot.get("condono"))
            if c and int(lot["bbl"][-4:]) >= 7501:
                billing_by_condo.setdefault(c, lot)
        billing = sorted(l["bbl"] for l in billing_by_condo.values())

        bins_by_bbl = _safe("footprints", fetch_bins, billing, default=None)
        all_bins = sorted({b for bs in (bins_by_bbl or {}).values() for b in bs})
        select_dob = "bin,issue_date,violation_type_code,violation_category,description"
        dob = _safe("dob", fetch_by_bin, socrata.DOB_VIOLATIONS, all_bins, "starts_with(violation_category, 'V-')", select_dob) if all_bins else None
        ecb = _safe("ecb", fetch_by_bin, socrata.ECB_VIOLATIONS, all_bins, "ecb_violation_status='ACTIVE'",
                    "bin,issue_date,severity,ecb_violation_status,violation_description,balance_due") if all_bins else None
        facades = _safe("facades", fetch_by_bin, socrata.FACADES, all_bins, "",
                        "bin,cycle,current_status,filing_date,submitted_on") if all_bins else None
        ll84 = _safe("ll84", fetch_ll84, default=None)
        reports_by_bbl: dict[str, list[dict]] = collections.defaultdict(list)
        reports_by_bin: dict[str, list[dict]] = collections.defaultdict(list)
        for r in ll84 or []:
            for t in bbl_tokens(r.get("nyc_borough_block_and_lot")):
                reports_by_bbl[t].append(r)
            for t in bbl_tokens(r.get("nyc_building_identification")):
                reports_by_bin[t].append(r)

        counts = collections.Counter()
        for b in buildings:
            lot = billing_by_condo.get(b["condo_number"])
            checks = dict(b["checks"] or {})
            if lot is None:
                counts["no_billing_lot"] += 1
                continue
            bins = (bins_by_bbl or {}).get(lot["bbl"], [])
            stories = num(lot.get("numfloors")) or (float(b["stories"]) if b["stories"] is not None else None)
            checks["flood"] = flood_check(lot)
            checks["landmark"] = landmark_check(lot)
            checks["dev_room"] = soft_sites(lots_by_block.get(b["block"], []), lot["bbl"])
            if dob is not None:
                checks["dob"] = dob_check([r for x in bins for r in dob.get(x, [])], today)
            if ecb is not None:
                checks["ecb"] = ecb_check([r for x in bins for r in ecb.get(x, [])], today)
            if facades is not None:
                checks["facade"] = facade_check([r for x in bins for r in facades.get(x, [])], stories)
            if ll84 is not None:
                found = {id(r): r for r in reports_by_bbl.get(lot["bbl"], [])}
                for x in bins:
                    found.update({id(r): r for r in reports_by_bin.get(x, [])})
                checks["ll97"] = ll97_estimate(pick_reports(list(found.values())), num(lot.get("bldgarea")))
            for k, v in checks.items():
                counts[f"{k}_{v.get('level')}"] += 1
            conn.execute(
                "update buildings set billing_bbl = %s, bins = %s, checks = %s, checks_at = now() where id = %s",
                (lot["bbl"], bins or [], Jsonb(checks), b["id"]),
            )
        conn.commit()

        exemptions = _safe("exemptions", fetch_exemptions, blocks, default=None)
        if exemptions is not None:
            by_unit = unit_exemptions(exemptions)
            conn.execute("update units set exemptions = '[]' where exemptions <> '[]'")
            conn.cursor().executemany(
                "update units set exemptions = %s where bbl = %s",
                [(Jsonb(v), bbl) for bbl, v in by_unit.items()],
            )
            counts["units_with_tax_breaks"] = conn.execute(
                "select count(*) as n from units where exemptions <> '[]'").fetchone()["n"]
            conn.commit()

    log.info("checks: %s", dict(counts))
    return {"checks": dict(counts), "billing_lots": len(billing), "bins": len(all_bins)}
