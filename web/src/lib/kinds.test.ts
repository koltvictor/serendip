import assert from "node:assert/strict";
import { test } from "node:test";

import { howOften, oneIn, type KindFigures } from "./kinds.ts";

// Past resales of one kind: the tail is how far below the estimate they sold, from the 80th percentile up.
const tail = Array.from({ length: 40 }, (_, i) => 0.1 + 0.005 * i); // 80th: 10% below ... 99.5th: 29.5% below
const f: KindFigures = { n: 1000, typical: 0.07, range: 0.15, bar: 0.19, downside: 0.15, tail };

test("how often past estimates were this far too high", () => {
  assert.equal(howOften(f, 0.05), null); // under the 80th percentile: more often than 1 in 5
  assert.ok(Math.abs(howOften(f, 0.1)! - 0.2) < 1e-9);
  assert.ok(Math.abs(howOften(f, 0.19)! - 0.11) < 1e-9); // 19% is the 89th percentile: 11% sold that far below
  assert.ok(howOften(f, 0.3)! <= 0.005);
  const between = howOften(f, 0.1925)!; // halfway between two steps
  assert.ok(between < 0.11 && between > 0.105);
});

test("in words", () => {
  assert.equal(oneIn(howOften(f, 0.05), 0.05, f), "more than 1 in 5");
  assert.equal(oneIn(howOften(f, 0.15), 0.15, f), "1 in 7");
  assert.equal(oneIn(howOften(f, 0.4), 0.4, f), "fewer than 1 in 200");
});
