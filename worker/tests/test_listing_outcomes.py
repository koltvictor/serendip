"""How a listing ends: sold from deeds or city sales, withdrawn after going quiet."""

from datetime import date, datetime, timezone

from serendip.listings.outcomes import ask_on, decide

FIRST = datetime(2026, 12, 14, 17, 0, tzinfo=timezone.utc)
HISTORY = [{"at": "2026-12-14T17:00:00+00:00", "price": 2_150_000, "source": "compass"},
           {"at": "2027-01-20T15:00:00+00:00", "price": 1_995_000, "source": "citysnap"}]
CUT = datetime(2027, 1, 20, 15, 0, tzinfo=timezone.utc)


def run(deeds=(), sales=(), alert_status="active", last_seen=CUT, today=date(2027, 3, 1)):
    return decide(alert_status, FIRST, last_seen, HISTORY, list(deeds), list(sales), 135, today)


def test_still_for_sale():
    assert run()["status"] == "active" and run()["ended_on"] is None


def test_a_sale_from_before_the_listing_is_the_last_owner_buying():
    assert run(sales=[(date(2019, 5, 1), 1_800_000)], deeds=[(date(2019, 5, 1), 1_800_000)])["status"] == "active"


def test_deed_shows_the_sale_before_the_city_publishes_it():
    out = run(deeds=[(date(2027, 2, 20), 1_950_000)])
    assert out == {"status": "sold", "ended_on": date(2027, 2, 20), "ended_reason": "deed",
                   "sold_price": 1_950_000, "ask_at_sale": 1_995_000}


def test_city_price_wins_when_both_are_there():
    out = run(deeds=[(date(2027, 2, 20), None)], sales=[(date(2027, 2, 21), 1_940_000)])
    assert (out["status"], out["ended_on"], out["sold_price"]) == ("sold", date(2027, 2, 20), 1_940_000)


def test_package_deed_sells_it_but_waits_for_a_price():
    out = run(deeds=[(date(2027, 2, 20), None)])
    assert out["status"] == "sold" and out["sold_price"] is None


def test_asking_price_is_the_one_standing_on_the_sale_date():
    assert run(deeds=[(date(2027, 1, 10), 2_000_000)])["ask_at_sale"] == 2_150_000
    assert ask_on(HISTORY, date(2027, 2, 1)) == 1_995_000


def test_alerts_after_a_sale_mean_it_is_for_sale_again():
    out = run(deeds=[(date(2027, 1, 2), 2_100_000)], last_seen=CUT)  # alert on Jan 20, after the Jan 2 deed
    assert out["status"] == "active"


def test_quiet_for_135_days_with_no_deed_is_withdrawn():
    out = run(today=date(2027, 6, 5))
    assert (out["status"], out["ended_reason"], out["ended_on"]) == ("off_market", "quiet", date(2027, 1, 20))
    assert run(today=date(2027, 6, 1))["status"] == "active"  # 132 days: not yet


def test_in_contract_is_never_called_withdrawn():
    assert run(alert_status="in_contract", today=date(2027, 9, 1))["status"] == "in_contract"


def test_a_sold_alert_without_a_deed_yet():
    out = run(alert_status="sold")
    assert (out["status"], out["ended_reason"], out["sold_price"]) == ("sold", "alert", None)
