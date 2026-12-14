/** True if `from` is listed exactly, or its domain is (or is under) a listed "@domain". */
export function isAllowed(from: string, allowList: string): boolean {
  const address = from.trim().toLowerCase();
  const domain = address.split("@")[1] ?? "";
  return allowList
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => {
      if (!entry.startsWith("@")) return entry === address;
      const allowed = entry.slice(1);
      return domain === allowed || domain.endsWith(`.${allowed}`);
    });
}

/** The bare address from a From header: "StreetEasy <alerts@streeteasy.com>" -> "alerts@streeteasy.com". */
export function addressOf(header: string | null): string {
  if (!header) return "";
  const angled = header.match(/<([^<>\s]+@[^<>\s]+)>/);
  return (angled ? angled[1] : header).trim();
}

/**
 * Portals often send from a bounce address on another domain (SendGrid, SES),
 * so the visible From header also counts. Either one on the list is enough.
 */
export function senderAllowed(envelopeFrom: string, headerFrom: string | null, allowList: string): boolean {
  return isAllowed(envelopeFrom, allowList) || isAllowed(addressOf(headerFrom), allowList);
}

/** Archive key: alphabetical order is time order, so intake can resume from a cursor. */
export function archiveKey(now: Date, id: string): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return `inbox/${y}/${m}/${d}/${now.getTime()}-${id}.eml`;
}
