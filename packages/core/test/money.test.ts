import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MoneyError,
  applyBp,
  assertPaise,
  bpToPercent,
  formatINR,
  parseRupees,
  percentToBp,
  roundDiv,
  sumPaise,
  toDecimalString,
} from "../src/money.ts";

describe("parseRupees", () => {
  const cases: Array<[string | number, number]> = [
    ["0", 0],
    ["1", 100],
    ["1.5", 150],
    ["1.05", 105],
    ["1.005", 101],
    ["1.004", 100],
    ["286.286", 28629],
    ["300.6", 30060],
    ["1,23,456.70", 12345670],
    ["₹ 99.99", 9999],
    ["Rs. 10", 1000],
    ["-12.34", -1234],
    ["-0.004", 0],
    ["5.", 500],
    [1.005, 101],
    [286.286, 28629],
    [0.1 + 0.2, 30],
    [-2.5, -250],
    [1e-9, 0],
  ];
  for (const [input, expected] of cases) {
    it(`${JSON.stringify(input)} → ${expected}`, () => {
      assert.equal(parseRupees(input), expected);
    });
  }
  it("Math.round(1.005 * 100) is 100 on this machine — the bug parseRupees avoids", () => {
    assert.equal(Math.round(1.005 * 100), 100);
    assert.equal(parseRupees("1.005"), 101);
  });
  it("rejects garbage", () => {
    for (const bad of ["", "abc", "1.2.3", "1e5", "--1", Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => parseRupees(bad as string), MoneyError);
    }
  });
});

describe("roundDiv (half away from zero)", () => {
  const cases: Array<[number, number, number]> = [
    [5, 10, 1],
    [4, 10, 0],
    [15, 10, 2],
    [14, 10, 1],
    [-5, 10, -1],
    [-4, 10, 0],
    [-15, 10, -2],
    [0, 7, 0],
    [7, 7, 1],
    [Number.MAX_SAFE_INTEGER, 1, Number.MAX_SAFE_INTEGER],
    [Number.MAX_SAFE_INTEGER, 2, 4503599627370496],
    [9007199254740990, 3, 3002399751580330],
  ];
  for (const [n, d, expected] of cases) {
    it(`${n} / ${d} → ${expected}`, () => {
      assert.equal(roundDiv(n, d), expected);
    });
  }
  it("never returns -0", () => {
    assert.ok(Object.is(roundDiv(-4, 10), 0));
  });
  it("rejects bad denominators and unsafe numerators", () => {
    assert.throws(() => roundDiv(1, 0), MoneyError);
    assert.throws(() => roundDiv(1, 1.5), MoneyError);
    assert.throws(() => roundDiv(0.5, 1), MoneyError);
  });
});

describe("money helpers", () => {
  it("applyBp", () => {
    assert.equal(applyBp(10000, 500), 500);
    assert.equal(applyBp(28629, 250), 716);
    assert.equal(applyBp(1, 5000), 1);
    assert.equal(applyBp(-1, 5000), -1);
  });
  it("toDecimalString is exact", () => {
    assert.equal(toDecimalString(30060), "300.60");
    assert.equal(toDecimalString(5), "0.05");
    assert.equal(toDecimalString(-5), "-0.05");
    assert.equal(toDecimalString(0), "0.00");
    assert.equal(toDecimalString(123456789), "1234567.89");
  });
  it("bpToPercent / percentToBp", () => {
    assert.equal(bpToPercent(500), "5");
    assert.equal(bpToPercent(250), "2.5");
    assert.equal(bpToPercent(1), "0.01");
    assert.equal(bpToPercent(1800), "18");
    assert.equal(percentToBp("2.5"), 250);
    assert.equal(percentToBp(28), 2800);
  });
  it("formatINR uses Indian grouping", () => {
    assert.equal(formatINR(12345670), "₹1,23,456.70");
    assert.equal(formatINR(30060), "₹300.60");
    assert.equal(formatINR(50000, { whole: true }), "₹500");
    assert.equal(formatINR(50050, { whole: true }), "₹500.50");
    assert.equal(formatINR(-1234), "-₹12.34");
  });
  it("assertPaise and sumPaise", () => {
    assert.equal(assertPaise(5), 5);
    assert.throws(() => assertPaise(1.5), MoneyError);
    assert.equal(sumPaise([1, 2, 3]), 6);
    assert.throws(() => sumPaise([Number.MAX_SAFE_INTEGER, 1]), MoneyError);
  });
});
