"""The listing reader, tested on real saved-search alerts (tokens removed; see fixtures/listings)."""

import re
from pathlib import Path

import pytest
from bs4 import BeautifulSoup

from serendip.listings.read import current_price, event_from, read_alert, split_address, unit_key
from serendip.listings.store import listing_key, street_key

ALERTS = Path(__file__).parent / "fixtures" / "listings"


def read(name):
    return read_alert((ALERTS / f"{name}.eml").read_bytes())


@pytest.mark.parametrize(
    "name, site, unit, price, beds, baths, event, url_part, source_id",
    [
        ("compass_5a", "compass", "5A", 5_250_000, 2, 3, "new",
         "compass.com/homedetails/45-White-St-Unit-5A-Manhattan-NY-10013/2260506581444687801_lid/", "2260506581444687801"),
        ("compass_2b", "compass", "2B", 4_995_000, 3, 3, "new",
         "compass.com/homedetails/45-White-St-Unit-2B-Manhattan-NY-10013/2260520727036834177_lid/", "2260520727036834177"),
        ("cityrealty_5a", "cityrealty", "5A", 5_250_000, 2, 3, "new",
         "cityrealty.com/nyc/tribeca/45-white-street/68053/5A/aTJGbVjKzXrR", "aTJGbVjKzXrR"),
        ("cityrealty_2b", "cityrealty", "2B", 4_995_000, 3, 3, "new",
         "cityrealty.com/nyc/tribeca/45-white-street/68053/2B/BjkxyguizTCsN", "BjkxyguizTCsN"),
        ("citysnap_2b", "citysnap", "2-B", 4_995_000, 3, 3, "new",
         "citysnap.com/NY/New-York/45-White-Street/property/16477778", "16477778"),
        ("citysnap_5a", "citysnap", "5A", 5_250_000, 2, 3, "new",
         "citysnap.com/NY/New-York/45-White-Street/property/16534777", "16534777"),
    ],
)
def test_reads_each_site(name, site, unit, price, beds, baths, event, url_part, source_id):
    reading = read(name)
    assert reading.source == site and reading.alert and reading.why == "listings"
    assert len(reading.observations) == 1
    o = reading.observations[0]
    assert (o.street, o.unit, o.price, o.beds, o.baths, o.event) == ("45 White Street", unit, price, beds, baths, event)
    assert o.url == "https://www." + url_part and "?" not in o.url
    assert o.source_id == source_id
    assert o.sqft is None  # none of these alerts gives a size; Citysnap's "00 Sq Ft" means unknown


def test_cityrealty_reads_type_of_home():
    assert read("cityrealty_5a").observations[0].home_type == "condo"


def test_one_unit_gets_one_key_on_every_site():
    keys = {name: listing_key(read(name).observations[0].street, read(name).observations[0].unit)
            for name in ("compass_2b", "cityrealty_2b", "citysnap_2b")}
    assert set(keys.values()) == {"45WHITEST|2B"}
    assert listing_key(read("compass_5a").observations[0].street, "5A") == "45WHITEST|5A"


def test_other_mail_is_not_a_listing():
    confirm = (b"From: Compass <no-reply@compass.com>\r\nTo: in@serendip.gallery\r\nSubject: Please confirm your email\r\n"
               b"Content-Type: text/html; charset=utf-8\r\n\r\n<html><body><p>Confirm your email</p></body></html>")
    reading = read_alert(confirm)
    assert (reading.source, reading.alert, reading.why) == ("compass", False, "not_alert")
    forward = b"From: Milo <milo@milomiloscia.com>\r\nSubject: Fwd: report\r\n\r\nhello"
    assert read_alert(forward).why == "sender"


def test_a_saved_search_email_with_no_readable_card_is_flagged():
    raw = (ALERTS / "compass_5a.eml").read_bytes().replace(b"listingComponentV2", b"somethingElse")
    reading = read_alert(raw)
    assert reading.alert and reading.why == "unreadable" and not reading.observations


@pytest.mark.parametrize(
    "text, street, unit",
    [
        ("45 White Street, Unit 5A, Manhattan, NY, 10013", "45 White Street", "5A"),
        ("45 White Street, 5A", "45 White Street", "5A"),
        ("45 White Street #2-B", "45 White Street", "2-B"),
        ("108 Leonard Street, PH-A", "108 Leonard Street", "PH-A"),
        ("145 Hudson Street, Apt. 12A", "145 Hudson Street", "12A"),
        ("12 Warren Street, New York, NY 10007", "12 Warren Street", None),
    ],
)
def test_split_address(text, street, unit):
    assert split_address(text) == (street, unit)


def test_unit_and_street_keys_line_up_with_city_spellings():
    assert unit_key("#2-B") == unit_key("2B") == "2B"
    assert unit_key("PH-A") == unit_key("PHA")
    assert street_key("25 Fifth Avenue") == street_key("25 5TH AVENUE") == street_key("25 5 AVENUE")
    assert street_key("180 Avenue of the Americas") == street_key("180 6TH AVENUE") == street_key("180 AVENUE OF THE AMER")


def test_struck_price_is_the_old_one():
    html = '<b><span style="text-decoration: line-through">$5,250,000</span> $4,995,000</b>'
    assert current_price(BeautifulSoup(html, "html.parser").b) == 4_995_000
    assert current_price(BeautifulSoup("<b><s>$3M</s> $2.75M</b>", "html.parser").b) == 2_750_000


