"""Read saved-search alert emails into plain listing observations.

One reader per site. Nothing here touches the database. Each reader is tested against real
alerts (tokens removed) in tests/fixtures/listings; a site that changes its layout shows up
as "looks like a listing alert, but no listings could be read" on the Inbox, not as silence.
"""

from __future__ import annotations

import email
import re
from datetime import datetime
from dataclasses import dataclass
from email import policy
from email.utils import parseaddr
from urllib.parse import parse_qs, unquote, urlsplit, urlunsplit

from bs4 import BeautifulSoup, Tag

READER_VERSION = "2"  # 2: Citysnap single-listing alerts; CityRealty listing date and struck price

# Sender domain -> site. A site appears here only once its alerts have a tested reader.
SITES = {"compass.com": "compass", "cityrealty.com": "cityrealty", "citysnap.com": "citysnap",
         "streeteasy.com": "streeteasy"}


@dataclass
class Observation:
    source: str                # compass | cityrealty | citysnap | streeteasy
    street: str                # "45 White Street"
    unit: str | None           # "5A", as the site writes it
    price: int | None          # the asking price shown now
    event: str                 # new | price_change | in_contract | sold | off_market | back_on_market | seen
    beds: float | None = None
    baths: float | None = None
    sqft: int | None = None
    home_type: str | None = None
    url: str | None = None     # the listing page, without tracking
    source_id: str | None = None
    label: str | None = None   # the site's own words for the event, kept for checking
    listed_on: str | None = None   # the date the alert says it was listed ("Listed on Sep 15, 2026"), ISO
    was_price: int | None = None   # the price before this change, when the alert shows it struck through


@dataclass
class Reading:
    source: str | None
    alert: bool                # looked like a listing alert
    observations: list[Observation]
    why: str                   # listings | sender | not_alert | unreadable
    note: str


def site_for(sender: str | None) -> str | None:
    domain = (sender or "").rsplit("@", 1)[-1].lower()
    for suffix, site in SITES.items():
        if domain == suffix or domain.endswith("." + suffix):
            return site
    return None


def read_alert(raw: bytes) -> Reading:
    msg = email.message_from_bytes(raw, policy=policy.default)
    _, sender = parseaddr(str(msg.get("From", "")))
    site = site_for(sender)
    if site is None:
        return Reading(None, False, [], "sender", "Not from a listing site we read yet")
    body = msg.get_body(preferencelist=("html",))
    if body is None:
        return Reading(site, False, [], "not_alert", "Not a listing alert")
    soup = BeautifulSoup(body.get_content(), "html.parser")
    plain = msg.get_body(preferencelist=("plain",))
    is_alert, observations = READERS[site](soup, plain.get_content() if plain is not None else "")
    if not is_alert:
        return Reading(site, False, [], "not_alert", "Not a listing alert (account or marketing email)")
    observations = _unique(observations)
    if not observations:
        return Reading(site, True, [], "unreadable", "Looks like a listing alert, but no listings could be read")
    n = len(observations)
    return Reading(site, True, observations, "listings", f"{n} {'listing' if n == 1 else 'listings'} read")


# --- Compass --------------------------------------------------------------------------------

def _compass(soup: BeautifulSoup, _text: str = "") -> tuple[bool, list[Observation]]:
    cards = soup.select("tr.listingComponentV2")
    is_alert = bool(cards) or "saved-search" in str(soup)
    out = []
    for card in cards:
        address = next(
            (a for a in card.select('a[href*="/homedetails/"]')
             if a.get_text(strip=True) and a.get_text(strip=True).lower() != "view details"),
            None,
        )
        if address is None:
            continue
        street, unit = split_address(address.get_text(" ", strip=True))
        status = card.select_one(".listingStatus")
        label = status.get_text(" ", strip=True).split("·")[0].strip() if status else None
        price_el = card.select_one(".displayPriceStyle") or card
        details = " ".join(s.get_text(" ", strip=True) for s in card.select(".listingDetails"))
        if _is_rental(price_el.get_text(" ", strip=True) + " " + (label or "")):
            continue
        href = address["href"]
        lid = re.search(r"/(\d+)_lid", href)
        out.append(Observation(
            source="compass", street=street, unit=unit, price=current_price(price_el),
            event=event_from(label), url=clean_url(href), source_id=lid.group(1) if lid else None,
            label=label, **_specs(details),
        ))
    return is_alert, out


