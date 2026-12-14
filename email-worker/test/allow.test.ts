import { strict as assert } from "node:assert";
import { test } from "node:test";

import { archiveKey, isAllowed } from "../src/allow.ts";

const LIST = "kolt@koltadams.com, @streeteasy.com";

test("exact addresses and domains", () => {
  assert.equal(isAllowed("Kolt@KoltAdams.com", LIST), true);
  assert.equal(isAllowed("alerts@email.streeteasy.com", LIST), true);
  assert.equal(isAllowed("noreply@streeteasy.com", LIST), true);
  assert.equal(isAllowed("someone@koltadams.com", LIST), false);
  assert.equal(isAllowed("x@notstreeteasy.com", LIST), false);
  assert.equal(isAllowed("x@streeteasy.com.evil.io", LIST), false);
});

test("archive keys sort by time", () => {
  const a = archiveKey(new Date("2026-12-14T15:02:11Z"), "a");
  const b = archiveKey(new Date("2026-12-14T15:02:12Z"), "b");
  assert.equal(a, "inbox/2026/12/14/1797260531000-a.eml");
  assert.ok(a < b);
});
