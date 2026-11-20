/**
 * Accounting connectors (ADR 0005). Tally: vouchers go through the outbox and the bridge.
 * None: our invoice is the final document; nothing is posted anywhere.
 * Future connectors (Busy, Marg, Zoho exports) implement the same interface.
 */
import { randomUUID } from "node:crypto";
import { postToTally } from "@tally/bridge";
import type {
  AccountingConnector,
  ConnectorMasters,
  ConnectorPostResult,
  IsoDate,
  VoucherKind,
} from "@tally/core";
import { parseVoucherExistsResponse, voucherExistsQuery } from "@tally/tally";
import type { AppContext } from "../context.ts";
import { conflict, notFound } from "../http/errors.ts";
import { voucherDate } from "./orders.ts";
import { getSettings } from "./settings.ts";

async function ensureJob(
  ctx: AppContext,
  kind: VoucherKind,
  refId: string,
  docNumber: string,
  docDate: IsoDate,
): Promise<ConnectorPostResult> {
  const existing = await ctx.col.syncJobs.findOne({ kind, refId });
  if (existing) return { state: "queued", jobId: existing._id };
  const now = ctx.clock.now();
  const jobId = randomUUID();
  try {
    await ctx.col.syncJobs.insertOne({
      _id: jobId,
      kind,
      refId,
      docNumber,
      docDate,
      state: "queued",
      attempts: 0,
      nextAttemptAt: now,
      verifyBeforePost: false,
      log: [],
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      const raced = await ctx.col.syncJobs.findOne({ kind, refId });
      return { state: "queued", jobId: raced?._id };
    }
    throw err;
  }
  const sync = { state: "queued" as const, jobId, updatedAt: now };
  if (kind === "sales") await ctx.col.orders.updateOne({ _id: refId }, { $set: { sync } });
  else await ctx.col.receipts.updateOne({ _id: refId }, { $set: { sync } });
  return { state: "queued", jobId };
}

export function tallyConnector(ctx: AppContext): AccountingConnector {
  return {
    mode: "tally",
    async postSales(orderId) {
      const order = await ctx.col.orders.findOne({ _id: orderId });
      if (!order) throw notFound("Order");
      if (order.status !== "approved" || !order.invoice)
        throw conflict("NOT_APPROVED", "Only approved orders have a voucher.");
      const settings = await getSettings(ctx);
      return ensureJob(
        ctx,
        "sales",
        orderId,
        order.invoice.number,
        voucherDate(settings, order.invoice.date),
      );
    },
    async postReceipt(receiptId) {
      const receipt = await ctx.col.receipts.findOne({ _id: receiptId });
      if (!receipt) throw notFound("Receipt");
      if (receipt.status !== "confirmed" || !receipt.number)
        throw conflict("NOT_CONFIRMED", "Only confirmed receipts have a voucher.");
      const settings = await getSettings(ctx);
      return ensureJob(
        ctx,
        "receipt",
        receiptId,
        receipt.number,
        voucherDate(settings, receipt.date),
      );
    },
    async voucherExists(kind, number, date) {
      // Only answerable synchronously when the API itself can reach Tally.
      if (ctx.config.TALLY_TRANSPORT !== "direct") return "unknown";
      const acc = (await getSettings(ctx)).accounting;
      const query = voucherExistsQuery({
        company: acc.company,
        voucherType: kind === "sales" ? acc.salesVoucherType : acc.receiptVoucherType,
        voucherNumber: number,
        date,
      });
      const r = await postToTally(ctx.config.TALLY_URL, query, 10_000);
      return r.kind === "response" ? parseVoucherExistsResponse(r.body, number) : "unknown";
    },
    async fetchMasters(): Promise<ConnectorMasters | null> {
      const m = await ctx.col.masters.findOne({ _id: "tally" });
      return m
        ? { fetchedAt: m.fetchedAt, ledgers: m.ledgers, stockItems: m.stockItems, units: m.units }
        : null;
    },
  };
}

export const noneConnector: AccountingConnector = {
  mode: "none",
  postSales: async () => ({ state: "not_applicable" }),
  postReceipt: async () => ({ state: "not_applicable" }),
  voucherExists: async () => "unknown",
  fetchMasters: async () => null,
};

export async function connectorFor(ctx: AppContext): Promise<AccountingConnector> {
  return (await getSettings(ctx)).accounting.mode === "tally" ? tallyConnector(ctx) : noneConnector;
}
