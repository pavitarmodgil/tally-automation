import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildInvoiceDocument, type InvoiceInput } from "../src/invoice.ts";
import {
  formatOrderNumber,
  formatProblemMessage,
  renderDocNumber,
  seriesKey,
  validateDocNumberFormat,
  type FormatProblem,
} from "../src/numbering.ts";
import { buildQuote, type PricedItem } from "../src/pricing.ts";
import { createPrng } from "../src/prng.ts";
import { buildUpiLink, isValidVpa } from "../src/upi.ts";
import { amountInWords, numberToIndianWords } from "../src/words.ts";

describe("document numbering", () => {
  it("renders {prefix}/{fy}/{seq:0000}", () => {
    const f = { format: "{prefix}/{fy}/{seq:0000}", prefix: "TA" };
    assert.equal(renderDocNumber(f, "2026-03-31", 7), "TA/25-26/0007");
    assert.equal(renderDocNumber(f, "2026-04-01", 7), "TA/26-27/0007");
    assert.equal(renderDocNumber(f, "2026-04-01", 12345), "TA/26-27/12345");
    assert.equal(
      renderDocNumber({ format: "INV-{fyfull}-{seq}", prefix: "" }, "2025-06-01", 42),
      "INV-2025-26-42",
    );
    assert.throws(() => renderDocNumber(f, "2026-04-01", 0), RangeError);
  });
  const cases: Array<[string, string, FormatProblem | null]> = [
    ["{prefix}/{fy}/{seq:0000}", "TA", null],
    ["{prefix}{fy}{seq}", "ABCD", null],
    ["{prefix}/{fy}", "TA", "MISSING_SEQ"],
    ["{prefix}/{seq:0000}", "TA", "MISSING_FY"],
    ["{prefix}/{fy}/{seq:0000}/{month}", "TA", "UNKNOWN_TOKEN"],
    ["{prefix} {fy} {seq}", "TA", "INVALID_CHARACTERS"],
    ["{prefix}/{fy}/{seq:0000}", "T&A", "INVALID_CHARACTERS"],
    ["{prefix}/{fyfull}/{seq:00000}", "TALLY", "TOO_LONG"],
  ];
  for (const [format, prefix, expected] of cases) {
    it(`${format} (prefix ${prefix}) → ${expected}`, () => {
      const p = validateDocNumberFormat({ format, prefix });
      assert.equal(p, expected);
      if (p) assert.ok(formatProblemMessage(p).length > 10);
    });
  }
  it("order numbers and series keys", () => {
    assert.equal(formatOrderNumber(1042), "#1042");
    assert.equal(seriesKey("invoice", "2026-03-31"), "invoice:2025-26");
    assert.equal(seriesKey("receipt", "2026-04-01"), "receipt:2026-27");
  });
});

describe("amount in words (Indian numbering)", () => {
  const cases: Array<[number, string]> = [
    [0, "Rupees Zero Only"],
    [100, "Rupees One Only"],
    [1005, "Rupees Ten and Five Paise Only"],
    [1234560, "Rupees Twelve Thousand Three Hundred Forty-Five and Sixty Paise Only"],
    [30060000, "Rupees Three Lakh Six Hundred Only"],
    [10000000000, "Rupees Ten Crore Only"],
    [
      12345678999,
      "Rupees Twelve Crore Thirty-Four Lakh Fifty-Six Thousand Seven Hundred Eighty-Nine and Ninety-Nine Paise Only",
    ],
    [-150, "Minus Rupees One and Fifty Paise Only"],
  ];
  for (const [paise, words] of cases) {
    it(`${paise} → ${words}`, () => {
      assert.equal(amountInWords(paise), words);
    });
  }
  it("handles very large numbers recursively (crore of crores)", () => {
    assert.equal(numberToIndianWords(1_00_00_00_00_000), "Ten Thousand Crore");
    assert.equal(numberToIndianWords(19), "Nineteen");
    assert.equal(numberToIndianWords(90), "Ninety");
    assert.throws(() => numberToIndianWords(-1), RangeError);
  });
});

