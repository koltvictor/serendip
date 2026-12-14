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
        html = email.message_from_bytes(path.read_bytes(), policy=policy.default).get_body(("html",)).get_content()
        assert not re.search(r"eyJ[A-Za-z0-9_\-]{10,}", html), path.name
        assert not re.search(r"upn=(?!REDACTED)", html), path.name
