"""Email intake: register every message the Email Worker archived under inbox/.

This step only archives and indexes (sender, subject, date, a text preview).
Reading listings out of the messages is serendip.listings, which runs right after.
"""

from __future__ import annotations

import email
import hashlib
import re
from datetime import datetime, timezone
from email import policy
from email.utils import parseaddr, parsedate_to_datetime
from html.parser import HTMLParser

from psycopg.types.json import Jsonb

from .db import connect, get_state, set_state

PREFIX = "inbox/"
CURSOR_KEY = "intake_cursor"
PREVIEW_CHARS = 4000
_KEY_TIME = re.compile(r"/(\d{13})-[^/]+\.eml$")


class _TextFromHtml(HTMLParser):
    _BLOCK = {"p", "br", "div", "tr", "li", "h1", "h2", "h3", "h4", "table"}
    _SKIP = {"style", "script", "head"}

    def __init__(self):
        super().__init__()
        self.parts: list[str] = []
        self._skipping = 0

    def handle_starttag(self, tag, attrs):
        if tag in self._SKIP:
            self._skipping += 1
        elif tag in self._BLOCK:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in self._SKIP and self._skipping:
            self._skipping -= 1

    def handle_data(self, data):
        if not self._skipping:
            self.parts.append(data)


def html_to_text(html: str) -> str:
    parser = _TextFromHtml()
    parser.feed(html)
    return "".join(parser.parts)


def _tidy(text: str) -> str:
    lines = [re.sub(r"[ \t ]+", " ", line).strip() for line in text.splitlines()]
    out: list[str] = []
    for line in lines:
        if line or (out and out[-1]):
            out.append(line)
    return "\n".join(out).strip()


def received_at_from_key(key: str) -> datetime | None:
    match = _KEY_TIME.search(key)
    if not match:
        return None
    return datetime.fromtimestamp(int(match.group(1)) / 1000, tz=timezone.utc)


def parse_email(raw: bytes) -> dict:
    msg = email.message_from_bytes(raw, policy=policy.default)
    sender_name, sender_addr = parseaddr(str(msg.get("From", "")))
    date = None
    if msg.get("Date"):
        try:
            date = parsedate_to_datetime(str(msg["Date"]))
            if date.tzinfo is None:
                date = date.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            date = None

    text = ""
    body = msg.get_body(preferencelist=("plain", "html"))
    if body is not None:
        try:
            content = body.get_content()
        except (LookupError, ValueError):
            content = body.get_payload(decode=True).decode("utf-8", errors="replace")
        text = html_to_text(content) if body.get_content_type() == "text/html" else content

    attachments = [
        {"filename": part.get_filename(), "content_type": part.get_content_type()}
        for part in msg.iter_attachments()
    ]
    return {
        "sender": sender_addr.lower() or None,
        "sender_name": sender_name or None,
        "subject": str(msg.get("Subject", "")).strip() or None,
        "date": date,
        "message_id": str(msg.get("Message-ID", "")).strip() or None,
        "to": str(msg.get("To", "")).strip() or None,
        "attachments": attachments,
        "text": _tidy(text),
    }


def sweep(database_url: str, storage) -> dict:
    """Register new archived emails. Returns counts for the job log."""
    counts = {"new": 0, "duplicates": 0, "failed": 0}
    with connect(database_url) as conn:
        cursor = get_state(conn, CURSOR_KEY)
        conn.commit()
        for key in storage.list_keys(PREFIX, start_after=cursor):
            if not key.endswith(".eml"):
                continue
            exists = conn.execute("select 1 from documents where storage_key = %s", (key,)).fetchone()
            if exists:
                set_state(conn, CURSOR_KEY, key)
                conn.commit()
                continue

            raw = storage.get(key)
            sha = hashlib.sha256(raw).hexdigest()
            received_at = received_at_from_key(key) or datetime.now(timezone.utc)
            try:
                parsed = parse_email(raw)
                status, error = "archived", None
            except Exception as exc:  # keep the raw file, flag the row
                parsed = {"sender": None, "subject": None, "text": "", "date": None}
                status, error = "failed", f"{type(exc).__name__}: {exc}"

            original = conn.execute(
                "select id from documents where sha256 = %s and duplicate_of is null order by id limit 1",
                (sha,),
            ).fetchone()
            if original and status != "failed":
                status = "duplicate"

            meta = {
                "sender_name": parsed.get("sender_name"),
                "message_id": parsed.get("message_id"),
                "to": parsed.get("to"),
                "header_date": parsed["date"].isoformat() if parsed.get("date") else None,
                "attachments": parsed.get("attachments", []),
            }
            if error:
                meta["error"] = error

            conn.execute(
                """
                insert into documents
                  (source, storage_key, sha256, size_bytes, content_type, sender, subject,
                   received_at, meta, parse_status, duplicate_of, text_preview)
                values ('email', %s, %s, %s, 'message/rfc822', %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    key,
                    sha,
                    len(raw),
                    parsed.get("sender"),
                    parsed.get("subject"),
                    received_at,
                    Jsonb(meta),
                    status,
                    original["id"] if original and status == "duplicate" else None,
                    (parsed.get("text") or "")[:PREVIEW_CHARS] or None,
                ),
            )
            set_state(conn, CURSOR_KEY, key)
            conn.commit()
            counts["duplicates" if status == "duplicate" else "failed" if status == "failed" else "new"] += 1
    return counts