describe("UPI links", () => {
  it("builds an encoded link", () => {
    assert.equal(
      buildUpiLink({
        vpa: "demofrozen@okbank",
        payeeName: "Demo Frozen Foods",
        amountPaise: 1234550,
        note: "TA/25-26/0007",
      }),
      "upi://pay?pa=demofrozen%40okbank&pn=Demo%20Frozen%20Foods&am=12345.50&cu=INR&tn=TA%2F25-26%2F0007",
    );
  });
  it("encodes & and = in names and notes; omits amount when not given", () => {
    const link = buildUpiLink({
      vpa: "r.s-bakers_1@ybl",
      payeeName: "R&S = Bakers",
      note: "Balance",
      reference: "TR123",
    });
    assert.equal(
      link,
      "upi://pay?pa=r.s-bakers_1%40ybl&pn=R%26S%20%3D%20Bakers&cu=INR&tn=Balance&tr=TR123",
    );
  });
  it("validates", () => {
    assert.equal(isValidVpa("a@b"), false);
    assert.equal(isValidVpa("shop@okaxis"), true);
    assert.throws(() => buildUpiLink({ vpa: "bad", payeeName: "x", note: "x" }), RangeError);
    assert.throws(
      () => buildUpiLink({ vpa: "shop@okaxis", payeeName: "x", note: "x", amountPaise: 0 }),
      RangeError,
    );
  });
});

describe("invoice document", () => {
  const item: PricedItem = {
    id: "kulfi",
    tallyName: "Kulfi_Punjabi_60ml",
    displayName: "Punjabi Kulfi 60 ml",
    hsn: "2105",
    gstRateBp: 500,
    unit: "bx",
    moq: 1,
    step: 1,
    basePricePaise: 28629,
    active: true,
    outOfStock: false,
  };
  const quote = buildQuote([{ itemId: "kulfi", qty: 10 }], {
    items: new Map([["kulfi", item]]),
    customer: { id: "c", stateCode: "29" },
    settings: { basis: "exclusive", roundOff: true, companyStateCode: "27", minOrderValuePaise: 0 },
    allowDiscount: false,
  });
  const input: InvoiceInput = {
    supplier: {
      name: "Demo Frozen Foods",
      address: "Pune",
      gstin: "27AAPFU0939F1ZV",
      stateCode: "27",
    },
    recipient: { name: "Sunrise Bakery", stateCode: "29", registrationType: "regular" },
    orderNumber: 1042,
    invoiceNumber: "TA/25-26/0007",
    invoiceDate: "2026-03-31",
    dueDate: "2026-04-15",
    pricing: quote,
    mode: "tally",
    eInvoiceApplies: false,
    status: "approved",
    signatoryName: "A. Owner",
  };
  it("tally mode: tax invoice marked as a copy of the voucher", () => {
    const doc = buildInvoiceDocument(input);
    assert.equal(doc.title, "Tax Invoice");
    assert.match(doc.copyNote ?? "", /Copy of the sales voucher/);
    assert.equal(doc.placeOfSupply.name, "Karnataka");
    assert.equal(doc.supplier.stateName, "Maharashtra");
    assert.equal(doc.interstate, true);
    assert.equal(doc.reverseCharge, "No");
    assert.equal(doc.lines[0]?.igstPaise, 14315);
    assert.equal(doc.signatoryLine, "For Demo Frozen Foods");
    assert.match(doc.amountInWords, /^Rupees Three Thousand Six Only$/);
  });
  it("none mode is the final tax invoice unless e-invoicing applies", () => {
    assert.equal(buildInvoiceDocument({ ...input, mode: "none" }).title, "Tax Invoice");
    const e = buildInvoiceDocument({ ...input, mode: "none", eInvoiceApplies: true });
    assert.equal(e.title, "Order confirmation");
    assert.match(e.banner ?? "", /Not a tax invoice/);
  });
  it("before approval it is only an order summary; cancelled is flagged", () => {
    const placed = buildInvoiceDocument({ ...input, invoiceNumber: undefined, status: "placed" });
    assert.equal(placed.title, "Order summary");
    assert.equal(buildInvoiceDocument({ ...input, status: "cancelled" }).cancelled, true);
    assert.equal(
      buildInvoiceDocument({ ...input, recipient: { ...input.recipient, stateCode: "98" } })
        .placeOfSupply.name,
      "",
    );
  });
});

describe("prng", () => {
  it("is deterministic per seed", () => {
    const a = createPrng(42);
    const b = createPrng(42);
    const seqA = Array.from({ length: 5 }, () => a.int(1, 100));
    const seqB = Array.from({ length: 5 }, () => b.int(1, 100));
    assert.deepEqual(seqA, seqB);
    assert.ok(seqA.every((v) => v >= 1 && v <= 100));
    assert.equal(typeof a.bool(), "boolean");
    assert.throws(() => a.pick([]), RangeError);
    assert.equal(a.pick(["x"]), "x");
  });
});
