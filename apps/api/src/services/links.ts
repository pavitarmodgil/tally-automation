/**
 * Order links (ADR 0009): 32 random bytes, stored only as a SHA-256 hash, valid for
 * settings.orders.linkTtlDays, exchangeable once. A GET of /o/<token> never consumes it;
 * the page POSTs the token here.
 */
import type { CartLine } from "@tally/core";
import type { AppContext } from "../context.ts";
import type { Actor, CustomerDoc } from "../db/collections.ts";
import { AppError, notFound } from "../http/errors.ts";
import { audit } from "./audit.ts";
import { newToken, sha256 } from "./crypto.ts";
import { getSettings } from "./settings.ts";

export interface IssuedLink {
  token: string;
  url: string;
  expiresAt: Date;
}

export async function issueOrderLink(
  ctx: AppContext,
  actor: Actor,
  customer: Pick<CustomerDoc, "_id" | "active">,
  options: { phone?: string | undefined; draft?: CartLine[] | undefined } = {},
): Promise<IssuedLink> {
  if (!customer.active) throw new AppError(409, "CUSTOMER_INACTIVE", "This customer is inactive.");
  const settings = await getSettings(ctx);
  const token = newToken();
  const now = ctx.clock.now();
  const expiresAt = new Date(now.getTime() + settings.orders.linkTtlDays * 24 * 3600_000);
  await ctx.col.orderLinks.insertOne({
    _id: sha256(token),
    customerId: customer._id,
    phone: options.phone,
    draft: options.draft,
    createdBy: actor,
    createdAt: now,
    expiresAt,
  });
  if (actor.kind === "staff") {
    await audit(ctx, actor, "customer.link", { type: "customer", id: customer._id });
  }
  return { token, url: `${ctx.config.PUBLIC_BASE_URL.replace(/\/$/, "")}/o/${token}`, expiresAt };
}

export type ExchangeResult =
  | { ok: true; customerId: string; newSession: boolean; draft?: CartLine[] | undefined }
  | { ok: false; code: "LINK_INVALID" | "LINK_EXPIRED" | "LINK_USED" };

/**
 * Exchange a link token for a customer session.
 * - valid and unused → mark used (atomically) and start a session
 * - already used/expired, but this browser already has that customer's session → continue
 * - otherwise → a friendly error (the page offers a wa.me link for a new one)
 */
export async function exchangeLink(
  ctx: AppContext,
  token: string,
  currentCustomerId: string | undefined,
): Promise<ExchangeResult> {
  const link = await ctx.col.orderLinks.findOne({ _id: sha256(token) });
  if (!link) return { ok: false, code: "LINK_INVALID" };
  const sameBrowser = currentCustomerId === link.customerId;
  const now = ctx.clock.now();
  if (link.expiresAt <= now) {
    return sameBrowser
      ? { ok: true, customerId: link.customerId, newSession: false, draft: link.draft }
      : { ok: false, code: "LINK_EXPIRED" };
  }
  if (link.usedAt) {
    return sameBrowser
      ? { ok: true, customerId: link.customerId, newSession: false, draft: link.draft }
      : { ok: false, code: "LINK_USED" };
  }
  const claimed = await ctx.col.orderLinks.findOneAndUpdate(
    { _id: link._id, usedAt: { $exists: false } },
    { $set: { usedAt: now } },
  );
  if (!claimed) {
    return sameBrowser
      ? { ok: true, customerId: link.customerId, newSession: false, draft: link.draft }
      : { ok: false, code: "LINK_USED" };
  }
  const customer = await ctx.col.customers.findOne({ _id: link.customerId, active: true });
  if (!customer) throw notFound("Customer");
  return { ok: true, customerId: link.customerId, newSession: !sameBrowser, draft: link.draft };
}

export function linkErrorMessage(code: "LINK_INVALID" | "LINK_EXPIRED" | "LINK_USED"): string {
  switch (code) {
    case "LINK_INVALID":
      return "This link isn't valid.";
    case "LINK_EXPIRED":
      return "This link has expired.";
    case "LINK_USED":
      return "This link was already opened on another phone or browser.";
  }
}
