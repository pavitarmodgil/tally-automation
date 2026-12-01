import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildQuote, createPrng, type PricedItem, type QuoteContext } from "@tally/core";
import {
  UnbalancedVoucherError,
  buildReceiptVoucherXml,
  buildSalesVoucherXml,
  findAll,
  mastersQuery,
  outstandingQuery,
  parseXml,
  salesVoucherFromSnapshot,
  signed,
  voucherExistsQuery,
  type SnapshotVoucherOptions,
} from "../src/index.ts";
import { matchFixture } from "./fixture.ts";

const item = (over: Partial<PricedItem> & Pick<PricedItem, "id" | "tallyName">): PricedItem => ({
  displayName: over.tallyName,
  hsn: "2105",
  gstRateBp: 500,
  unit: "pcs",
  moq: 1,
  step: 1,
  basePricePaise: 10000,
  active: true,
  outOfStock: false,
  ...over,
});

const catalog = new Map(
  [
    item({ id: "kulfi", tallyName: "Kulfi_Punjabi_60ml", unit: "bx", basePricePaise: 28629 }),
    item({ id: "vanilla", tallyName: "Vanilla_750ml_Combo", basePricePaise: 7515 }),
    item({
      id: "fries",
      tallyName: "FrenchFries_2.5Kg",
      unit: "PKT",
      basePricePaise: 11429,
      gstRateBp: 1200,
      hsn: "2004",
    }),
    item({ id: "rs", tallyName: "R&S <Special> \"Kulfi\" 'Box'", basePricePaise: 5000 }),
  ].map((i) => [i.id, i]),
);

function quote(
  lines: Array<[string, number, number?]>,
  over: Partial<QuoteContext["settings"]> = {},
  stateCode = "27",
) {
  return buildQuote(
    lines.map(([itemId, qty, discountBp]) => ({ itemId, qty, discountBp })),
    {
      items: catalog,
      customer: { id: "c", stateCode },
      settings: {
        basis: "exclusive",
        roundOff: false,
        companyStateCode: "27",
        minOrderValuePaise: 0,
        ...over,
      },
      allowDiscount: true,
    },
  );
}

const opts: SnapshotVoucherOptions = {
  company: "Demo Frozen Foods",
  voucherType: "Sales",
  voucherNumber: "TA/25-26/0007",
  date: "2026-03-31",
  partyLedger: "Sunrise Bakery",
  narration: "Order #1042 via WhatsApp",
  ledgers: { sales: "Sales", cgst: "CGST", sgst: "SGST", igst: "IGST", roundOff: "Round Off" },
  billWise: false,
  signConvention: "legacy",
};

function sumAmounts(xml: string): number {
  const root = parseXml(xml);
  const voucher = findAll(root, "VOUCHER")[0]!;
  // Top-level entries only: inventory AMOUNT already includes its accounting allocation.
  let total = 0;
  for (const c of voucher.children) {
    if (c.name === "ALLINVENTORYENTRIES.LIST" || c.name === "LEDGERENTRIES.LIST") {
      const amount = c.children.find((x) => x.name === "AMOUNT")!.text;
      total += Math.round(Number(amount) * 100);
    }
  }
  return total;
}

