/**
 * Import from Tally (V-1.15): stock items with unit, HSN and GST rate, and the ledgers under
 * Sundry Debtors with GSTIN, state, address and mobile. Read-only export queries; nothing in
 * Tally changes.
 *
 * Tally has stored GST and address details in two shapes over the years, and the parsers
 * accept both:
 * - Tally.ERP 9 / early TallyPrime: PARTYGSTIN, LEDSTATENAME, ADDRESS.LIST and PINCODE on the
 *   ledger; GSTDETAILS.LIST (HSNCODE, STATEWISEDETAILS.LIST → RATEDETAILS.LIST) on the item.
 * - TallyPrime 3+: LEDGSTREGDETAILS.LIST and LEDMAILINGDETAILS.LIST on the ledger and
 *   HSNDETAILS.LIST on the item, each dated by APPLICABLEFROM (the latest one wins).
 *
 * Flagged for real-Tally verification like the other export queries
 * (docs/ACCOUNTING_INTEGRATION.md). Unknown shapes give empty fields, never an exception.
 */
import { collectionRequest } from "./queries.ts";
import { el, findAll, parseXml, type XmlElement } from "./xml.ts";

export const IMPORT_QUERY_IDS = {
  stockItems: "TA Import Stock Items",
  stockGroups: "TA Import Stock Groups",
  debtors: "TA Import Debtors",
} as const;

export interface TallyStockItem {
  name: string;
  /** Stock group ("Kulfi"); omitted for the top-level "Primary" group. */
  group?: string | undefined;
  unit?: string | undefined;
  hsn?: string | undefined;
  /** Total GST rate in basis points (1800 = 18%). */
  gstRateBp?: number | undefined;
  /** Set when the HSN came from this stock group (the item says "As per Company/Stock Group"). */
  hsnFrom?: string | undefined;
  /** Set when the GST rate came from this stock group. */
  gstRateFrom?: string | undefined;
}

/** A stock group's own GST details; items can take their HSN and rate from it. */
export interface TallyStockGroup {
  name: string;
  /** Parent group; omitted for the top-level "Primary". */
  parent?: string | undefined;
  hsn?: string | undefined;
  gstRateBp?: number | undefined;
}

export interface TallyDebtor {
  name: string;
  gstin?: string | undefined;
  stateName?: string | undefined;
  address?: string | undefined;
  pincode?: string | undefined;
  mobile?: string | undefined;
}

/** Stock items with group, base unit and GST details. */
export function stockImportQuery(company: string): string {
  return collectionRequest(
    IMPORT_QUERY_IDS.stockItems,
    company,
    el(
      "COLLECTION",
      [el("TYPE", "StockItem"), el("FETCH", "Name, Parent, BaseUnits, GSTDetails, HSNDetails")],
      { NAME: IMPORT_QUERY_IDS.stockItems, ISMODIFY: "No" },
    ),
  );
}

/** Stock groups with their GST details, so items can inherit HSN and rate as Tally does. */
export function stockGroupImportQuery(company: string): string {
  return collectionRequest(
    IMPORT_QUERY_IDS.stockGroups,
    company,
    el(
      "COLLECTION",
      [el("TYPE", "StockGroup"), el("FETCH", "Name, Parent, GSTDetails, HSNDetails")],
      { NAME: IMPORT_QUERY_IDS.stockGroups, ISMODIFY: "No" },
    ),
  );
}

/** Ledgers under Sundry Debtors (and its sub-groups) with GST and mailing details. */
export function debtorImportQuery(company: string): string {
  return collectionRequest(
    IMPORT_QUERY_IDS.debtors,
    company,
    el(
      "COLLECTION",
      [
        el("TYPE", "Ledger"),
        el("CHILDOF", "$$GroupSundryDebtors"),
        el("BELONGSTO", "Yes"),
        el(
          "FETCH",
          "Name, Parent, PartyGSTIN, LedStateName, Address, PinCode, LedgerMobile, LedgerPhone, LedGSTRegDetails, LedMailingDetails",
        ),
      ],
      { NAME: IMPORT_QUERY_IDS.debtors, ISMODIFY: "No" },
    ),
  );
}

