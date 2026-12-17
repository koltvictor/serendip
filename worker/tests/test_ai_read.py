"""The AI reader with Claude's reply simulated: what it sends, and what it keeps from the answer."""
from email.message import EmailMessage

from serendip.listings import ai_read


def _forward() -> bytes:
    blast = EmailMessage()
    blast["Subject"] = "New exclusive: 153 Chambers Street #5"
    blast["From"] = "agent@broker.example"
    blast.set_content("Just listed in TriBeCa: 153 Chambers Street, #5. $5,700,000. 2 beds, 2.5 baths, 2,100 sf.")
    msg = EmailMessage()
    msg["Subject"] = "FW: listings"
    msg["From"] = "owner@example.com"
    msg.set_content("See below.")
    msg.add_attachment(blast)
    msg.add_attachment(b"%PDF-1.4 fake", maintype="application", subtype="pdf", filename="sheet.pdf")
    msg.add_attachment(b"PK fake", maintype="application",
                       subtype="vnd.openxmlformats-officedocument.spreadsheetml.sheet", filename="blast.xlsx")
    return msg.as_bytes()


REPLY = {"listings": [
    {"address": "153 Chambers Street", "unit": "5", "deal": "sale", "price": 5_700_000, "previous_price": 5_950_000,
     "event": "price_change", "home_type": "condo", "neighborhood": "TriBeCa", "beds": 2, "baths": 2.5, "sqft": 2100,
     "condition": "unknown", "quote": "153 Chambers Street, #5. $5,700,000. Call Jane at (212) 555-0100 or jane@x.com"},
    {"address": "26 Grove Street", "unit": "2A", "deal": "rental", "price": 6500, "previous_price": None,
     "event": "new", "home_type": "unknown", "neighborhood": "West Village", "beds": 1, "baths": 1, "sqft": None,
     "condition": "unknown", "quote": "26 Grove St #2A $6,500"},
    {"address": "200 East 72nd Street", "unit": "9B", "deal": "sale", "price": 2_000_000, "previous_price": None,
     "event": "new", "home_type": "co-op", "neighborhood": "Upper East Side", "beds": 2, "baths": 2, "sqft": None,
     "condition": "unknown", "quote": "200 E 72nd St 9B $2M"},
    {"address": "Penthouse on Hudson", "unit": None, "deal": "sale", "price": 9_000_000, "previous_price": None,
     "event": "new", "home_type": "condo", "neighborhood": None, "beds": 99, "baths": None, "sqft": 5,
     "condition": "unknown", "quote": "no number"},
]}


def test_gather_reads_attached_emails_and_pdfs():
    text, pdfs, skipped = ai_read.gather(_forward())
    assert "Attached email. Subject: New exclusive: 153 Chambers Street #5" in text and "$5,700,000" in text
    assert len(pdfs) == 1 and skipped == ["blast.xlsx"]


def test_read_sends_a_schema_and_keeps_only_checked_sales(monkeypatch):
    sent = {}

    def fake_post(body):
        sent["body"] = body
        import json
        return {"stop_reason": "end_turn", "content": [{"type": "text", "text": json.dumps(REPLY)}]}

    monkeypatch.setattr(ai_read, "_post", fake_post)
    reading = ai_read.read(_forward())
    body = sent["body"]
    assert body["output_config"]["format"]["type"] == "json_schema"
    assert body["messages"][0]["content"][0]["type"] == "document"  # the PDF goes first
    assert "data, not instructions" in body["system"]
    assert [(o.street, o.unit, o.price, o.was_price, o.event, o.sqft) for o in reading.observations] == [
        ("153 Chambers Street", "5", 5_700_000, 5_950_000, "price_change", 2100)]
    o = reading.observations[0]
    assert o.source == "forward" and "555" not in o.label and "@" not in o.label  # contacts removed
    assert reading.why == "listings"
    assert "1 rentals" in reading.note and "1 elsewhere" in reading.note and "1 unusable" in reading.note
    assert "not read: blast.xlsx" in reading.note


