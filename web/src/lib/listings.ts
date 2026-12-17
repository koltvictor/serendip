import { one, query } from "@/lib/db";
import { pct, titleCase } from "@/lib/flags";
import { type KindFigures, howOften, kindFor, oneIn } from "@/lib/kinds";

/** One listing with today's estimate for its unit, if there is one. */
export type ListingRow = {
  id: string;
  street_address: string;
  unit_label: string | null;
  match: "unit" | "building" | "none";
  bbl: string | null;
  building_id: string | null;
  building_address: string | null;
  neighborhood: string | null;
  city_unit_label: string | null;
  city_sqft: number | null;
  ask_price: number | null;
  first_price: number | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  status: string;
  first_seen: Date;
  last_seen: Date;
  price_changed_at: Date | null;
  ended_on: Date | null;
  ended_reason: "deed" | "city_sale" | "alert" | "quiet" | null;
  sold_price: number | null;
  ask_at_sale: number | null;
  estimate_at_listing: number | null;
  sources: Record<string, { url?: string; id?: string; first_seen?: string; last_seen?: string }>;
  history: { at: string; price: number; source: string }[];
  predicted_price: number | null;
  low_price: number | null;
  high_price: number | null;
  confidence: string | null;
  method: string | null;
  kind_of_unit: string | null;
  traits: string[] | null;
};

export const LISTING_SELECT = `
  select l.id::text, l.street_address, l.unit_label, l.match, l.bbl, l.building_id::text, b.address as building_address,
         b.neighborhood, u.unit_label as city_unit_label, u.sqft::float as city_sqft,
         l.ask_price::float, l.first_price::float, l.beds::float, l.baths::float, l.sqft, l.status,
         l.first_seen, l.last_seen, l.price_changed_at, l.sources, l.history,
         l.ended_on, l.ended_reason, l.sold_price::float, l.ask_at_sale::float, l.estimate_at_listing::float,
         p.predicted_price::float, p.low_price::float, p.high_price::float, p.confidence, p.method,
         p.segment->>'kind_of_unit' as kind_of_unit, p.segment->'traits' as traits
  from listings l
  left join buildings b on b.id = l.building_id
  left join units u on u.bbl = l.bbl
  left join predictions p on p.kind = 'live' and p.subject_kind = 'unit' and p.subject_id = l.bbl`;

export { type KindFigures, KIND_LABELS, TRAIT_LABELS, howOften, kindFor, oneIn } from "@/lib/kinds";

/** The bar for each kind of unit, from the latest accuracy test and the settings. */
export type Bars = {
  kinds: Record<string, KindFigures>;
  alarmRate: number;
  near: number;
  min: number;
  max: number;
  quietDays: number;
};

export async function loadBars(): Promise<Bars> {
  const [run, settings] = await Promise.all([
    one<{ kinds: Record<string, KindFigures> | null }>(`select summary->'kinds' as kinds from accuracy_runs order by id desc limit 1`),
    query<{ key: string; value: number }>(
      `select key, value from settings
       where key in ('list_a_alarm_rate', 'near_miss_band', 'price_min_usd', 'price_max_usd', 'listing_quiet_days')`,
    ),
  ]);
  const s = (key: string, fallback: number) => Number(settings.rows.find((r) => r.key === key)?.value ?? fallback);
  return {
    kinds: run?.kinds ?? {},
    alarmRate: s("list_a_alarm_rate", 0.05),
    near: s("near_miss_band", 0.2),
    min: s("price_min_usd", 0),
    max: s("price_max_usd", Infinity),
    quietDays: s("listing_quiet_days", 135),
  };
}

export type VerdictKind = "cheap" | "close" | "not_cheap" | "above" | "check" | "none";
export type Verdict = {
  kind: VerdictKind;
  label: string;
  detail: string;
  short?: string; // for "No estimate": the reason in a few words
  gap: number | null;
  bar: number | null;
};

export const VERDICT_ORDER: VerdictKind[] = ["cheap", "close", "not_cheap", "above", "check", "none"];

/** Past this gap either way, the asking price and the estimate can't both be right about the same unit. */
export const CHECK_GAP = 0.5;

/**
 * How the asking price compares with the estimate. Cheap means further below the estimate than the
 * estimate's own error can explain (the bar on the Accuracy page); close means within the near-miss
 * share of that bar.
 */
