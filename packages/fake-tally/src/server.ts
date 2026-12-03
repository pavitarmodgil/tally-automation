/**
 * TallyPrime HTTP/XML simulator for tests and the offline demo.
 *
 * - Accepts Import Data XML for sales and receipt vouchers.
 * - Validates company, voucher type, ledger, stock-item and unit names against a
 *   configurable master list (exact, case-sensitive, like Tally).
 * - Validates that amounts balance (sum to zero) and rejects malformed XML.
 * - Answers the export queries (voucher exists, masters, debtor balances).
 * - Modes: normal, offline (connection dropped), slow (delayed answer),
 *   crash-after-accept (stores the voucher, then drops the connection).
 * Like real Tally's default, duplicate voucher numbers are accepted unless
 * `rejectDuplicates` is set, so tests can prove exactly-once posting.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  IMPORT_QUERY_IDS,
  MASTER_QUERY_IDS,
  OUTSTANDING_QUERY_ID,
  VOUCHER_LOOKUP_ID,
  XmlParseError,
  childText,
  escapeXml,
  findAll,
  findFirst,
  parseXml,
  type XmlElement,
} from "@tally/tally";

export interface FakeStockItem {
  name: string;
  baseUnits: string;
  group?: string | undefined;
  hsn?: string | undefined;
  /** GST in basis points; answered as IGST plus the CGST/SGST halves, like Tally stores it. */
  gstRateBp?: number | undefined;
}

/** A stock group with its own GST details (items "As per Company/Stock Group" inherit them). */
export interface FakeStockGroup {
  name: string;
  parent?: string | undefined;
  hsn?: string | undefined;
  gstRateBp?: number | undefined;
}

/** A ledger under Sundry Debtors, answered in the TallyPrime 3+ shape (dated details lists). */
export interface FakeDebtor {
  name: string;
  gstin?: string | undefined;
  state?: string | undefined;
  address?: string[] | undefined;
  pincode?: string | undefined;
  mobile?: string | undefined;
}

export interface FakeTallyMasters {
  company: string;
  ledgers: string[];
  stockItems: FakeStockItem[];
  units: string[];
  voucherTypes: string[];
  /** Sundry Debtors for "Import from Tally"; ledgers are listed in `ledgers` too. */
  debtors?: FakeDebtor[] | undefined;
  /** Stock groups for "Import from Tally" (HSN and rate inheritance). */
  stockGroups?: FakeStockGroup[] | undefined;
}

export type FakeTallyMode = "normal" | "offline" | "slow" | "crash-after-accept";

export interface StoredVoucher {
  id: number;
  type: string;
  number: string;
  date: string;
  party: string;
  amounts: number[];
  xml: string;
}

export interface FakeTallyOptions {
  port?: number;
  host?: string;
  masters?: Partial<FakeTallyMasters>;
  mode?: FakeTallyMode;
  slowMs?: number;
  rejectDuplicates?: boolean;
}

export interface FakeTally {
  url: string;
  port: number;
  /** Raw request bodies, in order. */
  requests: string[];
  vouchers: StoredVoucher[];
  masters: FakeTallyMasters;
  setMode(mode: FakeTallyMode, slowMs?: number): void;
  close(): Promise<void>;
}

export const DEFAULT_MASTERS: FakeTallyMasters = {
  company: "Demo Frozen Foods",
  ledgers: ["Sales", "CGST", "SGST", "IGST", "Round Off", "Cash", "HDFC Bank", "Bank"],
  stockItems: [],
  units: ["pcs", "PKT", "bx"],
  voucherTypes: ["Sales", "Receipt"],
};

const tally = (n: number) => n.toFixed(2);

export function importResponse(created: number, errors: string[], lastVchId = 0): string {
  const lines = errors.map((e) => `<LINEERROR>${escapeXml(e)}</LINEERROR>`).join("");
  return `<RESPONSE>${lines}<CREATED>${created}</CREATED><ALTERED>0</ALTERED><DELETED>0</DELETED><LASTVCHID>${lastVchId}</LASTVCHID><LASTMID>0</LASTMID><COMBINED>0</COMBINED><IGNORED>0</IGNORED><ERRORS>${errors.length}</ERRORS><CANCELLED>0</CANCELLED><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>`;
}

