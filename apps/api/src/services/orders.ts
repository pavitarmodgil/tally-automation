/**
 * Orders: placement (customer and staff), edits, approval with invoice numbering,
 * rejection, cancellation and fulfilment. State changes follow the core state machines
 * and are recorded in the order's append-only history.
 */
import { randomUUID } from "node:crypto";
import type { ClientSession } from "mongodb";
import {
  canChangeFulfilment,
  canChangeStatus,
  canCustomerCancel,
  canEditLines,
  can,
  diffQuotes,
  dueDateFor,
  fyLabel,
  isScopedToAssigned,
  istDate,
  istStartOfDay,
  renderDocNumber,
  seriesKey,
  transitionErrorMessage,
  type CartLine,
  type FulfilmentState,
  type IsoDate,
  type Quote,
} from "@tally/core";
import { nextSeq, withTx, type AppContext } from "../context.ts";
import type { Actor, CustomerDoc, OrderDoc, OrderEdit, UserDoc } from "../db/collections.ts";
import {
  type AppError,
  badRequest,
  conflict,
  forbidden,
  notFound,
  unprocessable,
} from "../http/errors.ts";
import type { Settings } from "../settings.ts";
import { audit } from "./audit.ts";
import { canAccessCustomer, escapeRegex } from "./customers.ts";
import { customerQuoteView, quoteFor } from "./quotes.ts";
import { getSettings } from "./settings.ts";

export const ORDER_COUNTER = "order";
export const FIRST_ORDER_NUMBER = 1001;

export function snapshotCustomer(c: CustomerDoc): OrderDoc["customer"] {
  return {
    displayName: c.displayName,
    tallyLedgerName: c.tallyLedgerName,
    gstin: c.gstin,
    stateCode: c.stateCode,
    registrationType: c.registrationType,
    address: c.address,
    salesmanId: c.salesmanId,
  };
}

function pricingSnapshot(q: Quote): OrderDoc["pricing"] {
  return {
    basis: q.basis,
    interstate: q.interstate,
    companyStateCode: q.companyStateCode,
    customerStateCode: q.customerStateCode,
    roundOff: q.roundOff,
    lines: q.lines,
    totals: q.totals,
    fingerprint: q.fingerprint,
  };
}

async function nextOrderNumber(ctx: AppContext): Promise<number> {
  await ctx.col.counters.updateOne(
    { _id: ORDER_COUNTER },
    { $setOnInsert: { seq: FIRST_ORDER_NUMBER - 1 } },
    { upsert: true },
  );
  return nextSeq(ctx, ORDER_COUNTER);
}

function quoteProblem(q: Quote): AppError {
  return unprocessable("QUOTE_INVALID", q.issues[0]?.message ?? "This order can't be placed.", {
    issues: q.issues,
    quote: customerQuoteView(q),
  });
}

export interface PlaceInput {
  lines: CartLine[];
  /** Fingerprint of the quote the customer saw; a mismatch returns 409 with the new quote. */
  fingerprint?: string | undefined;
  idempotencyKey?: string | undefined;
  customerNote?: string | undefined;
  internalNote?: string | undefined;
  requestedDate?: IsoDate | undefined;
  contactPhone?: string | undefined;
  source: OrderDoc["source"];
}

