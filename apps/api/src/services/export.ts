/**
 * "Export all data" (V-2.4): one ZIP of CSV files the owner can open in Excel or keep as a
 * backup, so the business is never locked in. Owner only (data.export). No password hashes,
 * session tokens or bridge keys; amounts in rupees with two decimals.
 */
import { bpToPercent, formatOrderNumber, istDate, toDecimalString } from "@tally/core";
import type { AppContext } from "../context.ts";
import type { Actor } from "../db/collections.ts";
import { audit } from "./audit.ts";
import { exportCustomers, exportItems, toCsv } from "./csv.ts";
import { getSettings } from "./settings.ts";
import { zip } from "./zip.ts";

const rupees = (paise: number | undefined) => (paise === undefined ? "" : toDecimalString(paise));
const ist = (at: Date | undefined) =>
  at ? new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 16).replace("T", " ") : "";
/** Audit rows kept in the export; the oldest beyond this stay in the database only. */
export const AUDIT_EXPORT_LIMIT = 50_000;

export async function exportAll(
  ctx: AppContext,
  actor: Actor,
): Promise<{ filename: string; data: Buffer }> {
  const now = ctx.clock.now();
  const [settings, customers, orders, receipts, adjustments, lists, items, users, auditRows] =
    await Promise.all([
      getSettings(ctx),
      ctx.col.customers.find({}, { projection: { displayName: 1 } }).toArray(),
      ctx.col.orders.find().sort({ number: 1 }).toArray(),
      ctx.col.receipts.find().sort({ createdAt: 1 }).toArray(),
      ctx.col.adjustments.find().sort({ createdAt: 1 }).toArray(),
      ctx.col.priceLists.find().sort({ name: 1 }).toArray(),
      ctx.col.items.find({}, { projection: { tallyName: 1 } }).toArray(),
      ctx.col.users.find().sort({ username: 1 }).toArray(),
      ctx.col.auditLog.find().sort({ at: -1 }).limit(AUDIT_EXPORT_LIMIT).toArray(),
    ]);
  const customerName = new Map(customers.map((c) => [c._id, c.displayName]));
  const itemName = new Map(items.map((i) => [i._id, i.tallyName]));

  const ordersCsv = toCsv([
    [
      "order",
      "placedAt",
      "customer",
      "tallyLedger",
      "source",
      "status",
      "fulfilment",
      "invoice",
      "invoiceDate",
      "dueDate",
      "taxable",
      "cgst",
      "sgst",
      "igst",
      "roundOff",
      "total",
      "tallySync",
      "customerNote",
      "reason",
    ],
    ...orders.map((o) => [
      formatOrderNumber(o.number),
      ist(o.createdAt),
      o.customer.displayName,
      o.customer.tallyLedgerName,
      o.source,
      o.status,
      o.fulfilment.state,
      o.invoice?.number ?? "",
      o.invoice?.date ?? "",
      o.invoice?.dueDate ?? "",
      rupees(o.pricing.totals.taxablePaise),
      rupees(o.pricing.totals.cgstPaise),
      rupees(o.pricing.totals.sgstPaise),
      rupees(o.pricing.totals.igstPaise),
      rupees(o.pricing.totals.roundOffPaise),
      rupees(o.pricing.totals.grandTotalPaise),
      o.sync?.state ?? "",
      o.customerNote ?? "",
      o.rejectReason ?? o.cancelReason ?? "",
    ]),
  ]);

  const linesCsv = toCsv([
    [
      "order",
      "tallyStockItem",
      "item",
      "hsn",
      "unit",
      "qty",
      "rate",
      "discountPercent",
      "gstPercent",
      "taxable",
      "total",
    ],
    ...orders.flatMap((o) =>
      o.pricing.lines.map((l) => [
        formatOrderNumber(o.number),
        l.tallyName,
        l.displayName,
        l.hsn,
        l.unit,
        l.qty,
        rupees(l.unitPricePaise),
        bpToPercent(l.discountBp),
        bpToPercent(l.gstRateBp),
        rupees(l.taxablePaise),
        rupees(l.totalPaise),
      ]),
    ),
  ]);

  const receiptsCsv = toCsv([
    [
      "receipt",
      "date",
      "customer",
      "amount",
      "mode",
      "reference",
      "status",
      "source",
      "allocations",
      "tallySync",
    ],
    ...receipts.map((r) => [
      r.number ?? "",
      r.date,
      customerName.get(r.customerId) ?? r.customerId,
      rupees(r.amountPaise),
      r.mode,
      r.reference ?? "",
      r.status,
      r.source,
      r.allocations.map((a) => `${a.invoiceNumber}:${rupees(a.amountPaise)}`).join(";"),
      r.sync?.state ?? "",
    ]),
  ]);

  const adjustmentsCsv = toCsv([
    ["date", "customer", "amount", "reason", "by"],
    ...adjustments.map((a) => [
      a.date,
      customerName.get(a.customerId) ?? a.customerId,
      rupees(a.amountPaise),
      a.reason,
      a.createdBy.name,
    ]),
  ]);

  const pricesCsv = toCsv([
    ["priceList", "tallyStockItem", "price"],
    ...lists.flatMap((l) =>
      Object.entries(l.prices).map(([itemId, paise]) => [
        l.name,
        itemName.get(itemId) ?? itemId,
        rupees(paise),
      ]),
    ),
  ]);

  const usersCsv = toCsv([
    ["username", "name", "role", "active", "phone"],
    ...users.map((u) => [u.username, u.name, u.role, u.active ? "yes" : "no", u.phone ?? ""]),
  ]);

  const auditCsv = toCsv([
    ["at", "who", "action", "entity", "entityId"],
    ...auditRows.map((a) => [ist(a.at), a.actor.name, a.action, a.entity.type, a.entity.id]),
  ]);

  const day = istDate(now);
  const readme = [
    `Tally Automation export — ${settings.business.name}`,
    `Made ${ist(now)} IST by ${actor.name}.`,
    "",
    "customers.csv and items.csv use the same columns as the Import CSV buttons, so they can be",
    "imported again. Amounts are in rupees. Times are IST.",
    "",
    `orders.csv ${orders.length} · order-lines.csv · receipts.csv ${receipts.length} · adjustments.csv ${adjustments.length}`,
    `price-lists.csv · users.csv (no passwords) · audit-log.csv (latest ${Math.min(auditRows.length, AUDIT_EXPORT_LIMIT)})`,
    "settings.json: business, invoicing, accounting and WhatsApp settings (no secrets are stored there).",
    "",
    "This file holds customer names, phone numbers and amounts. Keep it private.",
  ].join("\r\n");

  const data = zip(
    [
      { name: "README.txt", data: readme },
      { name: "customers.csv", data: await exportCustomers(ctx) },
      { name: "items.csv", data: await exportItems(ctx) },
      { name: "orders.csv", data: ordersCsv },
      { name: "order-lines.csv", data: linesCsv },
      { name: "receipts.csv", data: receiptsCsv },
      { name: "adjustments.csv", data: adjustmentsCsv },
      { name: "price-lists.csv", data: pricesCsv },
      { name: "users.csv", data: usersCsv },
      { name: "audit-log.csv", data: auditCsv },
      { name: "settings.json", data: JSON.stringify(settings, null, 2) },
    ],
    now,
  );
  await audit(
    ctx,
    actor,
    "data.export",
    { type: "settings", id: "export" },
    { meta: { bytes: data.length } },
  );
  return { filename: `tally-automation-export-${day}.zip`, data };
}