describe("sales voucher XML (snapshots)", () => {
  const cases: Array<[string, () => string]> = [
    [
      "sales-single-line.xml",
      () => buildSalesVoucherXml(salesVoucherFromSnapshot(quote([["kulfi", 10]]), opts)),
    ],
    [
      "sales-multi-line.xml",
      () =>
        buildSalesVoucherXml(
          salesVoucherFromSnapshot(
            quote([
              ["kulfi", 10],
              ["vanilla", 6],
            ]),
            opts,
          ),
        ),
    ],
    [
      "sales-multi-rate.xml",
      () =>
        buildSalesVoucherXml(
          salesVoucherFromSnapshot(
            quote([
              ["kulfi", 10],
              ["fries", 5],
            ]),
            opts,
          ),
        ),
    ],
    [
      "sales-igst.xml",
      () =>
        buildSalesVoucherXml(
          salesVoucherFromSnapshot(
            quote(
              [
                ["kulfi", 10],
                ["fries", 5],
              ],
              {},
              "29",
            ),
            opts,
          ),
        ),
    ],
    [
      "sales-round-off-down.xml",
      () =>
        buildSalesVoucherXml(
          salesVoucherFromSnapshot(quote([["kulfi", 10]], { roundOff: true }), opts),
        ),
    ],
    [
      "sales-round-off-up.xml",
      () =>
        buildSalesVoucherXml(
          salesVoucherFromSnapshot(
            quote(
              [
                ["kulfi", 10],
                ["vanilla", 1],
              ],
              { roundOff: true },
            ),
            opts,
          ),
        ),
    ],
    [
      "sales-discount.xml",
      () =>
        buildSalesVoucherXml(
          salesVoucherFromSnapshot(
            quote([
              ["kulfi", 10, 250],
              ["fries", 5],
            ]),
            opts,
          ),
        ),
    ],
    [
      "sales-special-characters.xml",
      () =>
        buildSalesVoucherXml(
          salesVoucherFromSnapshot(quote([["rs", 3]]), {
            ...opts,
            company: "Demo & Sons <Pvt> Ltd",
            partyLedger: "R&S Bakers 'Main' \"Shop\"",
            narration: "Order #1043 <urgent> & fragile",
          }),
        ),
    ],
    [
      "sales-bill-wise.xml",
      () =>
        buildSalesVoucherXml(
          salesVoucherFromSnapshot(quote([["kulfi", 10]]), { ...opts, billWise: true }),
        ),
    ],
    [
      "sales-inclusive.xml",
      () =>
        buildSalesVoucherXml(
          salesVoucherFromSnapshot(
            quote([["kulfi", 10]], { basis: "inclusive", roundOff: true }),
            opts,
          ),
        ),
    ],
    [
      "sales-tally-export-signs.xml",
      () =>
        buildSalesVoucherXml(
          salesVoucherFromSnapshot(
            quote(
              [
                ["kulfi", 10],
                ["vanilla", 1],
              ],
              { roundOff: true },
            ),
            {
              ...opts,
              signConvention: "tally-export",
              ledgers: { ...opts.ledgers, salesByRate: { "500": "Sales @5%" } },
            },
          ),
        ),
    ],
  ];
  for (const [name, build] of cases) {
    it(name, () => {
      const xml = build();
      matchFixture(name, xml);
      assert.equal(sumAmounts(xml), 0, "every voucher balances (amounts sum to zero)");
    });
  }

  it("escapes every special character (legacy C5)", () => {
    const xml = cases.find(([n]) => n === "sales-special-characters.xml")![1]();
    assert.match(xml, /R&amp;S Bakers &apos;Main&apos; &quot;Shop&quot;/);
    assert.match(xml, /Demo &amp; Sons &lt;Pvt&gt; Ltd/);
    assert.doesNotMatch(xml, /R&S/);
    const root = parseXml(xml);
    assert.equal(findAll(root, "PARTYLEDGERNAME")[0]?.text, "R&S Bakers 'Main' \"Shop\"");
  });

  it("live names replace snapshot names (ADR 0014)", () => {
    const input = salesVoucherFromSnapshot(quote([["kulfi", 10]]), {
      ...opts,
      stockName: () => "Kulfi Punjabi 60ml (renamed)",
      unitName: () => "Box",
    });
    assert.equal(input.lines[0]?.stockItem, "Kulfi Punjabi 60ml (renamed)");
    assert.equal(input.lines[0]?.unit, "Box");
  });

  it("refuses unbalanced or empty vouchers", () => {
    const input = salesVoucherFromSnapshot(quote([["kulfi", 10]]), opts);
    assert.throws(
      () => buildSalesVoucherXml({ ...input, totalPaise: input.totalPaise + 1 }),
      UnbalancedVoucherError,
    );
    assert.throws(
      () =>
        buildSalesVoucherXml({
          ...input,
          lines: [],
          totalPaise: input.cgstPaise + input.sgstPaise,
        }),
      UnbalancedVoucherError,
    );
  });

  it("random carts always produce balanced, parseable vouchers (2,000 cases, both conventions)", () => {
    const rng = createPrng(7);
    const ids = [...catalog.keys()];
    for (let i = 0; i < 2000; i++) {
      const lines = Array.from(
        { length: rng.int(1, 6) },
        () =>
          [rng.pick(ids), rng.int(1, 300), rng.bool(0.2) ? rng.int(0, 2000) : 0] as [
            string,
            number,
            number,
          ],
      );
      const q = quote(
        lines,
        { roundOff: rng.bool(), basis: rng.bool(0.7) ? "exclusive" : "inclusive" },
        rng.bool(0.3) ? "29" : "27",
      );
      const xml = buildSalesVoucherXml(
        salesVoucherFromSnapshot(q, {
          ...opts,
          signConvention: rng.bool() ? "legacy" : "tally-export",
          billWise: rng.bool(),
        }),
      );
      assert.equal(sumAmounts(xml), 0);
    }
  });
});

