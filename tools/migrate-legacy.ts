/**
 * Migrate the legacy database (customers, items, orders) into the new one.
 *
 *   node tools/migrate-legacy.ts            # dry run (default): reports only
 *   node tools/migrate-legacy.ts --apply    # writes to MONGO_DB_NAME
 *
 * - Reads LEGACY_MONGO_URI (+ LEGACY_DB_NAME); never writes to the legacy database.
 * - Idempotent: customers upsert by phone, items by Tally name, orders by legacy id.
 * - Legacy orders arrive as history (`legacy: true`), with `finalPrice` treated as
 *   GST-inclusive. Sent orders become approved + synced with their old voucher number;
 *   pending orders (never in Tally) become cancelled history so they don't enter review.
 * Running it against Atlas is an owner action (docs/OWNER_CHECKLIST.md).
 */
import { parseArgs } from "node:util";
import type { Db } from "mongodb";
import {
  computeLineTax,
  computeTotals,
  istDate,
  normalizePhone,
  parseRupees,
  type QuoteLine,
} from "@tally/core";
import {
  FIRST_ORDER_NUMBER,
  ORDER_COUNTER,
  collections,
  connectMongo,
  ensureIndexes,
  loadEnvFile,
  type Actor,
  type CustomerDoc,
  type ItemDoc,
  type OrderDoc,
} from "@tally/api";

interface LegacyCustomer {
  phone?: string;
  name?: string;
}
interface LegacyItem {
  name?: string;
  rate?: number;
  gst?: number;
  unit?: string;
}
interface LegacyOrder {
  _id: { toHexString(): string } | string;
  customer?: string;
  phone?: string;
  items?: Array<{ name?: string; qty?: number; finalPrice?: number }>;
  status?: string;
  voucherNumber?: string;
  createdAt?: Date;
  sentAt?: Date;
}

export interface MigrationReport {
  apply: boolean;
  customers: { created: number; existing: number; skipped: string[] };
  items: { created: number; existing: number; needHsn: string[] };
  orders: { created: number; existing: number; skipped: string[] };
}

const ACTOR: Actor = { kind: "system", id: "migrate-legacy", name: "Legacy migration" };

