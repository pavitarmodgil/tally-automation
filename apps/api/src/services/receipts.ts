/**
 * Collections: receipts (staff-recorded → confirmed; customer "I've paid" → pending
 * until staff confirm), allocation to invoices (oldest first by default), adjustments,
 * balances and ageing. A payment is never assumed.
 */
import { randomUUID } from "node:crypto";
import type { ClientSession } from "mongodb";
import {
  buildUpiLink,
  computeReceivables,
  istDate,
  isScopedToAssigned,
  renderDocNumber,
  seriesKey,
  suggestAllocation,
  suggestCreditHold,
  type IsoDate,
  type Paise,
  type ReceivablesSummary,
} from "@tally/core";
import { nextSeq, withTx, type AppContext } from "../context.ts";
import type { Actor, CustomerDoc, PaymentMode, ReceiptDoc, UserDoc } from "../db/collections.ts";
import { badRequest, conflict, notFound } from "../http/errors.ts";
import { audit } from "./audit.ts";
import { voucherDate } from "./orders.ts";
import { getSettings } from "./settings.ts";

interface CustomerLedger {
  customer: CustomerDoc;
  summary: ReceivablesSummary;
}

/** Receivables for one customer as of today (IST). */
export async function customerReceivables(
  ctx: AppContext,
  customer: CustomerDoc,
): Promise<ReceivablesSummary> {
  const [orders, receipts, adjustments] = await Promise.all([
    ctx.col.orders
      .find(
        { customerId: customer._id, status: "approved", invoice: { $exists: true } },
        { projection: { invoice: 1, "pricing.totals.grandTotalPaise": 1 } },
      )
      .toArray(),
    ctx.col.receipts.find({ customerId: customer._id, status: "confirmed" }).toArray(),
    ctx.col.adjustments.find({ customerId: customer._id }).toArray(),
  ]);
  return computeReceivables({
    openingBalancePaise: customer.openingBalancePaise,
    openingDate: customer.openingBalanceDate,
    invoices: orders.map((o) => ({
      id: o._id,
      number: o.invoice!.number,
      date: o.invoice!.date,
      dueDate: o.invoice!.dueDate,
      amountPaise: o.pricing.totals.grandTotalPaise,
    })),
    receipts: receipts.map((r) => ({
      id: r._id,
      date: r.date,
      amountPaise: r.amountPaise,
      allocations: r.allocations.map((a) => ({ invoiceId: a.orderId, amountPaise: a.amountPaise })),
    })),
    adjustments: adjustments.map((a) => ({ id: a._id, date: a.date, amountPaise: a.amountPaise })),
    asOf: istDate(ctx.clock.now()),
  });
}

/** Balances for every (or every assigned) customer, in four queries. */
export async function allReceivables(ctx: AppContext, user?: UserDoc): Promise<CustomerLedger[]> {
  const customerFilter = user && isScopedToAssigned(user.role) ? { salesmanId: user._id } : {};
  const customers = await ctx.col.customers.find(customerFilter).toArray();
  const ids = customers.map((c) => c._id);
  const [orders, receipts, adjustments] = await Promise.all([
    ctx.col.orders
      .find(
        { customerId: { $in: ids }, status: "approved", invoice: { $exists: true } },
        { projection: { customerId: 1, invoice: 1, "pricing.totals.grandTotalPaise": 1 } },
      )
      .toArray(),
    ctx.col.receipts.find({ customerId: { $in: ids }, status: "confirmed" }).toArray(),
    ctx.col.adjustments.find({ customerId: { $in: ids } }).toArray(),
  ]);
  const asOf = istDate(ctx.clock.now());
  const group = <T extends { customerId: string }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(r.customerId, [...(m.get(r.customerId) ?? []), r]);
    return m;
  };
  const o = group(orders);
  const r = group(receipts);
  const a = group(adjustments);
  return customers.map((customer) => ({
    customer,
    summary: computeReceivables({
      openingBalancePaise: customer.openingBalancePaise,
      openingDate: customer.openingBalanceDate,
      invoices: (o.get(customer._id) ?? []).map((x) => ({
        id: x._id,
        number: x.invoice!.number,
        date: x.invoice!.date,
        dueDate: x.invoice!.dueDate,
        amountPaise: x.pricing.totals.grandTotalPaise,
      })),
      receipts: (r.get(customer._id) ?? []).map((x) => ({
        id: x._id,
        date: x.date,
        amountPaise: x.amountPaise,
        allocations: x.allocations.map((al) => ({
          invoiceId: al.orderId,
          amountPaise: al.amountPaise,
        })),
      })),
      adjustments: (a.get(customer._id) ?? []).map((x) => ({
        id: x._id,
        date: x.date,
        amountPaise: x.amountPaise,
      })),
      asOf,
    }),
  }));
}

