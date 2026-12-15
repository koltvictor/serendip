import assert from "node:assert/strict";
import { test } from "node:test";

import { type Assumptions, dealMath, mansionTaxRate, mortgageTaxRate, sellerTransferRate, surchargeRate } from "./deals.ts";

const A: Assumptions = {
  offerBelowAsk: 0,
  buyerClosingOtherPct: 0.0075,
  loanShare: 0,
  mortgageRate: 0.065,
  renovationPsf: { cosmetic: 150, kitchen_baths: 275, gut: 400 },
  renovationMonths: { cosmetic: 2, kitchen_baths: 4, gut: 8 },
  renovatedPremium: { cosmetic: 0.03, kitchen_baths: 0.08, gut: 0.15 },
  defaultScope: "kitchen_baths",
  monthsToSell: 4,
  commonChargesPsf: 1.6,
  brokerCommission: 0.055,
  sellingOtherPct: 0.0025,
  class2TaxRate: 0.12423,
  renovationCushion: 0.2,
  minProfitUsd: 250_000,
  minProfitPct: 0.15,
  nearBand: 0.2,
};
const UNIT = { estimate: 2_600_000, sqft: 2000, taxableValue: 250_000, dofMarketValue: 600_000, typicalMiss: 0.128, capPsf: 1400 };
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1, `${a} != ${b}`);

test("tax brackets at their edges", () => {
  assert.equal(mansionTaxRate(999_999), 0);
  assert.equal(mansionTaxRate(1_000_000), 0.01);
  assert.equal(mansionTaxRate(1_999_999), 0.01);
  assert.equal(mansionTaxRate(2_000_000), 0.0125);
  assert.equal(mansionTaxRate(3_000_000), 0.015);
  assert.equal(mansionTaxRate(5_000_000), 0.0225);
  assert.equal(mortgageTaxRate(499_999), 0.018);
  assert.equal(mortgageTaxRate(500_000), 0.01925);
  close(sellerTransferRate(2_999_999) * 1e5, 1825);
  close(sellerTransferRate(3_000_000) * 1e5, 2075);
  assert.equal(surchargeRate(999_999), 0);
  assert.equal(surchargeRate(1_000_000), 0.04);
  assert.equal(surchargeRate(3_000_000), 0.0525);
  assert.equal(surchargeRate(5_000_000), 0.065);
});

test("a deal that clears: every line worked out by hand", () => {
  const d = dealMath({ ask: 1_400_000, ...UNIT }, A);
  close(d.buy.find((l) => l.key === "mansion")!.amount, 14_000);
  close(d.buy.find((l) => l.key === "buy_other")!.amount, 10_500);
  close(d.work[0].amount, 660_000); // 275 x 2,000 x 1.2
  assert.deepEqual(d.months, { work: 4, sell: 4, total: 8 });
  close(d.hold.find((l) => l.key === "taxes")!.amount, 20_705); // 250,000 x 12.423% / 12 x 8
  close(d.hold.find((l) => l.key === "common")!.amount, 25_600);
  close(d.costIn, 2_130_805);
  assert.equal(d.exit.capped, true); // 2.6M x 1.08 = 2.808M, held to 1,400 x 2,000
  close(d.exit.value, 2_800_000);
  close(d.profit, 2_800_000 - 212_100 - 2_130_805);
  assert.equal(d.verdict, "clears");
  close(d.downside!.value, 2_800_000 * 0.872);
});

test("the same unit at a higher asking price falls short", () => {
  const d = dealMath({ ask: 2_000_000, ...UNIT }, A);
  close(d.profit, 2_800_000 - 212_100 - 2_746_305);
  assert.equal(d.verdict, "short");
});

test("near the bar is close", () => {
  // Profit and margin both within 20% of the bar
  const d = dealMath({ ask: 1_520_000, ...UNIT }, A);
  assert.ok(d.profit < 250_000 || d.margin < 0.15);
  assert.ok(d.profit >= 200_000 && d.margin >= 0.12, `${d.profit} ${d.margin}`);
  assert.equal(d.verdict, "close");
});

test("a loan adds the mortgage recording tax and interest", () => {
  const d = dealMath({ ask: 2_000_000, ...UNIT }, { ...A, loanShare: 0.8 });
  close(d.buy.find((l) => l.key === "mortgage_tax")!.amount, 30_800);
  close(d.hold.find((l) => l.key === "interest")!.amount, (1_600_000 * 0.065 * 8) / 12);
});

test("the surcharge counts the share of a year the unit stands empty", () => {
  const d = dealMath({ ask: 2_000_000, ...UNIT, dofMarketValue: 1_200_000 }, A);
  close(d.hold.find((l) => l.key === "surcharge")!.amount, 0.04 * 1_200_000 * (8 / 12));
});

test("the city's taxes beat the listing's, which usually include the owner's abatement", () => {
  const d = dealMath({ ask: 2_000_000, ...UNIT, stated: { taxes: 1500 } }, A);
  assert.equal(d.hold.find((l) => l.key === "taxes")!.source, "city");
  const noCity = dealMath({ ask: 2_000_000, ...UNIT, taxableValue: null, stated: { taxes: 1500 } }, A);
  close(noCity.hold.find((l) => l.key === "taxes")!.amount, 1500 * 8);
});

test("what we know beats the listing, which beats the guesses", () => {
  const d = dealMath(
    { ask: 2_000_000, ...UNIT, stated: { commonCharges: 2500, taxes: 1800, condition: "needs_work" }, ours: { taxes: 2000 } },
    A,
  );
  assert.equal(d.scope, "gut");
  assert.equal(d.scopeFrom, "listing");
  assert.equal(d.months.total, 12);
  close(d.hold.find((l) => l.key === "taxes")!.amount, 2000 * 12);
  close(d.hold.find((l) => l.key === "common")!.amount, 2500 * 12);
  const budget = dealMath({ ask: 2_000_000, ...UNIT, ours: { budget: 300_000, scope: "cosmetic" } }, A);
  close(budget.work[0].amount, 360_000);
  assert.equal(budget.scopeFrom, "us");
  const done = dealMath({ ask: 2_000_000, ...UNIT, ours: { condition: "renovated" } }, A);
  assert.equal(done.work.length, 0);
  assert.equal(done.exit.premium, 0);
});

test("no size and no budget means it can't tell", () => {
  const d = dealMath({ ask: 2_000_000, ...UNIT, sqft: null }, A);
  assert.equal(d.verdict, "unknown");
  assert.ok(d.missing.length >= 1);
});
