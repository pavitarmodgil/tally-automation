import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  debtorImportQuery,
  importLineError,
  inheritFromGroups,
  parseDebtorImport,
  parseStockGroupImport,
  parseStockImport,
  stockImportQuery,
} from "../src/index.ts";
import { matchFixture } from "./fixture.ts";

const wrap = (inner: string) =>
  `<ENVELOPE>\r\n <HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER>\r\n <BODY><DESC></DESC><DATA><COLLECTION>${inner}</COLLECTION></DATA></BODY>\r\n</ENVELOPE>`;

describe("import queries", () => {
  it("stock items and Sundry Debtors (golden XML)", () => {
    matchFixture("query-import-stock-items.xml", stockImportQuery("Demo Frozen Foods"));
    matchFixture("query-import-debtors.xml", debtorImportQuery("Demo Frozen Foods"));
  });
});

describe("parseStockImport", () => {
  it("reads unit, group, HSN and IGST from the classic GSTDETAILS shape", () => {
    const items = parseStockImport(
      wrap(`
      <STOCKITEM NAME="Punjabi Kulfi 60 ml" RESERVEDNAME="">
        <PARENT>Kulfi</PARENT>
        <BASEUNITS>pcs</BASEUNITS>
        <GSTDETAILS.LIST>
          <APPLICABLEFROM>20170701</APPLICABLEFROM>
          <HSNCODE>2105</HSNCODE>
          <TAXABILITY>Taxable</TAXABILITY>
          <STATEWISEDETAILS.LIST>
            <STATENAME>&#4; Any</STATENAME>
            <RATEDETAILS.LIST><GSTRATEDUTYHEAD>CGST</GSTRATEDUTYHEAD><GSTRATE> 9</GSTRATE></RATEDETAILS.LIST>
            <RATEDETAILS.LIST><GSTRATEDUTYHEAD>SGST/UTGST</GSTRATEDUTYHEAD><GSTRATE> 9</GSTRATE></RATEDETAILS.LIST>
            <RATEDETAILS.LIST><GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD><GSTRATE> 18</GSTRATE></RATEDETAILS.LIST>
            <RATEDETAILS.LIST><GSTRATEDUTYHEAD>Cess</GSTRATEDUTYHEAD><GSTRATE> 0</GSTRATE></RATEDETAILS.LIST>
          </STATEWISEDETAILS.LIST>
        </GSTDETAILS.LIST>
      </STOCKITEM>`),
    );
    assert.deepEqual(items, [
      { name: "Punjabi Kulfi 60 ml", group: "Kulfi", unit: "pcs", hsn: "2105", gstRateBp: 1800 },
    ]);
  });

  it("uses the latest dated entry, HSNDETAILS (TallyPrime 3+), and CGST+SGST when IGST is absent", () => {
    const [item] = parseStockImport(
      wrap(`
      <STOCKITEM NAME="French Fries 2.5 kg">
        <PARENT>Primary</PARENT>
        <BASEUNITS>PKT</BASEUNITS>
        <GSTDETAILS.LIST>
          <APPLICABLEFROM>20170701</APPLICABLEFROM>
          <STATEWISEDETAILS.LIST>
            <RATEDETAILS.LIST><GSTRATEDUTYHEAD>Integrated Tax</GSTRATEDUTYHEAD><GSTRATE>18</GSTRATE></RATEDETAILS.LIST>
          </STATEWISEDETAILS.LIST>
        </GSTDETAILS.LIST>
        <GSTDETAILS.LIST>
          <APPLICABLEFROM>20250922</APPLICABLEFROM>
          <STATEWISEDETAILS.LIST>
            <RATEDETAILS.LIST><GSTRATEDUTYHEAD>Central Tax</GSTRATEDUTYHEAD><GSTRATE>2.5</GSTRATE></RATEDETAILS.LIST>
            <RATEDETAILS.LIST><GSTRATEDUTYHEAD>State Tax</GSTRATEDUTYHEAD><GSTRATE>2.5</GSTRATE></RATEDETAILS.LIST>
          </STATEWISEDETAILS.LIST>
        </GSTDETAILS.LIST>
        <HSNDETAILS.LIST><APPLICABLEFROM>20170701</APPLICABLEFROM><HSNCODE>2004 10</HSNCODE></HSNDETAILS.LIST>
        <HSNDETAILS.LIST><APPLICABLEFROM>20230401</APPLICABLEFROM><HSNCODE>20041000</HSNCODE></HSNDETAILS.LIST>
      </STOCKITEM>`),
    )!;
    assert.deepEqual(item, {
      name: "French Fries 2.5 kg",
      group: undefined,
      unit: "PKT",
      hsn: "20041000",
      gstRateBp: 500,
    });
  });

  it("exempt items are 0%; missing details stay undefined; nameless entries are skipped", () => {
    const items = parseStockImport(
      wrap(`
      <STOCKITEM NAME="Fresh Milk 1 L"><BASEUNITS>pcs</BASEUNITS>
        <GSTDETAILS.LIST><TAXABILITY>Exempt</TAXABILITY><HSNCODE>0401</HSNCODE></GSTDETAILS.LIST>
      </STOCKITEM>
      <STOCKITEM><NAME>Loose Item</NAME></STOCKITEM>
      <STOCKITEM NAME=""><BASEUNITS>pcs</BASEUNITS></STOCKITEM>
      <STOCKITEM NAME="Odd Rate"><GSTDETAILS.LIST><STATEWISEDETAILS.LIST>
        <RATEDETAILS.LIST><GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD><GSTRATE>n/a</GSTRATE></RATEDETAILS.LIST>
      </STATEWISEDETAILS.LIST></GSTDETAILS.LIST></STOCKITEM>`),
    );
    assert.deepEqual(items, [
      { name: "Fresh Milk 1 L", group: undefined, unit: "pcs", hsn: "0401", gstRateBp: 0 },
      {
        name: "Loose Item",
        group: undefined,
        unit: undefined,
        hsn: undefined,
        gstRateBp: undefined,
      },
      { name: "Odd Rate", group: undefined, unit: undefined, hsn: undefined, gstRateBp: undefined },
    ]);
  });

  it("returns null for errors and non-collections, never throws", () => {
    assert.equal(parseStockImport(null), null);
    assert.equal(parseStockImport("<<not xml"), null);
    assert.equal(
      parseStockImport("<RESPONSE><LINEERROR>Could not find company</LINEERROR></RESPONSE>"),
      null,
    );
    assert.deepEqual(parseStockImport(wrap("")), []);
  });
});

