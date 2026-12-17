"""Pure parsing rules: unit labels, deed parties. Tested in tests/test_city_parse.py."""

from __future__ import annotations

import hashlib
import re

# Version 1 scope. DOF's neighborhood labels, each limited to its own 2020 neighborhood
# areas so that DOF's "TRIBECA" doesn't pull in Battery Park City (MN0101; ground leases).
# DOF files the Seaport blocks (105 Nassau, 111 Fulton, Beekman) as SOUTHBRIDGE, and much of TriBeCa
# as CIVIC CENTER (56 and 108 Leonard, 12 Warren, 65 Worth, 30 Park Place) or, between Broadway and
# Lafayette, CHINATOWN (372 Broadway, 77 and 81 White). Inside TriBeCa's area (MN0102) both are TriBeCa.
NEIGHBORHOODS = {
    "TRIBECA": "TriBeCa",
    "CIVIC CENTER": "TriBeCa",
    "CHINATOWN": "TriBeCa",
    "SOHO": "SoHo",
    "GREENWICH VILLAGE-WEST": "West Village",
    "GREENWICH VILLAGE-CENTRAL": "Greenwich Village & NoHo",
    "FINANCIAL": "Financial District",
    "SOUTHBRIDGE": "Financial District",
}
NTAS = {
    "TRIBECA": ("MN0102",),
    "CIVIC CENTER": ("MN0102",),
    "CHINATOWN": ("MN0102",),
    "SOHO": ("MN0102", "MN0201"),
    "GREENWICH VILLAGE-WEST": ("MN0203",),
    "GREENWICH VILLAGE-CENTRAL": ("MN0202",),
    "FINANCIAL": ("MN0101",),
    "SOUTHBRIDGE": ("MN0101",),
}
# Residential condo units: R4 elevator, R1 and R2 smaller buildings, R6 one-to-three-family. Not R8
# (commercial units in small condos, such as ground-floor shops) or RR (rental units a sponsor holds).
# Condop apartments (R9) have no unit square footage or deeds in public data, so they wait for listings.
UNIT_CLASSES = ("R4", "R1", "R2", "R6")
# Units labeled as shops, offices or parking are left out whatever their class.
NON_RESIDENTIAL_LABEL = re.compile(r"^(COMM|COMMERCIAL|RETAIL|STORE|SHOP|OFFICE|PARKING|GARAGE|STORAGE|CF)\b", re.I)
DEED_TYPES = ("DEED", "DEEDO", "CORRD", "DEED, RC", "DEED, LE", "CONDEED", "DEEDP", "DEED COR")
CORRECTION_TYPES = ("CORRD", "DEED COR")

# Sale flags. The first group removes a sale from the comparables.
# no_area: a developer's sale on a row the city left without an area code. These rows are mostly first
# sales in buildings too new to be placed; kept, they made estimates worse (8.19% to 8.63% typical miss).
EXCLUDING = ("nominal", "partial", "multi_lot", "correction", "same_party", "referee", "outlier", "no_area")
NOMINAL_MAX = 10_000
# A sale priced below 40% or above 250% of its building's median $/sf is not a usable comparable.
OUTLIER_LOW, OUTLIER_HIGH = 0.4, 2.5

_TRUST = re.compile(r"\b(TRUST|TRUSTEE|TRUSTEES|TRSTE|TR|REVOCABLE|ESTATE OF|EST OF)\b")


def owner_kind(name: str | None) -> str | None:
    """The kind of owner on the city's tax roll. Only the kind is kept; the name is never stored."""
    if not name or not name.strip():
        return None
    n = re.sub(r"[.,]", " ", name.upper())
    if _TRUST.search(n):
        return "trust"
    if _ENTITY.search(n) or re.search(r"\b(CONDOMINIUM|SPONSOR|PROPERTIES|GROUP|CO)\b", n):
        return "company"
    return "individual"


def street_address(address: str | None) -> str | None:
    """DOF sales addresses carry the unit after a comma: "25 ANN STREET, 10" -> "25 ANN STREET"."""
    if not address:
        return None
    street = " ".join(address.split(",")[0].split())
    return street.upper() or None