describe("receipt voucher XML (snapshots)", () => {
  const base = {
    company: "Demo Frozen Foods",
    voucherType: "Receipt",
    voucherNumber: "RC/25-26/0003",
    date: "2026-03-31",
    partyLedger: "Sunrise Bakery",
    amountPaise: 500000,
    billWise: false,
    allocations: [],
    signConvention: "legacy" as const,
  };
  const cases: Array<[string, Parameters<typeof buildReceiptVoucherXml>[0]]> = [
    [
      "receipt-cash.xml",
      { ...base, cashBankLedger: "Cash", narration: "Cash collected on delivery of order #1042" },
    ],
    [
      "receipt-upi-bill-wise.xml",
      {
        ...base,
        cashBankLedger: "HDFC Bank",
        narration: "UPI UTR 412345678901",
        billWise: true,
        allocations: [
          { invoiceNumber: "TA/25-26/0005", amountPaise: 300000 },
          { invoiceNumber: "TA/25-26/0007", amountPaise: 150000 },
        ],
      },
    ],
    [
      "receipt-cheque-bill-wise-exact.xml",
      {
        ...base,
        cashBankLedger: "HDFC Bank",
        narration: "Cheque 004512",
        billWise: true,
        allocations: [{ invoiceNumber: "TA/25-26/0007", amountPaise: 500000 }],
      },
    ],
    [
      "receipt-bank-transfer-tally-export.xml",
      {
        ...base,
        cashBankLedger: "HDFC Bank",
        narration: "NEFT ref N1234",
        signConvention: "tally-export",
      },
    ],
  ];
  for (const [name, input] of cases) {
    it(name, () => {
      const xml = buildReceiptVoucherXml(input);
      matchFixture(name, xml);
      assert.equal(sumAmounts(xml), 0);
    });
  }
  it("refuses bad receipts", () => {
    assert.throws(
      () => buildReceiptVoucherXml({ ...base, cashBankLedger: "Cash", amountPaise: 0 }),
      UnbalancedVoucherError,
    );
    assert.throws(
      () =>
        buildReceiptVoucherXml({
          ...base,
          cashBankLedger: "Cash",
          allocations: [{ invoiceNumber: "X", amountPaise: 500001 }],
        }),
      UnbalancedVoucherError,
    );
  });
});

describe("export queries (snapshots)", () => {
  it("voucher-exists query", () => {
    matchFixture(
      "query-voucher-exists.xml",
      voucherExistsQuery({
        company: "Demo Frozen Foods",
        voucherType: "Sales",
        voucherNumber: "TA/25-26/0007",
        date: "2026-03-31",
      }),
    );
    assert.throws(
      () =>
        voucherExistsQuery({
          company: "X",
          voucherType: 'Sa"les',
          voucherNumber: "1",
          date: "2026-03-31",
        }),
      RangeError,
    );
  });
  it("masters and outstanding queries", () => {
    matchFixture("query-ledgers.xml", mastersQuery("Demo Frozen Foods", "Ledger"));
    matchFixture("query-stock-items.xml", mastersQuery("Demo Frozen Foods", "StockItem"));
    matchFixture("query-units.xml", mastersQuery("Demo Frozen Foods", "Unit"));
    matchFixture("query-outstanding.xml", outstandingQuery("Demo Frozen Foods"));
  });
});

describe("sign conventions", () => {
  it("legacy: credits Yes/negative, debits No/positive; tally-export flips both", () => {
    assert.deepEqual(signed("credit", 100, "legacy"), { deemedPositive: "Yes", amount: "-1.00" });
    assert.deepEqual(signed("debit", 100, "legacy"), { deemedPositive: "No", amount: "1.00" });
    assert.deepEqual(signed("credit", 100, "tally-export"), {
      deemedPositive: "No",
      amount: "1.00",
    });
    assert.deepEqual(signed("debit", 100, "tally-export"), {
      deemedPositive: "Yes",
      amount: "-1.00",
    });
  });
});
