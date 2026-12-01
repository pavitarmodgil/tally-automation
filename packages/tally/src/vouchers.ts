/**
 * TallyPrime voucher builders.
 *
 * The sales voucher keeps the structure verified against real TallyPrime (legacy
 * backend/src/xmlBuilder.js, removed in M7 but kept in git history; accepted 2026-03-29):
 *   ENVELOPE > HEADER > TALLYREQUEST=Import Data
 *   IMPORTDATA > REQUESTDESC > REPORTNAME=Vouchers + STATICVARIABLES/SVCURRENTCOMPANY
 *   VOUCHER VCHTYPE="Sales" ACTION="Create": DATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME
 *   one ALLINVENTORYENTRIES.LIST per line (+ nested ACCOUNTINGALLOCATIONS.LIST to Sales)
 *   party LEDGERENTRIES.LIST, then tax LEDGERENTRIES.LIST
 *
 * New beyond the verified shape (flagged for owner verification, see docs/ACCOUNTING_INTEGRATION.md):
 * NARRATION, IGST, DISCOUNT, round-off ledger, BILLALLOCATIONS.LIST, receipt vouchers,
 * and the "tally-export" sign convention (ADR 0013).
 *
 * Every value is XML-escaped. Amounts are exact decimal strings from integer paise.
 */
import {
  bpToPercent,
  roundDiv,
  toDecimalString,
  toTallyDate,
  type IsoDate,
  type Paise,
  type PricingSnapshot,
} from "@tally/core";
import { el, serializeXml, type XmlNode } from "./xml.ts";

export type SignConvention = "legacy" | "tally-export";

export interface TallyLedgerNames {
  sales: string;
  /** Optional per-GST-rate sales ledgers, keyed by basis points ("500" → "Sales @5%"). */
  salesByRate?: Readonly<Record<string, string>> | undefined;
  cgst: string;
  sgst: string;
  igst: string;
  roundOff: string;
}

export interface SalesVoucherLine {
  stockItem: string;
  unit: string;
  qty: number;
  /** Rate per unit before tax, in paise. */
  ratePaise: Paise;
  discountBp: number;
  /** Taxable amount after discount, in paise. */
  amountPaise: Paise;
  gstRateBp: number;
}

export interface SalesVoucherInput {
  company: string;
  voucherType: string;
  voucherNumber: string;
  date: IsoDate;
  partyLedger: string;
  narration?: string | undefined;
  lines: readonly SalesVoucherLine[];
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  roundOffPaise: Paise;
  totalPaise: Paise;
  ledgers: TallyLedgerNames;
  billWise: boolean;
  signConvention: SignConvention;
}

export class UnbalancedVoucherError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnbalancedVoucherError";
  }
}

type Side = "debit" | "credit";

/** ISDEEMEDPOSITIVE + signed AMOUNT for an entry, per sign convention (ADR 0013). */
export function signed(
  side: Side,
  paise: Paise,
  convention: SignConvention,
): { deemedPositive: "Yes" | "No"; amount: string } {
  const a = Math.abs(paise);
  const legacyYes = side === "credit";
  const yes = convention === "legacy" ? legacyYes : !legacyYes;
  return { deemedPositive: yes ? "Yes" : "No", amount: toDecimalString(yes ? -a : a) };
}

function ledgerEntry(
  ledger: string,
  side: Side,
  paise: Paise,
  convention: SignConvention,
  extra: XmlNode[] = [],
): XmlNode {
  const s = signed(side, paise, convention);
  return el("LEDGERENTRIES.LIST", [
    el("LEDGERNAME", ledger),
    el("ISDEEMEDPOSITIVE", s.deemedPositive),
    el("AMOUNT", s.amount),
    ...extra,
  ]);
}

