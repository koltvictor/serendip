from pathlib import Path

from serendip.intake import parse_email, received_at_from_key

FIXTURES = Path(__file__).parent / "fixtures"


def test_parse_html_alert():
    parsed = parse_email((FIXTURES / "streeteasy_alert.eml").read_bytes())
    assert parsed["sender"] == "alerts@email.streeteasy.com"
    assert parsed["subject"].startswith("2 new listings")
    assert "$3,600,000" in parsed["text"]
    assert ".x{color:red}" not in parsed["text"]
    assert parsed["date"].isoformat() == "2026-12-14T07:02:11-05:00"


def test_received_at_from_key():
    when = received_at_from_key("inbox/2026/12/14/1797260531000-abc.eml")
    assert when.isoformat() == "2026-12-14T15:02:11+00:00"
    assert received_at_from_key("inbox/odd-name.eml") is None
