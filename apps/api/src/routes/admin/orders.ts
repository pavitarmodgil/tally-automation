import type { Router } from "express";
import { z } from "zod";
import { can, isIsoDate, istDate } from "@tally/core";
import type { AppContext } from "../../context.ts";
import { invoiceDocument, invoiceFilename, renderInvoiceHtml } from "../../documents/invoice.ts";
import { pickingRows, renderPicking, renderSlip } from "../../documents/operations.ts";
import { staffRoutes, type RouteInfo } from "../../http/guard.ts";
import { notFound } from "../../http/errors.ts";
import {
  approveOrder,
  bulkApprove,
  cancelOrder,
  createStaffOrder,
  editOrderLines,
  getOrderForStaff,
  listOrders,
  rejectOrder,
  setFulfilment,
  updateOrderNotes,
} from "../../services/orders.ts";
import { getCustomerFor } from "../../services/customers.ts";
import { customerQuoteView, quoteFor } from "../../services/quotes.ts";
import { recordReceipt } from "../../services/receipts.ts";
import { getSettings } from "../../services/settings.ts";
import { masterIssues } from "../../services/sync.ts";
import { orderSummaryView, orderTimeline, staffOrderView } from "../../services/views.ts";
import { renderInvoicePdf } from "../../documents/pdf.ts";

const isoDate = z.string().refine(isIsoDate, "Use YYYY-MM-DD");
const lineSchema = z.object({
  itemId: z.string().uuid(),
  qty: z.number().int().min(0).max(1_000_000),
  discountBp: z.number().int().min(0).max(10_000).optional(),
});
const idParam = z.object({ id: z.string().uuid() });