# DOF truncates and misspells street types in sales records ("GREENWICH STREE", "GREENWICH STRET").
_TYPES = (
    (r"\b(STREET|STREE|STRE|STRET|STRT|STR|ST)\b", "ST"),
    (r"\b(AVENUE|AVENU|AVEN|AVE|AV)\b", "AVE"),
    (r"\b(PLACE|PL)\b", "PL"),
    (r"\b(BOULEVARD|BLVD)\b", "BLVD"),
)
_DIRECTIONS = ((r"\bW\b", "WEST"), (r"\bE\b", "EAST"), (r"\bN\b", "NORTH"), (r"\bS\b", "SOUTH"))


def address_key(address: str | None) -> str:
    """Same rule as the database's address_key(): "140 W 11th St", "140 WEST 11 STREE" -> "140WEST11ST".
    House-number ranges keep their hyphen: "18-20 PINE STREET" -> "18-20PINEST"."""
    a = (address or "").upper()
    a = re.sub(r"(\d+)(ST|ND|RD|TH)\b", r"\1", a)
    a = re.sub(r"[^A-Z0-9-]", " ", a)
    for pattern, repl in _DIRECTIONS + _TYPES:
        a = re.sub(pattern, repl, a)
    return re.sub(r"[^A-Z0-9-]", "", a)


_FULL_TYPE = {"STREE": "STREET", "STRE": "STREET", "STRET": "STREET", "STRT": "STREET", "STR": "STREET",
              "ST": "STREET", "AVENU": "AVENUE", "AVEN": "AVENUE", "AVE": "AVENUE", "AV": "AVENUE", "PL": "PLACE"}
_FULL_DIRECTION = {"W": "WEST", "E": "EAST", "N": "NORTH", "S": "SOUTH"}


def tidy_spelling(address: str) -> str:
    """Repair DOF's truncations for display: "160 W 12TH STREE" -> "160 WEST 12TH STREET".
    Only the last word is read as a street type, so "ST LUKES PLACE" keeps its Saint."""
    words = address.upper().replace(".", " ").split()
    if len(words) >= 3 and words[1] in _FULL_DIRECTION:
        words[1] = _FULL_DIRECTION[words[1]]
    if len(words) >= 2 and words[-1] in _FULL_TYPE:
        words[-1] = _FULL_TYPE[words[-1]]
    return " ".join(words)


def clean_addresses(primary: str | None, others) -> tuple[str | None, list[str]]:
    """The building's main address and every other one, one spelling each.

    Spellings of the same address collapse to the longest (the least truncated); an address whose key
    is the start of another's ("141 W 11" vs "141 WEST 11TH STREET") is a truncation and is dropped.
    The main address keeps its place but takes the cleanest spelling."""
    chosen: dict[str, str] = {}
    for a in [primary, *others]:
        if not a:
            continue
        a = tidy_spelling(a)
        k = address_key(a)
        if k and (k not in chosen or len(a) > len(chosen[k])):
            chosen[k] = a
    keys = [k for k in chosen if not any(o != k and o.startswith(k) for o in chosen)]
    if not keys:
        return primary, []
    pk = address_key(tidy_spelling(primary)) if primary else keys[0]
    main_key = pk if pk in keys else next((k for k in keys if k.startswith(pk)), keys[0])
    return chosen[main_key], [chosen[k] for k in keys]


def scope_where() -> str:
    """Socrata filter for the annual sales: each DOF label only inside its own areas, plus rows the city
    left without an area code (about 2-3% of sales), which in_scope_blocks then places by their block."""
    q = lambda v: "'" + v.replace("'", "''") + "'"
    tagged = " OR ".join(
        f"(neighborhood={q(nb)} AND nta in({','.join(q(a) for a in NTAS[nb])}))" for nb in NEIGHBORHOODS
    )
    return f"{tagged} OR (nta IS NULL AND neighborhood in({','.join(q(nb) for nb in NEIGHBORHOODS)}))"


def in_scope_blocks(rows: list[dict]) -> tuple[list[dict], dict[int, str]]:
    """Blocks are placed by the rows that carry an area code; a row without one is kept only when its
    block is one of those (tax blocks sit inside a single area). Returns the kept rows and each block's
    most common DOF neighborhood label."""
    counts: dict[int, dict[str, int]] = {}
    for r in rows:
        if (r.get("nta") or "").strip():
            c = counts.setdefault(int(r["block"]), {})
            c[r["neighborhood"]] = c.get(r["neighborhood"], 0) + 1
    blocks = {b: max(c, key=c.get) for b, c in counts.items()}
    kept = [r for r in rows if (r.get("nta") or "").strip() or int(r["block"]) in blocks]
    return kept, blocks