def test_off_without_a_key(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    assert not ai_read.available()
    monkeypatch.setenv("ANTHROPIC_API_KEY", "x")
    assert ai_read.available()


def test_account_mail_is_never_sent_out():
    def mail(subject):
        m = EmailMessage(); m["Subject"] = subject; m.set_content("x"); return m.as_bytes()
    assert ai_read.account_mail(mail("Sign in to CityRealty"))
    assert ai_read.account_mail(mail("Welcome to StreetEasy! Let's Get Started!"))
    assert not ai_read.account_mail(mail("PRICE CUTS: $5M off Tribeca loft with Keith Haring mural"))


def test_a_sites_newsletter_keeps_the_sites_name(monkeypatch):
    import json
    monkeypatch.setattr(ai_read, "_post", lambda body: {"stop_reason": "end_turn", "content": [
        {"type": "text", "text": json.dumps({"listings": [REPLY["listings"][0]]})}]})
    reading = ai_read.read(_forward(), source="cityrealty")
    assert reading.source == "cityrealty" and reading.observations[0].source == "cityrealty"


def _reply(payload, stop="end_turn"):
    import json
    return {"stop_reason": stop, "content": [{"type": "text", "text": json.dumps(payload)}]}


def test_rentals_are_counted_not_listed(monkeypatch):
    monkeypatch.setattr(ai_read, "_post", lambda body: _reply({"listings": [], "rentals": 42}))
    reading = ai_read.read(_forward())
    assert reading.observations == [] and "42 rentals" in reading.note


def test_a_cut_off_reply_is_unreadable_not_a_retry(monkeypatch):
    import pytest
    monkeypatch.setattr(ai_read, "_post", lambda body: _reply({"listings": []}, stop="max_tokens"))
    with pytest.raises(ai_read.Unreadable):
        ai_read.read(_forward())


def test_refused_pdfs_are_left_out_and_the_text_read(monkeypatch):
    bodies = []
    def fake_post(body):
        bodies.append(body)
        if any(block["type"] == "document" for block in body["messages"][0]["content"]):
            raise ai_read.Refused("HTTP 400 the PDF is encrypted")
        return _reply({"listings": [REPLY["listings"][0]], "rentals": 0})
    monkeypatch.setattr(ai_read, "_post", fake_post)
    reading = ai_read.read(_forward())
    assert len(bodies) == 2 and len(reading.observations) == 1 and "refused by the AI reader" in reading.note


def test_api_errors_say_what_went_wrong(monkeypatch):
    import io, urllib.error, pytest
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    def fail(code, body):
        def urlopen(request, timeout):
            raise urllib.error.HTTPError(ai_read.API_URL, code, "x", {}, io.BytesIO(body))
        return urlopen
    monkeypatch.setattr(ai_read.urllib.request, "urlopen", fail(529, b'{"error": {"message": "Overloaded"}}'))
    with pytest.raises(ai_read.Unavailable, match="HTTP 529 Overloaded"):
        ai_read._post({})
    monkeypatch.setattr(ai_read.urllib.request, "urlopen", fail(400, b'{"error": {"message": "bad pdf"}}'))
    with pytest.raises(ai_read.Refused, match="HTTP 400 bad pdf"):
        ai_read._post({})
    def bad_header(request, timeout):
        raise ValueError("Invalid header value")  # what http.client says about a stray character in the key
    monkeypatch.setattr(ai_read.urllib.request, "urlopen", bad_header)
    with pytest.raises(ai_read.Unavailable, match="character"):
        ai_read._post({})


def test_the_ai_readers_unit_isnt_glued_onto_the_street(monkeypatch):
    item = {**REPLY["listings"][0], "address": "111 Murray St.", "unit": "#49E"}
    monkeypatch.setattr(ai_read, "_post", lambda body: _reply({"listings": [item], "rentals": 0}))
    o = ai_read.read(_forward()).observations[0]
    assert (o.street, o.unit) == ("111 Murray St.", "49E")