# --- CityRealty -----------------------------------------------------------------------------

_CITYREALTY_BLOCKS = (("listing-block-recent", "new"), ("listing-block-reduction", "price_change"),
                      ("listing-block-more", "seen"))


def _cityrealty(soup: BeautifulSoup, _text: str = "") -> tuple[bool, list[Observation]]:
    blocks = [(soup.find(id=block_id), event) for block_id, event in _CITYREALTY_BLOCKS]
    is_alert = any(block is not None for block, _ in blocks)
    out = []
    for block, block_event in blocks:
        if block is None:
            continue
        for heading in block.find_all("h2"):
            link = heading.find("a")
            if link is None:
                continue
            body = heading.find_parent("div")
            card = body.find_parent("div") if body is not None else None
            card = card or body or heading
            street, unit = split_address(link.get_text(" ", strip=True))
            text = card.get_text(" ", strip=True)
            badge = card.find("span")
            label = badge.get_text(" ", strip=True) if badge else None
            price_el = (body or card).find("strong") or card
            if _is_rental(price_el.get_text(" ", strip=True) + " " + text):
                continue
            url = _inner_url(link.get("href", ""))
            home_type = re.search(r"\b(condo|co-op|coop|condop|townhouse)\s+in\b", text, re.I)
            struck = card.find(["strike", "s", "del"])
            out.append(Observation(
                source="cityrealty", street=street, unit=unit, price=current_price(price_el),
                event=event_from(label) if label and event_from(label) != "seen" else block_event,
                url=url, source_id=url.rstrip("/").rsplit("/", 1)[-1] if url else None, label=label,
                home_type=home_type.group(1).lower().replace("coop", "co-op") if home_type else None,
                listed_on=listed_on(text), was_price=money(struck.get_text(" ", strip=True)) if struck else None,
                **_specs(text),
            ))
    return is_alert, out


_LISTED_ON = re.compile(r"\bListed on ([A-Z][a-z]{2,8})\.? (\d{1,2}), (\d{4})")


def listed_on(text: str) -> str | None:
    """ "Listed on Sep 15, 2026" -> "2026-09-15". "Listed Today at 5:13 pm" gives nothing: the alert's own
    date says the same."""
    m = _LISTED_ON.search(text)
    if not m:
        return None
    for fmt in ("%b %d %Y", "%B %d %Y"):
        try:
            return datetime.strptime(f"{m[1][:3] if fmt.startswith('%b') else m[1]} {m[2]} {m[3]}", fmt).date().isoformat()
        except ValueError:
            continue
    return None


def _inner_url(href: str) -> str | None:
    """CityRealty wraps each link in a click tracker; the listing page is its url= parameter."""
    inner = parse_qs(urlsplit(href).query).get("url")
    return clean_url(unquote(inner[0])) if inner else clean_url(href) if href else None


# --- Citysnap -------------------------------------------------------------------------------

# Digest alerts link to /property/<id>; single-listing alerts ("New Listing in ...") to /listing/<id>.
_CITYSNAP_PROPERTY = re.compile(r"citysnap\.com/.+/(?:property|listing)/(\d+)")


def _citysnap(soup: BeautifulSoup, _text: str = "") -> tuple[bool, list[Observation]]:
    is_alert = "saved-search-alert" in str(soup)
    out = []
    for link in soup.find_all("a", href=_CITYSNAP_PROPERTY):
        text = link.get_text(" ", strip=True)
        if not re.match(r"\d", text):  # the photo and button links share the URL; the address link has the text
            continue
        card = link.find_parent("div") or link
        card_text = card.get_text(" ", strip=True)
        price_cell = next((td for td in card.find_all("td") if re.fullmatch(r"\$[\d,]+", td.get_text(strip=True))), None)
        if _is_rental(card_text):
            continue
        street, unit = split_address(text)
        href = link["href"]
        term = parse_qs(urlsplit(href).query).get("utm_term", [""])[0].replace("-", " ")
        out.append(Observation(
            source="citysnap", street=street, unit=unit,
            price=current_price(price_cell) if price_cell else None,
            event=event_from(term), url=clean_url(href), source_id=_CITYSNAP_PROPERTY.search(href).group(1),
            label=term or None, **_specs(card_text),
        ))
    return is_alert, out


