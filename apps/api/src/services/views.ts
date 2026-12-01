/**
 * API response shapes. Staff views include Tally names and internals; customer views
 * never do.
 */
import {
  customerStatusLabel,
  formatOrderNumber,
  FULFILMENT_LABELS,
  STATUS_LABELS,
  SYNC_LABELS,
} from "@tally/core";
import type { AppContext } from "../context.ts";
import type { NotificationDoc, OrderDoc, ReceiptDoc, SyncJobDoc } from "../db/collections.ts";

export function orderSummaryView(o: OrderDoc) {
  return {
    id: o._id,
    number: o.number,
    label: formatOrderNumber(o.number),
    customerId: o.customerId,
    customerName: o.customer.displayName,
    status: o.status,
    statusLabel: STATUS_LABELS[o.status],
    sync: o.sync
      ? {
          state: o.sync.state,
          label: SYNC_LABELS[o.sync.state],
          hint: o.sync.hint,
          jobId: o.sync.jobId,
        }
      : null,
    fulfilment: o.fulfilment.state,
    fulfilmentLabel: FULFILMENT_LABELS[o.fulfilment.state],
    invoiceNumber: o.invoice?.number,
    totalPaise: o.pricing.totals.grandTotalPaise,
    lineCount: o.pricing.lines.length,
    source: o.source,
    creditHold: o.creditHold,
    edited: (o.edits?.length ?? 0) > 0,
    createdAt: o.createdAt,
    requestedDate: o.requestedDate,
  };
}

export interface TimelineEntry {
  at: Date;
  kind: "history" | "notification" | "sync";
  title: string;
  detail?: string | undefined;
  tone: "neutral" | "good" | "warn" | "bad";
}

const HISTORY_TITLES: Record<string, string> = {
  placed: "Order placed",
  edited: "Order edited",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
  packed: "Packed",
  dispatched: "Dispatched",
  delivered: "Delivered",
};

export async function orderTimeline(ctx: AppContext, order: OrderDoc): Promise<TimelineEntry[]> {
  const [notifications, job] = await Promise.all([
    ctx.col.notifications.find({ orderId: order._id }).sort({ createdAt: 1 }).toArray(),
    order.sync?.jobId ? ctx.col.syncJobs.findOne({ _id: order.sync.jobId }) : null,
  ]);
  const entries: TimelineEntry[] = order.history.map((h) => ({
    at: h.at,
    kind: "history",
    title: `${HISTORY_TITLES[h.action] ?? h.action} by ${h.actor.name}`,
    detail: h.note,
    tone:
      h.action === "rejected" || h.action === "cancelled"
        ? "bad"
        : h.action === "approved"
          ? "good"
          : "neutral",
  }));
  for (const e of order.edits ?? []) {
    entries.push({
      at: e.at,
      kind: "history",
      title: "Changes",
      detail: e.changes
        .map(
          (c) =>
            `${c.displayName}: ${c.fromQty} → ${c.toQty}${c.toDiscountBp !== undefined ? ` (discount ${c.fromDiscountBp ?? 0} → ${c.toDiscountBp} bp)` : ""}`,
        )
        .join("; "),
      tone: "neutral",
    });
  }
  for (const n of notifications) entries.push(notificationEntry(n));
  if (job) entries.push(...syncEntries(job));
  return entries.sort((a, b) => a.at.getTime() - b.at.getTime());
}

function notificationEntry(n: NotificationDoc): TimelineEntry {
  const ok = n.status === "sent" || n.status === "delivered" || n.status === "read";
  return {
    at: n.createdAt,
    kind: "notification",
    title: `WhatsApp ${n.event.replace(/_/g, " ")}: ${ok ? n.status : "not sent"}`,
    detail: ok ? n.summary : (n.reason ?? n.summary),
    tone: ok ? "good" : "warn",
  };
}

export function syncEntries(job: SyncJobDoc): TimelineEntry[] {
  return job.log.map((a) => ({
    at: a.at,
    kind: "sync",
    title:
      a.outcome === "created" || a.outcome === "exists"
        ? "Recorded in Tally"
        : a.outcome === "rejected"
          ? "Tally rejected the voucher"
          : a.outcome === "unreachable"
            ? "Tally offline; will retry"
            : a.outcome === "lease_expired"
              ? "Sync interrupted; needs a check"
              : a.outcome === "manual"
                ? "Resolved manually"
                : "Could not check Tally",
    detail: a.summary,
    tone:
      a.outcome === "created" || a.outcome === "exists" || a.outcome === "manual"
        ? "good"
        : a.outcome === "unreachable"
          ? "neutral"
          : "bad",
  }));
}

export function staffOrderView(o: OrderDoc) {
  return {
    ...orderSummaryView(o),
    customer: o.customer,
    contactPhone: o.contactPhone,
    lines: o.lines,
    pricing: o.pricing,
    invoice: o.invoice,
    customerNote: o.customerNote,
    internalNote: o.internalNote,
    rejectReason: o.rejectReason,
    cancelReason: o.cancelReason,
    edits: o.edits,
    createdBy: o.createdBy,
    approvedAt: o.approvedAt,
    legacy: o.legacy ?? false,
  };
}

/** Customer-safe order view: no Tally names, no internal notes, no sync details. */
export function customerOrderView(o: OrderDoc) {
  const history = o.history
    .filter((h) =>
      ["placed", "approved", "rejected", "cancelled", "packed", "dispatched", "delivered"].includes(
        h.action,
      ),
    )
    .map((h) => ({
      at: h.at,
      title: HISTORY_TITLES[h.action] ?? h.action,
      note: h.action === "rejected" || h.action === "cancelled" ? h.note : undefined,
    }));
  return {
    id: o._id,
    number: o.number,
    label: formatOrderNumber(o.number),
    status: o.status,
    statusLabel: customerStatusLabel(o.status, o.fulfilment.state),
    canCancel: o.status === "placed",
    invoiceNumber: o.invoice?.number,
    invoiceDate: o.invoice?.date,
    dueDate: o.invoice?.dueDate,
    createdAt: o.createdAt,
    requestedDate: o.requestedDate,
    customerNote: o.customerNote,
    rejectReason: o.rejectReason,
    edited: (o.edits?.length ?? 0) > 0,
    interstate: o.pricing.interstate,
    totals: o.pricing.totals,
    lines: o.pricing.lines.map((l) => ({
      itemId: l.itemId,
      displayName: l.displayName,
      unit: l.unit,
      qty: l.qty,
      unitPricePaise: l.unitPricePaise,
      discountBp: l.discountBp,
      gstRateBp: l.gstRateBp,
      totalPaise: l.totalPaise,
    })),
    history,
  };
}

export function receiptView(r: ReceiptDoc, customerName?: string) {
  return {
    id: r._id,
    number: r.number,
    customerId: r.customerId,
    customerName,
    amountPaise: r.amountPaise,
    mode: r.mode,
    date: r.date,
    reference: r.reference,
    allocations: r.allocations,
    status: r.status,
    source: r.source,
    rejectReason: r.rejectReason,
    sync: r.sync
      ? { state: r.sync.state, label: SYNC_LABELS[r.sync.state], hint: r.sync.hint }
      : null,
    createdAt: r.createdAt,
    createdBy: r.createdBy.name,
  };
}