async function insertOrder(
  ctx: AppContext,
  actor: Actor,
  customer: CustomerDoc,
  input: PlaceInput,
  quote: Quote,
): Promise<{ order: OrderDoc; created: boolean }> {
  if (input.idempotencyKey) {
    const existing = await ctx.col.orders.findOne({
      customerId: customer._id,
      idempotencyKey: input.idempotencyKey,
    });
    if (existing) return { order: existing, created: false };
  }
  const now = ctx.clock.now();
  const order: OrderDoc = {
    _id: randomUUID(),
    number: await nextOrderNumber(ctx),
    customerId: customer._id,
    customer: snapshotCustomer(customer),
    source: input.source,
    contactPhone: input.contactPhone,
    idempotencyKey: input.idempotencyKey,
    createdBy: actor,
    status: "placed",
    sync: null,
    fulfilment: { state: "pending" },
    lines: quote.lines.map((l) => ({
      itemId: l.itemId,
      qty: l.qty,
      ...(l.discountBp ? { discountBp: l.discountBp } : {}),
    })),
    pricing: pricingSnapshot(quote),
    customerNote: input.customerNote,
    internalNote: input.internalNote,
    requestedDate: input.requestedDate,
    creditHold: customer.creditHold,
    edits: [],
    history: [{ at: now, actor, action: "placed" }],
    createdAt: now,
    updatedAt: now,
  };
  try {
    await ctx.col.orders.insertOne(order);
  } catch (err) {
    if ((err as { code?: number }).code === 11000 && input.idempotencyKey) {
      const existing = await ctx.col.orders.findOne({
        customerId: customer._id,
        idempotencyKey: input.idempotencyKey,
      });
      if (existing) return { order: existing, created: false };
    }
    throw err;
  }
  ctx.events.emit({ type: "order.placed", orderId: order._id });
  return { order, created: true };
}

/**
 * Customer submit: the server re-prices; any difference from the quote the customer saw
 * returns 409 with the new quote (no silent price changes). Idempotent per customer + key.
 */
export async function placeCustomerOrder(
  ctx: AppContext,
  customer: CustomerDoc,
  input: PlaceInput,
): Promise<{ order: OrderDoc; created: boolean }> {
  const actor: Actor = { kind: "customer", id: customer._id, name: customer.displayName };
  if (input.idempotencyKey) {
    const existing = await ctx.col.orders.findOne({
      customerId: customer._id,
      idempotencyKey: input.idempotencyKey,
    });
    if (existing) return { order: existing, created: false };
  }
  const settings = await getSettings(ctx);
  const quote = await quoteFor(ctx, customer, input.lines, { allowDiscount: false, settings });
  if (!quote.ok) throw quoteProblem(quote);
  if (input.fingerprint !== undefined && input.fingerprint !== quote.fingerprint) {
    throw conflict(
      "PRICE_CHANGED",
      "Prices changed since you last looked. Please check the new total.",
      {
        quote: customerQuoteView(quote),
      },
    );
  }
  return insertOrder(ctx, actor, customer, input, quote);
}

/** Staff or salesman creates an order on behalf of a customer; may auto-approve (§17.9). */
export async function createStaffOrder(
  ctx: AppContext,
  user: UserDoc,
  customerId: string,
  input: Omit<PlaceInput, "source">,
): Promise<OrderDoc> {
  const customer = await ctx.col.customers.findOne({ _id: customerId, active: true });
  if (!customer) throw notFound("Customer");
  if (!canAccessCustomer(user, customer)) throw forbidden("This customer isn't assigned to you.");
  const actor: Actor = { kind: "staff", id: user._id, name: user.name, role: user.role };
  const settings = await getSettings(ctx);
  const quote = await quoteFor(ctx, customer, input.lines, {
    allowDiscount: can(user.role, "orders.discount"),
    settings,
  });
  if (!quote.ok) throw quoteProblem(quote);
  const { order, created } = await insertOrder(
    ctx,
    actor,
    customer,
    { ...input, source: "staff" },
    quote,
  );
  if (created && settings.orders.autoApproveStaffOrders && can(user.role, "orders.approve")) {
    return approveOrder(ctx, actor, order._id);
  }
  return order;
}

// ── Reading ──────────────────────────────────────────────────────────────────

export async function getOrderForStaff(
  ctx: AppContext,
  user: UserDoc,
  id: string,
): Promise<OrderDoc> {
  const order = await ctx.col.orders.findOne({ _id: id });
  if (!order) throw notFound("Order");
  if (isScopedToAssigned(user.role)) {
    const customer = await ctx.col.customers.findOne({ _id: order.customerId });
    if (!customer || !canAccessCustomer(user, customer))
      throw forbidden("This order isn't for one of your customers.");
  }
  return order;
}

export async function getOrderForCustomer(
  ctx: AppContext,
  customerId: string,
  id: string,
): Promise<OrderDoc> {
  const order = await ctx.col.orders.findOne({ _id: id, customerId });
  if (!order) throw notFound("Order");
  return order;
}

