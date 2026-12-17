/** Kinds of unit and how their past estimates did. Pure: no database, so it can be tested on its own. */

/** How past estimates of one kind of unit did, from the latest accuracy test (worker: valuation/run.py). */
export type KindFigures = {
  n: number;
  typical: number; // half of past estimates missed by less than this
  range: number; // half-width of the likely range, in log terms
  bar: number; // a fairly priced unit landed this far below its estimate only 1 time in 20 (the alarm rate)
  downside: number; // ... and this far 1 time in 10: the deal's downside case
  tail: number[]; // how far below, at the 80th to 99.5th percentiles, in half-point steps
  borrowed?: boolean;
};

/** The quantiles `tail` is read at: 0.80, 0.805 ... 0.995. */
const TAIL = Array.from({ length: 40 }, (_, i) => 0.8 + 0.005 * i);

export const KIND_LABELS: Record<string, string> = {
  standard: "Ordinary",
  one_hard: "One hard trait",
  two_hard: "Two or more hard traits",
  rough: "Rough estimate",
  rough_few: "Rough, few sales",
};

export const TRAIT_LABELS: Record<string, string> = {
  top_floor: "top floor or penthouse",
  large: "2,600 sq ft or more",
  few_sales: "under 10 sales to compare",
  villages: "West Village or Greenwich Village",
};

export function kindFor(l: { kind_of_unit?: string | null; method?: string | null }): string {
  return l.kind_of_unit ?? (l.method === "rough" ? "rough" : "standard");
}

/**
 * The share of past resales of this kind that sold at least `gap` below their estimate: how often an
 * estimate like this one was that far too high. Null when the gap is outside what the tail covers.
 */
export function howOften(f: KindFigures | undefined, gap: number): number | null {
  if (!f || !f.tail?.length) return null;
  if (gap < f.tail[0]) return null; // more often than 1 in 5
  for (let i = f.tail.length - 1; i >= 0; i--) {
    if (gap >= f.tail[i]) {
      const next = f.tail[i + 1];
      const share = 1 - TAIL[i];
      if (next == null || next <= f.tail[i]) return share;
      return share - 0.005 * Math.min(1, (gap - f.tail[i]) / (next - f.tail[i])); // between two steps
    }
  }
  return null;
}

/** "1 in 14", "more than 1 in 5", "fewer than 1 in 200". */
export function oneIn(share: number | null, gap: number, f: KindFigures | undefined): string {
  if (share == null) return f && gap < f.tail[0] ? "more than 1 in 5" : "—";
  if (share <= 0.005) return "fewer than 1 in 200";
  return `1 in ${Math.round(1 / share)}`;
}