export interface ReceiptInput {
  customerId: string;
  amountPaise: Paise;
  mode: PaymentMode;
  date?: IsoDate | undefined;
  reference?: string | undefined;
  /** Explicit allocation; omitted → oldest open invoices first. */
  allocations?: Array<{ orderId: string; amountPaise: Paise }> | undefined;
  orderId?: string | undefined;
}

async function resolveAllocations(
  ctx: AppContext,
  customer: CustomerDoc,
  amountPaise: Paise,
  requested: ReceiptInput["allocations"],
): Promise<ReceiptDoc["allocations"]> {
  if (!requested) {
    const summary = await customerReceivables(ctx, customer);
    return suggestAllocation(summary.openItems, amountPaise).map((s) => ({
      orderId: s.invoiceId,
      invoiceNumber: s.number,
      amountPaise: s.amountPaise,
    }));
  }
  const total = requested.reduce((s, a) => s + a.amountPaise, 0);
  if (total > amountPaise) throw badRequest("Allocations add up to more than the payment.");
  const orders = await ctx.col.orders
    .find({
      _id: { $in: requested.map((a) => a.orderId) },
      customerId: customer._id,
      status: "approved",
    })
    .toArray();
  const byId = new Map(orders.map((o) => [o._id, o]));
  return requested
    .filter((a) => a.amountPaise > 0)
    .map((a) => {
      const order = byId.get(a.orderId);
      if (!order?.invoice)
        throw badRequest("Payments can only be allocated to this customer's invoices.");
      return {
        orderId: a.orderId,
        invoiceNumber: order.invoice.number,
        amountPaise: a.amountPaise,
      };
    });
}

/** Allocate the receipt number and (Tally mode) queue a receipt voucher, inside a transaction. */
async function confirmInTx(
  ctx: AppContext,
  session: ClientSession,
  receipt: ReceiptDoc,
  actor: Actor,
  isNew: boolean,
): Promise<ReceiptDoc> {
  const settings = await getSettings(ctx);
  const now = ctx.clock.now();
  const seq = await nextSeq(ctx, seriesKey("receipt", receipt.date), session);
  const number = renderDocNumber(
    { format: settings.invoicing.receiptFormat, prefix: settings.invoicing.receiptPrefix },
    receipt.date,
    seq,
  );
  const tally = settings.accounting.mode === "tally";
  const jobId = tally ? randomUUID() : undefined;
  const updated: ReceiptDoc = {
    ...receipt,
    number,
    status: "confirmed",
    confirmedBy: actor,
    confirmedAt: now,
    sync: { state: tally ? "queued" : "not_applicable", jobId, updatedAt: now },
    updatedAt: now,
  };
  if (isNew) {
    await ctx.col.receipts.insertOne(updated, { session });
  } else {
    const r = await ctx.col.receipts.replaceOne({ _id: receipt._id, status: "pending" }, updated, {
      session,
    });
    if (r.matchedCount === 0) throw conflict("NOT_PENDING", "This payment was already handled.");
  }
  if (tally && jobId) {
    await ctx.col.syncJobs.insertOne(
      {
        _id: jobId,
        kind: "receipt",
        refId: receipt._id,
        docNumber: number,
        docDate: voucherDate(settings, receipt.date),
        state: "queued",
        attempts: 0,
        nextAttemptAt: now,
        verifyBeforePost: false,
        log: [],
        createdAt: now,
        updatedAt: now,
      },
      { session },
    );
  }
  await audit(
    ctx,
    actor,
    "receipt.confirm",
    { type: "receipt", id: receipt._id },
    {
      meta: { number, amountPaise: receipt.amountPaise, mode: receipt.mode },
      session,
    },
  );
  return updated;
}