export type OrderTab = "review" | "approved" | "sync" | "all";

export interface OrderQuery {
  tab?: OrderTab | undefined;
  search?: string | undefined;
  from?: IsoDate | undefined;
  to?: IsoDate | undefined;
  customerId?: string | undefined;
  salesmanId?: string | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}

export function encodeCursor(o: Pick<OrderDoc, "createdAt" | "_id">): string {
  return Buffer.from(`${o.createdAt.toISOString()}|${o._id}`).toString("base64url");
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const [at, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const createdAt = new Date(at ?? "");
  if (!id || Number.isNaN(createdAt.getTime()))
    throw badRequest("That page of results has expired. Reload the list.");
  return { createdAt, id };
}

/** Staff order list with tabs, search, filters and cursor pagination (newest first). */
export async function listOrders(ctx: AppContext, user: UserDoc, q: OrderQuery) {
  const and: Record<string, unknown>[] = [];
  if (q.tab === "review") and.push({ status: "placed" });
  else if (q.tab === "approved") and.push({ status: "approved" });
  else if (q.tab === "sync") and.push({ "sync.state": { $in: ["failed", "unknown"] } });
  if (q.customerId) and.push({ customerId: q.customerId });
  if (q.salesmanId) and.push({ "customer.salesmanId": q.salesmanId });
  if (isScopedToAssigned(user.role)) {
    const mine = await ctx.col.customers
      .find({ salesmanId: user._id }, { projection: { _id: 1 } })
      .toArray();
    and.push({ customerId: { $in: mine.map((c) => c._id) } });
  }
  if (q.from) and.push({ createdAt: { $gte: istStartOfDay(q.from) } });
  if (q.to) and.push({ createdAt: { $lt: new Date(istStartOfDay(q.to).getTime() + 86_400_000) } });
  if (q.search) {
    const s = q.search.trim();
    const num = /^#?(\d{1,9})$/.exec(s);
    and.push({
      $or: [
        ...(num ? [{ number: Number(num[1]) }] : []),
        { "invoice.number": { $regex: escapeRegex(s), $options: "i" } },
        { "customer.displayName": { $regex: escapeRegex(s), $options: "i" } },
      ],
    });
  }
  if (q.cursor) {
    const c = decodeCursor(q.cursor);
    and.push({
      $or: [{ createdAt: { $lt: c.createdAt } }, { createdAt: c.createdAt, _id: { $lt: c.id } }],
    });
  }
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
  const docs = await ctx.col.orders
    .find(and.length ? { $and: and } : {}, { projection: { history: 0, edits: 0 } })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .toArray();
  const page = docs.slice(0, limit);
  return {
    orders: page as OrderDoc[],
    nextCursor: docs.length > limit && page.length ? encodeCursor(page[page.length - 1]!) : null,
  };
}

/** The customer's "usual items": most frequently ordered, from their last 50 orders. */
export async function usualItemIds(
  ctx: AppContext,
  customerId: string,
  max = 8,
): Promise<string[]> {
  const recent = await ctx.col.orders
    .find({ customerId, status: { $in: ["placed", "approved"] } }, { projection: { lines: 1 } })
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();
  const freq = new Map<string, number>();
  for (const o of recent)
    for (const l of o.lines) freq.set(l.itemId, (freq.get(l.itemId) ?? 0) + 1);
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([id]) => id);
}

// ── Changes ──────────────────────────────────────────────────────────────────

function pushHistory(actor: Actor, action: string, now: Date, note?: string) {
  return { $push: { history: { at: now, actor, action, ...(note ? { note } : {}) } } };
}

