"""Email the owner when a job fails, through Resend (the same account the site's sign-in emails use).

Nothing is sent without RESEND_API_KEY. The recipient is ALERT_EMAIL, or else the first of OWNER_EMAILS.
"""

from __future__ import annotations

import json
import logging
import os
import urllib.request

log = logging.getLogger("serendip")


def recipient() -> str | None:
    explicit = os.environ.get("ALERT_EMAIL", "").strip()
    if explicit:
        return explicit
    owners = [e.strip() for e in os.environ.get("OWNER_EMAILS", "").split(",") if e.strip()]
    return owners[0] if owners else None


def send(subject: str, text: str) -> bool:
    key, to = os.environ.get("RESEND_API_KEY", "").strip(), recipient()
    if not key or not to:
        log.warning("Alert not emailed (no RESEND_API_KEY or recipient): %s", subject)
        return False
    body = json.dumps({
        "from": os.environ.get("MAIL_FROM", "Serendip <sign-in@serendip.gallery>"),
        "to": [to], "subject": subject, "text": text,
    }).encode()
    request = urllib.request.Request("https://api.resend.com/emails", data=body, method="POST", headers={
        "Authorization": f"Bearer {key}", "Content-Type": "application/json", "User-Agent": "serendip-worker"})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return 200 <= response.status < 300
    except Exception as exc:  # an alert must never take a job down with it
        log.warning("Alert email failed (%s): %s", type(exc).__name__, subject)
        return False
