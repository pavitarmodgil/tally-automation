import type { Router } from "express";
import { z } from "zod";
import { isIsoDate, isScopedToAssigned } from "@tally/core";
import type { AppContext } from "../../context.ts";
import { forbidden, notFound } from "../../http/errors.ts";
import { staffRoutes, type RouteInfo } from "../../http/guard.ts";
import { canAccessCustomer, getCustomerFor } from "../../services/customers.ts";
import {
  allReceivables,
  confirmReceipt,
  createAdjustment,
  recordReceipt,
  rejectReceipt,
} from "../../services/receipts.ts";
import { receiptView } from "../../services/views.ts";

const isoDate = z.string().refine(isIsoDate, "Use YYYY-MM-DD");
const idParam = z.object({ id: z.string().uuid() });
const allocation = z.object({ orderId: z.string().uuid(), amountPaise: z.number().int().min(1) });

export function collectionRoutes(ctx: AppContext, router: Router, registry: RouteInfo[]): void {
  const r = staffRoutes(router, registry, "/api/admin");

  r.get("/collections", "receipts.view", async (req, res) => {
    const ledgers = await allReceivables(ctx, req.staff!);
    const rows = ledgers
      .filter((l) => l.summary.balancePaise !== 0 || l.summary.openItems.length > 0)
      .map((l) => ({
        customerId: l.customer._id,
        displayName: l.customer.displayName,
        creditHold: l.customer.creditHold,
        creditDays: l.customer.creditDays,
        balancePaise: l.summary.balancePaise,
        overduePaise: l.summary.overduePaise,
        oldestOverdueDays: l.summary.oldestOverdueDays,
        ageing: l.summary.ageing,
      }))
      .sort((a, b) => b.overduePaise - a.overduePaise || b.balancePaise - a.balancePaise);
    const totals = rows.reduce(
      (t, x) => ({
        balancePaise: t.balancePaise + x.balancePaise,
        overduePaise: t.overduePaise + x.overduePaise,
      }),
      { balancePaise: 0, overduePaise: 0 },
    );
    res.json({ rows, totals });
  });

  r.get("/receipts", "receipts.view", async (req, res) => {
    const q = z
      .object({
        status: z.enum(["pending", "confirmed", "rejected"]).optional(),
        customerId: z.string().uuid().optional(),
      })
      .parse(req.query);
    const filter: Record<string, unknown> = {};
    if (q.status) filter.status = q.status;
    if (q.customerId) filter.customerId = q.customerId;
    if (isScopedToAssigned(req.staff!.role)) {
      const mine = await ctx.col.customers
        .find({ salesmanId: req.staff!._id }, { projection: { _id: 1 } })
        .toArray();
      filter.customerId =
        q.customerId && mine.some((m) => m._id === q.customerId)
          ? q.customerId
          : { $in: mine.map((m) => m._id) };
    }
    const receipts = await ctx.col.receipts
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();
    const names = new Map(
      (
        await ctx.col.customers
          .find({ _id: { $in: [...new Set(receipts.map((x) => x.customerId))] } })
          .toArray()
      ).map((c) => [c._id, c.displayName]),
    );
    res.json({ receipts: receipts.map((x) => receiptView(x, names.get(x.customerId))) });
  });

  r.post("/receipts", "receipts.record", async (req, res) => {
    const body = z
      .object({
        customerId: z.string().uuid(),
        amountPaise: z.number().int().min(1).max(1_00_00_000_00),
        mode: z.enum(["upi", "cash", "cheque", "bank_transfer"]),
        date: isoDate.optional(),
        reference: z.string().trim().max(60).optional(),
        allocations: z.array(allocation).max(50).optional(),
      })
      .parse(req.body);
    await getCustomerFor(ctx, req.staff!, body.customerId);
    const receipt = await recordReceipt(ctx, req.actor!, body);
    res.status(201).json({ receipt: receiptView(receipt) });
  });

  r.post("/receipts/:id/confirm", "receipts.confirm", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = z
      .object({
        amountPaise: z.number().int().min(1).optional(),
        date: isoDate.optional(),
        allocations: z.array(allocation).max(50).optional(),
      })
      .parse(req.body ?? {});
    res.json({ receipt: receiptView(await confirmReceipt(ctx, req.actor!, id, body)) });
  });

  r.post("/receipts/:id/reject", "receipts.confirm", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
    res.json({ receipt: receiptView(await rejectReceipt(ctx, req.actor!, id, reason)) });
  });

  r.post("/adjustments", "adjustments.manage", async (req, res) => {
    const body = z
      .object({
        customerId: z.string().uuid(),
        amountPaise: z.number().int().min(-1_00_00_000_00).max(1_00_00_000_00),
        reason: z.string().trim().min(3).max(300),
        date: isoDate.optional(),
      })
      .parse(req.body);
    const customer = await ctx.col.customers.findOne({ _id: body.customerId });
    if (!customer) throw notFound("Customer");
    if (!canAccessCustomer(req.staff!, customer)) throw forbidden();
    res.status(201).json({ adjustment: await createAdjustment(ctx, req.actor!, body) });
  });
}