function collectionResponse(inner: string): string {
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DESC></DESC><DATA><COLLECTION>${inner}</COLLECTION></DATA></BODY></ENVELOPE>`;
}

const x = escapeXml;

function gstDetailsXml(s: { hsn?: string | undefined; gstRateBp?: number | undefined }): string {
  const pct = (bp: number) => String(bp / 100);
  return s.hsn !== undefined || s.gstRateBp !== undefined
    ? `<GSTDETAILS.LIST><APPLICABLEFROM>20170701</APPLICABLEFROM>${s.hsn ? `<HSNCODE>${x(s.hsn)}</HSNCODE>` : ""}<TAXABILITY>Taxable</TAXABILITY><STATEWISEDETAILS.LIST><STATENAME>&#4; Any</STATENAME>${
        s.gstRateBp !== undefined
          ? `<RATEDETAILS.LIST><GSTRATEDUTYHEAD>CGST</GSTRATEDUTYHEAD><GSTRATE> ${pct(s.gstRateBp / 2)}</GSTRATE></RATEDETAILS.LIST><RATEDETAILS.LIST><GSTRATEDUTYHEAD>SGST/UTGST</GSTRATEDUTYHEAD><GSTRATE> ${pct(s.gstRateBp / 2)}</GSTRATE></RATEDETAILS.LIST><RATEDETAILS.LIST><GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD><GSTRATE> ${pct(s.gstRateBp)}</GSTRATE></RATEDETAILS.LIST>`
          : ""
      }</STATEWISEDETAILS.LIST></GSTDETAILS.LIST>`
    : "";
}

function stockGroupXml(g: FakeStockGroup): string {
  return `<STOCKGROUP NAME="${x(g.name)}"><PARENT>${x(g.parent ?? "Primary")}</PARENT>${gstDetailsXml(g)}</STOCKGROUP>`;
}

function stockItemXml(s: FakeStockItem): string {
  return `<STOCKITEM NAME="${x(s.name)}"><PARENT>${x(s.group ?? "Primary")}</PARENT><BASEUNITS>${x(s.baseUnits)}</BASEUNITS>${gstDetailsXml(s)}</STOCKITEM>`;
}

function debtorXml(d: FakeDebtor): string {
  const reg = d.gstin
    ? `<LEDGSTREGDETAILS.LIST><APPLICABLEFROM>20170701</APPLICABLEFROM><GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE><GSTIN>${x(d.gstin)}</GSTIN>${d.state ? `<STATE>${x(d.state)}</STATE>` : ""}</LEDGSTREGDETAILS.LIST>`
    : "";
  const lines = (d.address ?? []).map((a) => `<ADDRESS>${x(a)}</ADDRESS>`).join("");
  const mail = `<LEDMAILINGDETAILS.LIST><APPLICABLEFROM>20170701</APPLICABLEFROM>${lines ? `<ADDRESS.LIST TYPE="String">${lines}</ADDRESS.LIST>` : ""}${d.state ? `<STATE>${x(d.state)}</STATE>` : ""}${d.pincode ? `<PINCODE>${x(d.pincode)}</PINCODE>` : ""}</LEDMAILINGDETAILS.LIST>`;
  return `<LEDGER NAME="${x(d.name)}"><PARENT>Sundry Debtors</PARENT>${d.mobile ? `<LEDGERMOBILE>${x(d.mobile)}</LEDGERMOBILE>` : ""}${reg}${mail}</LEDGER>`;
}

/** Validate one VOUCHER element; returns Tally-style error lines. */
export function validateVoucher(
  v: XmlElement,
  masters: FakeTallyMasters,
): { errors: string[]; amounts: number[] } {
  const errors: string[] = [];
  const type = v.attrs.VCHTYPE ?? childText(v, "VOUCHERTYPENAME") ?? "";
  if (!masters.voucherTypes.includes(type)) errors.push(`Voucher Type '${type}' does not exist!`);
  const ledgers = new Set(masters.ledgers);
  const party = childText(v, "PARTYLEDGERNAME");
  if (party !== undefined && !ledgers.has(party)) errors.push(`Ledger '${party}' does not exist!`);
  const amounts: number[] = [];
  for (const entry of v.children) {
    if (entry.name === "LEDGERENTRIES.LIST") {
      const name = childText(entry, "LEDGERNAME") ?? "";
      if (!ledgers.has(name)) errors.push(`Ledger '${name}' does not exist!`);
      amounts.push(Number(childText(entry, "AMOUNT")));
    } else if (entry.name === "ALLINVENTORYENTRIES.LIST") {
      const name = childText(entry, "STOCKITEMNAME") ?? "";
      const item = masters.stockItems.find((s) => s.name === name);
      if (!item) errors.push(`Stock Item '${name}' does not exist!`);
      for (const qtyTag of ["ACTUALQTY", "BILLEDQTY"]) {
        const unit = (childText(entry, qtyTag) ?? "").split(" ").slice(1).join(" ");
        if (!masters.units.includes(unit)) errors.push(`Unit '${unit}' does not exist!`);
        else if (item && item.baseUnits !== unit)
          errors.push(`Invalid Unit '${unit}' for Stock Item '${name}'`);
      }
      for (const alloc of findAll(entry, "ACCOUNTINGALLOCATIONS.LIST")) {
        const ledger = childText(alloc, "LEDGERNAME") ?? "";
        if (!ledgers.has(ledger)) errors.push(`Ledger '${ledger}' does not exist!`);
      }
      amounts.push(Number(childText(entry, "AMOUNT")));
    }
  }
  if (amounts.some((a) => !Number.isFinite(a))) errors.push("Invalid amount");
  const sumPaise = amounts.reduce((s, a) => s + Math.round(a * 100), 0);
  if (sumPaise !== 0) {
    errors.push(
      `Voucher totals do not match! Dr: ${tally(Math.abs(sumPaise) / 100)} - mismatch in total amount`,
    );
  }
  return { errors: [...new Set(errors)], amounts };
}

/** Extract the voucher number and type from the lookup formula our queries send. */
function parseLookupFormula(root: XmlElement): { number?: string; type?: string } {
  const formula = findAll(root, "SYSTEM").find((s) => s.attrs.TYPE === "Formulae")?.text ?? "";
  const number = /\$VoucherNumber\s*=\s*"([^"]*)"/.exec(formula)?.[1];
  const type = /\$VoucherTypeName\s*=\s*"([^"]*)"/.exec(formula)?.[1];
  return { number, type };
}

export async function startFakeTally(options: FakeTallyOptions = {}): Promise<FakeTally> {
  const masters: FakeTallyMasters = { ...DEFAULT_MASTERS, ...options.masters };
  let mode: FakeTallyMode = options.mode ?? "normal";
  let slowMs = options.slowMs ?? 5_000;
  const requests: string[] = [];
  const vouchers: StoredVoucher[] = [];
  let lastId = 0;

  function handleImport(root: XmlElement): string {
    const company = findFirst(root, "SVCURRENTCOMPANY")?.text;
    if (company !== masters.company)
      return importResponse(0, [`Could not find Company '${company ?? ""}'`]);
    let created = 0;
    const errors: string[] = [];
    for (const v of findAll(root, "VOUCHER")) {
      const result = validateVoucher(v, masters);
      const number = childText(v, "VOUCHERNUMBER") ?? "";
      const type = v.attrs.VCHTYPE ?? "";
      if (
        options.rejectDuplicates &&
        vouchers.some((x) => x.type === type && x.number === number)
      ) {
        result.errors.push(`Voucher Number '${number}' already exists`);
      }
      if (result.errors.length) {
        errors.push(...result.errors);
        continue;
      }
      lastId += 1;
      vouchers.push({
        id: lastId,
        type,
        number,
        date: childText(v, "DATE") ?? "",
        party: childText(v, "PARTYLEDGERNAME") ?? "",
        amounts: result.amounts,
        xml: "",
      });
      created += 1;
    }
    return importResponse(created, errors, created ? lastId : 0);
  }

  function handleExport(root: XmlElement): string {
    const company = findFirst(root, "SVCURRENTCOMPANY")?.text;
    if (company !== undefined && company !== masters.company)
      return `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>0</STATUS></HEADER><BODY><DATA><LINEERROR>Could not set 'SVCurrentCompany' to '${escapeXml(company)}'</LINEERROR></DATA></BODY></ENVELOPE>`;
    const id = findFirst(root, "ID")?.text;
    if (id === VOUCHER_LOOKUP_ID) {
      const { number, type } = parseLookupFormula(root);
      const matches = vouchers.filter((v) => v.number === number && (!type || v.type === type));
      return collectionResponse(
        matches
          .map(
            (v) =>
              `<VOUCHER VCHTYPE="${escapeXml(v.type)}"><DATE TYPE="Date">${v.date}</DATE><VOUCHERNUMBER TYPE="String">${escapeXml(v.number)}</VOUCHERNUMBER><VOUCHERTYPENAME>${escapeXml(v.type)}</VOUCHERTYPENAME></VOUCHER>`,
          )
          .join(""),
      );
    }
    if (id === MASTER_QUERY_IDS.Ledger) {
      return collectionResponse(
        masters.ledgers.map((l) => `<LEDGER NAME="${escapeXml(l)}"/>`).join(""),
      );
    }
    if (id === MASTER_QUERY_IDS.StockItem) {
      return collectionResponse(
        masters.stockItems
          .map(
            (s) =>
              `<STOCKITEM NAME="${escapeXml(s.name)}"><BASEUNITS>${escapeXml(s.baseUnits)}</BASEUNITS></STOCKITEM>`,
          )
          .join(""),
      );
    }
    if (id === MASTER_QUERY_IDS.Unit) {
      return collectionResponse(
        masters.units.map((u) => `<UNIT NAME="${escapeXml(u)}"/>`).join(""),
      );
    }
    if (id === IMPORT_QUERY_IDS.stockItems) {
      return collectionResponse(masters.stockItems.map(stockItemXml).join(""));
    }
    if (id === IMPORT_QUERY_IDS.stockGroups) {
      return collectionResponse((masters.stockGroups ?? []).map(stockGroupXml).join(""));
    }
    if (id === IMPORT_QUERY_IDS.debtors) {
      return collectionResponse((masters.debtors ?? []).map(debtorXml).join(""));
    }
    if (id === OUTSTANDING_QUERY_ID) {
      const balances = new Map<string, number>();
      for (const v of vouchers) balances.set(v.party, 0);
      return collectionResponse(
        [...balances.keys()]
          .map(
            (l) => `<LEDGER NAME="${escapeXml(l)}"><CLOSINGBALANCE>0.00</CLOSINGBALANCE></LEDGER>`,
          )
          .join(""),
      );
    }
    return `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>0</STATUS></HEADER><BODY><DATA><LINEERROR>Unknown collection '${escapeXml(id ?? "")}'</LINEERROR></DATA></BODY></ENVELOPE>`;
  }

  function respond(res: ServerResponse, body: string): void {
    res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" });
    res.end(body);
  }

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (mode === "offline") {
      req.socket.destroy();
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      if (req.method === "GET") {
        respond(res, "<RESPONSE>TallyPrime Server is Running</RESPONSE>");
        return;
      }
      requests.push(body);
      let reply: string;
      let isImport = false;
      try {
        const root = parseXml(body);
        const request = findFirst(root, "TALLYREQUEST")?.text;
        isImport = request === "Import Data";
        reply = isImport
          ? handleImport(root)
          : request === "Export"
            ? handleExport(root)
            : importResponse(0, ["Unknown request"]);
      } catch (err) {
        reply = importResponse(0, [
          err instanceof XmlParseError
            ? `Could not read the XML: ${err.message}`
            : "Internal error",
        ]);
      }
      if (mode === "crash-after-accept" && isImport) {
        res.socket?.destroy();
        return;
      }
      if (mode === "slow") {
        setTimeout(() => respond(res, reply), slowMs).unref();
        return;
      }
      respond(res, reply);
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(options.port ?? 0, options.host ?? "127.0.0.1", resolve),
  );
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    vouchers,
    masters,
    setMode(next: FakeTallyMode, ms?: number) {
      mode = next;
      if (ms !== undefined) slowMs = ms;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