// ── Parsing helpers ─────────────────────────────────────────────────────────────

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f]/g;

/** Tally pads some values with control characters (e.g. "&#4; Any"); drop them. */
function clean(value: string | undefined): string | undefined {
  const v = value?.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
  return v ? v : undefined;
}

function kids(e: XmlElement, name: string): XmlElement[] {
  return e.children.filter((c) => c.name === name);
}

function text(e: XmlElement | undefined, name: string): string | undefined {
  return e ? clean(e.children.find((c) => c.name === name)?.text) : undefined;
}

/** The entry with the latest APPLICABLEFROM (YYYYMMDD); undated entries count as oldest. */
function latest(list: XmlElement[]): XmlElement | undefined {
  let best: XmlElement | undefined;
  let bestKey = "";
  for (const e of list) {
    const key = text(e, "APPLICABLEFROM") ?? "";
    if (!best || key >= bestKey) {
      best = e;
      bestKey = key;
    }
  }
  return best;
}

function nameOf(e: XmlElement): string | undefined {
  return clean(e.attrs.NAME) ?? text(e, "NAME");
}

/**
 * Tally's refusal of an export query, e.g. "Could not set 'SVCurrentCompany' to 'My Company'"
 * when that company is not open. Such an answer is well-formed XML with no collection, so it
 * must not be read as an empty list. undefined when Tally answered normally.
 */
export function importLineError(raw: string | null | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  let root: XmlElement;
  try {
    root = parseXml(raw);
  } catch {
    return undefined;
  }
  for (const e of findAll(root, "LINEERROR")) {
    const msg = clean(e.text);
    if (msg) return msg.slice(0, 500);
  }
  return undefined;
}

function safeRoot(raw: string | null | undefined): XmlElement | null {
  if (typeof raw !== "string") return null;
  let root: XmlElement;
  try {
    root = parseXml(raw);
  } catch {
    return null;
  }
  if (findAll(root, "COLLECTION").length === 0 && findAll(root, "DATA").length === 0) return null;
  return root;
}

function percentToBp(value: string | undefined): number | undefined {
  const digits = value?.replace(/[^\d.]/g, "");
  if (!digits) return undefined;
  const n = Number(digits);
  return Number.isFinite(n) ? Math.round(n * 100) : undefined;
}

/** Total GST from one GSTDETAILS.LIST: IGST if given, else CGST + SGST/UTGST. Cess ignored. */
function gstRate(details: XmlElement): number | undefined {
  const taxability = text(details, "TAXABILITY")?.toLowerCase();
  if (taxability && /exempt|nil|non-gst/.test(taxability)) return 0;
  let igst: number | undefined;
  let split = 0;
  let sawSplit = false;
  for (const state of kids(details, "STATEWISEDETAILS.LIST")) {
    for (const r of kids(state, "RATEDETAILS.LIST")) {
      const head = (text(r, "GSTRATEDUTYHEAD") ?? "").toLowerCase();
      const bp = percentToBp(text(r, "GSTRATE"));
      if (bp === undefined) continue;
      if (/igst|integrated/.test(head)) igst = bp;
      else if (/cgst|central|sgst|utgst|state tax|ut tax/.test(head)) {
        split += bp;
        sawSplit = true;
      }
    }
  }
  if (igst !== undefined && igst > 0) return igst;
  if (sawSplit) return split;
  return igst;
}

function addressOf(e: XmlElement | undefined): string | undefined {
  if (!e) return undefined;
  const lines = kids(e, "ADDRESS.LIST").flatMap((list) =>
    kids(list, "ADDRESS")
      .map((a) => clean(a.text))
      .filter((a): a is string => Boolean(a)),
  );
  return lines.length ? lines.join(", ") : undefined;
}

// ── Parsers ───────────────────────────────────────────────────────────────────

