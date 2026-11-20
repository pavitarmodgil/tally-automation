/**
 * Tolerant parsers for Tally's responses. Never throw: unknown shapes return "unknown".
 * Handles whitespace, CRLF, the classic <RESPONSE> shape and the newer
 * <ENVELOPE>…<IMPORTRESULT> shape.
 */
import { parseRupees } from "@tally/core";
import { findAll, parseXml, unescapeXml, type XmlElement } from "./xml.ts";

export type ImportStatus = "created" | "rejected" | "unknown";

export interface ImportResult {
  status: ImportStatus;
  created: number;
  altered: number;
  errors: number;
  exceptions: number;
  lastVchId?: string | undefined;
  lineErrors: string[];
  hint?: string | undefined;
}

function tagNumber(xml: string, tag: string): number | undefined {
  const m = new RegExp(`<${tag}>\\s*(-?\\d+)\\s*</${tag}>`, "i").exec(xml);
  return m ? Number(m[1]) : undefined;
}

function tagTexts(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "gi");
  const out: string[] = [];
  for (let m = re.exec(xml); m; m = re.exec(xml)) out.push(unescapeXml((m[1] ?? "").trim()));
  return out;
}

export function parseImportResponse(raw: string | null | undefined): ImportResult {
  const xml = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n") : "";
  const created = tagNumber(xml, "CREATED") ?? 0;
  const altered = tagNumber(xml, "ALTERED") ?? 0;
  const errors = tagNumber(xml, "ERRORS") ?? 0;
  const exceptions = tagNumber(xml, "EXCEPTIONS") ?? 0;
  const lastVchId = tagTexts(xml, "LASTVCHID")[0];
  const lineErrors = tagTexts(xml, "LINEERROR").filter(Boolean);
  const status0 = tagNumber(xml, "STATUS") === 0;
  const base = {
    created,
    altered,
    errors,
    exceptions,
    lastVchId: lastVchId && lastVchId !== "0" ? lastVchId : undefined,
    lineErrors,
  };
  if (errors > 0 || exceptions > 0 || lineErrors.length > 0 || status0) {
    const first =
      lineErrors[0] ?? (exceptions > 0 ? "Tally reported an exception" : "Tally reported an error");
    return { status: "rejected", ...base, hint: hintFor(first) };
  }
  if (created + altered >= 1) return { status: "created", ...base };
  return { status: "unknown", ...base };
}

/** Plain-language hints for common Tally import errors. */
export function hintFor(lineError: string): string {
  const e = lineError.trim();
  let m = /ledger\s+'([^']+)'\s+does\s*n[o']t\s+exist/i.exec(e);
  if (m) {
    return `Ledger '${m[1]}' doesn't exist in Tally: create it in Tally, or fix the name (customer's Tally ledger name, or the ledger names in Settings → Accounting).`;
  }
  m = /stock\s*item\s+'([^']+)'\s+does\s*n[o']t\s+exist/i.exec(e);
  if (m) {
    return `Stock item '${m[1]}' doesn't exist in Tally: create it, or fix the item's Tally stock name in the catalog (names must match exactly, including case).`;
  }
  m = /unit\s+'([^']+)'\s+does\s*n[o']t\s+exist/i.exec(e) ?? /invalid\s+unit/i.exec(e);
  if (m) {
    return `A unit doesn't match Tally${m[1] ? ` ('${m[1]}')` : ""}: the item's Tally unit symbol must match exactly (e.g. "pcs" vs "Pcs").`;
  }
  m = /voucher\s*type\s+'([^']+)'\s+does\s*n[o']t\s+exist/i.exec(e);
  if (m) return `Voucher type '${m[1]}' doesn't exist in Tally: fix it in Settings → Accounting.`;
  if (/mismatch in total|amounts? (do not|don't) match|not balanced/i.test(e)) {
    return "Debit and credit totals didn't match. This should never happen; please report it with the downloaded XML.";
  }
  if (
    /date.*(out of range|not within|invalid)|outside.*(period|financial year)|educational mode/i.test(
      e,
    )
  ) {
    return "Tally refused the voucher date. TallyPrime EDU only accepts certain dates; use the fixed-date option in Settings → Accounting, or check the company's financial year.";
  }
  if (/company.*(not (open|loaded|found))|could not find company|no company/i.test(e)) {
    return "The company isn't open in Tally. Open the company named in Settings → Accounting (exact spelling).";
  }
  if (/already exists|duplicate/i.test(e)) {
    return "A voucher with this number already exists in Tally. Check whether it was imported already, then mark it as synced.";
  }
  return `Tally rejected the voucher: ${e}`;
}

export type ExistsAnswer = "exists" | "absent" | "unknown";

function safeParse(raw: string): XmlElement | null {
  try {
    return parseXml(raw);
  } catch {
    return null;
  }
}

/** Interpret the voucher-exists export response. */
export function parseVoucherExistsResponse(
  raw: string | null | undefined,
  voucherNumber: string,
): ExistsAnswer {
  if (typeof raw !== "string" || raw.trim() === "") return "unknown";
  if (tagTexts(raw, "LINEERROR").length > 0 || tagNumber(raw, "STATUS") === 0) return "unknown";
  const root = safeParse(raw);
  if (!root) return "unknown";
  const numbers = findAll(root, "VOUCHERNUMBER").map((e) => e.text);
  if (numbers.includes(voucherNumber)) return "exists";
  const hasCollection = findAll(root, "COLLECTION").length > 0 || findAll(root, "DATA").length > 0;
  return hasCollection ? "absent" : "unknown";
}

export interface MasterList {
  names: string[];
  stockUnits: Record<string, string>;
}

/** Names from a masters export (ledgers, stock items, units). Null when unreadable. */
export function parseMastersResponse(
  raw: string | null | undefined,
  kind: "LEDGER" | "STOCKITEM" | "UNIT",
): MasterList | null {
  if (typeof raw !== "string") return null;
  const root = safeParse(raw);
  if (!root) return null;
  if (findAll(root, "COLLECTION").length === 0 && findAll(root, "DATA").length === 0) return null;
  const names: string[] = [];
  const stockUnits: Record<string, string> = {};
  for (const e of findAll(root, kind)) {
    const name = e.attrs.NAME ?? e.children.find((c) => c.name === "NAME")?.text ?? "";
    if (!name) continue;
    names.push(name);
    const unit = e.children.find((c) => c.name === "BASEUNITS")?.text;
    if (unit) stockUnits[name] = unit;
  }
  return { names, stockUnits };
}

/** Debtor closing balances (paise; positive = customer owes) [COULD]. */
export function parseOutstandingResponse(
  raw: string | null | undefined,
): Array<{ ledger: string; closingBalancePaise: number }> | null {
  if (typeof raw !== "string") return null;
  const root = safeParse(raw);
  if (!root) return null;
  const out: Array<{ ledger: string; closingBalancePaise: number }> = [];
  for (const e of findAll(root, "LEDGER")) {
    const name = e.attrs.NAME ?? "";
    const bal = e.children.find((c) => c.name === "CLOSINGBALANCE")?.text ?? "";
    if (!name || !bal) continue;
    try {
      // Tally shows debit balances as negative amounts.
      out.push({ ledger: name, closingBalancePaise: -parseRupees(bal) });
    } catch {
      continue;
    }
  }
  return out;
}
