/**
 * Export-query builders (Tally "Collection" exports with inline TDL).
 * All flagged for real-Tally verification (docs/ACCOUNTING_INTEGRATION.md).
 */
import { toTallyDate, type IsoDate } from "@tally/core";
import { el, serializeXml, type XmlNode } from "./xml.ts";

export function collectionRequest(
  id: string,
  company: string,
  collection: XmlNode,
  extraStatic: XmlNode[] = [],
  systemFormulae: XmlNode[] = [],
): string {
  return serializeXml(
    el("ENVELOPE", [
      el("HEADER", [
        el("VERSION", "1"),
        el("TALLYREQUEST", "Export"),
        el("TYPE", "Collection"),
        el("ID", id),
      ]),
      el("BODY", [
        el("DESC", [
          el("STATICVARIABLES", [
            el("SVCURRENTCOMPANY", company),
            ...extraStatic,
            el("SVEXPORTFORMAT", "$$SysName:XML"),
          ]),
          el("TDL", [el("TDLMESSAGE", [collection, ...systemFormulae])]),
        ]),
      ]),
    ]),
  );
}

/** Characters that would break a TDL string literal. Validated in Settings too. */
function tdlString(value: string): string {
  if (/["\r\n]/.test(value))
    throw new RangeError(`value cannot contain quotes or newlines: ${value}`);
  return value;
}

export interface VoucherLookup {
  company: string;
  voucherType: string;
  voucherNumber: string;
  date: IsoDate;
}

export const VOUCHER_LOOKUP_ID = "TA Voucher Lookup";

/** Does a voucher with this number and type exist on this date? */
export function voucherExistsQuery(q: VoucherLookup): string {
  const d = toTallyDate(q.date);
  const formula = `$VoucherNumber = "${tdlString(q.voucherNumber)}" AND $VoucherTypeName = "${tdlString(q.voucherType)}"`;
  return collectionRequest(
    VOUCHER_LOOKUP_ID,
    q.company,
    el(
      "COLLECTION",
      [
        el("TYPE", "Voucher"),
        el("FETCH", "VoucherNumber, VoucherTypeName, Date"),
        el("FILTER", "TAVchMatch"),
      ],
      { NAME: VOUCHER_LOOKUP_ID, ISMODIFY: "No" },
    ),
    [el("SVFROMDATE", d), el("SVTODATE", d)],
    [el("SYSTEM", formula, { TYPE: "Formulae", NAME: "TAVchMatch" })],
  );
}

export type MasterKind = "Ledger" | "StockItem" | "Unit";

export const MASTER_QUERY_IDS: Record<MasterKind, string> = {
  Ledger: "TA Ledgers",
  StockItem: "TA Stock Items",
  Unit: "TA Units",
};

/** List master names (ledgers, stock items with base units, units). */
export function mastersQuery(company: string, kind: MasterKind): string {
  const fetch =
    kind === "StockItem" ? "Name, BaseUnits" : kind === "Ledger" ? "Name, Parent" : "Name";
  return collectionRequest(
    MASTER_QUERY_IDS[kind],
    company,
    el("COLLECTION", [el("TYPE", kind), el("FETCH", fetch)], {
      NAME: MASTER_QUERY_IDS[kind],
      ISMODIFY: "No",
    }),
  );
}

export const OUTSTANDING_QUERY_ID = "TA Debtor Balances";

/** Closing balances of ledgers under Sundry Debtors [COULD]. */
export function outstandingQuery(company: string): string {
  return collectionRequest(
    OUTSTANDING_QUERY_ID,
    company,
    el(
      "COLLECTION",
      [
        el("TYPE", "Ledger"),
        el("CHILDOF", "$$GroupSundryDebtors"),
        el("BELONGSTO", "Yes"),
        el("FETCH", "Name, ClosingBalance"),
      ],
      { NAME: OUTSTANDING_QUERY_ID, ISMODIFY: "No" },
    ),
  );
}
