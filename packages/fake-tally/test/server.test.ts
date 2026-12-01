import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  buildReceiptVoucherXml,
  buildSalesVoucherXml,
  mastersQuery,
  outstandingQuery,
  parseImportResponse,
  parseMastersResponse,
  parseVoucherExistsResponse,
  voucherExistsQuery,
  type SalesVoucherInput,
} from "@tally/tally";
import { startFakeTally, type FakeTally } from "../src/index.ts";

const sale = (over: Partial<SalesVoucherInput> = {}): string =>
  buildSalesVoucherXml({
    company: "Demo Frozen Foods",
    voucherType: "Sales",
    voucherNumber: "DF/25-26/0001",
    date: "2026-03-31",
    partyLedger: "Sunrise Bakery",
    narration: "Order #1001 via WhatsApp",
    lines: [
      {
        stockItem: "Kulfi_Punjabi_60ml",
        unit: "pcs",
        qty: 10,
        ratePaise: 2500,
        discountBp: 0,
        amountPaise: 25000,
        gstRateBp: 500,
      },
    ],
    cgstPaise: 625,
    sgstPaise: 625,
    igstPaise: 0,
    roundOffPaise: -50,
    totalPaise: 26200,
    ledgers: { sales: "Sales", cgst: "CGST", sgst: "SGST", igst: "IGST", roundOff: "Round Off" },
    billWise: true,
    signConvention: "legacy",
    ...over,
  });

const post = async (t: FakeTally, body: string) =>
  (await fetch(t.url, { method: "POST", body })).text();