/** Parse the stock-item import export. null when the response is not a collection. */
export function parseStockImport(raw: string | null | undefined): TallyStockItem[] | null {
  const root = safeRoot(raw);
  if (!root) return null;
  const out: TallyStockItem[] = [];
  for (const e of findAll(root, "STOCKITEM")) {
    const name = nameOf(e);
    if (!name) continue;
    const parent = text(e, "PARENT");
    const gst = latest(kids(e, "GSTDETAILS.LIST"));
    const hsnDetails = latest(kids(e, "HSNDETAILS.LIST"));
    const hsn = (text(hsnDetails, "HSNCODE") ?? text(gst, "HSNCODE"))?.replace(/\s/g, "");
    out.push({
      name,
      group: parent && !/^primary$/i.test(parent) ? parent : undefined,
      unit: text(e, "BASEUNITS"),
      hsn: hsn || undefined,
      gstRateBp: gst ? gstRate(gst) : undefined,
    });
  }
  return out;
}

/** Parse the stock-group export. null when the response is not a collection. */
export function parseStockGroupImport(raw: string | null | undefined): TallyStockGroup[] | null {
  const root = safeRoot(raw);
  if (!root) return null;
  const out: TallyStockGroup[] = [];
  for (const e of findAll(root, "STOCKGROUP")) {
    const name = nameOf(e);
    if (!name) continue;
    const parent = text(e, "PARENT");
    const gst = latest(kids(e, "GSTDETAILS.LIST"));
    const hsnDetails = latest(kids(e, "HSNDETAILS.LIST"));
    const hsn = (text(hsnDetails, "HSNCODE") ?? text(gst, "HSNCODE"))?.replace(/\s/g, "");
    out.push({
      name,
      parent: parent && !/^primary$/i.test(parent) ? parent : undefined,
      hsn: hsn || undefined,
      gstRateBp: gst ? gstRate(gst) : undefined,
    });
  }
  return out;
}

/**
 * Fill a missing HSN or GST rate from the item's stock group, then that group's parents,
 * as Tally does for items set to "As per Company/Stock Group". The item's own values win.
 * Company-level defaults are not read; such items still show "no HSN".
 */
export function inheritFromGroups(
  items: TallyStockItem[],
  groups: TallyStockGroup[],
): TallyStockItem[] {
  const byName = new Map(groups.map((g) => [g.name, g]));
  const find = <K extends "hsn" | "gstRateBp">(start: string | undefined, key: K) => {
    let name = start;
    for (let depth = 0; name && depth < 20; depth++) {
      const g = byName.get(name);
      if (!g) return undefined;
      if (g[key] !== undefined) return { value: g[key], from: g.name };
      name = g.parent;
    }
    return undefined;
  };
  return items.map((item) => {
    const out = { ...item };
    if (!out.hsn) {
      const hit = find(item.group, "hsn");
      if (hit) {
        out.hsn = hit.value as string;
        out.hsnFrom = hit.from;
      }
    }
    if (out.gstRateBp === undefined) {
      const hit = find(item.group, "gstRateBp");
      if (hit) {
        out.gstRateBp = hit.value as number;
        out.gstRateFrom = hit.from;
      }
    }
    return out;
  });
}

/** Parse the Sundry Debtors import export. null when the response is not a collection. */
export function parseDebtorImport(raw: string | null | undefined): TallyDebtor[] | null {
  const root = safeRoot(raw);
  if (!root) return null;
  const out: TallyDebtor[] = [];
  for (const e of findAll(root, "LEDGER")) {
    const name = nameOf(e);
    if (!name) continue;
    const reg = latest(kids(e, "LEDGSTREGDETAILS.LIST"));
    const mail = latest(kids(e, "LEDMAILINGDETAILS.LIST"));
    out.push({
      name,
      gstin: (text(e, "PARTYGSTIN") ?? text(reg, "GSTIN"))?.toUpperCase(),
      stateName: text(e, "LEDSTATENAME") ?? text(mail, "STATE") ?? text(reg, "STATE"),
      address: addressOf(mail) ?? addressOf(e),
      pincode: text(mail, "PINCODE") ?? text(e, "PINCODE"),
      mobile: text(e, "LEDGERMOBILE") ?? text(e, "LEDGERPHONE"),
    });
  }
  return out;
}
