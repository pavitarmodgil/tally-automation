import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  XmlParseError,
  childText,
  escapeXml,
  findFirst,
  hintFor,
  parseImportResponse,
  parseMastersResponse,
  parseOutstandingResponse,
  parseVoucherExistsResponse,
  parseXml,
  unescapeXml,
} from "../src/index.ts";

const OK = `<RESPONSE>\r\n <CREATED>1</CREATED>\r\n <ALTERED>0</ALTERED>\r\n <DELETED>0</DELETED>\r\n <LASTVCHID>5521</LASTVCHID>\r\n <LASTMID>0</LASTMID>\r\n <COMBINED>0</COMBINED>\r\n <IGNORED>0</IGNORED>\r\n <ERRORS>0</ERRORS>\r\n <CANCELLED>0</CANCELLED>\r\n <EXCEPTIONS>0</EXCEPTIONS>\r\n</RESPONSE>`;

describe("parseImportResponse", () => {
  it("classic success (CRLF, whitespace)", () => {
    const r = parseImportResponse(OK);
    assert.equal(r.status, "created");
    assert.equal(r.created, 1);
    assert.equal(r.lastVchId, "5521");
  });
  it("newer ENVELOPE/IMPORTRESULT success", () => {
    const r = parseImportResponse(
      `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DATA><IMPORTRESULT><CREATED>0</CREATED><ALTERED>1</ALTERED><LASTVCHID>0</LASTVCHID><ERRORS>0</ERRORS><EXCEPTIONS>0</EXCEPTIONS></IMPORTRESULT></DATA></BODY></ENVELOPE>`,
    );
    assert.equal(r.status, "created");
    assert.equal(r.altered, 1);
    assert.equal(r.lastVchId, undefined);
  });
  it("LINEERROR → rejected with a plain-language hint", () => {
    const r = parseImportResponse(
      `<RESPONSE><LINEERROR>Ledger &apos;RS Bakers&apos; does not exist!</LINEERROR><CREATED>0</CREATED><ALTERED>0</ALTERED><ERRORS>1</ERRORS><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>`,
    );
    assert.equal(r.status, "rejected");
    assert.deepEqual(r.lineErrors, ["Ledger 'RS Bakers' does not exist!"]);
    assert.match(r.hint ?? "", /Ledger 'RS Bakers' doesn't exist in Tally/);
  });
  it("exceptions and STATUS 0 are rejections", () => {
    assert.equal(
      parseImportResponse("<RESPONSE><CREATED>0</CREATED><EXCEPTIONS>1</EXCEPTIONS></RESPONSE>")
        .status,
      "rejected",
    );
    assert.equal(
      parseImportResponse("<ENVELOPE><HEADER><STATUS>0</STATUS></HEADER></ENVELOPE>").status,
      "rejected",
    );
  });
  it("unknown shapes never throw", () => {
    for (const raw of [
      "",
      "garbage",
      "<html>502 Bad Gateway</html>",
      null,
      undefined,
      "<RESPONSE><CREATED>0</CREATED></RESPONSE>",
    ]) {
      assert.equal(parseImportResponse(raw).status, "unknown");
    }
  });
});

describe("hints", () => {
  const cases: Array<[string, RegExp]> = [
    ["Stock Item 'Kulfi_Punjabi_60ml' does not exist!", /Stock item 'Kulfi_Punjabi_60ml'/],
    ["Unit 'BX' does not exist", /unit doesn't match Tally \('BX'\)/],
    ["Invalid Unit in Qty", /unit doesn't match Tally/],
    ["Voucher Type 'Sales GST' does not exist", /Voucher type 'Sales GST'/],
    ["Voucher totals do not match! Dr: 1 Cr: 2 - mismatch in total amount", /Debit and credit/],
    ["Voucher date is out of range", /voucher date/],
    ["Date 1-Apr-26 is not within the period in Educational Mode", /EDU/],
    ["Could not find Company 'Demo'", /company isn't open/],
    ["Voucher Number 'X' already exists", /already exists/],
    ["Something odd", /Tally rejected the voucher: Something odd/],
  ];
  for (const [error, expected] of cases) {
    it(error, () => assert.match(hintFor(error), expected));
  }
});

describe("parseVoucherExistsResponse", () => {
  const found = `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DESC></DESC><DATA><COLLECTION><VOUCHER REMOTEID="x" VCHTYPE="Sales"><DATE TYPE="Date">20260331</DATE><VOUCHERNUMBER TYPE="String">TA/25-26/0007</VOUCHERNUMBER></VOUCHER></COLLECTION></DATA></BODY></ENVELOPE>`;
  it("exists / absent / unknown", () => {
    assert.equal(parseVoucherExistsResponse(found, "TA/25-26/0007"), "exists");
    assert.equal(parseVoucherExistsResponse(found, "TA/25-26/0008"), "absent");
    assert.equal(
      parseVoucherExistsResponse(
        "<ENVELOPE><BODY><DATA><COLLECTION/></DATA></BODY></ENVELOPE>",
        "X",
      ),
      "absent",
    );
    assert.equal(parseVoucherExistsResponse("<ENVELOPE><BODY/></ENVELOPE>", "X"), "unknown");
    assert.equal(
      parseVoucherExistsResponse("<ENVELOPE><LINEERROR>Bad TDL</LINEERROR></ENVELOPE>", "X"),
      "unknown",
    );
    assert.equal(parseVoucherExistsResponse("not xml <<", "X"), "unknown");
    assert.equal(parseVoucherExistsResponse("", "X"), "unknown");
    assert.equal(parseVoucherExistsResponse(null, "X"), "unknown");
  });
});

describe("masters and outstanding", () => {
  it("reads ledger, stock item and unit names", () => {
    const ledgers = parseMastersResponse(
      `<ENVELOPE><BODY><DATA><COLLECTION><LEDGER NAME="Sales"><PARENT>Sales Accounts</PARENT></LEDGER><LEDGER NAME="R&amp;S Bakers"/><LEDGER><NAME>CGST</NAME></LEDGER><LEDGER/></COLLECTION></DATA></BODY></ENVELOPE>`,
      "LEDGER",
    );
    assert.deepEqual(ledgers?.names, ["Sales", "R&S Bakers", "CGST"]);
    const stock = parseMastersResponse(
      `<ENVELOPE><BODY><DATA><COLLECTION><STOCKITEM NAME="Kulfi_Punjabi_60ml"><BASEUNITS>bx</BASEUNITS></STOCKITEM></COLLECTION></DATA></BODY></ENVELOPE>`,
      "STOCKITEM",
    );
    assert.deepEqual(stock?.stockUnits, { Kulfi_Punjabi_60ml: "bx" });
    assert.equal(parseMastersResponse("<x/>", "UNIT"), null);
    assert.equal(parseMastersResponse("<<", "UNIT"), null);
    assert.equal(parseMastersResponse(undefined, "UNIT"), null);
  });
  it("reads debtor balances (Tally shows debit balances negative)", () => {
    const r = parseOutstandingResponse(
      `<ENVELOPE><BODY><DATA><COLLECTION><LEDGER NAME="Sunrise Bakery"><CLOSINGBALANCE>-12345.50</CLOSINGBALANCE></LEDGER><LEDGER NAME="Advance Co"><CLOSINGBALANCE>100</CLOSINGBALANCE></LEDGER><LEDGER NAME="Bad"><CLOSINGBALANCE>n/a</CLOSINGBALANCE></LEDGER><LEDGER NAME="Empty"/></COLLECTION></DATA></BODY></ENVELOPE>`,
    );
    assert.deepEqual(r, [
      { ledger: "Sunrise Bakery", closingBalancePaise: 1234550 },
      { ledger: "Advance Co", closingBalancePaise: -10000 },
    ]);
    assert.equal(parseOutstandingResponse("<<"), null);
    assert.equal(parseOutstandingResponse(null), null);
  });
});

describe("xml parser", () => {
  it("parses declarations, comments, CDATA, attributes, entities and self-closing tags", () => {
    const root = parseXml(
      String.fromCharCode(0xfeff) +
        `<?xml version="1.0"?><!DOCTYPE x><!-- c --><A x='1' y="a &amp; b"><B>t &lt;1&gt; &#65;&#x42;</B><C/><D><![CDATA[<raw> & stuff]]></D></A>`,
    );
    assert.equal(root.name, "A");
    assert.deepEqual(root.attrs, { x: "1", y: "a & b" });
    assert.equal(childText(root, "B"), "t <1> AB");
    assert.equal(findFirst(root, "D")?.text, "<raw> & stuff");
    assert.equal(findFirst(root, "C")?.children.length, 0);
  });
  const bad = [
    "<A><B></A>",
    "<A>",
    "<A></A><B></B>",
    "<?xml",
    "<!-- x",
    "<A><![CDATA[x</A>",
    "<!DOCTYPE",
    "<A x=1></A>",
    "<A x></A>",
    'A x="1',
    "<A x='1></A>",
    "</A>",
    "<1A/>",
    "<A></",
    "<A></A",
    "<A>text",
    "",
  ];
  for (const b of bad) {
    it(`rejects ${JSON.stringify(b)}`, () => assert.throws(() => parseXml(b), XmlParseError));
  }
  it("escape/unescape round-trip and strip invalid characters", () => {
    const s = `R&S <"Bakers"> 'x' \u0001`;
    assert.equal(unescapeXml(escapeXml(s)), `R&S <"Bakers"> 'x' `);
    assert.equal(unescapeXml("&#xZZ; &#99999999;"), "&#xZZ; &#99999999;");
  });
});
