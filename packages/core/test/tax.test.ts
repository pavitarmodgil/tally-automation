import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createPrng } from "../src/prng.ts";
import { computeLineTax, computeTotals, hsnSummary, type LineTaxInput } from "../src/tax.ts";

const base: LineTaxInput = {
  unitPricePaise: 28629,
  qty: 10,
  discountBp: 0,
  gstRateBp: 500,
  basis: "exclusive",
  interstate: false,
};

describe("computeLineTax", () => {
  it("exclusive, intra-state (legacy kulfi example)", () => {
    const t = computeLineTax(base);
    assert.deepEqual(t, {
      grossPaise: 286290,
      discountPaise: 0,
      taxablePaise: 286290,
      cgstPaise: 7157,
      sgstPaise: 7157,
      igstPaise: 0,
      taxPaise: 14314,
      totalPaise: 300604,
    });
  });
  it("exclusive, inter-state → IGST", () => {
    const t = computeLineTax({ ...base, interstate: true });
    assert.equal(t.igstPaise, 14315);
    assert.equal(t.cgstPaise + t.sgstPaise, 0);
    assert.equal(t.totalPaise, 300605);
  });
  it("line discount reduces the taxable value", () => {
    const t = computeLineTax({ ...base, discountBp: 250 });
    assert.equal(t.discountPaise, 7157);
    assert.equal(t.taxablePaise, 279133);
    assert.equal(t.cgstPaise, t.sgstPaise);
  });
  it("odd half-rate (0.25% → 12.5 bp each) keeps CGST == SGST", () => {
    const t = computeLineTax({ ...base, gstRateBp: 25, unitPricePaise: 333, qty: 3 });
    assert.equal(t.cgstPaise, t.sgstPaise);
  });
  it("inclusive: line total is exactly unit × qty; odd paisa goes to CGST", () => {
    const t = computeLineTax({ ...base, basis: "inclusive", unitPricePaise: 30060, qty: 10 });
    assert.equal(t.totalPaise, 300600);
    assert.equal(t.taxablePaise, 286286);
    assert.equal(t.taxPaise, 14314);
    assert.equal(t.cgstPaise, 7157);
    assert.equal(t.sgstPaise, 7157);
    const odd = computeLineTax({ ...base, basis: "inclusive", unitPricePaise: 10501, qty: 1 });
    assert.equal(odd.taxPaise, 500);
    const odd2 = computeLineTax({ ...base, basis: "inclusive", unitPricePaise: 10521, qty: 1 });
    assert.equal(odd2.taxPaise, 501);
    assert.equal(odd2.cgstPaise, 251);
    assert.equal(odd2.sgstPaise, 250);
  });
  it("inclusive inter-state puts all tax in IGST", () => {
    const t = computeLineTax({
      ...base,
      basis: "inclusive",
      interstate: true,
      unitPricePaise: 11800,
      gstRateBp: 1800,
      qty: 1,
    });
    assert.deepEqual([t.taxablePaise, t.igstPaise, t.totalPaise], [10000, 1800, 11800]);
  });
  it("zero-rated items", () => {
    const t = computeLineTax({ ...base, gstRateBp: 0 });
    assert.equal(t.taxPaise, 0);
    assert.equal(t.totalPaise, t.taxablePaise);
  });
  it("rejects invalid inputs", () => {
    assert.throws(() => computeLineTax({ ...base, qty: 1.5 }), RangeError);
    assert.throws(() => computeLineTax({ ...base, qty: -1 }), RangeError);
    assert.throws(() => computeLineTax({ ...base, discountBp: 10_001 }), RangeError);
    assert.throws(() => computeLineTax({ ...base, gstRateBp: -1 }), RangeError);
  });
});

describe("computeTotals", () => {
  it("rounds up to the rupee and records a positive round-off", () => {
    const lines = [computeLineTax(base)];
    const t = computeTotals(lines, true);
    assert.equal(t.subtotalPaise, 300604);
    assert.equal(t.grandTotalPaise, 300600);
    assert.equal(t.roundOffPaise, -4);
    const up = computeTotals([computeLineTax({ ...base, unitPricePaise: 28634 })], true);
    assert.equal(up.subtotalPaise, 300658);
    assert.equal(up.grandTotalPaise, 300700);
    assert.equal(up.roundOffPaise, 42);
  });
  it("exactly 50 paise rounds up (half away from zero)", () => {
    const t = computeTotals(
      [computeLineTax({ ...base, unitPricePaise: 50, qty: 1, gstRateBp: 0 })],
      true,
    );
    assert.equal(t.grandTotalPaise, 100);
    assert.equal(t.roundOffPaise, 50);
  });
  it("without round-off grand == subtotal", () => {
    const t = computeTotals([computeLineTax(base)], false);
    assert.equal(t.roundOffPaise, 0);
    assert.equal(t.grandTotalPaise, t.subtotalPaise);
  });
});

describe("hsnSummary", () => {
  it("groups by HSN and rate", () => {
    const a = { ...computeLineTax(base), hsn: "2105", gstRateBp: 500 };
    const b = { ...computeLineTax({ ...base, qty: 2 }), hsn: "2105", gstRateBp: 500 };
    const c = { ...computeLineTax({ ...base, gstRateBp: 1800 }), hsn: "2004", gstRateBp: 1800 };
    const rows = hsnSummary([a, b, c]);
    assert.equal(rows.length, 2);
    assert.equal(rows[0]?.hsn, "2004");
    assert.equal(rows[1]?.taxablePaise, a.taxablePaise + b.taxablePaise);
  });
});

describe("invariants over seeded random carts", () => {
  const rates = [0, 10, 25, 300, 500, 1200, 1800, 2800, 4000];
  it("debit == credit, CGST == SGST (exclusive), |round-off| ≤ 50 — 5,000 carts", () => {
    const rng = createPrng(20261120);
    for (let cart = 0; cart < 5000; cart++) {
      const basis = rng.bool(0.7) ? "exclusive" : "inclusive";
      const interstate = rng.bool(0.3);
      const roundOff = rng.bool(0.8);
      const lines = Array.from({ length: rng.int(1, 12) }, () => {
        const l = computeLineTax({
          unitPricePaise: rng.int(1, 5_000_000),
          qty: rng.int(1, 500),
          discountBp: rng.bool(0.2) ? rng.int(0, 3000) : 0,
          gstRateBp: rng.pick(rates),
          basis,
          interstate,
        });
        if (basis === "exclusive" && !interstate) assert.equal(l.cgstPaise, l.sgstPaise);
        if (basis === "inclusive") {
          assert.ok(l.cgstPaise - l.sgstPaise === 0 || l.cgstPaise - l.sgstPaise === 1);
        }
        assert.equal(l.totalPaise, l.taxablePaise + l.cgstPaise + l.sgstPaise + l.igstPaise);
        return l;
      });
      const t = computeTotals(lines, roundOff);
      // Debit (party) == credit (sales + taxes + round-off), to the paisa.
      const credits = t.taxablePaise + t.cgstPaise + t.sgstPaise + t.igstPaise + t.roundOffPaise;
      assert.equal(t.grandTotalPaise, credits);
      assert.ok(Math.abs(t.roundOffPaise) <= 50);
      if (roundOff) assert.equal(t.grandTotalPaise % 100, 0);
    }
  });
});
