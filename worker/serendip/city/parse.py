"""Pure parsing rules: unit labels, deed parties. Tested in tests/test_city_parse.py."""

from __future__ import annotations

import hashlib
import re

# Version 1 scope. DOF's neighborhood labels, each limited to its own 2020 neighborhood
# areas so that DOF's "TRIBECA" doesn't pull in Battery Park City (MN0101; ground leases).
# DOF files the Seaport blocks (105 Nassau, 111 Fulton, Beekman) as SOUTHBRIDGE.
NEIGHBORHOODS = {
    "TRIBECA": "TriBeCa",
    "SOHO": "SoHo",
    "GREENWICH VILLAGE-WEST": "West Village",
    "GREENWICH VILLAGE-CENTRAL": "Greenwich Village & NoHo",
    "FINANCIAL": "Financial District",
    "SOUTHBRIDGE": "Financial District",
}
NTAS = {
    "TRIBECA": ("MN0102",),
    "SOHO": ("MN0102", "MN0201"),
    "GREENWICH VILLAGE-WEST": ("MN0203",),
    "GREENWICH VILLAGE-CENTRAL": ("MN0202",),
    "FINANCIAL": ("MN0101",),
    "SOUTHBRIDGE": ("MN0101",),
}
# Residential condo units. Condop apartments (R9) have no unit square footage or deeds
# in public data, so they wait for listing data in Phase 2.
UNIT_CLASSES = ("R4", "R1", "R2", "R8", "R6", "RR")
DEED_TYPES = ("DEED", "DEEDO", "CORRD", "DEED, RC", "DEED, LE", "CONDEED", "DEEDP", "DEED COR")
CORRECTION_TYPES = ("CORRD", "DEED COR")

# Sale flags. The first group removes a sale from the comparables.
EXCLUDING = ("nominal", "partial", "multi_lot", "correction", "same_party", "referee", "outlier")
NOMINAL_MAX = 10_000
# A sale priced below 40% or above 250% of its building's median $/sf is not a usable comparable.
OUTLIER_LOW, OUTLIER_HIGH = 0.4, 2.5

def street_address(address: str | None) -> str | None:
    """DOF sales addresses carry the unit after a comma: "25 ANN STREET, 10" -> "25 ANN STREET"."""
    if not address:
        return None
    street = " ".join(address.split(",")[0].split())
    return street.upper() or None


def address_key(address: str | None) -> str:
    """Same rule as the database's address_key(): "140 West St" and "140 WEST STREET" -> "140WESTST"."""
    a = (address or "").upper()
    a = re.sub(r"(\d+)(ST|ND|RD|TH)\b", r"\1", a)
    a = re.sub(r"\bSTREET\b", "ST", a)
    a = re.sub(r"\bAVENUE\b", "AVE", a)
    return re.sub(r"[^A-Z0-9]", "", a)


def distinct_addresses(addresses) -> list[str]:
    """One spelling per address, first seen wins, except that the fuller spelling replaces an abbreviation."""
    chosen: dict[str, str] = {}
    for a in addresses:
        if not a:
            continue
        k = address_key(a)
        if k and (k not in chosen or len(a) > len(chosen[k])):
            chosen[k] = a
    return list(chosen.values())


def scope_where() -> str:
    """Socrata filter for the annual sales: each DOF label only inside its own areas."""
    q = lambda v: "'" + v.replace("'", "''") + "'"
    return " OR ".join(
        f"(neighborhood={q(nb)} AND nta in({','.join(q(a) for a in NTAS[nb])}))" for nb in NEIGHBORHOODS
    )


_ENTITY = re.compile(r"\b(LLC|L L C|INC|CORP|CORPORATION|TRUST|LP|L P|LLP|COMPANY|PARTNERS|PARTNERSHIP|ASSOCIATES|BANK|HOLDINGS|FUND|REALTY|DEVELOPMENT|OWNER|VENTURES)\b")
_EXECUTOR = re.compile(r"ESTATE OF|EXECUT|ADMINISTRAT|DECEASED|\bDEC'?D\b")
_REFEREE = re.compile(r"\bREFEREE\b")
_NYC_ZIP3 = {"100", "101", "102", "103", "104", "111", "112", "113", "114", "116"}


def unit_bbl(block: int | str, lot: int | str) -> str:
    return f"1{int(block):05d}{int(lot):04d}"


def floor_and_line(label: str | None) -> tuple[int | None, str | None]:
    """'4A' -> (4, 'A'); '525' -> (5, '25'); 'S11C' -> (11, 'C'); 'PH2' -> (None, None)."""
    if not label:
        return None, None
    s = re.sub(r"^(APT|UNIT|#|NO\.?)\s*", "", label.upper().strip()).replace(" ", "")
    if s.startswith("PH") or s.startswith("TH"):
        return None, None
    m = re.fullmatch(r"[A-Z]?(\d{1,2})([A-Z]{1,2})", s)
    if m:
        return int(m.group(1)), m.group(2)
    m = re.fullmatch(r"(\d{1,2})(\d{2})", s)
    if m and len(s) >= 3:
        return int(m.group(1)), m.group(2)
    return None, None


def label_from_address(address: str | None) -> str | None:
    if address and "," in address:
        return address.rsplit(",", 1)[1].strip() or None
    return None


def _normal(name: str) -> str:
    return " ".join(re.sub(r"[^A-Z0-9 ]", " ", (name or "").upper()).split())


def _surname(name: str) -> str | None:
    name = (name or "").upper()
    if _ENTITY.search(name) or "," not in name:
        return None
    return name.split(",", 1)[0].strip() or None


def is_entity(name: str) -> bool:
    return bool(_ENTITY.search((name or "").upper()))


def grantor_key(name: str) -> str:
    return hashlib.sha1(_normal(name).encode()).hexdigest()[:16]


def party_flags(grantors: list[dict], grantees: list[dict]) -> dict:
    """Flags for one deed from its parties. Nothing identifying is returned."""
    g_names = [p.get("name") or "" for p in grantors]
    e_names = [p.get("name") or "" for p in grantees]
    same = bool({_normal(n) for n in g_names} & {_normal(n) for n in e_names})
    g_sur = {s for s in map(_surname, g_names) if s}
    e_sur = {s for s in map(_surname, e_names) if s}
    same = same or bool(g_sur & e_sur)
    outside = None
    if grantees:
        p = grantees[0]
        state = (p.get("state") or "").upper()
        zip3 = (p.get("zip") or "")[:3]
        if state or zip3:
            outside = state not in ("", "NY") or (zip3 != "" and zip3 not in _NYC_ZIP3)
    return {
        "grantor_keys": sorted({grantor_key(n) for n in g_names if is_entity(n)}),
        "executor": any(_EXECUTOR.search(n.upper()) for n in g_names),
        "referee": any(_REFEREE.search(n.upper()) for n in g_names),
        "same_party": same,
        "grantee_outside_nyc": outside,
    }