/** Staff / salesman / delivery records a payment: confirmed immediately. */
export async function recordReceipt(
  ctx: AppContext,
  actor: Actor,
  input: ReceiptInput,
  source: ReceiptDoc["source"] = "staff",
): Promise<ReceiptDoc> {
  if (input.amountPaise <= 0) throw badRequest("Amount must be more than zero.");
  const customer = await ctx.col.customers.findOne({ _id: input.customerId });
  if (!customer) throw notFound("Customer");
  const allocations = await resolveAllocations(ctx, customer, input.amountPaise, input.allocations);
  const now = ctx.clock.now();
  const draft: ReceiptDoc = {
    _id: randomUUID(),
    customerId: customer._id,
    amountPaise: input.amountPaise,
    mode: input.mode,
    date: input.date ?? istDate(now),
    reference: input.reference,
    allocations,
    status: "pending",
    source,
    orderId: input.orderId,
    createdBy: actor,
    sync: null,
    createdAt: now,
    updatedAt: now,
  };
  const receipt = await withTx(ctx, (session) => confirmInTx(ctx, session, draft, actor, true));
  ctx.events.emit({ type: "receipt.confirmed", receiptId: receipt._id });
  return receipt;
}

/** Customer taps "I've paid": a pending receipt staff must confirm. */
export async function claimPayment(
  ctx: AppContext,
  customer: CustomerDoc,
  input: { amountPaise: Paise; utr: string; orderIds?: string[] | undefined },
): Promise<ReceiptDoc> {
  const duplicate = await ctx.col.receipts.findOne({
    customerId: customer._id,
    reference: input.utr,
    status: { $in: ["pending", "confirmed"] },
  });
  if (duplicate) throw conflict("DUPLICATE_UTR", "We already have a payment with this UTR.");
  const now = ctx.clock.now();
  const actor: Actor = { kind: "customer", id: customer._id, name: customer.displayName };
  let allocations: ReceiptDoc["allocations"] = [];
  if (input.orderIds?.length) {
    const summary = await customerReceivables(ctx, customer);
    const open = summary.openItems.filter(
      (i) => i.kind === "invoice" && input.orderIds!.includes(i.id),
    );
    allocations = suggestAllocation(open, input.amountPaise).map((s) => ({
      orderId: s.invoiceId,
      invoiceNumber: s.number,
      amountPaise: s.amountPaise,
    }));
  }
  const receipt: ReceiptDoc = {
    _id: randomUUID(),
    customerId: customer._id,
    amountPaise: input.amountPaise,
    mode: "upi",
    date: istDate(now),
    reference: input.utr,
    allocations,
    status: "pending",
    source: "customer",
    createdBy: actor,
    sync: null,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.col.receipts.insertOne(receipt);
  ctx.events.emit({ type: "receipt.pending", receiptId: receipt._id });
  return receipt;
}

export async function confirmReceipt(
  ctx: AppContext,
  actor: Actor,
  id: string,
  patch: {
    amountPaise?: Paise | undefined;
    date?: IsoDate | undefined;
    allocations?: ReceiptInput["allocations"];
  } = {},
): Promise<ReceiptDoc> {
  const receipt = await ctx.col.receipts.findOne({ _id: id });
  if (!receipt) throw notFound("Receipt");
  if (receipt.status !== "pending")
    throw conflict("NOT_PENDING", "This payment was already handled.");
  const customer = await ctx.col.customers.findOne({ _id: receipt.customerId });
  if (!customer) throw notFound("Customer");
  const amountPaise = patch.amountPaise ?? receipt.amountPaise;
  const allocations =
    patch.allocations || receipt.allocations.length === 0
      ? await resolveAllocations(ctx, customer, amountPaise, patch.allocations)
      : receipt.allocations;
  const confirmed = await withTx(ctx, (session) =>
    confirmInTx(
      ctx,
      session,
      { ...receipt, amountPaise, date: patch.date ?? receipt.date, allocations },
      actor,
      false,
    ),
  );
  ctx.events.emit({ type: "receipt.confirmed", receiptId: id });
  return confirmed;
}

export async function rejectReceipt(
  ctx: AppContext,
  actor: Actor,
  id: string,
  reason: string,
): Promise<ReceiptDoc> {
  const updated = await ctx.col.receipts.findOneAndUpdate(
    { _id: id, status: "pending" },
    { $set: { status: "rejected", rejectReason: reason, updatedAt: ctx.clock.now() } },
    { returnDocument: "after" },
  );
  if (!updated) throw conflict("NOT_PENDING", "This payment was already handled.");
  await audit(ctx, actor, "receipt.reject", { type: "receipt", id }, { meta: { reason } });
  return updated;
}

export async function createAdjustment(
  ctx: AppContext,
  actor: Actor,
  input: { customerId: string; amountPaise: Paise; reason: string; date?: IsoDate | undefined },
) {
  if (input.amountPaise === 0) throw badRequest("Amount can't be zero.");
  if (!(await ctx.col.customers.findOne({ _id: input.customerId }))) throw notFound("Customer");
  const now = ctx.clock.now();
  const doc = {
    _id: randomUUID(),
    customerId: input.customerId,
    amountPaise: input.amountPaise,
    reason: input.reason,
    date: input.date ?? istDate(now),
    createdBy: actor,
    createdAt: now,
  };
  await ctx.col.adjustments.insertOne(doc);
  await audit(
    ctx,
    actor,
    "adjustment.create",
    { type: "customer", id: input.customerId },
    {
      meta: { amountPaise: input.amountPaise, reason: input.reason },
    },
  );
  return doc;
}

/** UPI payment request for a customer's balance or one invoice. */
export async function paymentRequest(
  ctx: AppContext,
  customer: CustomerDoc,
  options: { orderId?: string | undefined } = {},
): Promise<{ amountPaise: Paise; note: string; link: string | null; reason?: string }> {
  const settings = await getSettings(ctx);
  const summary = await customerReceivables(ctx, customer);
  let amountPaise = summary.balancePaise;
  let note = "Balance";
  if (options.orderId) {
    const item = summary.openItems.find((i) => i.id === options.orderId);
    if (!item) throw notFound("Open invoice");
    amountPaise = item.openPaise;
    note = item.number;
  }
  if (!settings.collections.upiVpa) {
    return {
      amountPaise,
      note,
      link: null,
      reason: "UPI payments aren't set up yet. Please pay by your usual method.",
    };
  }
  if (amountPaise <= 0)
    return { amountPaise, note, link: null, reason: "Nothing to pay right now." };
  return {
    amountPaise,
    note,
    link: buildUpiLink({
      vpa: settings.collections.upiVpa,
      payeeName: settings.collections.upiPayeeName ?? settings.business.name,
      amountPaise,
      note,
    }),
  };
}

export function creditHoldSuggestion(
  summary: ReceivablesSummary,
  customer: CustomerDoc,
  overdueDays: number,
) {
  return suggestCreditHold(summary, {
    overdueDaysThreshold: overdueDays,
    creditLimitPaise: customer.creditLimitPaise,
  });
}