# --- StreetEasy -----------------------------------------------------------------------------

# Every link in the HTML goes through a click tracker that hides the listing. The plain-text copy of the
# same email gives each listing's own page (https://streeteasy.com/sale/<id>) right after its address.
_STREETEASY_PAGE = re.compile(r"https://streeteasy\.com/(sale|rental)/(\d+)")
_STREETEASY_TYPE = re.compile(r"^(condop|condo|co-?op|townhouse|house|multi-family|rental)\b", re.I)


def _streeteasy(soup: BeautifulSoup, text: str = "") -> tuple[bool, list[Observation]]:
    cards = soup.select("table.ListingCard")
    is_alert = bool(cards) or "saved search" in soup.get_text(" ").lower()
    flat = " ".join(text.split())
    out = []
    for card in cards:
        address_el = card.select_one(".ListingCard-info--address")
        if address_el is None:
            continue
        address = address_el.get_text(" ", strip=True)
        card_text = card.get_text(" ", strip=True)
        area = card.select_one(".ListingCard-info--area")
        kind = _STREETEASY_TYPE.match(area.get_text(" ", strip=True)) if area else None
        page = re.search(re.escape(" ".join(address.split())) + r".*?" + _STREETEASY_PAGE.pattern, flat)
        if _is_rental(card_text) or (kind and kind.group(1).lower() == "rental") or (page and page.group(1) == "rental"):
            continue
        # A card sits under "NEW" (new to market) or "UPDATED", whose own label says what changed.
        update = card.select_one(".ListingCard-info--updatesLabelsContainer")
        label = update.get_text(" ", strip=True) if update else None
        section = card.find_previous(string=lambda s: s.strip() in ("NEW", "UPDATED"))
        event = event_from(label)
        if event == "seen" and section is not None and section.strip() == "NEW":
            event = "new"
        price_el = card.select_one(".ListingCard-info--price") or card
        struck = price_el.find(["strike", "s", "del"])
        street, unit = split_address(address)
        out.append(Observation(
            source="streeteasy", street=street, unit=unit, price=current_price(price_el), event=event,
            url=f"https://streeteasy.com/{page.group(1)}/{page.group(2)}" if page else None,
            source_id=page.group(2) if page else None, label=label or (section.strip() if section else None),
            home_type=kind.group(1).lower().replace("coop", "co-op") if kind else None,
            was_price=money(struck.get_text(" ", strip=True)) if struck else None,
            **_specs(card_text),
        ))
    return is_alert, out


READERS = {"compass": _compass, "cityrealty": _cityrealty, "citysnap": _citysnap, "streeteasy": _streeteasy}


# --- Shared rules ---------------------------------------------------------------------------

_LOCALITY = re.compile(r",\s*(Manhattan|New York|NYC|NY|Brooklyn)\b.*$", re.I)
_UNIT_MARK = re.compile(r"^(.*?\d.*?)(?:,\s*|\s+)(?:Unit|Apt\.?|Apartment|Suite|#+)\s*#?([A-Za-z0-9][A-Za-z0-9/&\- ]{0,13})$", re.I)
_PENTHOUSE_TAIL = re.compile(r"^(.*?\d.*?\S)\s+((?:PENTHOUSE|PH)(?:[- ]?[A-Za-z0-9]{1,4})?)$", re.I)
_BARE_UNIT = re.compile(r"[A-Za-z]{0,3}-?\d{1,4}[A-Za-z]{0,3}|PH-?[A-Za-z0-9]{1,4}|[A-Za-z]{1,2}", re.I)


def split_address(text: str) -> tuple[str, str | None]:
    """ "45 White Street, Unit 5A, Manhattan, NY, 10013" -> ("45 White Street", "5A");
    "45 White Street, 5A" and "45 White Street #2-B" read the same way."""
    s = _LOCALITY.sub("", " ".join(text.split())).strip().rstrip(",")
    m = _UNIT_MARK.match(s)
    if m:
        return m.group(1).strip().rstrip(","), m.group(2).strip()
    head, sep, tail = s.rpartition(",")
    if sep and _BARE_UNIT.fullmatch(tail.strip()):
        return head.strip(), tail.strip()
    m = _PENTHOUSE_TAIL.match(s)  # "100 Barclay Street PENTHOUSE-NO"
    if m:
        return m.group(1).strip().rstrip(","), m.group(2).strip()
    return s, None


