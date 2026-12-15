import assert from "node:assert/strict";
import { test } from "node:test";

import { nothingStated, readListingText } from "./listing-text.ts";

const STREETEASY = `Residence 7 at 25 Ann Street
$2,600,000
2,270 ft²  3 beds  3 baths
Common Charges $2,150/mo   Taxes $2,337/mo
This full-floor loft has 11-foot ceilings, south and west exposures, a washer/dryer, and a keyed elevator
that opens directly into the apartment. Gut renovated in 2022. Private terrace off the living room.`;

test("reads a StreetEasy-style listing", () => {
  const s = readListingText(STREETEASY);
  assert.equal(s.commonCharges?.value, 2150);
  assert.equal(s.taxes?.value, 2337);
  assert.equal(s.sqft?.value, 2270);
  assert.equal(s.beds?.value, 3);
  assert.equal(s.baths?.value, 3);
  assert.equal(s.ceilingFt?.value, 11);
  assert.deepEqual(new Set(s.exposures?.value), new Set(["south", "west"]));
  assert.equal(s.condition?.value, "renovated");
  assert.deepEqual(s.outdoor?.value, { kind: "terrace", private: true });
  assert.deepEqual(s.features.map((f) => f.value), ["Washer/dryer in the unit", "Keyed elevator into the unit"]);
  assert.match(s.taxes!.quote, /Taxes \$2,337/);
});

test("annual taxes become monthly; closing taxes and combined figures are left out", () => {
  const s = readListingText(
    "Monthly charges and taxes: $4,500. Mansion tax: $26,000. Annual Taxes: $28,047. Common charges & taxes $4,487",
  );
  assert.equal(s.taxes?.value, 2337);
  assert.equal(s.commonCharges, null);
});

test("half baths, words for numbers, and needs-work phrases", () => {
  const s = readListingText(
    "Sprawling two-bedroom, 2 full baths and 1 half bath. Estate condition — bring your architect. Exposures: N, E. 12' ceilings. Shared roof deck.",
  );
  assert.equal(s.beds?.value, 2);
  assert.equal(s.baths?.value, 2.5);
  assert.equal(s.condition?.value, "needs_work");
  assert.deepEqual(s.exposures?.value, ["north", "east"]);
  assert.equal(s.ceilingFt?.value, 12);
  assert.deepEqual(s.outdoor?.value, { kind: "roof deck", private: false });
});

test("Compass-style labels with colons and a slash", () => {
  const s = readListingText("Common Charges: $3,410 / month\nTaxes: $2,980 / month\n1,950 Sq Ft\n2.5 Baths");
  assert.equal(s.commonCharges?.value, 3410);
  assert.equal(s.taxes?.value, 2980);
  assert.equal(s.sqft?.value, 1950);
  assert.equal(s.baths?.value, 2.5);
});

test("nothing stated is nothing", () => {
  assert.equal(nothingStated(readListingText("Call for details.")), true);
});