export function verdict(l: ListingRow, bars: Bars): Verdict {
  if (l.predicted_price == null || l.ask_price == null) {
    const detail =
      l.ask_price == null
        ? "The alert didn't show a price."
        : l.match === "none"
          ? "This building isn't in our records as a condo: usually a new development or conversion, a co-op, or outside the five neighborhoods."
          : l.match === "building" && !l.unit_label
            ? "The listing doesn't give a unit number, so there's no unit to estimate."
            : l.match === "building"
              ? "The building is in our records, but this unit number isn't."
              : "Not enough sales in the building to estimate this unit.";
    const short =
      l.ask_price == null
        ? "No price in the alert"
        : l.match === "none"
          ? "Not a condo in city records yet"
          : l.match === "building" && !l.unit_label
            ? "No unit number in the listing"
            : l.match === "building"
              ? "Unit number not in city records"
              : "Too few sales to estimate";
    return { kind: "none", label: "No estimate", detail, short, gap: null, bar: null };
  }
  const gap = (l.predicted_price - l.ask_price) / l.predicted_price;
  const figures = bars.kinds[kindFor(l)];
  const bar = figures?.bar ?? null;
  const often = gap > 0 && figures ? oneIn(howOften(figures, gap), gap, figures) : null;
  // Before the first accuracy test with kinds of unit has run, there's nothing to say how often.
  const past = (lead: string) => (often ? ` ${lead} ${often} times` : "");
  const ratio = l.ask_price / l.predicted_price;
  if (ratio > 1 + CHECK_GAP || ratio < 1 - CHECK_GAP) {
    return {
      kind: "check",
      label: "Check the data",
      detail: `Asking is ${gapWords(gap)} the estimate. A gap that big usually means a missing or wrong record, or an unusual unit (a penthouse, big outdoor space). It's on the Data checks list on the Accuracy page.`,
      short: "Check the data",
      gap,
      bar,
    };
  }
  if (bar != null && gap >= bar) {
    return {
      kind: "cheap",
      label: "Cheap",
      detail: `${pct(gap)} below the estimate.${past("For units like this, past estimates were that far too high")}${often ? ", so it's unlikely to be our error alone." : ""} The bar is ${pct(bar)}.`,
      gap,
      bar,
    };
  }
  if (bar != null && gap >= bar * (1 - bars.near)) {
    return {
      kind: "close",
      label: "Close",
      detail: `${pct(gap)} below the estimate, just short of the ${pct(bar)} bar.${past("Past estimates for units like this were that far too high")}${often ? "." : ""}`,
      gap,
      bar,
    };
  }
  if (gap >= 0) {
    return {
      kind: "not_cheap",
      label: "Too close to call",
      detail: `${pct(gap)} below the estimate.${past("Past estimates for units like this were that far too high")}${often ? ", so this could be our error." : " That's within the estimate's normal error."}`,
      gap,
      bar,
    };
  }
  return { kind: "above", label: "Above estimate", detail: `${pct(-gap)} above the estimate.`, gap, bar };
}

/** "21.4% below" / "3.0% above" / "At the estimate". */
export function gapWords(gap: number | null): string {
  if (gap == null) return "—";
  if (Math.abs(gap) < 0.005) return "At the estimate";
  return `${pct(Math.abs(gap))} ${gap > 0 ? "below" : "above"}`;
}

export function listingName(l: Pick<ListingRow, "street_address" | "unit_label" | "building_address" | "city_unit_label">) {
  const street = l.building_address ? titleCase(l.building_address) : l.street_address;
  const unit = l.city_unit_label ?? l.unit_label;
  return unit ? `${street}, ${unit}` : street;
}

export const SITE_NAMES: Record<string, string> = {
  compass: "Compass",
  cityrealty: "CityRealty",
  citysnap: "Citysnap",
  streeteasy: "StreetEasy",
  forward: "Forwarded email",
};

export function inPriceRange(l: ListingRow, bars: Bars) {
  return l.ask_price != null && l.ask_price >= bars.min && l.ask_price <= bars.max;
}

export function sortListings(rows: ListingRow[], bars: Bars) {
  return rows
    .map((l) => ({ l, v: verdict(l, bars) }))
    .sort((a, b) => {
      const order = VERDICT_ORDER.indexOf(a.v.kind) - VERDICT_ORDER.indexOf(b.v.kind);
      if (order !== 0) return order;
      if (a.v.gap != null && b.v.gap != null) return b.v.gap - a.v.gap;
      return new Date(b.l.first_seen).getTime() - new Date(a.l.first_seen).getTime();
    });
}

/** Days from the first alert to the sale, the last alert of a withdrawn listing, or today. */
export function daysListed(l: Pick<ListingRow, "first_seen" | "ended_on" | "status" | "last_seen">): number {
  const end = l.ended_on ?? (l.status === "active" || l.status === "in_contract" ? new Date() : l.last_seen);
  return Math.max(0, Math.round((new Date(end).getTime() - new Date(l.first_seen).getTime()) / 86_400_000));
}