export function orderRoutes(ctx: AppContext, router: Router, registry: RouteInfo[]): void {
  const r = staffRoutes(router, registry, "/api/admin");

  r.get("/orders", "dashboard.view", async (req, res) => {
    const q = z
      .object({
        tab: z.enum(["review", "approved", "sync", "all"]).optional(),
        search: z.string().max(100).optional(),
        from: isoDate.optional(),
        to: isoDate.optional(),
        customerId: z.string().uuid().optional(),
        salesmanId: z.string().uuid().optional(),
        cursor: z.string().max(200).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
      })
      .parse(req.query);
    const page = await listOrders(ctx, req.staff!, q);
    res.json({ orders: page.orders.map(orderSummaryView), nextCursor: page.nextCursor });
  });

  r.get("/orders/:id", "dashboard.view", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const order = await getOrderForStaff(ctx, req.staff!, id);
    res.json({
      order: staffOrderView(order),
      timeline: await orderTimeline(ctx, order),
      masterIssues: await masterIssues(ctx, order._id),
    });
  });

  r.post("/orders/quote", "orders.create", async (req, res) => {
    const body = z
      .object({ customerId: z.string().uuid(), lines: z.array(lineSchema).max(200) })
      .parse(req.body);
    const customer = await getCustomerFor(ctx, req.staff!, body.customerId);
    const quote = await quoteFor(ctx, customer, body.lines, {
      allowDiscount: can(req.staff!.role, "orders.discount"),
    });
    res.json({ quote: { ...customerQuoteView(quote), lines: quote.lines } });
  });

  r.post("/orders", "orders.create", async (req, res) => {
    const body = z
      .object({
        customerId: z.string().uuid(),
        lines: z.array(lineSchema).min(1).max(200),
        idempotencyKey: z.string().min(8).max(64).optional(),
        customerNote: z.string().trim().max(500).optional(),
        internalNote: z.string().trim().max(500).optional(),
        requestedDate: isoDate.optional(),
      })
      .parse(req.body);
    const order = await createStaffOrder(ctx, req.staff!, body.customerId, body);
    res.status(201).json({ order: staffOrderView(order) });
  });

  r.patch("/orders/:id/lines", "orders.edit", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = z.object({ lines: z.array(lineSchema).max(200) }).parse(req.body);
    const order = await editOrderLines(ctx, req.staff!, id, body.lines);
    res.json({ order: staffOrderView(order) });
  });

  r.patch("/orders/:id/notes", "orders.edit", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = z.object({ internalNote: z.string().trim().max(500).optional() }).parse(req.body);
    res.json({ order: staffOrderView(await updateOrderNotes(ctx, req.staff!, id, body)) });
  });

  r.post("/orders/:id/approve", "orders.approve", async (req, res) => {
    const { id } = idParam.parse(req.params);
    await getOrderForStaff(ctx, req.staff!, id);
    res.json({ order: staffOrderView(await approveOrder(ctx, req.actor!, id)) });
  });

  r.post("/orders/bulk-approve", "orders.approve", async (req, res) => {
    const body = z.object({ orderIds: z.array(z.string().uuid()).min(1).max(100) }).parse(req.body);
    res.json({ results: await bulkApprove(ctx, req.actor!, body.orderIds) });
  });

  r.post("/orders/:id/reject", "orders.reject", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
    await getOrderForStaff(ctx, req.staff!, id);
    res.json({ order: staffOrderView(await rejectOrder(ctx, req.actor!, id, body.reason)) });
  });

  r.post("/orders/:id/cancel", "orders.cancel", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
    await getOrderForStaff(ctx, req.staff!, id);
    res.json({ order: staffOrderView(await cancelOrder(ctx, req.actor!, id, body.reason)) });
  });

  r.post("/orders/:id/fulfilment", "orders.fulfil", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = z
      .object({
        state: z.enum(["packed", "dispatched", "delivered"]),
        cashCollectedPaise: z.number().int().min(1).optional(),
      })
      .parse(req.body);
    const order = await setFulfilment(ctx, req.actor!, id, body.state);
    let receipt;
    if (body.state === "delivered" && body.cashCollectedPaise && order.invoice) {
      receipt = await recordReceipt(
        ctx,
        req.actor!,
        {
          customerId: order.customerId,
          amountPaise: body.cashCollectedPaise,
          mode: "cash",
          reference: `Delivery of ${order.invoice.number}`,
          allocations: [
            {
              orderId: order._id,
              amountPaise: Math.min(body.cashCollectedPaise, order.pricing.totals.grandTotalPaise),
            },
          ],
          orderId: order._id,
        },
        "delivery",
      );
    }
    res.json({ order: staffOrderView(order), receiptId: receipt?._id });
  });

  // Documents
  r.get("/orders/:id/invoice", "dashboard.view", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const order = await getOrderForStaff(ctx, req.staff!, id);
    const narrow = req.query.format === "narrow";
    const html = renderInvoiceHtml(invoiceDocument(order, await getSettings(ctx)), {
      narrow,
      pdfHref: `/api/admin/orders/${order._id}/invoice.pdf`,
    });
    res.type("html").send(html);
  });

  r.get("/orders/:id/invoice.pdf", "dashboard.view", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const order = await getOrderForStaff(ctx, req.staff!, id);
    const pdf = await renderInvoicePdf(invoiceDocument(order, await getSettings(ctx)));
    res
      .type("application/pdf")
      .setHeader("Content-Disposition", `inline; filename="${invoiceFilename(order)}"`);
    res.send(pdf);
  });

  r.get("/orders/:id/slip", "reports.picking", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const order = await ctx.col.orders.findOne({ _id: id });
    if (!order) throw notFound("Order");
    res.type("html").send(renderSlip(order, await getSettings(ctx), order.contactPhone));
  });

  r.get("/picking", "reports.picking", async (req, res) => {
    const { date, format } = z
      .object({ date: isoDate.optional(), format: z.enum(["json", "html"]).optional() })
      .parse(req.query);
    const day = date ?? istDate(ctx.clock.now());
    const orders = await ctx.col.orders
      .find({
        status: "approved",
        "fulfilment.state": { $in: ["pending", "packed"] },
        "invoice.date": { $lte: day },
      })
      .sort({ number: 1 })
      .toArray();
    if (format === "html") {
      res.type("html").send(renderPicking(day, orders, await getSettings(ctx)));
      return;
    }
    res.json({ date: day, orders: orders.map(orderSummaryView), items: pickingRows(orders) });
  });
}
