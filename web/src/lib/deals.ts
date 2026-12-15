/**
 * The deal math: buy at the asking price, renovate, carry the costs while the work and the sale happen,
 * sell at the renovated value. Pure functions, no imports, so the tests run on plain Node.
 *
 * Tax rules are the law as of December 2026; the assumptions come from Settings.
 * Sources: NYC Department of Finance (transfer tax, mortgage recording tax, class 2 rate, the
 * non-primary residence surcharge), NYS Tax Law 1402-a (the mansion tax).
 */

export type Scope = "none" | "cosmetic" | "kitchen_baths" | "gut";
export type WorkScope = Exclude<Scope, "none">;
export const SCOPES: Scope[] = ["none", "cosmetic", "kitchen_baths", "gut"];
export const SCOPE_NAMES: Record<Scope, string> = {
  none: "No work",
  cosmetic: "Refresh: paint, floors, fixtures",
  kitchen_baths: "New kitchen and baths",
  gut: "Full gut renovation",
};

export type Condition = "renovated" | "average" | "needs_work";
export const CONDITION_NAMES: Record<Condition, string> = {
  renovated: "Renovated, move-in ready",
  average: "Average, some updating",
  needs_work: "Needs work or original condition",
};
/** The work a unit in this condition usually gets before resale. */
export const SCOPE_FOR_CONDITION: Record<Condition, Scope> = {
  renovated: "none",
  average: "kitchen_baths",
  needs_work: "gut",
};

// --- the law ------------------------------------------------------------------------------------

/** NYS mansion tax, paid by the buyer, on the whole price; the rate steps up with the price. */
const MANSION = [
  [25_000_000, 0.039],
  [20_000_000, 0.0375],
  [15_000_000, 0.035],
  [10_000_000, 0.0325],
  [5_000_000, 0.0225],
  [3_000_000, 0.015],
  [2_000_000, 0.0125],
  [1_000_000, 0.01],
] as const;

export function mansionTaxRate(price: number): number {
  for (const [from, rate] of MANSION) if (price >= from) return rate;
  return 0;
}

/** Mortgage recording tax on a condo loan, paid by the borrower, on the whole loan. */
export function mortgageTaxRate(loan: number): number {
  if (loan <= 0) return 0;
  return loan < 500_000 ? 0.018 : 0.01925;
}

/** Transfer taxes the seller pays on a resale: NYC (1% to $500K, 1.425% above) and NYS (0.4%, 0.65% from $3M). */
export function sellerTransferRate(price: number): number {
  const city = price <= 500_000 ? 0.01 : 0.01425;
  const state = price >= 3_000_000 ? 0.0065 : 0.004;
  return city + state;
}

/**
 * The non-primary residence surcharge (the pied-à-terre tax), 2026-27 and 2027-28, on condos whose
 * Department of Finance market value is $1M or more: the rate applies to the whole value. It is owed for
 * each year the unit is nobody's home on January 5, so an empty unit during work and sale counts.
 */
export function surchargeRate(dofMarketValue: number | null): number {
  if (dofMarketValue == null || dofMarketValue < 1_000_000) return 0;
  if (dofMarketValue < 3_000_000) return 0.04;
  if (dofMarketValue < 5_000_000) return 0.0525;
  return 0.065;
}

// --- the deal -----------------------------------------------------------------------------------

export type Assumptions = {
  offerBelowAsk: number;
  buyerClosingOtherPct: number;
  loanShare: number;
  mortgageRate: number;
  renovationPsf: Record<WorkScope, number>;
  renovationMonths: Record<WorkScope, number>;
  renovatedPremium: Record<WorkScope, number>;
  defaultScope: Scope;
  monthsToSell: number;
  commonChargesPsf: number;
  brokerCommission: number;
  sellingOtherPct: number;
  class2TaxRate: number;
  renovationCushion: number;
  minProfitUsd: number;
  minProfitPct: number;
  nearBand: number;
};

/** Where a number came from, so the page can say so. */
export type Source = "law" | "city" | "listing" | "us" | "setting" | "estimate";

export type Line = { key: string; label: string; amount: number; how: string; source: Source };

