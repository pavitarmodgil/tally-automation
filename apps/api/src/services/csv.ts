/**
 * CSV import/export for customers and items (RFC 4180; our own small parser/writer).
 * Exports neutralise spreadsheet formulas (cells starting with = + - @) to prevent CSV injection.
 */
import { parseRupees, percentToBp, toDecimalString, bpToPercent } from "@tally/core";
import { ZodError } from "zod";
import type { AppContext } from "../context.ts";
import type { Actor, CustomerDoc, ItemDoc } from "../db/collections.ts";
import { AppError } from "../http/errors.ts";
import { createItem, ItemInput, updateItem } from "./catalog.ts";
import { createCustomer, CustomerInput, updateCustomer } from "./customers.ts";

export function csvCell(value: unknown): string {
  let s = value === undefined || value === null ? "" : String(value);
  // Cells made only of digits, signs and separators (amounts, phone lists) can't hold a formula.
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?[\d.,;\s+]+$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: unknown[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let i = 0;
  let quoted = false;
  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      field = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      if (ch === "\r" && src[i + 1] === "\n") i++;
    } else {
      field += ch;
    }
    i++;
  }
  if (quoted) throw new AppError(400, "BAD_CSV", "The CSV has an unclosed quote.");
  row.push(field);
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

function records(text: string): Array<Record<string, string>> {
  const [header, ...rows] = parseCsv(text);
  if (!header) return [];
  const keys = header.map((h) => h.trim().toLowerCase());
  // Undo our own export neutralisation ("'=…") so files round-trip.
  return rows.map((r) =>
    Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? "").trim().replace(/^'(?=[=+\-@])/, "")])),
  );
}

const yes = (v: string | undefined, fallback: boolean) =>
  v === undefined || v === "" ? fallback : /^(y|yes|true|1)$/i.test(v);
const optional = (v: string | undefined) => (v === undefined || v === "" ? undefined : v);
const list = (v: string | undefined) =>
  v
    ? v
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

export interface ImportReport {
  dryRun: boolean;
  created: number;
  updated: number;
  errors: Array<{ row: number; message: string }>;
}

function rowError(err: unknown): string {
  if (err instanceof ZodError)
    return err.issues.map((i) => `${i.path.join(".") || "row"}: ${i.message}`).join("; ");
  return (err as Error).message;
}

// ── Customers ────────────────────────────────────────────────────────────────

export const CUSTOMER_COLUMNS = [
  "displayName",
  "tallyLedgerName",
  "phones",
  "gstin",
  "stateCode",
  "registrationType",
  "address",
  "priceList",
  "salesman",
  "creditDays",
  "creditLimit",
  "creditHold",
  "openingBalance",
  "openingBalanceDate",
  "optedOut",
  "active",
  "notes",
];

export async function exportCustomers(ctx: AppContext): Promise<string> {
  const [customers, lists, users] = await Promise.all([
    ctx.col.customers.find().sort({ displayName: 1 }).toArray(),
    ctx.col.priceLists.find().toArray(),
    ctx.col.users.find().toArray(),
  ]);
  const listName = new Map(lists.map((l) => [l._id, l.name]));
  const userName = new Map(users.map((u) => [u._id, u.username]));
  const rows = customers.map((c: CustomerDoc) => [
    c.displayName,
    c.tallyLedgerName,
    c.phones.join(";"),
    c.gstin ?? "",
    c.stateCode,
    c.registrationType,
    c.address ?? "",
    c.priceListId ? (listName.get(c.priceListId) ?? "") : "",
    c.salesmanId ? (userName.get(c.salesmanId) ?? "") : "",
    c.creditDays,
    c.creditLimitPaise !== undefined ? toDecimalString(c.creditLimitPaise) : "",
    c.creditHold ? "yes" : "no",
    toDecimalString(c.openingBalancePaise),
    c.openingBalanceDate,
    c.optedOut ? "yes" : "no",
    c.active ? "yes" : "no",
    c.notes ?? "",
  ]);
  return toCsv([CUSTOMER_COLUMNS, ...rows]);
}

