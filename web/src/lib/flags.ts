export const FLAG_LABELS: Record<string, string> = {
  developer: "Developer sale",
  no_deed: "No deed found (likely developer)",
  executor: "Executor's deed",
  nominal: "Nominal price",
  partial: "Partial interest",
  multi_lot: "Several lots on one deed",
  correction: "Correction deed",
  same_party: "Same party on both sides",
  referee: "Foreclosure (referee's deed)",
  outlier: "Price far outside the building's range",
};

export const NEIGHBORHOODS = ["TriBeCa", "SoHo", "West Village", "Greenwich Village & NoHo", "Financial District"];

export function pct(n: number | null | undefined, digits = 1): string {
  if (n == null || Number.isNaN(n)) return "—";
  return `${(n * 100).toFixed(digits)}%`;
}

export function usd(n: number | string | null | undefined): string {
  if (n == null) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(Number(n));
}

export function int(n: number | string | null | undefined): string {
  if (n == null) return "—";
  return Number(n).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export function titleCase(s: string | null): string {
  if (!s) return "Unnamed building";
  return s
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(\d+)(St|Nd|Rd|Th)\b/g, (_m, d: string, x: string) => d + x.toLowerCase());
}
