import json

from serendip import alerts


def test_recipient_is_alert_email_or_first_owner(monkeypatch):
    monkeypatch.delenv("ALERT_EMAIL", raising=False)
    monkeypatch.setenv("OWNER_EMAILS", "a@example.com, b@example.com")
    assert alerts.recipient() == "a@example.com"
    monkeypatch.setenv("ALERT_EMAIL", "ops@example.com")
    assert alerts.recipient() == "ops@example.com"


def test_send_needs_a_key(monkeypatch):
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.setenv("OWNER_EMAILS", "a@example.com")
    assert alerts.send("subject", "text") is False


def test_send_posts_to_resend(monkeypatch):
    sent = {}

    class Response:
        status = 200
        def __enter__(self): return self
        def __exit__(self, *a): return False

    def fake_urlopen(request, timeout):
        sent["url"], sent["body"] = request.full_url, json.loads(request.data)
        sent["auth"] = request.get_header("Authorization")
        return Response()

    monkeypatch.setenv("RESEND_API_KEY", "test-key")
    monkeypatch.setenv("OWNER_EMAILS", "a@example.com")
    monkeypatch.setattr(alerts.urllib.request, "urlopen", fake_urlopen)
    assert alerts.send("Serendip: the weekly city refresh failed", "details") is True
    assert sent["url"] == "https://api.resend.com/emails" and sent["auth"] == "Bearer test-key"
    assert sent["body"]["to"] == ["a@example.com"] and sent["body"]["subject"].startswith("Serendip:")