export async function importCustomers(
  ctx: AppContext,
  actor: Actor,
  text: string,
  dryRun: boolean,
): Promise<ImportReport> {
  const report: ImportReport = { dryRun, created: 0, updated: 0, errors: [] };
  const [lists, users] = await Promise.all([
    ctx.col.priceLists.find().toArray(),
    ctx.col.users.find({ role: "salesman" }).toArray(),
  ]);
  const listId = new Map(lists.map((l) => [l.name.toLowerCase(), l._id]));
  const userId = new Map(users.map((u) => [u.username, u._id]));
  const rows = records(text);
  for (const [i, r] of rows.entries()) {
    const rowNo = i + 2;
    try {
      const priceListName = optional(r.pricelist);
      const salesman = optional(r.salesman);
      if (priceListName && !listId.has(priceListName.toLowerCase()))
        throw new Error(`Unknown price list "${priceListName}"`);
      if (salesman && !userId.has(salesman.toLowerCase()))
        throw new Error(`Unknown salesman "${salesman}"`);
      const input = CustomerInput.parse({
        displayName: r.displayname,
        tallyLedgerName: r.tallyledgername,
        phones: list(r.phones),
        gstin: optional(r.gstin),
        stateCode: optional(r.statecode),
        registrationType: optional(r.registrationtype),
        address: optional(r.address),
        priceListId: priceListName ? listId.get(priceListName.toLowerCase()) : undefined,
        salesmanId: salesman ? userId.get(salesman.toLowerCase()) : undefined,
        creditDays: r.creditdays ? Number(r.creditdays) : undefined,
        creditLimitPaise: r.creditlimit ? parseRupees(r.creditlimit) : undefined,
        creditHold: yes(r.credithold, false),
        openingBalancePaise: r.openingbalance ? parseRupees(r.openingbalance) : 0,
        openingBalanceDate: optional(r.openingbalancedate),
        optedOut: yes(r.optedout, false),
        active: yes(r.active, true),
        notes: optional(r.notes),
      });
      const existing = await ctx.col.customers.findOne({ tallyLedgerName: input.tallyLedgerName });
      if (!dryRun) {
        if (existing) await updateCustomer(ctx, actor, existing._id, input);
        else await createCustomer(ctx, actor, input);
      }
      if (existing) report.updated++;
      else report.created++;
    } catch (err) {
      report.errors.push({ row: rowNo, message: rowError(err) });
    }
  }
  return report;
}

// ── Items ────────────────────────────────────────────────────────────────────

export const ITEM_COLUMNS = [
  "tallyName",
  "displayName",
  "category",
  "aliases",
  "hsn",
  "gstRate",
  "unit",
  "packSize",
  "packLabel",
  "unitName",
  "moq",
  "step",
  "maxQty",
  "basePrice",
  "active",
  "outOfStock",
  "sortOrder",
];

export async function exportItems(ctx: AppContext): Promise<string> {
  const [items, categories] = await Promise.all([
    ctx.col.items.find().sort({ sortOrder: 1, displayName: 1 }).toArray(),
    ctx.col.categories.find().toArray(),
  ]);
  const cat = new Map(categories.map((c) => [c._id, c.name]));
  const rows = items.map((i: ItemDoc) => [
    i.tallyName,
    i.displayName,
    i.categoryId ? (cat.get(i.categoryId) ?? "") : "",
    i.aliases.join(";"),
    i.hsn,
    bpToPercent(i.gstRateBp),
    i.unit,
    i.packSize ?? "",
    i.packLabel ?? "",
    i.unitName ?? "",
    i.moq,
    i.step,
    i.maxQty ?? "",
    toDecimalString(i.basePricePaise),
    i.active ? "yes" : "no",
    i.outOfStock ? "yes" : "no",
    i.sortOrder,
  ]);
  return toCsv([ITEM_COLUMNS, ...rows]);
}

export async function importItems(
  ctx: AppContext,
  actor: Actor,
  text: string,
  dryRun: boolean,
): Promise<ImportReport> {
  const report: ImportReport = { dryRun, created: 0, updated: 0, errors: [] };
  const categories = await ctx.col.categories.find().toArray();
  const catId = new Map(categories.map((c) => [c.name.toLowerCase(), c._id]));
  for (const [i, r] of records(text).entries()) {
    try {
      const category = optional(r.category);
      if (category && !catId.has(category.toLowerCase()))
        throw new Error(`Unknown category "${category}"`);
      const num = (v: string | undefined) => (v ? Number(v) : undefined);
      const input = ItemInput.parse({
        tallyName: r.tallyname,
        displayName: r.displayname,
        categoryId: category ? catId.get(category.toLowerCase()) : undefined,
        aliases: list(r.aliases),
        hsn: r.hsn,
        gstRateBp: r.gstrate ? percentToBp(r.gstrate) : undefined,
        unit: r.unit,
        packSize: num(r.packsize),
        packLabel: optional(r.packlabel),
        unitName: optional(r.unitname),
        moq: num(r.moq),
        step: num(r.step),
        maxQty: num(r.maxqty),
        basePricePaise: r.baseprice ? parseRupees(r.baseprice) : undefined,
        active: yes(r.active, true),
        outOfStock: yes(r.outofstock, false),
        sortOrder: num(r.sortorder),
      });
      const existing = await ctx.col.items.findOne({ tallyName: input.tallyName });
      if (!dryRun) {
        if (existing) await updateItem(ctx, actor, existing._id, input);
        else await createItem(ctx, actor, input);
      }
      if (existing) report.updated++;
      else report.created++;
    } catch (err) {
      report.errors.push({ row: i + 2, message: rowError(err) });
    }
  }
  return report;
}