@pytest.mark.parametrize(
    "label, event",
    [("NEW MATCH", "new"), ("Just Listed!", "new"), ("PRICE DROP", "price_change"), ("Price Reduced", "price_change"),
     ("IN CONTRACT", "in_contract"), ("SOLD", "sold"), ("Back on market", "back_on_market"), ("new listing", "new"),
     (None, "seen")],
)
def test_event_from(label, event):
    assert event_from(label) == event


def test_fixtures_hold_no_tokens():
    """The repo is public: test copies of real alerts must not carry login or unsubscribe tokens."""
    import email
    from email import policy

    for path in ALERTS.glob("*.eml"):
        msg = email.message_from_bytes(path.read_bytes(), policy=policy.default)
        for part in ("html", "plain"):
            body = msg.get_body((part,))
            content = body.get_content() if body is not None else ""
            assert not re.search(r"eyJ[A-Za-z0-9_\-]{10,}", content), path.name
            assert not re.search(r"upn=(?!REDACTED)", content), path.name
            assert not re.search(r"[?&](?:amp;)?_e=", content), path.name  # StreetEasy's per-reader link token


def test_citysnap_single_listing_alert():
    # "New Listing in Serendip search": one listing, linked to /listing/<id> instead of /property/<id>.
    reading = read("citysnap_153c5")
    assert reading.source == "citysnap" and reading.why == "listings" and len(reading.observations) == 1
    o = reading.observations[0]
    assert (o.street, o.unit, o.price, o.beds, o.baths, o.sqft, o.event) == (
        "153 Chambers Street", "5", 5_700_000, 2, 2.5, 2100, "new")
    assert o.url == "https://www.citysnap.com/NY/New-York/153-Chambers-Street/listing/236351273"
    assert o.source_id == "236351273"


def test_cityrealty_price_cut_keeps_listing_date_and_old_price():
    reading = read("cityrealty_153c5_cut")
    assert reading.why == "listings" and len(reading.observations) == 1
    o = reading.observations[0]
    assert (o.street, o.unit, o.price, o.event) == ("153 Chambers Street", "5", 5_700_000, "price_change")
    assert (o.listed_on, o.was_price, o.sqft, o.baths) == ("2026-09-15", 5_950_000, 2100, 2.5)


def test_listed_on_reads_long_and_short_months():
    from serendip.listings.read import listed_on
    assert listed_on("Listed on Sep 15, 2026") == "2026-09-15"
    assert listed_on("Listed on September 5, 2026") == "2026-09-05"
    assert listed_on("Listed Today at 5:13 pm") is None


def test_struck_price_goes_where_it_belongs():
    from datetime import datetime, timedelta, timezone
    from serendip.listings.store import with_struck_prices
    t = datetime(2026, 12, 15, 0, 10, tzinfo=timezone.utc)
    listed = datetime(2026, 9, 15, 17, tzinfo=timezone.utc)
    # Citysnap's alert came 13 seconds before CityRealty's, which showed $5.95M struck through.
    history = [{"at": t.isoformat(), "price": 5_700_000, "source": "citysnap"}]
    out = with_struck_prices(history, [(5_950_000, t + timedelta(seconds=13), "cityrealty")], listed)
    assert [h["price"] for h in out] == [5_950_000, 5_700_000]
    assert out[0]["at"] == listed.isoformat() and out[0]["stated"]
    # Already seen: nothing added
    seen = [{"at": listed.isoformat(), "price": 5_950_000, "source": "x"}, *history]
    assert with_struck_prices(seen, [(5_950_000, t, "cityrealty")], listed) == seen


def test_streeteasy_digest():
    # "Saved search update": two new to market, three with changes. The listing pages come from the
    # plain-text copy, because every HTML link is a click tracker.
    reading = read("streeteasy_digest")
    assert reading.source == "streeteasy" and reading.why == "listings" and len(reading.observations) == 5
    by_unit = {o.unit: o for o in reading.observations}
    o = by_unit["2B"]
    assert (o.street, o.price, o.beds, o.baths, o.sqft, o.event, o.home_type) == (
        "45 White Street", 4_995_000, 2, 3, 1891, "new", "condo")
    assert o.url == "https://streeteasy.com/sale/1860603" and o.source_id == "1860603"
    assert listing_key(o.street, o.unit) == "45WHITEST|2B"
    warren = by_unit["510"]
    assert (warren.street, warren.price, warren.sqft, warren.event, warren.label) == (
        "101 Warren Street", 4_295_000, 2004, "seen", "Open House")
    assert by_unit["4A"].home_type == "co-op"
    assert (by_unit["18L"].beds, by_unit["18L"].sqft) == (0, None)  # a studio, size not given


def test_streeteasy_account_mail_is_not_a_listing():
    raw = (b"From: StreetEasy <noreply@email.streeteasy.com>\r\nTo: in@serendip.gallery\r\nSubject: Welcome\r\n"
           b"Content-Type: text/html; charset=utf-8\r\n\r\n<html><body><p>Welcome to StreetEasy</p></body></html>")
    assert read_alert(raw).why == "not_alert"


def test_long_and_penthouse_units_split_from_the_street():
    from serendip.listings.read import clean_unit, split_address
    assert split_address("111 Murray St. ##49E") == ("111 Murray St.", "49E")
    assert split_address("100 Barclay Street #PENTHOUSE-NO") == ("100 Barclay Street", "PENTHOUSE-NO")
    assert split_address("100 Barclay Street PENTHOUSE-NO") == ("100 Barclay Street", "PENTHOUSE-NO")
    assert split_address("1 Penthouse Lane") == ("1 Penthouse Lane", None)
    assert [clean_unit(u) for u in ("#49E", "Unit 5A", "Apt. 3", "PH-B", "#", None)] == ["49E", "5A", "3", "PH-B", None, None]
