"""Version 1 valuation: same-building comparable sales, using only what was known on a date.

Each comparable gives two readings of the target unit's value, then the two are averaged:
  * price per square foot, adjusted for floor and size, and moved to today's prices with a
    neighborhood index;
  * price relative to the city's assessed value, which the city splits between a building's units by
    their share in the condo, so it already reflects floor, size and position.
Comparables are weighted by recency and similarity; ones that disagree sharply with the rest are dropped.
Fewer than `min_comps` recent comparables means no score.
"""

from __future__ import annotations

import collections
import math
import statistics
from dataclasses import dataclass, field
from datetime import date

MODEL_VERSION = "v1-comps"


@dataclass(frozen=True)
class Params:
    half_life_years: float = 1.5
    max_age_years: float = 5.0
    index_max_years: float = 3.0
    min_comps: int = 3
    size_decay: float = 0.2
    same_unit_boost: float = 1.5
    same_line_boost: float = 1.3
    developer_weight: float = 0.6
    old_weight: float = 0.25
    trim_mads: float = 3.0
    index_min_sales: int = 15


@dataclass
class Sale:
    id: int
    bbl: str
    building_id: int
    neighborhood: str
    sale_date: date
    known_date: date
    price: float
    sqft: float
    floor: int | None
    line: str | None
    market_value: float | None
    flags: list[str]
    year_built: int | None = None

    @property
    def lpsf(self) -> float:
        return math.log(self.price / self.sqft)

    @property
    def developer(self) -> bool:
        return "developer" in self.flags or "no_deed" in self.flags


@dataclass
class Target:
    bbl: str
    building_id: int
    neighborhood: str
    sqft: float
    floor: int | None
    line: str | None
    market_value: float | None
    before: date | None = None  # only comparables that sold before this date (the sale being predicted)


def quarter(d: date) -> int:
    return d.year * 4 + (d.month - 1) // 3


def wmedian(pairs: list[tuple[float, float]]) -> float:
    pairs = sorted(pairs)
    total = sum(w for _, w in pairs)
    acc = 0.0
    for value, weight in pairs:
        acc += weight
        if acc >= total / 2:
            return value
    return pairs[-1][0]