function envelope(company: string, voucher: XmlNode): string {
  const doc = el("ENVELOPE", [
    el("HEADER", [el("TALLYREQUEST", "Import Data")]),
    el("BODY", [
      el("IMPORTDATA", [
        el("REQUESTDESC", [
          el("REPORTNAME", "Vouchers"),
          el("STATICVARIABLES", [el("SVCURRENTCOMPANY", company)]),
        ]),
        el("REQUESTDATA", [el("TALLYMESSAGE", [voucher], { "xmlns:UDF": "TallyUDF" })]),
      ]),
    ]),
  ]);
  return serializeXml(doc);
}

function billAllocation(
  name: string,
  type: "New Ref" | "Agst Ref" | "On Account",
  amount: string,
): XmlNode {
  return el("BILLALLOCATIONS.LIST", [
    type === "On Account" ? null : el("NAME", name),
    el("BILLTYPE", type),
    el("AMOUNT", amount),
  ]);
}

export function buildSalesVoucherXml(input: SalesVoucherInput): string {
  const conv = input.signConvention;
  const linesTotal = input.lines.reduce((s, l) => s + l.amountPaise, 0);
  const credits =
    linesTotal + input.cgstPaise + input.sgstPaise + input.igstPaise + input.roundOffPaise;
  if (credits !== input.totalPaise) {
    throw new UnbalancedVoucherError(
      `voucher ${input.voucherNumber} does not balance: party ${input.totalPaise} vs ${credits}`,
    );
  }
  if (input.lines.length === 0) throw new UnbalancedVoucherError("voucher has no lines");

  const inventory = input.lines.map((l) => {
    const s = signed("credit", l.amountPaise, conv);
    const salesLedger = input.ledgers.salesByRate?.[String(l.gstRateBp)] ?? input.ledgers.sales;
    return el("ALLINVENTORYENTRIES.LIST", [
      el("STOCKITEMNAME", l.stockItem),
      el("ISDEEMEDPOSITIVE", s.deemedPositive),
      el("RATE", `${toDecimalString(l.ratePaise)}/${l.unit}`),
      l.discountBp > 0 ? el("DISCOUNT", bpToPercent(l.discountBp)) : null,
      el("AMOUNT", s.amount),
      el("ACTUALQTY", `${l.qty} ${l.unit}`),
      el("BILLEDQTY", `${l.qty} ${l.unit}`),
      el("ACCOUNTINGALLOCATIONS.LIST", [
        el("LEDGERNAME", salesLedger),
        el("ISDEEMEDPOSITIVE", s.deemedPositive),
        el("AMOUNT", s.amount),
      ]),
    ]);
  });

  const party = signed("debit", input.totalPaise, conv);
  const partyEntry = ledgerEntry(
    input.partyLedger,
    "debit",
    input.totalPaise,
    conv,
    input.billWise ? [billAllocation(input.voucherNumber, "New Ref", party.amount)] : [],
  );

  const taxes: XmlNode[] = [];
  if (input.cgstPaise) taxes.push(ledgerEntry(input.ledgers.cgst, "credit", input.cgstPaise, conv));
  if (input.sgstPaise) taxes.push(ledgerEntry(input.ledgers.sgst, "credit", input.sgstPaise, conv));
  if (input.igstPaise) taxes.push(ledgerEntry(input.ledgers.igst, "credit", input.igstPaise, conv));
  if (input.roundOffPaise) {
    taxes.push(
      ledgerEntry(
        input.ledgers.roundOff,
        input.roundOffPaise > 0 ? "credit" : "debit",
        input.roundOffPaise,
        conv,
      ),
    );
  }

  const voucher = el(
    "VOUCHER",
    [
      el("DATE", toTallyDate(input.date)),
      el("VOUCHERTYPENAME", input.voucherType),
      el("VOUCHERNUMBER", input.voucherNumber),
      el("PARTYLEDGERNAME", input.partyLedger),
      input.narration ? el("NARRATION", input.narration) : null,
      ...inventory,
      partyEntry,
      ...taxes,
    ],
    { VCHTYPE: input.voucherType, ACTION: "Create" },
  );
  return envelope(input.company, voucher);
}

