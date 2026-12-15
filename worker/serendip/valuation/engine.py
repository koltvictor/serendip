"""Version 1 valuation: same-building comparable sales, using only what was known on a date.

Each comparable gives two readings of the target unit's value, then the two are averaged:
  * price per square foot, adjusted for floor and size, and moved to today's prices with a
    neighborhood index;
  * price relative to the city's assessed value, which the city splits between a building's units by
    their share in the condo, so it already reflects floor, size and position.
Comparables are weighted by recency and similarity; ones that disagree sharply with the rest are dropped.
Fewer than `min_comps` recent comparables means no same-building estimate.

Rough estimates cover buildings that rarely sell: the building's own sales over ten years, each
normalized for floor, size and the neighborhood index, averaged and pulled slightly toward the
neighborhood's typical level. A building with no sales of its own gets nothing; the backtest showed
neighbors are no guide to it. Rough estimates are graded, ranged and thresholded separately.
"""

from __future__ import annotations

import collections
import math
import statistics
from dataclasses import dataclass, field
from datetime import date

MODEL_VERSION = "v1.3-stable-index"


@dataclass(frozen=True)
class Params:
    half_life_years: float = 1.5
    max_age_years: float = 5.0
    index_max_years: float = 3.0
    min_comps: int = 3
    size_decay: float = 0.2
    same_unit_boost: float = 3.0  # a unit's own earlier sale; 1.5 before December 2026, 3 tested better
    same_line_boost: float = 1.3
    developer_weight: float = 0.6
    old_weight: float = 0.25
    trim_mads: float = 3.0
    # The outlier filter never gets narrower than this spread (in log $/sf, about ±20% at three spreads),
    # so two near-identical sales can't make it throw out the rest of the building.
    trim_min_mad: float = 0.05
    index_min_sales: int = 15
    rough_max_age_years: float = 10.0
    rough_half_life_years: float = 3.0
    rough_shrink: float = 0.25  # weight of the neighborhood's typical level, in sale-weights
    rough_few_below: int = 3  # fewer own sales than this: the "few sales" rough level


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

    @property
    def unusual(self) -> bool:
        """Priced far above its building and confirmed by its own deed: a penthouse, a roof deck. It counts
        for its own unit only; as a comparable it pulled other units up (8.28% to 8.50% typical miss)."""
        return "unusual" in self.flags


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
    _prior_cache: dict = field(default_factory=dict, init=False)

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
            if s.known_date < before and s.floor is not None and not s.unusual:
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
        # Built from sales public before the first of the month. Before December 2026 the cache was keyed by
        # quarter but filled with whatever day asked first, so the same data in a different order gave
        # different estimates (the typical miss moved by up to 0.3 points between identical runs).
        cutoff = as_of.replace(day=1)
        key = quarter(as_of)
        if cutoff in self._index_cache:
            return self._index_cache[cutoff]
        grouped = collections.defaultdict(list)
        for s in self.sales:
            if s.known_date < cutoff and not s.unusual:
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
        self._index_cache[cutoff] = idx
        return idx

    # --- rough estimates for buildings that rarely sell --------------------
    def _effect(self, s: Sale, idx: dict, floor: float | None) -> float | None:
        """A sale's $/sf with the neighborhood level, floor and size taken out."""
        level = idx.get((s.neighborhood, quarter(s.sale_date)))
        if level is None:
            return None
        return s.lpsf - level - self.floor_coef * (floor or 0.0) - self.size_coef * math.log(s.sqft)

    def _neighborhood_effect(self, neighborhood: str, as_of: date, idx: dict) -> tuple[float, float] | None:
        """The neighborhood's typical normalized level, and the typical floor of the sales behind it."""
        cutoff = as_of.replace(day=1)  # same reason as the index: one answer per month, whatever asks first
        key = (cutoff, neighborhood)
        if key not in self._prior_cache:
            p = self.params
            pool = [
                s for s in self.sales
                if s.neighborhood == neighborhood and s.known_date < cutoff and not s.developer and not s.unusual
                and s.floor is not None and (cutoff - s.sale_date).days <= p.rough_max_age_years * 365.25
            ]
            effects = [e for s in pool for e in [self._effect(s, idx, s.floor)] if e is not None]
            self._prior_cache[key] = (
                (statistics.median(effects), statistics.median(s.floor for s in pool)) if len(effects) >= 20 else None
            )
        return self._prior_cache[key]

    def predict_rough(self, t: Target, as_of: date) -> dict | None:
        p = self.params
        idx = self.index(as_of)
        now_level = idx.get((t.neighborhood, quarter(as_of)))
        neighborhood = self._neighborhood_effect(t.neighborhood, as_of, idx)
        if now_level is None or neighborhood is None:
            return None
        prior, typical_floor = neighborhood
        own = [
            c for c in self._by_building.get(t.building_id, [])
            if c.known_date <= as_of and not (t.before and c.sale_date >= t.before)
            and 0 <= (as_of - c.sale_date).days <= p.rough_max_age_years * 365.25
            and not (c.unusual and c.bbl != t.bbl)
        ]
        if not own:
            return None
        # A unit whose own sale was far above its building (and confirmed by its deed) isn't like the others,
        # and they aren't like it: its estimate comes from its own sales alone, with no neighborhood pull.
        unusual_unit = any(c.unusual and c.bbl == t.bbl for c in own)
        if unusual_unit:
            own = [c for c in own if c.bbl == t.bbl]
        shrink = 0.0 if unusual_unit else p.rough_shrink
        # A unit with no floor on record is taken to be on its building's typical floor (or the neighborhood's),
        # and a sale with no floor on the unit's floor, so a missing floor can't move the estimate by itself.
        known_floors = [c.floor for c in own if c.floor is not None]
        t_floor = t.floor if t.floor is not None else (statistics.mean(known_floors) if known_floors else typical_floor)
        reads = []
        for c in own:
            e = self._effect(c, idx, c.floor if c.floor is not None else t_floor)
            if e is None:
                continue
            age = (as_of - c.sale_date).days / 365.25
            w = 0.5 ** (age / p.rough_half_life_years) * (p.developer_weight if c.developer else 1.0)
            if c.bbl == t.bbl:
                w *= p.same_unit_boost  # a unit's own past sale is the closest comparison there is
            reads.append((e, w, age, c))
        if not reads:
            return None
        weight = sum(w for _e, w, _a, _c in reads)
        effect = (sum(e * w for e, w, _a, _c in reads) + shrink * prior) / (weight + shrink)
        unit_terms = self.floor_coef * t_floor + self.size_coef * math.log(t.sqft)
        log_psf = now_level + effect + unit_terms
        price = math.exp(log_psf) * t.sqft
        total = weight + shrink
        comps = [
            {"sale_id": c.id, "weight": round(w / total, 3), "adjusted_psf": round(math.exp(now_level + e + unit_terms))}
            for e, w, _a, c in sorted(reads, key=lambda r: -r[1])[:11]
        ]
        if shrink:
            comps.append({"sale_id": None, "weight": round(shrink / total, 3),
                          "adjusted_psf": round(math.exp(now_level + prior + unit_terms))})
        return {
            "predicted_price": round(price),
            "predicted_psf": round(math.exp(log_psf)),
            "low_price": round(price),
            "high_price": round(price),
            "n_comps": len(reads),
            "median_comp_age_days": round(statistics.median(a for _e, _w, a, _c in reads) * 365.25),
            "dispersion": None,
            "confidence": "rough" if len(reads) >= p.rough_few_below else "rough_few",
            "method": "rough",
            "comps": comps,
        }

    # --- prediction ---------------------------------------------------------
    def predict(self, t: Target, as_of: date) -> dict | None:
        p = self.params
        idx = self.index(as_of)
        now_level = idx.get((t.neighborhood, quarter(as_of)))
        psf_reads, mv_reads = [], []
        building = self._by_building.get(t.building_id, [])
        if any(c.unusual and c.bbl == t.bbl and c.known_date <= as_of and not (t.before and c.sale_date >= t.before)
               for c in building):
            return None  # its own sales alone, in predict_rough
        for c in building:
            if c.known_date > as_of or (t.before and c.sale_date >= t.before):
                continue
            if c.unusual and c.bbl != t.bbl:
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
            "method": "comps",
            "comps": [
                {"sale_id": c.id, "weight": round(w, 3), "adjusted_psf": round(math.exp(v))}
                for v, w, _a, c in sorted(psf["kept"], key=lambda r: -r[1])[:12]
            ],
        }

    def estimate(self, t: Target, as_of: date) -> dict | None:
        """Same-building estimate if the building has enough recent sales, otherwise a rough one."""
        return self.predict(t, as_of) or self.predict_rough(t, as_of)

    def _settle(self, reads: list) -> dict | None:
        p = self.params
        if sum(1 for r in reads if r[2] <= p.index_max_years) < p.min_comps:
            return None
        center = wmedian([(v, w) for v, w, _a, _c in reads])
        mad = wmedian([(abs(v - center), w) for v, w, _a, _c in reads]) or 0.03
        kept = [r for r in reads if abs(r[0] - center) <= p.trim_mads * 1.4826 * max(mad, p.trim_min_mad)]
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
