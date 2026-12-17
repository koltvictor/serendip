"""Backtest the valuation against recorded sales, then value every unit as of today.

Backtest: every usable sale since BACKTEST_FROM is predicted with what was known `lag` days before
it closed (comparables already public, the price index as it stood, floor and size effects fitted
on sales before BACKTEST_FROM). The errors are summarised per segment and stored with the run.
"""

from __future__ import annotations

import collections
import logging
import math
from datetime import date, timedelta

from psycopg.types.json import Jsonb

from ..city.load import load_histories
from ..city.signals import History, unit_signals
from ..db import connect
from .engine import MODEL_VERSION, Params, Sale, Target, Valuer

log = logging.getLogger("serendip.valuation")
BACKTEST_FROM = date(2023, 1, 1)
# The final exam: resales from this date on are graded on their own and never used to choose how estimates
# are made. A change to the engine is kept only if it holds up here too, not just on the earlier sales.
# (Choices made before December 2026 were tested on these sales too; every sale added since is unseen.)
EXAM_FROM = date(2026, 4, 1)
# The range shown with each estimate is set so this share of past resales landed inside it.
RANGE_COVERAGE = 0.8
# A sale someone flagged as not a market sale, or with wrong details, stops counting until the flag is removed.
EXCLUDING_FLAGS = ("not_market", "wrong_details")


def _settings(conn) -> dict:
    return {r["key"]: r["value"] for r in conn.execute("select key, value from settings")}


def load_sales(conn) -> list[Sale]:
    rows = conn.execute(
        """
        select s.id, s.bbl, u.building_id, b.neighborhood, s.sale_date, s.known_date, s.price::float as price,
               u.sqft::float as sqft, u.floor, u.line, u.market_value::float as market_value, s.flags, b.year_built,
               (u.unit_label ~* '^\\s*(PH|PENTHOUSE)' or (u.floor is not null and u.floor >= top.floor)) as top
        from sales s
        join units u on u.bbl = s.bbl
        join buildings b on b.id = u.building_id
        left join (select building_id, max(floor) as floor from units group by building_id) top on top.building_id = u.building_id
        where not s.excluded and s.price > 0 and u.sqft > 0
          and not exists (select 1 from flags f where f.subject_kind = 'sale' and f.subject_id = s.id::text
                          and f.closed_at is null and f.reason = any(%s))
        """,
        (list(EXCLUDING_FLAGS),),
    ).fetchall()
    return [Sale(**r) for r in rows]


def _era(year: int | None) -> str:
    if not year:
        return "unknown"
    return "prewar" if year < 1940 else ("postwar" if year < 2000 else "new")


def _age_bucket(days: int) -> str:
    years = days / 365.25
    return "under 1 year" if years < 1 else ("1 to 2 years" if years < 2 else "over 2 years")