/** Staff edit while placed: quantities, removals and (permitted roles) discounts. Prices stay locked. */
export async function editOrderLines(
  ctx: AppContext,
  user: UserDoc,
  orderId: string,
  lines: CartLine[],
): Promise<OrderDoc> {
  const order = await getOrderForStaff(ctx, user, orderId);
  if (!canEditLines(order.status))
    throw conflict("NOT_EDITABLE", "Only orders waiting for review can be edited.");
  const customer = await ctx.col.customers.findOne({ _id: order.customerId });
  if (!customer) throw notFound("Customer");
  const allowDiscount = can(user.role, "orders.discount");
  const previous = new Map(order.pricing.lines.map((l) => [l.itemId, l]));
  const normalized = lines
    .filter((l) => l.qty > 0)
    .map((l) => ({
      itemId: l.itemId,
      qty: l.qty,
      discountBp: allowDiscount ? (l.discountBp ?? 0) : (previous.get(l.itemId)?.discountBp ?? 0),
    }));
  const locked = Object.fromEntries(order.pricing.lines.map((l) => [l.itemId, l.unitPricePaise]));
  const quote = await quoteFor(ctx, customer, normalized, {
    allowDiscount: true,
    lockedPrices: locked,
  });
  if (!quote.ok) throw quoteProblem(quote);
  const changes: OrderEdit["changes"] = [];
  const next = new Map(quote.lines.map((l) => [l.itemId, l]));
  for (const id of new Set([...previous.keys(), ...next.keys()])) {
    const a = previous.get(id);
    const b = next.get(id);
    if (a?.qty !== b?.qty || (a?.discountBp ?? 0) !== (b?.discountBp ?? 0)) {
      changes.push({
        itemId: id,
        displayName: (b ?? a)!.displayName,
        fromQty: a?.qty ?? 0,
        toQty: b?.qty ?? 0,
        ...((a?.discountBp ?? 0) !== (b?.discountBp ?? 0)
          ? { fromDiscountBp: a?.discountBp ?? 0, toDiscountBp: b?.discountBp ?? 0 }
          : {}),
      });
    }
  }
  if (changes.length === 0) return order;
  const actor: Actor = { kind: "staff", id: user._id, name: user.name, role: user.role };
  const now = ctx.clock.now();
  const updated = await ctx.col.orders.findOneAndUpdate(
    { _id: orderId, status: "placed" },
    {
      $set: {
        lines: quote.lines.map((l) => ({
          itemId: l.itemId,
          qty: l.qty,
          ...(l.discountBp ? { discountBp: l.discountBp } : {}),
        })),
        pricing: pricingSnapshot(quote),
        updatedAt: now,
      },
      $push: {
        edits: { at: now, by: actor, changes },
        history: { at: now, actor, action: "edited" },
      },
    },
    { returnDocument: "after" },
  );
  if (!updated)
    throw conflict("NOT_EDITABLE", "This order changed meanwhile; reload and try again.");
  if (changes.some((c) => c.toDiscountBp !== undefined)) {
    await audit(
      ctx,
      actor,
      "order.discount",
      { type: "order", id: orderId },
      { meta: { changes } },
    );
  }
  await audit(ctx, actor, "order.edit", { type: "order", id: orderId }, { meta: { changes } });
  return updated;
}

export async function updateOrderNotes(
  ctx: AppContext,
  user: UserDoc,
  orderId: string,
  notes: { internalNote?: string | undefined },
): Promise<OrderDoc> {
  await getOrderForStaff(ctx, user, orderId);
  const updated = await ctx.col.orders.findOneAndUpdate(
    { _id: orderId },
    { $set: { internalNote: notes.internalNote, updatedAt: ctx.clock.now() } },
    { returnDocument: "after" },
  );
  return updated!;
}

/** Voucher date for Tally: the invoice date, or a fixed date (TallyPrime EDU). */
export function voucherDate(settings: Settings, invoiceDate: IsoDate): IsoDate {
  return settings.accounting.dateMode === "fixed" && settings.accounting.fixedDate
    ? settings.accounting.fixedDate
    : invoiceDate;
}

/**
 * Approve: in one transaction, allocate the next invoice number of the financial year,
 * mark the order approved and (Tally mode) queue a sales sync job. A rejected or aborted
 * approval rolls the counter back, so invoice numbers have no gaps.
 */