_ENTITY = re.compile(r"\b(LLC|L L C|INC|CORP|CORPORATION|TRUST|LP|L P|LLP|COMPANY|PARTNERS|PARTNERSHIP|ASSOCIATES|BANK|HOLDINGS|FUND|REALTY|DEVELOPMENT|OWNER|VENTURES)\b")
_EXECUTOR = re.compile(r"ESTATE OF|EXECUT|ADMINISTRAT|DECEASED|\bDEC'?D\b")
_REFEREE = re.compile(r"\bREFEREE\b")
_NYC_ZIP3 = {"100", "101", "102", "103", "104", "111", "112", "113", "114", "116"}


def unit_bbl(block: int | str, lot: int | str) -> str:
    return f"1{int(block):05d}{int(lot):04d}"


def _clean_label(label: str) -> str:
    return re.sub(r"^(APT|UNIT|#|NO\.?)\s*", "", label.upper().strip()).replace(" ", "").replace("-", "")


def is_penthouse(label: str | None) -> bool:
    """'PH', 'PHA', 'PH-B', 'PH3', 'PH29B', 'PENTHOUSE': the building's top level, or a numbered floor of it."""
    return bool(label) and _clean_label(label).startswith(("PH", "PENTHOUSE"))


def floor_and_line(label: str | None) -> tuple[int | None, str | None]:
    """'4A' -> (4, 'A'); '525' -> (5, '25'); 'S11C' -> (11, 'C'); '5-E' -> (5, 'E'); '36M/N' -> (36, 'M');
    'PH29B' -> (29, 'B'). A penthouse with no floor in its name ('PH', 'PHA', 'PH3') and a townhouse
    ('TH1') give (None, None); `top_floors` places those penthouses on the building's top floor."""
    if not label:
        return None, None
    s = _clean_label(label)
    if s.startswith("TH"):
        return None, None
    if s.startswith("PENTHOUSE"):
        return None, None
    if s.startswith("PH"):
        m = re.fullmatch(r"PH(\d{2})([A-Z]{0,2})", s)  # two digits: the floor ("PH53G"); one digit is a unit number
        return (int(m.group(1)), m.group(2) or None) if m else (None, None)
    s = re.sub(r"/[A-Z]$", "", s)  # a combined unit, "36M/N": its first letter is the line
    m = re.fullmatch(r"[A-Z]?(\d{1,2})([A-Z]{1,2})", s)
    if m:
        return int(m.group(1)), m.group(2)
    m = re.fullmatch(r"(\d{1,2})(\d{2})", s)
    if m and len(s) >= 3:
        return int(m.group(1)), m.group(2)
    return None, None


def top_floors(labels: dict[str, str | None], floors: dict[str, int], stories: float | None) -> dict[str, int]:
    """Penthouses with no floor in their name, put on the building's top floor: the higher of its floor count
    and the highest floor any of its units is known to be on. Returns bbl -> floor for those units."""
    candidates = ([int(stories)] if stories else []) + [f for f in floors.values() if f is not None]
    if not candidates:
        return {}
    top = max(candidates)
    return {bbl: top for bbl, label in labels.items() if is_penthouse(label) and floors.get(bbl) is None}


_BARE_NUMBER = re.compile(r"\d{1,2}")


def full_floor_floors(labels: dict[str, str | None], stories: float | None) -> dict[str, int]:
    """Buildings with one apartment per floor number their units by floor: "2", "3" ... "10".
    When every unit in a building is a bare number (a penthouse aside), each used once and none above
    the building's floor count, the number is the floor. Returns bbl -> floor for those units, else {}."""
    if not stories:
        return {}
    bare = {bbl: l.strip() for bbl, l in labels.items() if l and _BARE_NUMBER.fullmatch(l.strip())}
    others = [l for bbl, l in labels.items() if bbl not in bare]
    if len(bare) < 2 or any(not l or not l.strip().upper().startswith(("PH", "TH")) for l in others):
        return {}
    numbers = [int(l) for l in bare.values()]
    if len(set(numbers)) != len(numbers) or min(numbers) < 1 or max(numbers) > stories:
        return {}
    return {bbl: int(l) for bbl, l in bare.items()}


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
