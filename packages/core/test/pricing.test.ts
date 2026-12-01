import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildQuote,
  checkQty,
  diffQuotes,
  mergeCart,
  qtyProblemMessage,
  resolveUnitPrice,
  snapQty,
  unitPriceInclusive,
  type PricedItem,
  type QuoteContext,
} from "../src/pricing.ts";

const kulfi: PricedItem = {
  id: "kulfi",
  tallyName: "Kulfi_Punjabi_60ml",
  displayName: "Punjabi Kulfi 60 ml",
  hsn: "2105",
  gstRateBp: 500,
  unit: "bx",
  moq: 2,
  step: 2,
  maxQty: 100,
  basePricePaise: 28629,
  active: true,
  outOfStock: false,
};
const fries: PricedItem = {
  ...kulfi,
  id: "fries",
  tallyName: "FrenchFries_2.5Kg",
  displayName: "French Fries 2.5 kg",
  hsn: "2004",
  gstRateBp: 1200,
  unit: "PKT",
  moq: 1,
  step: 1,
  maxQty: undefined,
  basePricePaise: 11429,
};

function ctx(over: Partial<QuoteContext> = {}): QuoteContext {
  return {
    items: new Map([
      [kulfi.id, kulfi],
      [fries.id, fries],
    ]),
    customer: { id: "c1", stateCode: "27" },
    settings: { basis: "exclusive", roundOff: true, companyStateCode: "27", minOrderValuePaise: 0 },
    allowDiscount: false,
    ...over,
  };
}

describe("resolveUnitPrice", () => {
  it("customer price → price list → base", () => {
    const list = { id: "horeca", prices: { kulfi: 27000 } };
    assert.deepEqual(resolveUnitPrice(kulfi, { itemPrices: { kulfi: 26000 } }, list), {
      pricePaise: 26000,
      source: "customer",
    });
    assert.deepEqual(resolveUnitPrice(kulfi, {}, list), { pricePaise: 27000, source: "priceList" });
    assert.deepEqual(resolveUnitPrice(fries, {}, list), { pricePaise: 11429, source: "base" });
  });
});

describe("checkQty", () => {
  const cases: Array<[Partial<PricedItem>, number, string | null]> = [
    [{}, 4, null],
    [{}, 0, "INVALID_QTY"],
    [{}, 2.5, "INVALID_QTY"],
    [{ active: false }, 4, "INACTIVE"],
    [{ outOfStock: true }, 4, "OUT_OF_STOCK"],
    [{}, 1, "BELOW_MOQ"],
    [{}, 3, "NOT_MULTIPLE_OF_STEP"],
    [{}, 102, "ABOVE_MAX"],
  ];
  for (const [over, qty, expected] of cases) {
    it(`${JSON.stringify(over)} qty ${qty} → ${expected}`, () => {
      const item = { ...kulfi, ...over };
      const problem = checkQty(item, qty);
      assert.equal(problem, expected);
      if (problem) assert.ok(qtyProblemMessage(problem, item).length > 5);
    });
  }
  it("snapQty honours MOQ, step and max", () => {
    assert.equal(snapQty(kulfi, 1), 2);
    assert.equal(snapQty(kulfi, 3), 4);
    assert.equal(snapQty(kulfi, 101), 100);
    assert.equal(snapQty({ moq: 3, step: 2 }, 1), 4);
    assert.equal(snapQty({ moq: 1, step: 1 }, 7), 7);
  });
});