describe("fake Tally", () => {
  let t: FakeTally;
  before(async () => {
    t = await startFakeTally({
      masters: {
        ledgers: ["Sales", "CGST", "SGST", "IGST", "Round Off", "Cash", "Sunrise Bakery"],
        stockItems: [{ name: "Kulfi_Punjabi_60ml", baseUnits: "pcs" }],
      },
    });
  });
  after(() => t.close());

  it("answers GET like Tally's HTTP server", async () => {
    assert.match(await (await fetch(t.url)).text(), /Server is Running/);
  });

  it("imports a valid sales voucher (and accepts a duplicate number, like Tally's default)", async () => {
    const r = parseImportResponse(await post(t, sale()));
    assert.equal(r.status, "created");
    assert.equal(r.lastVchId, "1");
    assert.equal(t.vouchers.length, 1);
    assert.equal(parseImportResponse(await post(t, sale())).status, "created");
    assert.equal(t.vouchers.length, 2);
  });

  it("rejects unknown names with Tally-style line errors", async () => {
    const r = parseImportResponse(
      await post(
        t,
        sale({
          partyLedger: "RS Bakers",
          lines: [
            {
              stockItem: "Nope",
              unit: "box",
              qty: 10,
              ratePaise: 2500,
              discountBp: 0,
              amountPaise: 25000,
              gstRateBp: 500,
            },
          ],
        }),
      ),
    );
    assert.equal(r.status, "rejected");
    assert.ok(r.lineErrors.includes("Ledger 'RS Bakers' does not exist!"));
    assert.ok(r.lineErrors.includes("Stock Item 'Nope' does not exist!"));
    assert.ok(r.lineErrors.includes("Unit 'box' does not exist!"));
    assert.match(r.hint ?? "", /RS Bakers/);
    const wrongUnit = parseImportResponse(
      await post(
        t,
        sale({
          lines: [
            {
              stockItem: "Kulfi_Punjabi_60ml",
              unit: "bx",
              qty: 10,
              ratePaise: 2500,
              discountBp: 0,
              amountPaise: 25000,
              gstRateBp: 500,
            },
          ],
        }),
      ),
    );
    assert.ok(wrongUnit.lineErrors.some((e) => e.startsWith("Invalid Unit 'bx'")));
    const company = parseImportResponse(await post(t, sale({ company: "Other Co" })));
    assert.match(company.lineErrors[0] ?? "", /Could not find Company 'Other Co'/);
    const type = parseImportResponse(await post(t, sale({ voucherType: "Sales GST" })));
    assert.ok(type.lineErrors.includes("Voucher Type 'Sales GST' does not exist!"));
  });

  it("rejects unbalanced and malformed XML", async () => {
    const unbalanced = sale().replace("<AMOUNT>262.00</AMOUNT>", "<AMOUNT>263.00</AMOUNT>");
    const r = parseImportResponse(await post(t, unbalanced));
    assert.equal(r.status, "rejected");
    assert.match(r.lineErrors[0] ?? "", /mismatch in total amount/);
    const bad = parseImportResponse(await post(t, "<ENVELOPE><BODY>"));
    assert.equal(bad.status, "rejected");
    assert.match(bad.lineErrors[0] ?? "", /Could not read the XML/);
    assert.equal(
      parseImportResponse(
        await post(t, "<ENVELOPE><HEADER><TALLYREQUEST>Odd</TALLYREQUEST></HEADER></ENVELOPE>"),
      ).status,
      "rejected",
    );
    const nan = sale().replace("<AMOUNT>262.00</AMOUNT>", "<AMOUNT>abc</AMOUNT>");
    assert.ok(parseImportResponse(await post(t, nan)).lineErrors.includes("Invalid amount"));
  });

  it("imports receipt vouchers", async () => {
    const xml = buildReceiptVoucherXml({
      company: "Demo Frozen Foods",
      voucherType: "Receipt",
      voucherNumber: "RC/25-26/0001",
      date: "2026-03-31",
      partyLedger: "Sunrise Bakery",
      cashBankLedger: "Cash",
      amountPaise: 26200,
      billWise: true,
      allocations: [{ invoiceNumber: "DF/25-26/0001", amountPaise: 26200 }],
      signConvention: "legacy",
    });
    assert.equal(parseImportResponse(await post(t, xml)).status, "created");
  });

  it("answers the export queries", async () => {
    const exists = await post(
      t,
      voucherExistsQuery({
        company: "Demo Frozen Foods",
        voucherType: "Sales",
        voucherNumber: "DF/25-26/0001",
        date: "2026-03-31",
      }),
    );
    assert.equal(parseVoucherExistsResponse(exists, "DF/25-26/0001"), "exists");
    const absent = await post(
      t,
      voucherExistsQuery({
        company: "Demo Frozen Foods",
        voucherType: "Sales",
        voucherNumber: "DF/25-26/0999",
        date: "2026-03-31",
      }),
    );
    assert.equal(parseVoucherExistsResponse(absent, "DF/25-26/0999"), "absent");
    assert.deepEqual(
      parseMastersResponse(
        await post(t, mastersQuery("Demo Frozen Foods", "Ledger")),
        "LEDGER",
      )?.names.slice(0, 2),
      ["Sales", "CGST"],
    );
    assert.deepEqual(
      parseMastersResponse(
        await post(t, mastersQuery("Demo Frozen Foods", "StockItem")),
        "STOCKITEM",
      )?.stockUnits,
      { Kulfi_Punjabi_60ml: "pcs" },
    );
    assert.ok(
      parseMastersResponse(
        await post(t, mastersQuery("Demo Frozen Foods", "Unit")),
        "UNIT",
      )?.names.includes("pcs"),
    );
    assert.match(await post(t, outstandingQuery("Demo Frozen Foods")), /Sunrise Bakery/);
    assert.match(
      await post(
        t,
        "<ENVELOPE><HEADER><TALLYREQUEST>Export</TALLYREQUEST><ID>X</ID></HEADER></ENVELOPE>",
      ),
      /Unknown collection/,
    );
  });

  it("offline, slow and crash-after-accept modes", async () => {
    t.setMode("offline");
    await assert.rejects(() => fetch(t.url, { method: "POST", body: sale() }));
    t.setMode("slow", 300);
    await assert.rejects(() =>
      fetch(t.url, { method: "POST", body: sale(), signal: AbortSignal.timeout(100) }),
    );
    const before = t.vouchers.length;
    t.setMode("crash-after-accept");
    await assert.rejects(() =>
      fetch(t.url, { method: "POST", body: sale({ voucherNumber: "DF/25-26/0002" }) }),
    );
    assert.equal(
      t.vouchers.length,
      before + 1,
      "the voucher was stored although the caller never got an answer",
    );
    t.setMode("normal");
  });

  it("can reject duplicate numbers when configured", async () => {
    const strict = await startFakeTally({
      rejectDuplicates: true,
      masters: {
        ledgers: ["Sales", "CGST", "SGST", "Round Off", "Sunrise Bakery"],
        stockItems: [{ name: "Kulfi_Punjabi_60ml", baseUnits: "pcs" }],
      },
    });
    try {
      assert.equal(parseImportResponse(await post(strict, sale())).status, "created");
      const dup = parseImportResponse(await post(strict, sale()));
      assert.equal(dup.status, "rejected");
      assert.match(dup.hint ?? "", /already exists/);
    } finally {
      await strict.close();
    }
  });
});