def summarise(rows: list[dict]) -> dict:
    errors = [r["error"] for r in rows]
    if not errors:
        return {"n": 0}
    absolute = sorted(abs(e) for e in errors)
    signed = sorted(errors)
    return {
        "n": len(errors),
        "median_error": round(absolute[len(absolute) // 2], 4),
        "within_5": round(sum(e <= 0.05 for e in absolute) / len(absolute), 3),
        "within_10": round(sum(e <= 0.10 for e in absolute) / len(absolute), 3),
        "bias": round(signed[len(signed) // 2], 4),
    }


def _quantile(values: list[float], q: float) -> float | None:
    values = sorted(values)
    return values[min(len(values) - 1, int(q * len(values)))] if values else None


# --- kinds of unit -------------------------------------------------------------------------------
# Estimates miss by very different amounts for different units, so ranges and the cheap bar are set per
# kind of unit, from how past estimates of that kind did. Same-building estimates are sorted by how many
# of these traits a unit has; each one made past estimates miss by more (December 2026 test).
HARD_NEIGHBORHOODS = ("Greenwich Village & NoHo", "West Village")
KINDS = ("standard", "one_hard", "two_hard", "rough", "rough_few")
MIN_KIND_N = 60  # fewer past resales than this: the kind borrows its method's figures
DOWNSIDE_SHARE = 0.10  # the deal's downside case: our estimate as far too high as 1 time in 10
TAIL = [round(0.80 + 0.005 * i, 3) for i in range(40)]  # where "how often we were this far too high" is read


def traits(method: str, n_comps: int, top: bool, sqft: float, neighborhood: str) -> list[str]:
    if method == "rough":
        return []
    out = []
    if top:
        out.append("top_floor")
    if sqft >= 2600:
        out.append("large")
    if n_comps < 10:
        out.append("few_sales")
    if neighborhood in HARD_NEIGHBORHOODS:
        out.append("villages")
    return out


def kind_of(method: str, confidence: str, found: list[str]) -> str:
    if method == "rough":
        return confidence  # "rough" or "rough_few"
    return ("standard", "one_hard", "two_hard")[min(len(found), 2)]


def _below(error: float) -> float:
    """How far the real price sat below the estimate: 1 - price / estimate (negative when it sold above)."""
    return error / (1 + error)


def calibrate(rows: list[dict], alarm_rate: float) -> dict:
    """Per kind: the range that held RANGE_COVERAGE of past resales, the typical miss, how far below its
    estimate a resale landed only `alarm_rate` of the time (the cheap bar), the same at 1 in 10 (the
    deal's downside), and the tail used to say how often an estimate was a given amount too high."""
    up = lambda x: math.ceil(x * 10_000) / 10_000  # noqa: E731
    def stats(pool: list[dict]) -> dict:
        logs = [abs(math.log1p(r["error"])) for r in pool]
        below = [_below(r["error"]) for r in pool]
        return {"n": len(pool), "typical": round(_quantile([abs(r["error"]) for r in pool], 0.5), 4),
                "range": up(_quantile(logs, RANGE_COVERAGE)), "bar": round(_quantile(below, 1 - alarm_rate), 4),
                "downside": round(_quantile(below, 1 - DOWNSIDE_SHARE), 4),
                "tail": [round(_quantile(below, q), 4) for q in TAIL]}
    out = {}
    for kind in KINDS:
        pool = [r for r in rows if r["kind_of_unit"] == kind]
        if len(pool) >= MIN_KIND_N:
            out[kind] = stats(pool)
            continue
        method = [r for r in rows if r["method"] == ("rough" if kind.startswith("rough") else "comps")]
        if len(method) >= MIN_KIND_N:
            out[kind] = {**stats(method), "n": len(pool), "borrowed": True}
    return out


def calibration_check(tuning: list[dict], exam: list[dict], alarm_rate: float) -> dict:
    """Calibrate on the earlier sales only, then see how the final exam's resales fared against it."""
    kinds = calibrate(tuning, alarm_rate)
    def grade(pool):
        pool = [r for r in pool if r["kind_of_unit"] in kinds]
        if not pool:
            return {"n": 0}
        k = lambda r: kinds[r["kind_of_unit"]]  # noqa: E731
        return {"n": len(pool),
                "inside": round(sum(abs(math.log1p(r["error"])) <= k(r)["range"] for r in pool) / len(pool), 3),
                "false_cheap": round(sum(_below(r["error"]) >= k(r)["bar"] for r in pool) / len(pool), 3)}
    return {"overall": grade(exam), "by_kind": {kind: grade([r for r in exam if r["kind_of_unit"] == kind]) for kind in kinds}}


def grade_signals(conn, sales: list[Sale], graded: list[tuple]) -> dict:
    """For each signal, how the resales that carried it four months before closing compared with their
    estimates. gap = estimate / price - 1, so a positive gap means it sold below the estimate."""
    histories = load_histories(conn)
    out: dict[str, list[float]] = collections.defaultdict(list)
    for s, as_of, error in graded:
        out["all_resales"].append(error)
        found = unit_signals(histories.get(s.bbl, History()), as_of, s.year_built, use_owner=False)
        for kind in found:
            out[kind].append(error)
    summary = {}
    for kind, gaps in out.items():
        gaps = sorted(gaps)
        summary[kind] = {"n": len(gaps), "median_gap": round(gaps[len(gaps) // 2], 4),
                         "sold_10_below": round(sum(g >= 1 / 0.9 - 1 for g in gaps) / len(gaps), 3)}
    return summary


def backtest(conn, sales: list[Sale], params: Params, lag_days: int, gate: float, alarm_rate: float = 0.05) -> dict:
    valuer = Valuer(sales, params)
    floor_coef, size_coef, n_fit = valuer.fit(BACKTEST_FROM)
    run_id = conn.execute(
        "insert into accuracy_runs (model_version, params) values (%s, %s) returning id",
        (MODEL_VERSION, Jsonb({**params.__dict__, "lag_days": lag_days, "floor_coef": floor_coef,
                               "size_coef": size_coef, "fit_n": n_fit, "from": BACKTEST_FROM.isoformat()})),
    ).fetchone()["id"]

    scored, unscored, unscored_comps = [], collections.Counter(), collections.Counter()
    graded: list[tuple] = []
    rows = []
    for s in sales:
        if s.sale_date < BACKTEST_FROM:
            continue
        kind = "developer" if s.developer else "resale"
        as_of = s.sale_date - timedelta(days=lag_days)
        t = Target(s.bbl, s.building_id, s.neighborhood, s.sqft, s.floor, s.line, s.market_value, before=s.sale_date,
                   top=bool(s.top))
        p = valuer.estimate(t, as_of)
        if p is None:
            unscored[kind] += 1
            continue
        if p["method"] == "rough":
            unscored_comps[kind] += 1
        error = p["predicted_price"] / s.price - 1
        found = traits(p["method"], p["n_comps"], bool(s.top), s.sqft, s.neighborhood)
        segment = {"kind": kind, "method": p["method"], "neighborhood": s.neighborhood, "era": _era(s.year_built),
                   "confidence": p["confidence"], "comp_age": _age_bucket(p["median_comp_age_days"]),
                   "kind_of_unit": kind_of(p["method"], p["confidence"], found), "traits": found}
        scored.append({"error": error, "exam": s.sale_date >= EXAM_FROM, **segment})
        rows.append((s, as_of, p, error, segment))
        if kind == "resale":
            graded.append((s, as_of, error))

    all_resale = [r for r in scored if r["kind"] == "resale"]
    kinds = calibrate(all_resale, alarm_rate)
    width = lambda seg: kinds.get(seg["kind_of_unit"], {}).get("range", 0.15)  # noqa: E731
    rows = [
        (run_id, s.bbl, p["method"], s.id, as_of, p["predicted_price"], p["predicted_psf"],
         round(p["predicted_price"] * math.exp(-width(segment))),
         round(p["predicted_price"] * math.exp(width(segment))),
         p["n_comps"], p["median_comp_age_days"], p["dispersion"], p["confidence"],
         Jsonb(p["comps"]), s.price, round(error, 4), Jsonb(segment))
        for s, as_of, p, error, segment in rows
    ]

    conn.cursor().executemany(
        """
        insert into predictions (kind, model_version, run_id, subject_kind, subject_id, method, sale_id, as_of,
          predicted_price, predicted_psf, low_price, high_price, n_comps, median_comp_age_days, dispersion,
          confidence, comps, actual_price, error_pct, segment)
        values ('backtest', %s, %s, 'unit', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        [(MODEL_VERSION, *r) for r in rows],
    )

    # The headline and the gate stay on same-building estimates; rough ones are graded beside them.
    resale = [r for r in all_resale if r["method"] == "comps"]
    rough = [r for r in all_resale if r["method"] == "rough"]
    by = lambda key, pool: {  # noqa: E731
        value: summarise([r for r in pool if r[key] == value])
        for value in sorted({r[key] for r in pool})
    }
    total = {k: sum(1 for s in sales if s.sale_date >= BACKTEST_FROM and (s.developer == (k == "developer"))) for k in ("resale", "developer")}
    summary = {
        "resale": summarise(resale),
        "developer": summarise([r for r in scored if r["kind"] == "developer" and r["method"] == "comps"]),
        "rough": summarise(rough),
        "tuning": summarise([r for r in resale if not r["exam"]]),
        "exam": summarise([r for r in resale if r["exam"]]),
        "exam_rough": summarise([r for r in rough if r["exam"]]),
        "exam_from": EXAM_FROM.isoformat(),
        "rough_by_neighborhood": by("neighborhood", rough),
        "rough_by_confidence": by("confidence", rough),
        "coverage": {k: round((total[k] - unscored[k] - unscored_comps[k]) / total[k], 3) if total[k] else None
                     for k in total},
        "coverage_with_rough": {k: round((total[k] - unscored[k]) / total[k], 3) if total[k] else None for k in total},
        "by_neighborhood": by("neighborhood", resale),
        "by_era": by("era", resale),
        "by_confidence": by("confidence", resale),
        "by_comp_age": by("comp_age", resale),
        "range": {"coverage": RANGE_COVERAGE, "half_width": {k: v["range"] for k, v in kinds.items()}},
        "kinds": kinds,
        "alarm_rate": alarm_rate,
        "calibration_check": calibration_check([r for r in all_resale if not r["exam"]],
                                               [r for r in all_resale if r["exam"]], alarm_rate),
        "signals": grade_signals(conn, sales, graded),
        "gate": gate,
        "lag_days": lag_days,
        "from": BACKTEST_FROM.isoformat(),
    }
    gate_pass = bool(resale) and summary["resale"]["median_error"] <= gate
    conn.execute("update accuracy_runs set summary = %s, gate_pass = %s where id = %s", (Jsonb(summary), gate_pass, run_id))
    conn.execute("delete from predictions where kind = 'backtest' and run_id <> %s", (run_id,))
    conn.commit()
    return {"run_id": run_id, "resale": summary["resale"], "rough": summary["rough"], "coverage": summary["coverage"],
            "coverage_with_rough": summary["coverage_with_rough"], "gate_pass": gate_pass, "kinds": kinds,
            "calibration_check": summary["calibration_check"]["overall"]}


def value_today(conn, sales: list[Sale], params: Params, kinds: dict) -> dict:
    today = date.today()
    valuer = Valuer(sales, params)
    valuer.fit(today)
    units = conn.execute(
        """
        select u.bbl, u.building_id, b.neighborhood, u.sqft::float as sqft, u.floor, u.line,
               u.market_value::float as market_value,
               coalesce(u.unit_label ~* '^\\s*(PH|PENTHOUSE)' or u.floor >= top.floor, false) as top
        from units u join buildings b on b.id = u.building_id
        left join (select building_id, max(floor) as floor from units group by building_id) top on top.building_id = u.building_id
        where u.sqft > 0
        """
    ).fetchall()
    rows = []
    for u in units:
        p = valuer.estimate(Target(**u), today)
        if p:
            found = traits(p["method"], p["n_comps"], u["top"], u["sqft"], u["neighborhood"])
            kind = kind_of(p["method"], p["confidence"], found)
            w = kinds.get(kind, {}).get("range", 0.15)
            rows.append((MODEL_VERSION, u["bbl"], p["method"], today, p["predicted_price"], p["predicted_psf"],
                         round(p["predicted_price"] * math.exp(-w)), round(p["predicted_price"] * math.exp(w)),
                         p["n_comps"], p["median_comp_age_days"], p["dispersion"],
                         p["confidence"], Jsonb(p["comps"]), Jsonb({"kind_of_unit": kind, "traits": found})))
    conn.execute("delete from predictions where kind = 'live'")
    conn.cursor().executemany(
        """
        insert into predictions (kind, model_version, subject_kind, subject_id, method, as_of, predicted_price,
          predicted_psf, low_price, high_price, n_comps, median_comp_age_days, dispersion, confidence, comps, segment)
        values ('live', %s, 'unit', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        rows,
    )
    conn.commit()
    return {"units": len(units), "valued": len(rows), "rough": sum(1 for r in rows if r[2] == "rough")}


def run(database_url: str) -> dict:
    with connect(database_url) as conn:
        # One valuation at a time: a flag can ask for one while the weekly refresh is running another.
        conn.execute("select pg_advisory_lock(7310)")
        settings = _settings(conn)
        params = Params(
            half_life_years=float(settings.get("comp_half_life_years", 1.5)),
            max_age_years=float(settings.get("comp_max_age_years", 5)),
            index_max_years=float(settings.get("index_max_years", 3)),
            min_comps=int(settings.get("min_comparables", 3)),
        )
        sales = load_sales(conn)
        result = backtest(conn, sales, params, int(settings.get("backtest_lag_days", 120)),
                          float(settings.get("gate_median_error", 0.07)), float(settings.get("list_a_alarm_rate", 0.05)))
        result["today"] = value_today(conn, sales, params, result["kinds"])
    return result
