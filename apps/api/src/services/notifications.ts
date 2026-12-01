/**
 * Domain events → WhatsApp notifications for customers and staff (§9 Staff alerts).
 */
import { formatINR, formatOrderNumber } from "@tally/core";
import type { AppContext } from "../context.ts";
import type { CustomerDoc, OrderDoc } from "../db/collections.ts";
import type { TemplateKey } from "../settings.ts";
import { invoiceFilename } from "../documents/invoice.ts";
import { signToken } from "./crypto.ts";
import type { DomainEvent } from "./events.ts";
import { text } from "./messages.ts";
import { send } from "./notify.ts";
import { customerReceivables } from "./receipts.ts";
import { getSettings } from "./settings.ts";

const base = (ctx: AppContext) => ctx.config.PUBLIC_BASE_URL.replace(/\/$/, "");

/** Signed, expiring link to an invoice PDF (for WhatsApp document messages). */
export function publicInvoiceUrl(ctx: AppContext, orderId: string, days = 7): string {
  const token = signToken(
    { o: orderId, exp: ctx.clock.now().getTime() + days * 86_400_000 },
    ctx.config.APP_SECRET,
  );
  return `${base(ctx)}/api/public/invoice/${token}`;
}

function customerPhone(order: OrderDoc, customer: CustomerDoc): string | undefined {
  return order.contactPhone ?? customer.phones[0];
}

/**
 * Alert every staff alert number. `oneLine` is the template version: Meta rejects template
 * parameters with line breaks, so multi-line messages pass a single-line form too.
 */
export async function staffAlert(
  ctx: AppContext,
  message: string,
  event: string,
  oneLine: string = message,
): Promise<void> {
  const settings = await getSettings(ctx);
  for (const to of settings.whatsapp.staffAlertNumbers) {
    await send(ctx, {
      to,
      event: `staff_${event}`,
      summary: message,
      respectOptOut: false,
      free: () => ctx.whatsapp.sendText(to, message),
      template: { key: "staff_alert", params: [oneLine] },
    });
  }
}

export async function sendInvoiceDocument(ctx: AppContext, order: OrderDoc, customer: CustomerDoc) {
  const to = customerPhone(order, customer);
  if (!to || !order.invoice) return null;
  const overrides = (await getSettings(ctx)).whatsapp.texts;
  const total = formatINR(order.pricing.totals.grandTotalPaise);
  return send(ctx, {
    to,
    event: "invoice_ready",
    customerId: customer._id,
    orderId: order._id,
    summary: `Invoice ${order.invoice.number}`,
    free: () =>
      ctx.whatsapp.sendDocument(to, {
        link: publicInvoiceUrl(ctx, order._id),
        filename: invoiceFilename(order),
        caption: text("invoiceCaption", { invoice: order.invoice!.number, total }, overrides),
      }),
    template: { key: "invoice_ready", params: [order.invoice.number, total] },
  });
}

