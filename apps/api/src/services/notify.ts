/**
 * Outbound WhatsApp with Meta's rules applied:
 * - free-form messages only within 24 h of the person's last inbound message;
 * - outside it, an approved utility template (names in Settings), else "not sent" is
 *   recorded on the timeline with the reason;
 * - opted-out customers get no notifications or reminders.
 * Every attempt is recorded in `notifications`; delivery statuses update it later.
 */
import { randomUUID } from "node:crypto";
import type { SendResult } from "@tally/whatsapp";
import type { AppContext } from "../context.ts";
import type { NotificationDoc } from "../db/collections.ts";
import type { TemplateKey } from "../settings.ts";
import { getSettings } from "./settings.ts";

export const WINDOW_MS = 24 * 3600_000;

export async function lastInboundAt(ctx: AppContext, phone: string): Promise<Date | undefined> {
  return (await ctx.col.waContacts.findOne({ _id: phone }))?.lastInboundAt;
}

export async function withinWindow(ctx: AppContext, phone: string): Promise<boolean> {
  const last = await lastInboundAt(ctx, phone);
  return Boolean(last && ctx.clock.now().getTime() - last.getTime() < WINDOW_MS);
}

export interface Outbound {
  to: string;
  event: string;
  summary: string;
  customerId?: string | undefined;
  orderId?: string | undefined;
  /** Free-form send (text, buttons, CTA, document) used inside the 24 h window. */
  free?: (() => Promise<SendResult>) | undefined;
  /** Template used outside the window (or when Meta asks for re-engagement). */
  template?: { key: TemplateKey; params: string[] } | undefined;
  /** Customer-facing notifications respect opt-out; conversation replies don't need to. */
  respectOptOut?: boolean | undefined;
}

async function record(
  ctx: AppContext,
  o: Outbound,
  mode: NotificationDoc["mode"],
  result: SendResult | { ok: false; reason: string },
): Promise<NotificationDoc> {
  const now = ctx.clock.now();
  const doc: NotificationDoc = {
    _id: randomUUID(),
    to: o.to,
    customerId: o.customerId,
    orderId: o.orderId,
    event: o.event,
    mode,
    status: result.ok ? "sent" : "not_sent",
    reason: result.ok ? undefined : result.reason,
    providerMessageId: result.ok ? result.messageId : undefined,
    summary: o.summary.slice(0, 500),
    createdAt: now,
    updatedAt: now,
  };
  await ctx.col.notifications.insertOne(doc);
  return doc;
}

export async function send(ctx: AppContext, o: Outbound): Promise<NotificationDoc> {
  if (o.respectOptOut !== false && o.customerId) {
    const c = await ctx.col.customers.findOne(
      { _id: o.customerId },
      { projection: { optedOut: 1 } },
    );
    if (c?.optedOut)
      return record(ctx, o, "none", {
        ok: false,
        reason: "Not sent: the customer opted out (STOP).",
      });
  }
  const settings = await getSettings(ctx);
  const sendTemplate = async (): Promise<NotificationDoc> => {
    const t = o.template ? settings.whatsapp.templates[o.template.key] : undefined;
    if (!o.template || !t) {
      return record(ctx, o, "none", {
        ok: false,
        reason:
          "Not sent: outside the 24-hour window and no approved template is configured for this message.",
      });
    }
    return record(
      ctx,
      o,
      "template",
      await ctx.whatsapp.sendTemplate(o.to, t.name, t.language, o.template.params),
    );
  };
  if (o.free && (await withinWindow(ctx, o.to))) {
    const result = await o.free();
    if (!result.ok && result.reengagementRequired && o.template) return sendTemplate();
    return record(ctx, o, "free", result);
  }
  return sendTemplate();
}

/** Apply a delivery status from the webhook to the notification it belongs to. */
export async function applyStatus(
  ctx: AppContext,
  messageId: string,
  status: "sent" | "delivered" | "read" | "failed",
  reason?: string,
): Promise<void> {
  const order = { sent: 1, delivered: 2, read: 3, failed: 4 } as const;
  const n = await ctx.col.notifications.findOne({ providerMessageId: messageId });
  if (!n) return;
  const current = n.status in order ? order[n.status as keyof typeof order] : 0;
  if (status !== "failed" && order[status] <= current) return; // statuses can arrive out of order
  await ctx.col.notifications.updateOne(
    { _id: n._id },
    { $set: { status, ...(reason ? { reason } : {}), updatedAt: ctx.clock.now() } },
  );
}