export type DealInput = {
  ask: number;
  estimate: number;
  sqft: number | null;
  taxableValue: number | null;
  dofMarketValue: number | null;
  typicalMiss: number | null;
  /** The building's high end: 90th percentile $/sq ft of its recent sales. A renovation rarely sells above it. */
  capPsf: number | null;
  stated?: { commonCharges?: number | null; taxes?: number | null; condition?: Condition | null };
  ours?: {
    price?: number | null;
    scope?: Scope | null;
    condition?: Condition | null;
    budget?: number | null;
    commonCharges?: number | null;
    taxes?: number | null;
  };
};

export type DealVerdict = "clears" | "close" | "short" | "unknown";

export type Deal = {
  price: number;
  scope: Scope;
  scopeFrom: Source;
  months: { work: number; sell: number; total: number };
  buy: Line[];
  work: Line[];
  hold: Line[];
  sell: Line[];
  costIn: number;
  exit: { value: number; premium: number; capped: boolean; how: string };
  profit: number;
  margin: number;
  downside: { value: number; profit: number; margin: number } | null;
  verdict: DealVerdict;
  missing: string[];
};

const sum = (lines: Line[]) => lines.reduce((a, l) => a + l.amount, 0);
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const pctText = (n: number, digits = 2) => `${(n * 100).toFixed(digits).replace(/\.?0+$/, "")}%`;

function sellLines(value: number, a: Assumptions): Line[] {
  const transfer = sellerTransferRate(value);
  return [
    { key: "broker", label: "Brokers' commission", amount: value * a.brokerCommission, how: pctText(a.brokerCommission), source: "setting" },
    { key: "transfer", label: "Transfer taxes", amount: value * transfer, how: `${pctText(transfer, 3)} city and state`, source: "law" },
    { key: "sell_other", label: "Lawyer and other", amount: value * a.sellingOtherPct, how: pctText(a.sellingOtherPct), source: "setting" },
  ];
}