describe("importLineError", () => {
  it("returns Tally's refusal, and nothing for a normal answer or junk", () => {
    const refusal = `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>0</STATUS></HEADER><BODY><DATA><LINEERROR>Could not set 'SVCurrentCompany' to 'My Company'</LINEERROR></DATA></BODY></ENVELOPE>`;
    assert.equal(importLineError(refusal), "Could not set 'SVCurrentCompany' to 'My Company'");
    assert.equal(importLineError(wrap("")), undefined);
    assert.equal(importLineError(null), undefined);
    assert.equal(importLineError("<<not xml"), undefined);
  });
});

describe("parseDebtorImport", () => {
  it("reads the classic ledger fields", () => {
    const [d] = parseDebtorImport(
      wrap(`
      <LEDGER NAME="Sunrise Bakery (Pune)">
        <PARENT>Sundry Debtors</PARENT>
        <ADDRESS.LIST TYPE="String"><ADDRESS>Shop 4, FC Road</ADDRESS><ADDRESS>Shivajinagar</ADDRESS></ADDRESS.LIST>
        <LEDSTATENAME>Maharashtra</LEDSTATENAME>
        <PINCODE>411005</PINCODE>
        <PARTYGSTIN>27aapfu0939f1zv</PARTYGSTIN>
        <LEDGERMOBILE>98200 00001</LEDGERMOBILE>
      </LEDGER>`),
    )!;
    assert.deepEqual(d, {
      name: "Sunrise Bakery (Pune)",
      gstin: "27AAPFU0939F1ZV",
      stateName: "Maharashtra",
      address: "Shop 4, FC Road, Shivajinagar",
      pincode: "411005",
      mobile: "98200 00001",
    });
  });

  it("reads TallyPrime 3+ registration and mailing details, latest first", () => {
    const [d] = parseDebtorImport(
      wrap(`
      <LEDGER NAME="Corner Kirana Stores">
        <LEDGERPHONE>020-2550 0000</LEDGERPHONE>
        <LEDGSTREGDETAILS.LIST>
          <APPLICABLEFROM>20170701</APPLICABLEFROM><GSTIN>27AAAAA0000A1Z5</GSTIN><STATE>Maharashtra</STATE>
        </LEDGSTREGDETAILS.LIST>
        <LEDGSTREGDETAILS.LIST>
          <APPLICABLEFROM>20240401</APPLICABLEFROM><GSTIN>24AAPFU0939F1ZV</GSTIN><STATE>Gujarat</STATE>
        </LEDGSTREGDETAILS.LIST>
        <LEDMAILINGDETAILS.LIST>
          <APPLICABLEFROM>20240401</APPLICABLEFROM>
          <ADDRESS.LIST><ADDRESS>12 Station Road</ADDRESS><ADDRESS>Surat</ADDRESS></ADDRESS.LIST>
          <STATE>Gujarat</STATE><PINCODE>395003</PINCODE>
        </LEDMAILINGDETAILS.LIST>
      </LEDGER>
      <LEDGER><NAME></NAME></LEDGER>`),
    )!;
    assert.deepEqual(d, {
      name: "Corner Kirana Stores",
      gstin: "24AAPFU0939F1ZV",
      stateName: "Gujarat",
      address: "12 Station Road, Surat",
      pincode: "395003",
      mobile: "020-2550 0000",
    });
  });

  it("unregistered ledgers have no GST fields; bad input gives null", () => {
    assert.deepEqual(parseDebtorImport(wrap(`<LEDGER NAME="Cash Customer"/>`)), [
      {
        name: "Cash Customer",
        gstin: undefined,
        stateName: undefined,
        address: undefined,
        pincode: undefined,
        mobile: undefined,
      },
    ]);
    assert.equal(parseDebtorImport(undefined), null);
    assert.equal(parseDebtorImport("<ENVELOPE><BODY/></ENVELOPE>"), null);
  });
});