async function onEvent(ctx: AppContext, event: DomainEvent): Promise<void> {
  const overrides = (await getSettings(ctx)).whatsapp.texts;
  if (event.type.startsWith("order.")) {
    const orderId = (event as { orderId: string }).orderId;
    const order = await ctx.col.orders.findOne({ _id: orderId });
    if (!order) return;
    const customer = await ctx.col.customers.findOne({ _id: order.customerId });
    if (!customer) return;
    const to = customerPhone(order, customer);
    const num = formatOrderNumber(order.number);
    const total = formatINR(order.pricing.totals.grandTotalPaise);
    const common = { customerId: customer._id, orderId: order._id };
    const notify = async (
      eventName: string,
      body: string,
      template?: { key: TemplateKey; params: string[] },
    ) => {
      if (!to) return;
      await send(ctx, {
        ...common,
        to,
        event: eventName,
        summary: body,
        free: () => ctx.whatsapp.sendText(to, body),
        template,
      });
    };
    switch (event.type) {
      case "order.placed": {
        await notify(
          "order_received",
          text("orderReceived", { name: customer.displayName, order: num, total }, overrides),
          {
            key: "order_received",
            params: [customer.displayName, num, total],
          },
        );
        await staffAlert(
          ctx,
          text(
            "staffNewOrder",
            {
              order: num,
              customer: customer.displayName,
              total,
              hold: order.creditHold ? " (credit hold)" : "",
              url: `${base(ctx)}/admin/orders/${order._id}`,
            },
            overrides,
          ),
          "new_order",
        );
        return;
      }
      case "order.approved": {
        const invoice = order.invoice?.number ?? "";
        if (event.edited) {
          const changes = order.edits
            .flatMap((e) => e.changes)
            .map((c) =>
              c.toQty === 0
                ? `${c.displayName} removed`
                : `${c.displayName} ${c.fromQty}→${c.toQty}`,
            )
            .join(", ");
          await notify(
            "order_changed",
            text("orderChanged", { order: num, changes, total }, overrides),
            {
              key: "order_changed",
              params: [num, changes, total],
            },
          );
        } else {
          await notify(
            "order_approved",
            text("orderApproved", { order: num, invoice, total }, overrides),
            {
              key: "order_approved",
              params: [num, invoice, total],
            },
          );
        }
        await sendInvoiceDocument(ctx, order, customer);
        return;
      }
      case "order.rejected":
        await notify(
          "order_rejected",
          text("orderRejected", { order: num, reason: order.rejectReason ?? "" }, overrides),
          {
            key: "order_rejected",
            params: [num, order.rejectReason ?? ""],
          },
        );
        return;
      case "order.cancelled":
        if (event.by === "staff") {
          await notify(
            "order_cancelled",
            text("orderCancelled", { order: num, reason: order.cancelReason ?? "" }, overrides),
            {
              key: "order_rejected",
              params: [num, order.cancelReason ?? ""],
            },
          );
        }
        return;
      case "order.fulfilment":
        if (event.state === "dispatched")
          await notify("order_dispatched", text("orderDispatched", { order: num }, overrides));
        if (event.state === "delivered")
          await notify("order_delivered", text("orderDelivered", { order: num }, overrides));
        return;
    }
    return;
  }
  if (event.type === "receipt.pending" || event.type === "receipt.confirmed") {
    const receipt = await ctx.col.receipts.findOne({ _id: event.receiptId });
    if (!receipt) return;
    const customer = await ctx.col.customers.findOne({ _id: receipt.customerId });
    if (!customer) return;
    const amount = formatINR(receipt.amountPaise);
    if (event.type === "receipt.pending") {
      await staffAlert(
        ctx,
        text(
          "staffPaid",
          {
            customer: customer.displayName,
            amount,
            utr: receipt.reference ?? "",
            url: `${base(ctx)}/admin/collections`,
          },
          overrides,
        ),
        "payment_claim",
      );
      return;
    }
    const to = customer.phones[0];
    if (!to) return;
    const balance = formatINR((await customerReceivables(ctx, customer)).balancePaise);
    const body = text(
      "paymentReceived",
      { amount, receipt: receipt.number ?? "", balance },
      overrides,
    );
    await send(ctx, {
      to,
      customerId: customer._id,
      event: "payment_received",
      summary: body,
      free: () => ctx.whatsapp.sendText(to, body),
      template: { key: "payment_received", params: [amount, receipt.number ?? "", balance] },
    });
    return;
  }
  if (event.type === "registration.created") {
    const reg = await ctx.col.registrations.findOne({ _id: event.registrationId });
    if (!reg) return;
    await staffAlert(
      ctx,
      text(
        "staffRegistration",
        {
          phone: reg.phone,
          profile: reg.profileName ?? "no name",
          message: reg.firstMessage.slice(0, 80),
          url: `${base(ctx)}/admin/customers?tab=registrations`,
        },
        overrides,
      ),
      "registration",
    );
    return;
  }
  if (event.type === "help.requested") {
    const customer = event.customerId
      ? await ctx.col.customers.findOne({ _id: event.customerId })
      : null;
    await staffAlert(
      ctx,
      text(
        "staffHelp",
        { customer: customer?.displayName ?? "A customer", phone: event.phone },
        overrides,
      ),
      "help",
    );
  }
}

export function registerNotifications(ctx: AppContext): void {
  ctx.events.on((event) => onEvent(ctx, event));
}
