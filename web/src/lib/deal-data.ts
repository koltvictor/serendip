import "server-only";

import { query } from "@/lib/db";
import { type Assumptions, type Condition, type Deal, type DealInput, type Scope, SCOPES, dealMath } from "@/lib/deals";
import { type Stated, readListingText } from "@/lib/listing-text";

/** Every deal assumption from Settings, with the law's figures living in lib/deals.ts. */
export async function loadAssumptions(): Promise<Assumptions> {
  const { rows } = await query<{ key: string; value: unknown }>("select key, value from settings");
  const get = <T,>(key: string, fallback: T): T => (rows.find((r) => r.key === key)?.value as T) ?? fallback;
  const scope = get<string>("default_renovation_scope", "kitchen_baths");
  return {
    offerBelowAsk: Number(get("offer_below_ask", 0)),
    buyerClosingOtherPct: Number(get("buyer_closing_other_pct", 0.0075)),
    loanShare: Number(get("loan_share", 0)),
    mortgageRate: Number(get("mortgage_rate", 0.065)),
    renovationPsf: get("renovation_psf", { cosmetic: 150, kitchen_baths: 275, gut: 400 }),
    renovationMonths: get("renovation_months", { cosmetic: 2, kitchen_baths: 4, gut: 8 }),
    renovatedPremium: get("renovated_premium", { cosmetic: 0.03, kitchen_baths: 0.08, gut: 0.15 }),
    defaultScope: (SCOPES as string[]).includes(scope) ? (scope as Scope) : "kitchen_baths",
    monthsToSell: Number(get("months_to_sell", 4)),
    commonChargesPsf: Number(get("common_charges_psf", 1.7)),
    brokerCommission: Number(get("broker_commission", 0.055)),
    sellingOtherPct: Number(get("selling_other_pct", 0.0025)),
    class2TaxRate: Number(get("class2_tax_rate", 0.12423)),
    renovationCushion: Number(get("renovation_cushion", 0.2)),
    minProfitUsd: Number(get("bar_min_profit_usd", 250_000)),
    minProfitPct: Number(get("bar_min_profit_pct", 0.15)),
    nearBand: Number(get("near_miss_band", 0.2)),
  };
}

/** What one of us entered for a unit: the pasted listing text and our own figures. */
export type OurInputs = {
  scope?: Scope | null;
  condition?: Condition | null;
  budget?: number | null;
  commonCharges?: number | null;
  taxes?: number | null;
};

export type UnitDealData = {
  bbl: string;
  sqft: number | null;
  taxableValue: number | null;
  dofMarketValue: number | null;
  capPsf: number | null;
  capSales: number;
  listingText: { text: string; by: string; at: Date } | null;
  ours: (OurInputs & { by: string; at: Date }) | null;
  stated: Stated | null;
};

/** Unit figures, the building's high end, and anything pasted or entered, for several units at once. */
export async function loadUnitDealData(bbls: string[]): Promise<Map<string, UnitDealData>> {
  const out = new Map<string, UnitDealData>();
  if (!bbls.length) return out;
  const [units, facts] = await Promise.all([
    query<{ bbl: string; sqft: number | null; taxable_value: number | null; market_value: number | null; cap_psf: number | null; cap_sales: number }>(
      `select u.bbl, u.sqft::float as sqft, u.taxable_value::float as taxable_value, u.market_value::float as market_value,
              cap.cap_psf, coalesce(cap.n, 0)::int as cap_sales
       from units u
       left join lateral (
         select percentile_cont(0.9) within group (order by s.price / cu.sqft)::float as cap_psf, count(*) as n
         from sales s join units cu on cu.bbl = s.bbl
         where cu.building_id = u.building_id and not s.excluded and cu.sqft > 0
           and s.sale_date > now() - interval '5 years'
       ) cap on true
       where u.bbl = any($1)`,
      [bbls],
    ),
    query<{ subject_id: string; field: string; value: Record<string, unknown>; observed_at: Date; recorded_by: string }>(
      `select distinct on (subject_id, field) subject_id, field, value, observed_at, recorded_by
       from facts where subject_kind = 'unit' and subject_id = any($1) and field in ('listing_text', 'deal_inputs')
       order by subject_id, field, observed_at desc`,
      [bbls],
    ),
  ]);
  for (const u of units.rows) {
    const text = facts.rows.find((f) => f.subject_id === u.bbl && f.field === "listing_text");
    const ours = facts.rows.find((f) => f.subject_id === u.bbl && f.field === "deal_inputs");
    const pasted = typeof text?.value.text === "string" && text.value.text.trim() ? (text.value.text as string) : null;
    out.set(u.bbl, {
      bbl: u.bbl,
      sqft: u.sqft,
      taxableValue: u.taxable_value,
      dofMarketValue: u.market_value,
      capPsf: u.cap_sales >= 3 ? u.cap_psf : null,
      capSales: u.cap_sales,
      listingText: pasted && text ? { text: pasted, by: text.recorded_by, at: text.observed_at } : null,
      ours: ours ? { ...(ours.value as OurInputs), by: ours.recorded_by, at: ours.observed_at } : null,
      stated: pasted ? readListingText(pasted) : null,
    });
  }
  return out;
}

/** The deal for one listed unit, or null when there's no asking price or estimate to work from. */
export function dealFor(
  d: UnitDealData | undefined,
  ask: number | null,
  estimate: number | null,
  typicalMiss: number | null,
  a: Assumptions,
  listingSqft?: number | null,
): Deal | null {
  if (!d || ask == null || estimate == null) return null;
  const input: DealInput = {
    ask,
    estimate,
    sqft: d.sqft ?? d.stated?.sqft?.value ?? listingSqft ?? null,
    taxableValue: d.taxableValue,
    dofMarketValue: d.dofMarketValue,
    typicalMiss,
    capPsf: d.capPsf,
    stated: {
      commonCharges: d.stated?.commonCharges?.value ?? null,
      taxes: d.stated?.taxes?.value ?? null,
      condition: d.stated?.condition?.value ?? null,
    },
    ours: d.ours ?? undefined,
  };
  return dealMath(input, a);
}

/** The latest accuracy test's typical miss for each kind of estimate. */
export async function loadTypicalMiss(): Promise<{ comps: number | null; rough: number | null }> {
  const { rows } = await query<{ comps: number | null; rough: number | null }>(
    `select (summary->'resale'->>'median_error')::float as comps, (summary->'rough'->>'median_error')::float as rough
     from accuracy_runs order by id desc limit 1`,
  );
  return rows[0] ?? { comps: null, rough: null };
}