describe("stock groups: HSN and rate as Tally inherits them", () => {
  // Shape from a real TallyPrime 7 export: the item's own HSN is empty and says
  // "As per Company/Stock Group"; the group holds the code.
  const groupsXml = wrap(
    `<STOCKGROUP NAME="Frozeen"><PARENT>&#4; Primary</PARENT>` +
      `<GSTDETAILS.LIST><APPLICABLEFROM>20230401</APPLICABLEFROM><TAXABILITY>Taxable</TAXABILITY>` +
      `<STATEWISEDETAILS.LIST><RATEDETAILS.LIST><GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD><GSTRATE> 5</GSTRATE></RATEDETAILS.LIST></STATEWISEDETAILS.LIST></GSTDETAILS.LIST>` +
      `<HSNDETAILS.LIST><APPLICABLEFROM>20230401</APPLICABLEFROM><HSNCODE>2004 10</HSNCODE></HSNDETAILS.LIST></STOCKGROUP>` +
      `<STOCKGROUP NAME="Burgers"><PARENT>Frozeen</PARENT></STOCKGROUP>`,
  );

  it("parses groups, their parent, HSN (spaces removed) and rate", () => {
    assert.deepEqual(parseStockGroupImport(groupsXml), [
      { name: "Frozeen", parent: undefined, hsn: "200410", gstRateBp: 500 },
      { name: "Burgers", parent: "Frozeen", hsn: undefined, gstRateBp: undefined },
    ]);
    assert.equal(parseStockGroupImport("<<junk"), null);
  });

  it("fills only what the item lacks, walking up the groups, and says where it came from", () => {
    const groups = parseStockGroupImport(groupsXml) ?? [];
    const out = inheritFromGroups(
      [
        { name: "Aloo Tikki", group: "Frozeen", unit: "pkt", gstRateBp: 500 },
        { name: "Veg Patty", group: "Burgers", unit: "pkt" },
        { name: "Own Code", group: "Burgers", unit: "pkt", hsn: "2105", gstRateBp: 1800 },
        { name: "No Group", unit: "pkt" },
        { name: "Unknown Group", group: "Nope", unit: "pkt" },
      ],
      groups,
    );
    assert.deepEqual(out[0], {
      name: "Aloo Tikki",
      group: "Frozeen",
      unit: "pkt",
      gstRateBp: 500,
      hsn: "200410",
      hsnFrom: "Frozeen",
    });
    assert.equal(out[1]?.hsn, "200410");
    assert.equal(out[1]?.hsnFrom, "Frozeen");
    assert.equal(out[1]?.gstRateBp, 500);
    assert.equal(out[1]?.gstRateFrom, "Frozeen");
    assert.equal(out[2]?.hsn, "2105");
    assert.equal(out[2]?.hsnFrom, undefined);
    assert.equal(out[2]?.gstRateBp, 1800);
    assert.equal(out[3]?.hsn, undefined);
    assert.equal(out[4]?.hsn, undefined);
  });

  it("stops on a group loop instead of hanging", () => {
    const out = inheritFromGroups(
      [{ name: "X", group: "A" }],
      [
        { name: "A", parent: "B" },
        { name: "B", parent: "A" },
      ],
    );
    assert.equal(out[0]?.hsn, undefined);
  });
});
