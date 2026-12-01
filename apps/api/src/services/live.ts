/**
 * Live updates over server-sent events (docs/NEXT_PLAN.md P1.7 / P1.5).
 *
 * Domain events from the in-process EventBus are turned into small, already-authorised
 * messages: staff see what their role and salesman scope allow; a customer sees only
 * their own orders. Clients use them as "something changed, reload this view" hints;
 * no data is trusted from the stream beyond ids and labels.
 *
 * Single-instance by design (the bus is in-process); with several instances, events
 * reach only the clients connected to the instance that emitted them.
 */
import type { Request, Response } from "express";
import { formatINR, formatOrderNumber } from "@tally/core";
import type { AppContext } from "../context.ts";
import type { CustomerDoc, UserDoc } from "../db/collections.ts";
import { canAccessCustomer } from "./customers.ts";
import type { DomainEvent, Listener } from "./events.ts";

export interface LiveMessage {
  type: string;
  orderId?: string;
  receiptId?: string;
  label?: string;
  customerName?: string;
  text?: string;
  state?: string;
}

const PING_MS = 25_000;

/** Open an SSE stream and forward whatever `map` returns for each domain event. */
export function openStream(
  ctx: AppContext,
  req: Request,
  res: Response,
  map: (event: DomainEvent) => Promise<LiveMessage | null>,
): void {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    // no-transform keeps the compression middleware from buffering the stream.
    "cache-control": "no-cache, no-transform",
    "x-accel-buffering": "no",
    connection: "keep-alive",
  });
  res.write("retry: 5000\n\n");
  const listener: Listener = async (event) => {
    const msg = await map(event);
    if (msg && !res.writableEnded)
      res.write(`event: ${msg.type}\ndata: ${JSON.stringify(msg)}\n\n`);
  };
  ctx.events.on(listener);
  const ping = setInterval(() => res.write(": ping\n\n"), PING_MS);
  ping.unref();
  req.on("close", () => {
    clearInterval(ping);
    ctx.events.off(listener);
  });
}

async function orderInfo(ctx: AppContext, orderId: string) {
  return ctx.col.orders.findOne(
    { _id: orderId },
    { projection: { number: 1, customerId: 1, customer: 1, pricing: 1 } },
  );
}

/** What a staff user may see of an event (null = nothing). */
export async function staffMessage(
  ctx: AppContext,
  user: UserDoc,
  event: DomainEvent,
): Promise<LiveMessage | null> {
  const allowed = async (customerId: string | undefined) => {
    if (!customerId) return true;
    const c = await ctx.col.customers.findOne(
      { _id: customerId },
      { projection: { salesmanId: 1 } },
    );
    return c ? canAccessCustomer(user, c) : false;
  };
  switch (event.type) {
    case "order.placed":
    case "order.approved":
    case "order.rejected":
    case "order.cancelled":
    case "order.fulfilment": {
      const o = await orderInfo(ctx, event.orderId);
      if (!o || !(await allowed(o.customerId))) return null;
      const label = formatOrderNumber(o.number);
      return {
        type: event.type,
        orderId: o._id,
        label,
        customerName: o.customer.displayName,
        text:
          event.type === "order.placed"
            ? `New order ${label} from ${o.customer.displayName} (${formatINR(o.pricing.totals.grandTotalPaise)})`
            : undefined,
        state: event.type === "order.fulfilment" ? event.state : undefined,
      };
    }
    case "sync.changed": {
      if (event.kind === "sales") {
        const o = await orderInfo(ctx, event.refId);
        if (!o || !(await allowed(o.customerId))) return null;
        return {
          type: event.type,
          orderId: o._id,
          label: formatOrderNumber(o.number),
          state: event.state,
        };
      }
      const r = await ctx.col.receipts.findOne(
        { _id: event.refId },
        { projection: { customerId: 1 } },
      );
      if (!r || !(await allowed(r.customerId))) return null;
      return { type: event.type, receiptId: event.refId, state: event.state };
    }
    case "receipt.pending":
    case "receipt.confirmed": {
      const r = await ctx.col.receipts.findOne({ _id: event.receiptId });
      if (!r || !(await allowed(r.customerId))) return null;
      const c = await ctx.col.customers.findOne(
        { _id: r.customerId },
        { projection: { displayName: 1 } },
      );
      return {
        type: event.type,
        receiptId: r._id,
        customerName: c?.displayName,
        text:
          event.type === "receipt.pending"
            ? `${c?.displayName ?? "A customer"} says they paid ${formatINR(r.amountPaise)}`
            : undefined,
      };
    }
    case "registration.created":
      return { type: event.type, text: "A new number wrote on WhatsApp" };
    default:
      return null;
  }
}

/** What a customer may see of an event: only their own orders. */
export async function customerMessage(
  ctx: AppContext,
  customer: Pick<CustomerDoc, "_id">,
  event: DomainEvent,
): Promise<LiveMessage | null> {
  const orderId =
    "orderId" in event
      ? event.orderId
      : event.type === "sync.changed" && event.kind === "sales"
        ? event.refId
        : null;
  if (!orderId) return null;
  const o = await ctx.col.orders.findOne({ _id: orderId }, { projection: { customerId: 1 } });
  if (!o || o.customerId !== customer._id) return null;
  return { type: event.type, orderId };
}