@dataclass
class Valuer:
    sales: list[Sale]
    params: Params = field(default_factory=Params)
    floor_coef: float = 0.0
    size_coef: float = 0.0
    _by_building: dict = field(default_factory=dict, init=False)
    _index_cache: dict = field(default_factory=dict, init=False)

    def __post_init__(self):
        by = collections.defaultdict(list)
        for s in self.sales:
            by[s.building_id].append(s)
        self._by_building = dict(by)

    # --- calibration -------------------------------------------------------
    def fit(self, before: date) -> tuple[float, float, int]:
        """Floor and size effects within a building and year, from sales known before `before`."""
        groups = collections.defaultdict(list)
        for s in self.sales:
            if s.known_date < before and s.floor is not None:
                groups[(s.building_id, s.sale_date.year)].append(s)
        xs, ys = [], []
        for g in groups.values():
            if len(g) < 3:
                continue
            mf = statistics.mean(s.floor for s in g)
            ms = statistics.mean(math.log(s.sqft) for s in g)
            my = statistics.mean(s.lpsf for s in g)
            for s in g:
                xs.append((s.floor - mf, math.log(s.sqft) - ms))
                ys.append(s.lpsf - my)
        a = sum(x[0] * x[0] for x in xs)
        b = sum(x[0] * x[1] for x in xs)
        c = sum(x[1] * x[1] for x in xs)
        d = sum(x[0] * y for x, y in zip(xs, ys))
        e = sum(x[1] * y for x, y in zip(xs, ys))
        det = a * c - b * b
        if len(ys) < 50 or det == 0:
            self.floor_coef, self.size_coef = 0.0, 0.0
        else:
            self.floor_coef, self.size_coef = (c * d - b * e) / det, (a * e - b * d) / det
        return self.floor_coef, self.size_coef, len(ys)

    # --- neighborhood price index (log $/sf, rolling four quarters) --------
    def index(self, as_of: date) -> dict[tuple[str, int], float]:
        key = quarter(as_of)
        if key in self._index_cache:
            return self._index_cache[key]
        grouped = collections.defaultdict(list)
        for s in self.sales:
            if s.known_date <= as_of:
                grouped[(s.neighborhood, quarter(s.sale_date))].append(s.lpsf)
        idx: dict[tuple[str, int], float] = {}
        for nb in {k[0] for k in grouped}:
            quarters = [q for (n, q) in grouped if n == nb]
            for q in range(min(quarters), key + 1):
                values = [v for qq in range(q - 3, q + 1) for v in grouped.get((nb, qq), [])]
                if len(values) >= self.params.index_min_sales:
                    idx[(nb, q)] = statistics.median(values)
                elif (nb, q - 1) in idx:
                    idx[(nb, q)] = idx[(nb, q - 1)]
        self._index_cache[key] = idx
        return idx

    # --- prediction ---------------------------------------------------------
    def predict(self, t: Target, as_of: date) -> dict | None:
        p = self.params
        idx = self.index(as_of)
        now_level = idx.get((t.neighborhood, quarter(as_of)))
        psf_reads, mv_reads = [], []
        for c in self._by_building.get(t.building_id, []):
            if c.known_date > as_of or (t.before and c.sale_date >= t.before):
                continue
            age = (as_of - c.sale_date).days / 365.25
            if age > p.max_age_years or age < 0:
                continue
            then_level = idx.get((t.neighborhood, quarter(c.sale_date)))
            time_adj = (now_level - then_level) if (now_level is not None and then_level is not None) else 0.0
            w = 0.5 ** (age / p.half_life_years)
            if c.bbl == t.bbl:
                w *= p.same_unit_boost
            elif t.line and c.line == t.line:
                w *= p.same_line_boost
            w *= math.exp(-abs(math.log(t.sqft / c.sqft)) / p.size_decay)
            if c.developer:
                w *= p.developer_weight
            if age > p.index_max_years:
                w *= p.old_weight
            floor_adj = self.floor_coef * (t.floor - c.floor) if (t.floor is not None and c.floor is not None) else 0.0
            size_adj = self.size_coef * (math.log(t.sqft) - math.log(c.sqft))
            psf_reads.append((c.lpsf + time_adj + floor_adj + size_adj, w, age, c))
            if t.market_value and c.market_value:
                mv_reads.append((math.log(c.price / c.market_value) + time_adj, w, age, c))

        psf = self._settle(psf_reads)
        if psf is None:
            return None
        log_psf = psf["center"]
        mv = self._settle(mv_reads) if t.market_value else None
        if mv is not None:
            log_psf = (log_psf + mv["center"] + math.log(t.market_value) - math.log(t.sqft)) / 2

        spread = psf["dispersion"]
        price = math.exp(log_psf) * t.sqft
        if psf["n"] >= 5 and spread < 0.08 * 1.4826:
            confidence = "high"
        elif spread < 0.12 * 1.4826:
            confidence = "medium"
        else:
            confidence = "low"
        return {
            "predicted_price": round(price),
            "predicted_psf": round(math.exp(log_psf)),
            "low_price": round(price * math.exp(-spread)),
            "high_price": round(price * math.exp(spread)),
            "n_comps": psf["n"],
            "median_comp_age_days": round(psf["median_age"] * 365.25),
            "dispersion": round(spread, 4),
            "confidence": confidence,
            "comps": [
                {"sale_id": c.id, "weight": round(w, 3), "adjusted_psf": round(math.exp(v))}
                for v, w, _a, c in sorted(psf["kept"], key=lambda r: -r[1])[:12]
            ],
        }

    def _settle(self, reads: list) -> dict | None:
        p = self.params
        if sum(1 for r in reads if r[2] <= p.index_max_years) < p.min_comps:
            return None
        center = wmedian([(v, w) for v, w, _a, _c in reads])
        mad = wmedian([(abs(v - center), w) for v, w, _a, _c in reads]) or 0.03
        kept = [r for r in reads if abs(r[0] - center) <= p.trim_mads * 1.4826 * mad]
        if sum(1 for r in kept if r[2] <= p.index_max_years) < p.min_comps:
            return None
        center = wmedian([(v, w) for v, w, _a, _c in kept])
        mad = wmedian([(abs(v - center), w) for v, w, _a, _c in kept]) or 0.03
        return {
            "center": center,
            "dispersion": 1.4826 * mad,
            "n": len(kept),
            "median_age": statistics.median(a for _v, _w, a, _c in kept),
            "kept": kept,
        }
