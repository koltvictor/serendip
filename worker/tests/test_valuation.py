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


def test_calibration_per_kind_of_unit():
    from serendip.valuation.run import _below, calibrate, kind_of, traits

    # 100 ordinary estimates missing by up to 10%, 100 hard ones by up to 30%, 5 rough ones (too few).
    rows = [{"error": e / 1000, "method": "comps", "kind_of_unit": "standard"} for e in range(-100, 100, 2)]
    rows += [{"error": e / 1000, "method": "comps", "kind_of_unit": "two_hard"} for e in range(-300, 300, 6)]
    rows += [{"error": 0.05, "method": "rough", "kind_of_unit": "rough"}] * 5
    k = calibrate(rows, alarm_rate=0.05)
    for kind in ("standard", "two_hard"):
        pool = [r for r in rows if r["kind_of_unit"] == kind]
        inside = sum(abs(math.log1p(r["error"])) <= k[kind]["range"] for r in pool) / len(pool)
        alarms = sum(_below(r["error"]) >= k[kind]["bar"] for r in pool) / len(pool)
        assert inside >= 0.8 and alarms <= 0.06
    assert k["two_hard"]["bar"] > 2 * k["standard"]["bar"]  # harder units need a much bigger discount
    assert k["two_hard"]["downside"] < k["two_hard"]["bar"]  # 1 in 10 is a smaller miss than 1 in 20
    assert "rough" not in k  # five rough resales, and no other rough ones to borrow from
    assert kind_of("comps", "high", traits("comps", 25, True, 3000, "TriBeCa")) == "two_hard"
    assert kind_of("comps", "high", traits("comps", 25, False, 1200, "SoHo")) == "standard"
    assert kind_of("rough", "rough_few", []) == "rough_few"


def _neighborhood(n=200, building_id=2):
    """Plenty of sales in other SoHo buildings, so the neighborhood index and typical level exist."""
    out = []
    for i in range(n):
        d = date(2021 + i % 5, 1 + i % 12, 1 + i % 27)
        out.append(Sale(id=1000 + i, bbl=f"n{i}", building_id=building_id + i % 4, neighborhood="SoHo", sale_date=d,
                        known_date=d, price=2_000_000, sqft=1000, floor=5, line="A", market_value=None, flags=[]))
    return out


def test_rough_estimate_needs_the_buildings_own_sales():
    v = Valuer(_neighborhood())
    v.fit(date(2026, 1, 1))
    assert v.predict_rough(Target("x", 1, "SoHo", 1000, 5, "A", None), date(2026, 1, 1)) is None


def test_rough_estimate_from_two_own_sales_leans_on_them():
    sales = _neighborhood() + [_sale(1, date(2022, 6, 1), 3_000_000), _sale(2, date(2023, 6, 1), 3_000_000)]
    v = Valuer(sales)
    v.fit(date(2026, 1, 1))
    t = Target("x", 1, "SoHo", 1000, 5, "A", None)
    assert v.predict(t, date(2026, 1, 1)) is None  # too few recent sales for a same-building estimate
    p = v.estimate(t, date(2026, 1, 1))
    assert p["method"] == "rough" and p["confidence"] == "rough_few" and p["n_comps"] == 2
    assert 2_600_000 < p["predicted_price"] < 3_100_000  # mostly the building's own level, a little toward SoHo's
    assert p["comps"][-1]["sale_id"] is None  # the neighborhood's share is shown as its own line


def test_rough_estimate_unaffected_by_a_missing_floor():
    sales = _neighborhood() + [_sale(1, date(2023, 6, 1), 3_000_000, floor=None), _sale(2, date(2024, 6, 1), 3_000_000, floor=None)]
    v = Valuer(sales)
    v.floor_coef, v.size_coef = 0.02, 0.0
    typical = v.predict_rough(Target("x", 1, "SoHo", 1000, 5, "A", None), date(2026, 1, 1))  # SoHo's typical floor
    unknown = v.predict_rough(Target("x", 1, "SoHo", 1000, None, "A", None), date(2026, 1, 1))
    higher = v.predict_rough(Target("x", 1, "SoHo", 1000, 9, "A", None), date(2026, 1, 1))
    assert typical and unknown and abs(typical["predicted_price"] / unknown["predicted_price"] - 1) < 0.001
    # The building's own floorless sales don't move with the floor; only the small neighborhood share does.
    assert 1.0 < higher["predicted_price"] / typical["predicted_price"] < 1.02


def test_an_unusual_sale_counts_for_its_own_unit_only():
    # 153 Chambers: three ordinary sales at about $1,300/sq ft, and unit 5's deed-confirmed $3,400/sq ft.
    sales = _neighborhood()
    for i, (d, price) in enumerate([(date(2024, 6, 7), 1_300_000), (date(2025, 6, 25), 1_350_000), (date(2025, 9, 1), 1_250_000)]):
        sales.append(Sale(id=10 + i, bbl=f"b{i}", building_id=1, neighborhood="SoHo", sale_date=d, known_date=d,
                          price=price, sqft=1000, floor=3 + i, line=None, market_value=None, flags=[]))
    sales.append(Sale(id=20, bbl="ph", building_id=1, neighborhood="SoHo", sale_date=date(2023, 7, 12),
                      known_date=date(2023, 7, 12), price=3_400_000, sqft=1000, floor=5, line=None, market_value=None,
                      flags=["unusual"]))
    v = Valuer(sales)
    v.fit(date(2026, 1, 1))
    other = v.estimate(Target("b9", 1, "SoHo", 1000, 4, None, None), date(2026, 1, 1))
    assert other is not None and all(c["sale_id"] != 20 for c in other["comps"])
    assert other["predicted_price"] < 1_600_000
    own = v.estimate(Target("ph", 1, "SoHo", 1000, 5, None, None), date(2026, 1, 1))
    assert own is not None and [c["sale_id"] for c in own["comps"]] == [20]
    assert 3_000_000 < own["predicted_price"] < 3_800_000  # its own price, moved with the neighborhood