def clean_unit(unit: str | None) -> str | None:
    """ "#49E", "Unit 5A", "Apt. 3" -> "49E", "5A", "3"."""
    u = re.sub(r"^(?:Unit|Apt\.?|Apartment|Suite|#)+\s*#?\s*", "", " ".join(str(unit or "").split()), flags=re.I)
    return u or None


def unit_key(unit: str | None) -> str:
    """ "#2-B", "2B", "Unit 2b" -> "2B"; "PH-A" -> "PHA". Matches the units table the same way."""
    return re.sub(r"[^A-Z0-9]", "", (unit or "").upper())


def current_price(el: Tag | None) -> int | None:
    """The first dollar amount in el that isn't struck through (a cut shows the old price struck)."""
    if el is None:
        return None
    parts = []
    for piece in el.find_all(string=True):
        struck = any(
            p.name in ("s", "del", "strike") or "line-through" in (p.get("style") or "")
            for p in piece.parents if isinstance(p, Tag)
        )
        if not struck:
            parts.append(str(piece))
    return money(" ".join(parts))


def money(text: str) -> int | None:
    m = re.search(r"\$\s?([\d,]+(?:\.\d+)?)\s*([MK])?\b", text, re.I)
    if not m:
        return None
    value = float(m.group(1).replace(",", ""))
    scale = {"M": 1_000_000, "K": 1_000}.get((m.group(2) or "").upper(), 1)
    return int(round(value * scale))


def _specs(text: str) -> dict:
    beds = re.search(r"(\d+(?:\.\d+)?)\s*(?:BD|BR|Beds?|Bedrooms?)\b", text, re.I)
    baths = re.search(r"(\d+(?:\.\d+)?)\s*(?:BA|Baths?|Bathrooms?)\b", text, re.I)
    # "2,100 ft²" also arrives as "2,100 ft 2" once the superscript tag is taken out; "$2,714 /ft2" is a price.
    sqft = re.search(r"([\d,]+)\s*(?:SF|Sq\.?\s*Ft\.?|ft\s?²|ft\s?2|sqft)(?![\d])", text, re.I)
    size = int(sqft.group(1).replace(",", "")) if sqft else None
    return {
        "beds": 0.0 if re.search(r"\bstudio\b", text, re.I) and not beds else float(beds.group(1)) if beds else None,
        "baths": float(baths.group(1)) if baths else None,
        "sqft": size if size and size >= 100 else None,  # Citysnap writes "00 Sq Ft" when it doesn't know
    }


def _is_rental(text: str) -> bool:
    return bool(re.search(r"/\s?mo\b|per month|for rent|rental", text, re.I))


def event_from(label: str | None) -> str:
    t = (label or "").upper()
    if "CONTRACT" in t or "PENDING" in t:
        return "in_contract"
    if "SOLD" in t or "CLOSED" in t:
        return "sold"
    if "OFF MARKET" in t or "WITHDRAWN" in t or "DELISTED" in t:
        return "off_market"
    if "BACK" in t:
        return "back_on_market"
    if "PRICE" in t or "REDUC" in t or "DROP" in t or "CUT" in t:
        return "price_change"
    if "NEW" in t or "JUST LISTED" in t or "COMING SOON" in t:
        return "new"
    return "seen"


def clean_url(url: str | None) -> str | None:
    """Drop the query string and fragment: they carry tracking and, for some sites, a login token."""
    if not url:
        return None
    parts = urlsplit(url)
    return urlunsplit((parts.scheme, parts.netloc, parts.path, "", ""))


def _unique(observations: list[Observation]) -> list[Observation]:
    """A site can show one listing twice in one email (new, and again under 'more'); keep the first."""
    seen, out = set(), []
    for o in observations:
        key = (o.street.lower(), unit_key(o.unit))
        if key not in seen:
            seen.add(key)
            out.append(o)
    return out