export function dealMath(input: DealInput, a: Assumptions): Deal {
  const missing: string[] = [];
  const ours = input.ours ?? {};
  const stated = input.stated ?? {};
  const price = ours.price ?? input.ask * (1 - a.offerBelowAsk);
  const sqft = input.sqft;

  // Buying
  const loan = price * a.loanShare;
  const mansion = mansionTaxRate(price);
  const buy: Line[] = [
    { key: "mansion", label: "Mansion tax", amount: price * mansion, how: mansion ? `${pctText(mansion)} of the price` : "Under $1M: none", source: "law" },
    { key: "buy_other", label: "Lawyer, title, recording", amount: price * a.buyerClosingOtherPct, how: pctText(a.buyerClosingOtherPct), source: "setting" },
  ];
  if (loan > 0) {
    buy.push({ key: "mortgage_tax", label: "Mortgage recording tax", amount: loan * mortgageTaxRate(loan), how: `${pctText(mortgageTaxRate(loan), 3)} of a ${money(loan)} loan`, source: "law" });
  }

  // The work
  const condition = ours.condition ?? stated.condition ?? null;
  const scope: Scope = ours.scope ?? (condition ? SCOPE_FOR_CONDITION[condition] : a.defaultScope);
  const scopeFrom: Source = ours.scope ? "us" : ours.condition ? "us" : stated.condition ? "listing" : "setting";
  const work: Line[] = [];
  if (scope !== "none") {
    const cushion = 1 + a.renovationCushion;
    if (ours.budget != null) {
      work.push({ key: "renovation", label: "Renovation", amount: ours.budget * cushion, how: `${money(ours.budget)} budget plus ${pctText(a.renovationCushion)} cushion`, source: "us" });
    } else if (sqft) {
      const psf = a.renovationPsf[scope];
      work.push({ key: "renovation", label: "Renovation", amount: psf * sqft * cushion, how: `$${psf}/sq ft plus ${pctText(a.renovationCushion)} cushion`, source: "setting" });
    } else {
      missing.push("size, for the renovation cost");
    }
  }
  const workMonths = scope === "none" ? 0 : a.renovationMonths[scope];
  const months = { work: workMonths, sell: a.monthsToSell, total: workMonths + a.monthsToSell };

  // Holding it while the work and the sale happen
  // Taxes: the city's figure before the condo abatement beats the listing's, which usually includes it.
  let taxes: { amount: number; source: Source; how: string } | null = null;
  if (ours.taxes != null) taxes = { amount: ours.taxes, source: "us", how: "your figure" };
  else if (input.taxableValue != null)
    taxes = { amount: (input.taxableValue * a.class2TaxRate) / 12, source: "city", how: `city's taxable value × ${pctText(a.class2TaxRate, 3)}` };
  else if (stated.taxes != null) taxes = { amount: stated.taxes, source: "listing", how: "from the listing" };
  else missing.push("property taxes");
  let common: { amount: number; source: Source; how: string } | null = null;
  if (ours.commonCharges != null) common = { amount: ours.commonCharges, source: "us", how: "your figure" };
  else if (stated.commonCharges != null) common = { amount: stated.commonCharges, source: "listing", how: "from the listing" };
  else if (sqft) common = { amount: sqft * a.commonChargesPsf, source: "setting", how: `$${a.commonChargesPsf.toFixed(2)}/sq ft guess` };
  else missing.push("common charges");

  const hold: Line[] = [];
  if (taxes) hold.push({ key: "taxes", label: "Property taxes", amount: taxes.amount * months.total, how: `${money(taxes.amount)}/mo × ${months.total} months, ${taxes.how}`, source: taxes.source });
  if (common) hold.push({ key: "common", label: "Common charges", amount: common.amount * months.total, how: `${money(common.amount)}/mo × ${months.total} months, ${common.how}`, source: common.source });
  if (loan > 0) hold.push({ key: "interest", label: "Loan interest", amount: (loan * a.mortgageRate * months.total) / 12, how: `${pctText(a.mortgageRate)} on ${money(loan)}`, source: "setting" });
  const sRate = surchargeRate(input.dofMarketValue);
  if (sRate > 0 && input.dofMarketValue != null) {
    // An empty unit owes it for each January 5 it stands empty: on average months/12 of a year's charge.
    hold.push({
      key: "surcharge",
      label: "Pied-à-terre surcharge",
      amount: sRate * input.dofMarketValue * (months.total / 12),
      how: `${pctText(sRate)} of the city's ${money(input.dofMarketValue)} value a year if empty on January 5; ${months.total} empty months count as ${months.total}/12 of that`,
      source: "law",
    });
  }

  const costIn = price + sum(buy) + sum(work) + sum(hold);

  // Selling
  const premium = scope === "none" ? 0 : a.renovatedPremium[scope];
  let value = input.estimate * (1 + premium);
  let capped = false;
  if (input.capPsf != null && sqft) {
    const cap = Math.max(input.estimate, input.capPsf * sqft);
    if (value > cap) {
      value = cap;
      capped = true;
    }
  }
  const how = premium
    ? capped
      ? `today's estimate plus ${pctText(premium)}, held to the building's top recent $/sq ft`
      : `today's estimate plus ${pctText(premium)} for the work`
    : "today's estimate";
  const sell = sellLines(value, a);
  const profit = value - sum(sell) - costIn;
  const margin = profit / costIn;

  let downside: Deal["downside"] = null;
  if (input.typicalMiss != null) {
    const low = value * (1 - input.typicalMiss);
    const p = low - sum(sellLines(low, a)) - costIn;
    downside = { value: low, profit: p, margin: p / costIn };
  }

  let verdict: DealVerdict;
  if (missing.length) verdict = "unknown";
  else if (profit >= a.minProfitUsd && margin >= a.minProfitPct) verdict = "clears";
  else if (profit >= a.minProfitUsd * (1 - a.nearBand) && margin >= a.minProfitPct * (1 - a.nearBand)) verdict = "close";
  else verdict = "short";

  return { price, scope, scopeFrom, months, buy, work, hold, sell, costIn, exit: { value, premium, capped, how }, profit, margin, downside, verdict, missing };
}

export const DEAL_VERDICT_NAMES: Record<DealVerdict, string> = {
  clears: "Clears the bar",
  close: "Close",
  short: "Short of the bar",
  unknown: "Can't tell yet",
};
