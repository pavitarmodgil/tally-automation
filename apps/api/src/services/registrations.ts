import { randomUUID } from "node:crypto";
import { normalizePhone } from "@tally/core";
import type { AppContext } from "../context.ts";

/** Record a pending registration for an unknown WhatsApp number (idempotent per phone). */
export async function recordRegistration(
  ctx: AppContext,
  phone: string,
  profileName: string | undefined,
  firstMessage: string,
): Promise<{ id: string; created: boolean }> {
  const normalized = normalizePhone(phone) ?? phone;
  const existing = await ctx.col.registrations.findOne({ phone: normalized, status: "pending" });
  if (existing) return { id: existing._id, created: false };
  const now = ctx.clock.now();
  const doc = {
    _id: randomUUID(),
    phone: normalized,
    profileName,
    firstMessage: firstMessage.slice(0, 500),
    status: "pending" as const,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.col.registrations.insertOne(doc);
  ctx.events.emit({ type: "registration.created", registrationId: doc._id });
  return { id: doc._id, created: true };
}
