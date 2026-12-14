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

/** Archive key: alphabetical order is time order, so intake can resume from a cursor. */
export function archiveKey(now: Date, id: string): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  return `inbox/${y}/${m}/${d}/${now.getTime()}-${id}.eml`;
}
