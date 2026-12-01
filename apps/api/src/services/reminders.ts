/**
 * Payment reminders [SHOULD]: overdue balances get a WhatsApp reminder (utility template
 * outside the 24 h window), at most once per customer every N days, never to opted-out
 * customers, and only inside the allowed hours (09:00–20:00 IST by default).
 */
import { formatINR, isWithinIstWindow } from "@tally/core";
import type { AppContext } from "../context.ts";
import type { Actor, CustomerDoc, NotificationDoc } from "../db/collections.ts";
import { issueOrderLink } from "./links.ts";
import { text } from "./messages.ts";
import { send } from "./notify.ts";
import { allReceivables, customerReceivables } from "./receipts.ts";
import { getSettings } from "./settings.ts";

const SYSTEM: Actor = { kind: "system", id: "reminders", name: "Payment reminders" };

export async function sendPaymentReminder(
  ctx: AppContext,
  customer: CustomerDoc,
  actor: Actor = SYSTEM,
): Promise<NotificationDoc | null> {
  const to = customer.phones[0];
  if (!to) return null;
  const summary = await customerReceivables(ctx, customer);
  if (summary.balancePaise <= 0) return null;
  const settings = await getSettings(ctx);
  const link = await issueOrderLink(ctx, actor, customer, { phone: to });
  const url = `${link.url}?next=${encodeURIComponent("/account")}`;
  const overdue = formatINR(summary.overduePaise);
  const balance = formatINR(summary.balancePaise);
  const body = text(
    "paymentReminder",
    { name: customer.displayName, overdue, balance, link: url },
    settings.whatsapp.texts,
  );
  const result = await send(ctx, {
    to,
    customerId: customer._id,
    event: "payment_reminder",
    summary: body,
    free: () => ctx.whatsapp.sendText(to, body),
    template: { key: "payment_reminder", params: [customer.displayName, overdue, balance, url] },
  });
  if (result.status === "sent") {
    await ctx.col.customers.updateOne(
      { _id: customer._id },
      { $set: { lastReminderAt: ctx.clock.now() } },
    );
  }
  return result;
}

/** Scheduler task: remind overdue customers, respecting caps, quiet hours and opt-out. */
export async function runReminders(ctx: AppContext): Promise<number> {
  const settings = await getSettings(ctx);
  const r = settings.collections.reminders;
  const now = ctx.clock.now();
  if (!r.enabled || !isWithinIstWindow(now, r.quietStart, r.quietEnd)) return 0;
  const cutoff = new Date(now.getTime() - r.minDaysBetween * 86_400_000);
  let sent = 0;
  for (const { customer, summary } of await allReceivables(ctx)) {
    if (!customer.active || customer.optedOut || summary.overduePaise <= 0) continue;
    if (customer.lastReminderAt && customer.lastReminderAt > cutoff) continue;
    const n = await sendPaymentReminder(ctx, customer);
    if (n?.status === "sent") sent += 1;
  }
  return sent;
}