describe("buildQuote", () => {
  it("prices a cart on the server and ignores any client price", () => {
    const q = buildQuote(
      [
        { itemId: "kulfi", qty: 10, discountBp: 9000 },
        { itemId: "fries", qty: 5 },
      ],
      ctx(),
    );
    assert.equal(q.ok, true);
    assert.equal(q.interstate, false);
    assert.equal(q.lines[0]?.unitPricePaise, 28629);
    assert.equal(q.lines[0]?.discountBp, 0, "discount ignored without permission");
    assert.equal(q.lines[0]?.cgstPaise, 7157);
    assert.equal(q.totals.grandTotalPaise % 100, 0);
  });
  it("applies staff discounts when allowed (clamped to 100%)", () => {
    const q = buildQuote(
      [{ itemId: "kulfi", qty: 10, discountBp: 20_000 }],
      ctx({ allowDiscount: true }),
    );
    assert.equal(q.lines[0]?.discountBp, 10_000);
    assert.equal(q.lines[0]?.taxablePaise, 0);
  });
  it("uses IGST for an out-of-state customer", () => {
    const q = buildQuote(
      [{ itemId: "kulfi", qty: 10 }],
      ctx({ customer: { id: "c", stateCode: "29" } }),
    );
    assert.equal(q.interstate, true);
    assert.equal(q.lines[0]?.igstPaise, 14315);
  });
  it("reports unknown items, qty problems, empty carts and minimum order value", () => {
    const q = buildQuote(
      [
        { itemId: "ghost", qty: 1 },
        { itemId: "kulfi", qty: 3 },
        { itemId: "fries", qty: 0 },
      ],
      ctx({
        settings: {
          basis: "exclusive",
          roundOff: false,
          companyStateCode: "27",
          minOrderValuePaise: 10_00_000,
        },
      }),
    );
    assert.equal(q.ok, false);
    assert.deepEqual(
      q.issues.map((i) => i.code),
      ["UNKNOWN_ITEM", "NOT_MULTIPLE_OF_STEP", "INVALID_QTY", "MIN_ORDER_VALUE"],
    );
    assert.equal(q.lines.length, 1, "lines with fixable problems are still priced");
    const empty = buildQuote([], ctx());
    assert.equal(empty.issues[0]?.code, "EMPTY_CART");
    assert.equal(empty.ok, false);
  });
  it("merges duplicate lines", () => {
    assert.deepEqual(
      mergeCart([
        { itemId: "a", qty: 1 },
        { itemId: "b", qty: 2 },
        { itemId: "a", qty: 3 },
      ]),
      [
        { itemId: "a", qty: 4 },
        { itemId: "b", qty: 2 },
      ],
    );
  });
  it("fingerprint changes when a price changes; diffQuotes explains it", () => {
    const before = buildQuote(
      [
        { itemId: "kulfi", qty: 10 },
        { itemId: "fries", qty: 2 },
      ],
      ctx(),
    );
    const same = buildQuote(
      [
        { itemId: "kulfi", qty: 10 },
        { itemId: "fries", qty: 2 },
      ],
      ctx(),
    );
    assert.equal(before.fingerprint, same.fingerprint);
    const cheaper = new Map([
      [kulfi.id, { ...kulfi, basePricePaise: 27000 }],
      [fries.id, { ...fries, gstRateBp: 500 }],
    ]);
    const after = buildQuote(
      [
        { itemId: "kulfi", qty: 10 },
        { itemId: "fries", qty: 2 },
      ],
      ctx({ items: cheaper }),
    );
    assert.notEqual(before.fingerprint, after.fingerprint);
    const changes = diffQuotes(before, after);
    assert.deepEqual(
      changes.map((c) => [c.itemId, c.kind]),
      [
        ["kulfi", "price"],
        ["fries", "tax"],
      ],
    );
    const removed = diffQuotes(before, { lines: [] });
    assert.equal(
      removed.every((c) => c.kind === "removed"),
      true,
    );
    const added = diffQuotes({ lines: [] }, before);
    assert.equal(
      added.every((c) => c.kind === "added"),
      true,
    );
  });
  it("inclusive display price", () => {
    assert.deepEqual(unitPriceInclusive(28629, 500, "exclusive"), {
      inclusivePaise: 30060,
      exclusivePaise: 28629,
    });
    assert.deepEqual(unitPriceInclusive(30060, 500, "inclusive"), {
      inclusivePaise: 30060,
      exclusivePaise: 28629,
    });
  });
});