export interface SnapshotVoucherOptions {
  company: string;
  voucherType: string;
  voucherNumber: string;
  date: IsoDate;
  partyLedger: string;
  narration?: string | undefined;
  ledgers: TallyLedgerNames;
  billWise: boolean;
  signConvention: SignConvention;
  /** Current Tally names (ADR 0014: names live, numbers frozen). Fallback = snapshot. */
  stockName?: (itemId: string, snapshotName: string) => string;
  unitName?: (itemId: string, snapshotUnit: string) => string;
}

/** Map an order's pricing snapshot to a sales voucher. Amounts come only from the snapshot. */
export function salesVoucherFromSnapshot(
  snapshot: Pick<PricingSnapshot, "basis" | "lines" | "totals">,
  opts: SnapshotVoucherOptions,
): SalesVoucherInput {
  return {
    company: opts.company,
    voucherType: opts.voucherType,
    voucherNumber: opts.voucherNumber,
    date: opts.date,
    partyLedger: opts.partyLedger,
    narration: opts.narration,
    lines: snapshot.lines.map((l) => ({
      stockItem: opts.stockName?.(l.itemId, l.tallyName) ?? l.tallyName,
      unit: opts.unitName?.(l.itemId, l.unit) ?? l.unit,
      qty: l.qty,
      ratePaise:
        snapshot.basis === "inclusive"
          ? roundDiv(l.unitPricePaise * 10_000, 10_000 + l.gstRateBp)
          : l.unitPricePaise,
      discountBp: l.discountBp,
      amountPaise: l.taxablePaise,
      gstRateBp: l.gstRateBp,
    })),
    cgstPaise: snapshot.totals.cgstPaise,
    sgstPaise: snapshot.totals.sgstPaise,
    igstPaise: snapshot.totals.igstPaise,
    roundOffPaise: snapshot.totals.roundOffPaise,
    totalPaise: snapshot.totals.grandTotalPaise,
    ledgers: opts.ledgers,
    billWise: opts.billWise,
    signConvention: opts.signConvention,
  };
}

export interface ReceiptVoucherInput {
  company: string;
  voucherType: string;
  voucherNumber: string;
  date: IsoDate;
  partyLedger: string;
  /** Cash or bank ledger, chosen by payment mode (Settings). */
  cashBankLedger: string;
  amountPaise: Paise;
  narration?: string | undefined;
  billWise: boolean;
  allocations: ReadonlyArray<{ invoiceNumber: string; amountPaise: Paise }>;
  signConvention: SignConvention;
}

export function buildReceiptVoucherXml(input: ReceiptVoucherInput): string {
  const conv = input.signConvention;
  if (input.amountPaise <= 0) throw new UnbalancedVoucherError("receipt amount must be positive");
  const allocated = input.allocations.reduce((s, a) => s + a.amountPaise, 0);
  if (allocated > input.amountPaise) {
    throw new UnbalancedVoucherError("allocations exceed the receipt amount");
  }
  const bills: XmlNode[] = [];
  if (input.billWise) {
    for (const a of input.allocations) {
      if (a.amountPaise > 0) {
        bills.push(
          billAllocation(a.invoiceNumber, "Agst Ref", signed("credit", a.amountPaise, conv).amount),
        );
      }
    }
    const rest = input.amountPaise - allocated;
    if (rest > 0) bills.push(billAllocation("", "On Account", signed("credit", rest, conv).amount));
  }
  const voucher = el(
    "VOUCHER",
    [
      el("DATE", toTallyDate(input.date)),
      el("VOUCHERTYPENAME", input.voucherType),
      el("VOUCHERNUMBER", input.voucherNumber),
      el("PARTYLEDGERNAME", input.partyLedger),
      input.narration ? el("NARRATION", input.narration) : null,
      ledgerEntry(input.partyLedger, "credit", input.amountPaise, conv, bills),
      ledgerEntry(input.cashBankLedger, "debit", input.amountPaise, conv),
    ],
    { VCHTYPE: input.voucherType, ACTION: "Create" },
  );
  return envelope(input.company, voucher);
}
