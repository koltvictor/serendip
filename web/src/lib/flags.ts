/** Why a recorded sale was set aside or marked, in plain words. */
export const FLAG_LABELS: Record<string, string> = {
  developer: "Sold by the developer (counts less)",
  no_deed: "No deed on record yet, likely a developer sale (counts less)",
  executor: "Estate sale",
  nominal: "Token price, not a real sale",
  partial: "Only part of the unit changed hands",
  multi_lot: "Several units on one deed",
  correction: "Deed correction, not a sale",
  same_party: "Same people on both sides",
  referee: "Foreclosure sale",
  outlier: "Price far outside the building's range",
  no_area: "Developer sale on a city record with no area code (left out: tested worse)",
  unusual: "Far above the building, confirmed by its deed: counts for this unit only",
};

/** What one of us can say about an estimate or a sale. */
export const UNIT_REASONS: Record<string, string> = {
  too_high: "Estimate looks too high",
  too_low: "Estimate looks too low",
  unit_details: "Unit details are wrong (size, floor)",
  other: "Something else",
};
export const SALE_REASONS: Record<string, { label: string; effect: string }> = {
  not_market: {
    label: "Not a real market sale",
    effect: "Family deal, related parties, part of a bulk purchase. Stops counting toward estimates.",
  },
  wrong_details: {
    label: "The price or details are wrong",
    effect: "Stops counting toward estimates until the flag is removed.",
  },
  renovated: {
    label: "Renovated or unusual, not a fair comparison",
    effect: "Still counts for now and is labeled, so condition can be measured once enough sales are marked.",
  },
  original: {
    label: "Sold in original or dated condition",
    effect: "Still counts for now and is labeled, so condition can be measured once enough sales are marked.",
  },
  other: { label: "Something else", effect: "A note for us to look at. Nothing changes." },
};
export const EXCLUDING_SALE_REASONS = ["not_market", "wrong_details"];

export const NEIGHBORHOODS = ["TriBeCa", "SoHo", "West Village", "Greenwich Village & NoHo", "Financial District"];

export const CONFIDENCE: Record<string, { label: string; short: string; explain: string }> = {
  high: {
    label: "High confidence",
    short: "High",
    explain: "Five or more similar recent sales in the building, and they agree closely.",
  },
  medium: { label: "Medium confidence", short: "Medium", explain: "The building's recent sales agree reasonably well." },
  low: {
    label: "Low confidence",
    short: "Low",
    explain: "The building's recent sales are spread out, so treat this as approximate.",
  },
  rough: {
    label: "Rough estimate",
    short: "Rough",
    explain:
      "This building rarely sells, so its own sales from the last ten years are averaged and pulled slightly toward the neighborhood's typical level.",
  },
  rough_few: {
    label: "Rough estimate from one or two sales",
    short: "Rough, 1–2 sales",
    explain: "Only one or two sales in this building in ten years, so treat it as a starting point.",
  },
};

export function pct(n: number | null | undefined, digits = 1): string {
  if (n == null || Number.isNaN(n)) return "—";
  return `${(n * 100).toFixed(digits)}%`;
}

/** Bias as words: +0.027 -> "2.7% high". */
export function leans(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "—";
  if (Math.abs(n) < 0.005) return "Even";
  return `${(Math.abs(n) * 100).toFixed(1)}% ${n > 0 ? "high" : "low"}`;
}

export function usd(n: number | string | null | undefined): string {
  if (n == null) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(Number(n));
}

/** $2,676,331 -> "$2.68M"; $950,000 -> "$950K". Estimates aren't precise to the dollar. */
export function usdShort(n: number | string | null | undefined): string {
  if (n == null) return "—";
  const v = Number(n);
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(v >= 10_000_000 ? 1 : 2)}M`;
  if (Math.abs(v) >= 1_000) return `$${Math.round(v / 1_000)}K`;
  return usd(v);
}

export function int(n: number | string | null | undefined): string {
  if (n == null) return "—";
  return Number(n).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

/** "37 EAST 12 STREET" -> "37 East 12th Street"; "41 7 AVENUE SOUTH" -> "41 7th Avenue South". */
export function titleCase(s: string | null): string {
  if (!s) return "Unnamed building";
  return s
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(\d+)(St|Nd|Rd|Th)\b/g, (_m, d: string, x: string) => d + x.toLowerCase())
    .replace(/(?<=\s)(\d+)(?= (Street|Avenue|St|Ave)\b)/g, (d: string) => ordinal(Number(d)));
}

export function unitName(label: string | null): string {
  return label ? `Unit ${label}` : "Unit (no number on record)";
}

/** Signals from a unit's recorded history. "short" is for tables; the unit page writes them out in full. */
export const SIGNALS: Record<string, { label: string; short: string }> = {
  common_charge_lien: { label: "Open common-charge lien", short: "Lien" },
  long_held: { label: "Long-held, no recent mortgage", short: "Long-held" },
  developer_unsold: { label: "Probably never sold by the developer", short: "Developer-held" },
};

export function monthYear(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const v = typeof d === "string" ? new Date(d) : d;
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" }).format(v);
}
