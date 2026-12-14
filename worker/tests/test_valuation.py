import math
from datetime import date

from serendip.valuation.engine import Sale, Target, Valuer


def _sale(i, d, price, sqft=1000, floor=5, bbl=None, mv=None):
    return Sale(id=i, bbl=bbl or f"u{i}", building_id=1, neighborhood="SoHo", sale_date=d, known_date=d,
                price=price, sqft=sqft, floor=floor, line="A", market_value=mv, flags=[])


def test_needs_three_recent_comparables():
    sales = [_sale(1, date(2025, 1, 1), 2_000_000), _sale(2, date(2025, 3, 1), 2_100_000)]
    v = Valuer(sales)
    t = Target("x", 1, "SoHo", 1000, 5, "A", None)
    assert v.predict(t, date(2026, 1, 1)) is None


def test_values_from_same_building_and_ignores_future_sales():
    sales = [_sale(i, date(2025, m, 1), 2_000_000 + i * 10_000) for i, m in enumerate(range(1, 7), start=1)]
    sales.append(_sale(99, date(2026, 6, 1), 9_000_000))  # sold after the as-of date: must be ignored
    v = Valuer(sales)
    p = v.predict(Target("x", 1, "SoHo", 1000, 5, "A", None), date(2026, 1, 1))
    assert p is not None and 1_900_000 < p["predicted_price"] < 2_200_000
    assert all(c["sale_id"] != 99 for c in p["comps"])


def test_drops_a_wild_comparable():
    sales = [_sale(i, date(2025, m, 1), 2_000_000) for i, m in enumerate(range(1, 7), start=1)]
    sales.append(_sale(50, date(2025, 8, 1), 200_000))
    p = Valuer(sales).predict(Target("x", 1, "SoHo", 1000, 5, "A", None), date(2026, 1, 1))
    assert all(c["sale_id"] != 50 for c in p["comps"])


def test_range_widths_cover_eighty_percent_per_level():
    from serendip.valuation.run import range_widths

    rows = [{"error": e / 100, "confidence": "high"} for e in range(-20, 21)]  # misses up to 20%
    rows += [{"error": 0.05, "confidence": "low"}] * 5  # too few to calibrate on their own
    w = range_widths(rows)
    inside = sum(abs(math.log1p(r["error"])) <= w["high"] for r in rows if r["confidence"] == "high")
    assert inside / 41 >= 0.8
    assert w["low"] > 0 and w["medium"] == w["low"]  # both fall back to the overall width