export async function approveOrder(
  ctx: AppContext,
  actor: Actor,
  orderId: string,
): Promise<OrderDoc> {
  const settings = await getSettings(ctx);
  const result = await withTx(ctx, async (session: ClientSession) => {
    const order = await ctx.col.orders.findOne({ _id: orderId }, { session });
    if (!order) throw notFound("Order");
    const err = canChangeStatus(order.status, "approved");
    if (err)
      throw conflict(
        "INVALID_TRANSITION",
        order.status === "approved"
          ? "This order is already approved."
          : transitionErrorMessage(err),
      );
    const customer = await ctx.col.customers.findOne({ _id: order.customerId }, { session });
    const now = ctx.clock.now();
    const date = istDate(now);
    const seq = await nextSeq(ctx, seriesKey("invoice", date), session);
    const number = renderDocNumber(
      { format: settings.invoicing.invoiceFormat, prefix: settings.invoicing.invoicePrefix },
      date,
      seq,
    );
    const invoice = {
      number,
      fy: fyLabel(date),
      seq,
      date,
      dueDate: dueDateFor(date, customer?.creditDays ?? settings.collections.defaultCreditDays),
    };
    const tally = settings.accounting.mode === "tally";
    const jobId = tally ? randomUUID() : undefined;
    const updated = await ctx.col.orders.findOneAndUpdate(
      { _id: orderId, status: "placed" },
      {
        $set: {
          status: "approved",
          invoice,
          approvedAt: now,
          updatedAt: now,
          sync: { state: tally ? "queued" : "not_applicable", jobId, updatedAt: now },
          ...(customer ? { customer: snapshotCustomer(customer) } : {}),
        },
        ...pushHistory(actor, "approved", now, `Invoice ${number}`),
      },
      { returnDocument: "after", session },
    );
    if (!updated)
      throw conflict("INVALID_TRANSITION", "This order changed meanwhile; reload and try again.");
    if (tally && jobId) {
      await ctx.col.syncJobs.insertOne(
        {
          _id: jobId,
          kind: "sales",
          refId: orderId,
          docNumber: number,
          docDate: voucherDate(settings, date),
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
      "order.approve",
      { type: "order", id: orderId },
      { meta: { invoice: number }, session },
    );
    return updated;
  });
  ctx.events.emit({ type: "order.approved", orderId, edited: result.edits.length > 0 });
  return result;
}

export async function bulkApprove(
  ctx: AppContext,
  actor: Actor,
  orderIds: string[],
): Promise<Array<{ orderId: string; ok: boolean; invoiceNumber?: string; error?: string }>> {
  const out = [];
  for (const id of orderIds) {
    try {
      const o = await approveOrder(ctx, actor, id);
      out.push({ orderId: id, ok: true, invoiceNumber: o.invoice?.number });
    } catch (err) {
      out.push({ orderId: id, ok: false, error: (err as Error).message });
    }
  }
  return out;
}

export async function rejectOrder(
  ctx: AppContext,
  actor: Actor,
  orderId: string,
  reason: string,
): Promise<OrderDoc> {
  const now = ctx.clock.now();
  const updated = await ctx.col.orders.findOneAndUpdate(
    { _id: orderId, status: "placed" },
    {
      $set: { status: "rejected", rejectReason: reason, updatedAt: now },
      ...pushHistory(actor, "rejected", now, reason),
    },
    { returnDocument: "after" },
  );
  if (!updated) {
    if (!(await ctx.col.orders.findOne({ _id: orderId }))) throw notFound("Order");
    throw conflict("INVALID_TRANSITION", "Only orders waiting for review can be rejected.");
  }
  await audit(ctx, actor, "order.reject", { type: "order", id: orderId }, { meta: { reason } });
  ctx.events.emit({ type: "order.rejected", orderId });
  return updated;
}

/**
 * Cancel. Customers: only while placed. Staff: placed, or approved before the voucher
 * reached the books (queued / failed / mode none). A queued sync job is cancelled too.
 */
export async function cancelOrder(
  ctx: AppContext,
  actor: Actor,
  orderId: string,
  reason: string | undefined,
): Promise<OrderDoc> {
  const result = await withTx(ctx, async (session) => {
    const order = await ctx.col.orders.findOne({ _id: orderId }, { session });
    if (!order) throw notFound("Order");
    if (actor.kind === "customer") {
      if (order.customerId !== actor.id) throw notFound("Order");
      if (!canCustomerCancel(order.status)) {
        throw conflict(
          "INVALID_TRANSITION",
          "This order was already processed. Please call us to change it.",
        );
      }
    }
    const err = canChangeStatus(order.status, "cancelled", {
      syncState: order.sync?.state,
      fulfilment: order.fulfilment.state,
    });
    if (err) throw conflict(err, transitionErrorMessage(err));
    const now = ctx.clock.now();
    const set: Record<string, unknown> = {
      status: "cancelled",
      cancelReason: reason,
      updatedAt: now,
    };
    if (order.sync && order.sync.state !== "not_applicable") {
      set.sync = { ...order.sync, state: "cancelled", updatedAt: now };
      if (order.sync.jobId) {
        const job = await ctx.col.syncJobs.updateOne(
          { _id: order.sync.jobId, state: { $in: ["queued", "failed"] } },
          { $set: { state: "cancelled", updatedAt: now } },
          { session },
        );
        if (job.matchedCount === 0)
          throw conflict(
            "ALREADY_SYNCED_OR_SYNCING",
            transitionErrorMessage("ALREADY_SYNCED_OR_SYNCING"),
          );
      }
    }
    const updated = await ctx.col.orders.findOneAndUpdate(
      { _id: orderId, status: order.status },
      { $set: set, ...pushHistory(actor, "cancelled", now, reason) },
      { returnDocument: "after", session },
    );
    if (!updated)
      throw conflict("INVALID_TRANSITION", "This order changed meanwhile; reload and try again.");
    await audit(
      ctx,
      actor,
      "order.cancel",
      { type: "order", id: orderId },
      { meta: { reason, from: order.status }, session },
    );
    return updated;
  });
  ctx.events.emit({
    type: "order.cancelled",
    orderId,
    by: actor.kind === "customer" ? "customer" : "staff",
  });
  return result;
}

export async function setFulfilment(
  ctx: AppContext,
  actor: Actor,
  orderId: string,
  state: FulfilmentState,
): Promise<OrderDoc> {
  const order = await ctx.col.orders.findOne({ _id: orderId });
  if (!order) throw notFound("Order");
  const err = canChangeFulfilment(order.status, order.fulfilment.state, state);
  if (err) throw conflict(err, transitionErrorMessage(err));
  const now = ctx.clock.now();
  const stamp =
    state === "packed" ? "packedAt" : state === "dispatched" ? "dispatchedAt" : "deliveredAt";
  const updated = await ctx.col.orders.findOneAndUpdate(
    { _id: orderId, "fulfilment.state": order.fulfilment.state, status: "approved" },
    {
      $set: { "fulfilment.state": state, [`fulfilment.${stamp}`]: now, updatedAt: now },
      ...pushHistory(actor, state, now),
    },
    { returnDocument: "after" },
  );
  if (!updated)
    throw conflict("INVALID_TRANSITION", "This order changed meanwhile; reload and try again.");
  await audit(ctx, actor, `order.${state}`, { type: "order", id: orderId });
  ctx.events.emit({ type: "order.fulfilment", orderId, state });
  return updated;
}

/** Re-price a past order's lines at today's prices (Reorder). */
export async function reorderQuote(ctx: AppContext, customer: CustomerDoc, orderId: string) {
  const order = await getOrderForCustomer(ctx, customer._id, orderId);
  const items = await ctx.col.items
    .find({ _id: { $in: order.lines.map((l) => l.itemId) }, active: true })
    .toArray();
  const available = new Set(items.filter((i) => !i.outOfStock).map((i) => i._id));
  const lines = order.lines
    .filter((l) => available.has(l.itemId))
    .map((l) => ({ itemId: l.itemId, qty: l.qty }));
  const quote = await quoteFor(ctx, customer, lines, { allowDiscount: false });
  return {
    lines,
    unavailable: order.lines.filter((l) => !available.has(l.itemId)).map((l) => l.itemId),
    quote: customerQuoteView(quote),
    changes: diffQuotes(order.pricing, quote),
  };
}
