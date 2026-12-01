import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeReceivables,
  dueDateFor,
  suggestAllocation,
  suggestCreditHold,
  type ReceivablesInput,
} from "../src/receivables.ts";

const base: ReceivablesInput = {
  openingBalancePaise: 0,
  openingDate: "2026-01-01",
  invoices: [],
  receipts: [],
  adjustments: [],
  asOf: "2026-03-31",
};

const inv = (id: string, date: string, due: string, amount: number) => ({
  id,
  number: `TA/25-26/${id}`,
  date,
  dueDate: due,
  amountPaise: amount,
});

describe("computeReceivables", () => {
  it("balance = opening + invoices − receipts ± adjustments", () => {
    const r = computeReceivables({
      ...base,
      openingBalancePaise: 10_000,
      invoices: [inv("1", "2026-03-01", "2026-03-16", 50_000)],
      receipts: [{ id: "r1", date: "2026-03-20", amountPaise: 20_000, allocations: [] }],
      adjustments: [
        { id: "a1", date: "2026-03-21", amountPaise: 1_000 },
        { id: "a2", date: "2026-03-22", amountPaise: -500 },
      ],
    });
    assert.equal(r.balancePaise, 10_000 + 50_000 - 20_000 + 1_000 - 500);
  });

  it("settles the oldest items first (FIFO) and ages the rest", () => {
    const r = computeReceivables({
      ...base,
      invoices: [
        inv("3", "2026-03-25", "2026-04-09", 30_000), // not due
        inv("1", "2026-01-10", "2026-01-25", 10_000), // 65 days late
        inv("2", "2026-02-20", "2026-03-07", 20_000), // 24 days late
      ],
      receipts: [{ id: "r1", date: "2026-03-30", amountPaise: 15_000, allocations: [] }],
    });
    assert.deepEqual(
      r.openItems.map((o) => [o.id, o.openPaise, o.daysPastDue]),
      [
        ["2", 15_000, 24],
        ["3", 30_000, -9],
      ],
    );
    assert.deepEqual(r.ageing, {
      notDuePaise: 30_000,
      d1to30Paise: 15_000,
      d31to60Paise: 0,
      d60plusPaise: 0,
    });
    assert.equal(r.overduePaise, 15_000);
    assert.equal(r.oldestOverdueDays, 24);
  });

  it("explicit allocations win over FIFO; excess falls back to FIFO", () => {
    const r = computeReceivables({
      ...base,
      invoices: [
        inv("1", "2026-01-10", "2026-01-25", 10_000),
        inv("2", "2026-02-20", "2026-03-07", 20_000),
      ],
      receipts: [
        {
          id: "r1",
          date: "2026-03-30",
          amountPaise: 25_000,
          allocations: [
            { invoiceId: "2", amountPaise: 22_000 }, // capped at 20,000
            { invoiceId: "missing", amountPaise: 1 },
            { invoiceId: "1", amountPaise: 0 },
          ],
        },
      ],
    });
    assert.deepEqual(
      r.openItems.map((o) => [o.id, o.openPaise]),
      [["1", 5_000]],
    );
    assert.equal(r.ageing.d60plusPaise, 5_000);
  });

  it("buckets 31–60 and handles advances and negative opening balances", () => {
    const r = computeReceivables({
      ...base,
      openingBalancePaise: -3_000,
      invoices: [inv("1", "2026-02-01", "2026-02-15", 10_000)], // 44 days late
    });
    assert.equal(r.ageing.d31to60Paise, 7_000);
    const advance = computeReceivables({
      ...base,
      invoices: [inv("1", "2026-03-01", "2026-03-31", 10_000)],
      receipts: [{ id: "r", date: "2026-03-01", amountPaise: 15_000, allocations: [] }],
    });
    assert.equal(advance.balancePaise, -5_000);
    assert.equal(advance.unallocatedCreditPaise, 5_000);
    assert.equal(advance.openItems.length, 0);
  });

  it("ties on due date order by date then number", () => {
    const r = computeReceivables({
      ...base,
      invoices: [
        inv("10", "2026-03-02", "2026-03-10", 1_000),
        inv("9", "2026-03-02", "2026-03-10", 1_000),
        inv("8", "2026-03-01", "2026-03-10", 1_000),
      ],
      asOf: "2026-03-05",
    });
    assert.deepEqual(
      r.openItems.map((o) => o.id),
      ["8", "9", "10"],
    );
    assert.equal(r.ageing.notDuePaise, 3_000);
  });

  it("opening balance and positive adjustments are due immediately", () => {
    const r = computeReceivables({
      ...base,
      openingBalancePaise: 5_000,
      adjustments: [{ id: "a", date: "2026-03-30", amountPaise: 700 }],
    });
    assert.deepEqual(
      r.openItems.map((o) => [o.kind, o.daysPastDue]),
      [
        ["opening", 89],
        ["adjustment", 1],
      ],
    );
  });
});

describe("collections helpers", () => {
  it("suggestAllocation fills oldest invoices first and skips non-invoices", () => {
    const r = computeReceivables({
      ...base,
      openingBalancePaise: 1_000,
      invoices: [
        inv("1", "2026-01-10", "2026-01-25", 10_000),
        inv("2", "2026-02-20", "2026-03-07", 20_000),
      ],
    });
    assert.deepEqual(suggestAllocation(r.openItems, 15_000), [
      { invoiceId: "1", number: "TA/25-26/1", amountPaise: 10_000 },
      { invoiceId: "2", number: "TA/25-26/2", amountPaise: 5_000 },
    ]);
    assert.deepEqual(suggestAllocation(r.openItems, 0), []);
  });
  it("due dates and credit-hold suggestions", () => {
    assert.equal(dueDateFor("2026-03-31", 15), "2026-04-15");
    assert.equal(dueDateFor("2026-03-31", -5), "2026-03-31");
    assert.deepEqual(
      suggestCreditHold({ oldestOverdueDays: 10, balancePaise: 100 }, { overdueDaysThreshold: 30 }),
      {
        suggest: false,
        reasons: [],
      },
    );
    const s = suggestCreditHold(
      { oldestOverdueDays: 45, balancePaise: 2_00_000 },
      { overdueDaysThreshold: 30, creditLimitPaise: 1_00_000 },
    );
    assert.equal(s.suggest, true);
    assert.equal(s.reasons.length, 2);
  });
});