/** "Kulfi_Punjabi_60ml" → "Kulfi Punjabi 60ml" */
export function displayFromTallyName(name: string): string {
  return name
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

export async function migrateLegacy(
  legacy: Db,
  target: Db,
  options: { apply: boolean; now?: Date; companyStateCode?: string },
): Promise<MigrationReport> {
  const now = options.now ?? new Date();
  const col = collections(target);
  if (options.apply) await ensureIndexes(col);
  const stateCode = options.companyStateCode ?? "27";
  const report: MigrationReport = {
    apply: options.apply,
    customers: { created: 0, existing: 0, skipped: [] },
    items: { created: 0, existing: 0, needHsn: [] },
    orders: { created: 0, existing: 0, skipped: [] },
  };

  // Customers: legacy keyed by 10-digit phone; several phones could share one name.
  const byName = new Map<string, CustomerDoc>();
  for (const c of await legacy.collection<LegacyCustomer>("customers").find().toArray()) {
    const phone = normalizePhone(c.phone ?? "");
    const name = (c.name ?? "").trim();
    if (!phone || !name) {
      report.customers.skipped.push(`${c.name ?? "?"} (${c.phone ? "invalid phone" : "no phone"})`);
      continue;
    }
    const existing =
      (await col.customers.findOne({ phones: phone })) ??
      byName.get(name) ??
      (await col.customers.findOne({ tallyLedgerName: name }));
    if (existing) {
      report.customers.existing++;
      if (!existing.phones.includes(phone)) {
        existing.phones.push(phone);
        if (options.apply)
          await col.customers.updateOne({ _id: existing._id }, { $addToSet: { phones: phone } });
      }
      byName.set(name, existing);
      continue;
    }
    const doc: CustomerDoc = {
      _id: `legacy-c-${phone.slice(1)}`,
      displayName: name,
      tallyLedgerName: name,
      phones: [phone],
      stateCode,
      registrationType: "unregistered",
      creditDays: 15,
      creditHold: false,
      openingBalancePaise: 0,
      openingBalanceDate: istDate(now),
      itemPrices: {},
      optedOut: false,
      active: true,
      notes: "Imported from the legacy system. Add GSTIN and state if registered.",
      createdAt: now,
      updatedAt: now,
    };
    if (options.apply) await col.customers.insertOne(doc);
    byName.set(name, doc);
    report.customers.created++;
  }

  // Items: legacy items.json shape { name, rate (ex-GST ₹), gst (%), unit }.
  const items = new Map<string, ItemDoc>();
  for (const i of await legacy.collection<LegacyItem>("items").find().toArray()) {
    if (!i.name || i.rate === undefined || i.gst === undefined || !i.unit) continue;
    const existing = await col.items.findOne({ tallyName: i.name });
    if (existing) {
      report.items.existing++;
      items.set(i.name, existing);
      continue;
    }
    const doc: ItemDoc = {
      _id: `legacy-i-${Buffer.from(i.name).toString("hex").slice(0, 40)}`,
      tallyName: i.name,
      displayName: displayFromTallyName(i.name),
      aliases: [],
      hsn: "0000",
      gstRateBp: parseRupees(i.gst),
      unit: i.unit,
      moq: 1,
      step: 1,
      basePricePaise: parseRupees(i.rate),
      active: true,
      outOfStock: false,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    };
    if (options.apply) await col.items.insertOne(doc);
    items.set(i.name, doc);
    report.items.created++;
    report.items.needHsn.push(i.name);
  }

  // Orders as history.
  let nextNumber: number | null = null;
  for (const o of await legacy
    .collection<LegacyOrder>("orders")
    .find()
    .sort({ createdAt: 1 })
    .toArray()) {
    const legacyId = typeof o._id === "string" ? o._id : o._id.toHexString();
    const id = `legacy-o-${legacyId}`;
    if (await col.orders.findOne({ _id: id })) {
      report.orders.existing++;
      continue;
    }
    const customer = byName.get((o.customer ?? "").trim());
    const phone = normalizePhone(o.phone ?? "");
    if (!customer) {
      report.orders.skipped.push(`${legacyId}: unknown customer "${o.customer ?? ""}"`);
      continue;
    }
    const lines: QuoteLine[] = [];
    let problem: string | null = null;
    for (const l of o.items ?? []) {
      const item = items.get(l.name ?? "");
      if (!item || !l.qty || l.finalPrice === undefined) {
        problem = `unknown item "${l.name ?? ""}"`;
        break;
      }
      const unitPricePaise = parseRupees(l.finalPrice);
      lines.push({
        itemId: item._id,
        tallyName: item.tallyName,
        displayName: item.displayName,
        hsn: item.hsn,
        unit: item.unit,
        qty: l.qty,
        unitPricePaise,
        priceSource: "base",
        discountBp: 0,
        gstRateBp: item.gstRateBp,
        ...computeLineTax({
          unitPricePaise,
          qty: l.qty,
          discountBp: 0,
          gstRateBp: item.gstRateBp,
          basis: "inclusive",
          interstate: false,
        }),
      });
    }
    if (problem || lines.length === 0) {
      report.orders.skipped.push(`${legacyId}: ${problem ?? "no lines"}`);
      continue;
    }
    if (nextNumber === null) {
      const counter = await col.counters.findOne({ _id: ORDER_COUNTER });
      nextNumber = Math.max(counter?.seq ?? FIRST_ORDER_NUMBER - 1, FIRST_ORDER_NUMBER - 1) + 1;
    }
    const totals = computeTotals(lines, false);
    const createdAt = o.createdAt ?? now;
    const sent = o.status === "sent";
    const date = istDate(o.sentAt ?? createdAt);
    const order: OrderDoc = {
      _id: id,
      number: nextNumber,
      customerId: customer._id,
      customer: {
        displayName: customer.displayName,
        tallyLedgerName: customer.tallyLedgerName,
        stateCode: customer.stateCode,
        registrationType: customer.registrationType,
      },
      source: "legacy",
      contactPhone: phone ?? undefined,
      createdBy: ACTOR,
      status: sent ? "approved" : "cancelled",
      sync: { state: sent ? "synced" : "cancelled", updatedAt: now },
      fulfilment: { state: sent ? "delivered" : "pending" },
      lines: lines.map((l) => ({ itemId: l.itemId, qty: l.qty })),
      pricing: {
        basis: "inclusive",
        interstate: false,
        companyStateCode: stateCode,
        customerStateCode: customer.stateCode,
        roundOff: false,
        lines,
        totals,
        fingerprint: "legacy",
      },
      invoice:
        sent && o.voucherNumber
          ? { number: o.voucherNumber, fy: "legacy", seq: 0, date, dueDate: date }
          : undefined,
      cancelReason: sent
        ? undefined
        : "Legacy order that was never sent to Tally (imported as history).",
      creditHold: false,
      edits: [],
      history: [
        { at: createdAt, actor: ACTOR, action: "placed", note: "Imported from the legacy system" },
      ],
      legacy: true,
      createdAt,
      updatedAt: now,
      approvedAt: sent ? (o.sentAt ?? createdAt) : undefined,
    };
    if (options.apply) {
      await col.orders.insertOne(order);
      await col.counters.updateOne(
        { _id: ORDER_COUNTER },
        { $max: { seq: nextNumber } },
        { upsert: true },
      );
    }
    nextNumber++;
    report.orders.created++;
  }
  if (options.apply) {
    await col.auditLog.insertOne({
      _id: `migration-${now.getTime()}`,
      at: now,
      actor: ACTOR,
      action: "migration.legacy",
      entity: { type: "system", id: "legacy" },
      meta: {
        customers: report.customers.created,
        items: report.items.created,
        orders: report.orders.created,
      },
    });
  }
  return report;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { apply: { type: "boolean", default: false } } });
  loadEnvFile();
  const legacyUri = process.env.LEGACY_MONGO_URI;
  const targetUri = process.env.MONGO_URI;
  if (!legacyUri || !targetUri) {
    console.error("Set LEGACY_MONGO_URI and MONGO_URI (repo-root .env).");
    process.exit(2);
  }
  const legacy = await connectMongo(legacyUri, process.env.LEGACY_DB_NAME ?? "test");
  const target = await connectMongo(targetUri, process.env.MONGO_DB_NAME ?? "tally_automation");
  try {
    const report = await migrateLegacy(legacy.db, target.db, { apply: values.apply });
    console.log(JSON.stringify(report, null, 2));
    if (!values.apply) console.log("\nDry run only. Re-run with --apply to write.");
  } finally {
    await legacy.client.close();
    await target.client.close();
  }
}

if (import.meta.main) {
  main().catch((err: unknown) => {
    console.error((err as Error).message);
    process.exit(1);
  });
}
