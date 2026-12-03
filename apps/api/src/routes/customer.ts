/**
 * Customer API (/api/c). A customer session sees only that customer's catalog prices,
 * orders, invoices, balance and receipts (§8). No unauthenticated lookup by phone exists.
 */
import { Router, type Request } from "express";
import { ipKeyGenerator } from "express-rate-limit";
import QRCode from "qrcode";
import { z } from "zod";
import { isIsoDate, normalizePhone } from "@tally/core";
import type { AppContext } from "../context.ts";
import { invoiceDocument, invoiceFilename, renderInvoiceHtml } from "../documents/invoice.ts";
import { renderInvoicePdf } from "../documents/pdf.ts";
import {
  CUSTOMER_COOKIE,
  clearSessionCookie,
  readCookie,
  setSessionCookie,
} from "../http/cookies.ts";
import { AppError, notFound } from "../http/errors.ts";
import { customerPolicy, customerSession, type RouteInfo } from "../http/guard.ts";
import { limiter } from "../http/rate-limit.ts";
import { exchangeLink, linkErrorMessage } from "../services/links.ts";
import {
  cancelOrder,
  getOrderForCustomer,
  placeCustomerOrder,
  reorderQuote,
  usualItemIds,
} from "../services/orders.ts";
import { customerCatalog, customerQuoteView, quoteFor } from "../services/quotes.ts";
import { claimPayment, customerReceivables, paymentRequest } from "../services/receipts.ts";
import { createSession, deleteSession, findSession } from "../services/sessions.ts";
import { customerMessage, openStream } from "../services/live.ts";
import { getSettings } from "../services/settings.ts";
import { customerOrderView, receiptView } from "../services/views.ts";

const lineSchema = z.object({
  itemId: z.string().uuid(),
  qty: z.number().int().min(1).max(1_000_000),
});
const idParam = z.object({ id: z.string().uuid() });

/** Customer-route limiter; per customer once signed in, else per IP. */
function customerLimiter(
  ctx: AppContext,
  name: string,
  windowMs: number,
  limit: number,
  keyByCustomer = false,
) {
  return limiter(ctx, {
    name: `c-${name}`,
    windowMs,
    limit,
    message: "Too many requests. Please wait a moment.",
    ...(keyByCustomer
      ? {
          keyGenerator: (req: Request) =>
            req.customer ? `c:${req.customer._id}` : ipKeyGenerator(req.ip ?? "0.0.0.0"),
        }
      : {}),
  });
}

export async function whatsappDeepLink(ctx: AppContext, text = "order"): Promise<string | null> {
  const n = (await getSettings(ctx)).business.whatsappNumber;
  return n ? `https://wa.me/${n.replace(/^\+/, "")}?text=${encodeURIComponent(text)}` : null;
}

export function customerRoutes(ctx: AppContext, registry: RouteInfo[]): Router {
  const router = Router();
  const secure = ctx.config.isProduction;
  const add = (
    method: RouteInfo["method"],
    path: string,
    kind: "customer" | "public" = "customer",
  ) => registry.push({ method, path: `/api/c${path}`, access: { kind } });

  // ── Link exchange (crawler-safe: only a POST from the page's script consumes a token)
  add("POST", "/session", "public");
  router.post(
    "/session",
    customerLimiter(ctx, "session", 15 * 60_000, 60),
    customerSession(ctx, false),
    async (req, res) => {
      const { token } = z
        .object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/) })
        .parse(req.body);
      const result = await exchangeLink(ctx, token, req.customer?._id);
      if (!result.ok) {
        throw new AppError(410, result.code, linkErrorMessage(result.code), {
          details: { whatsappUrl: await whatsappDeepLink(ctx) },
        });
      }
      if (result.newSession) {
        await deleteSession(ctx, readCookie(req, CUSTOMER_COOKIE));
        const policy = await customerPolicy(ctx);
        const { token: sessionToken } = await createSession(
          ctx,
          "customer",
          result.customerId,
          policy,
        );
        setSessionCookie(res, CUSTOMER_COOKIE, sessionToken, policy.absoluteMs, secure);
      }
      res.json({ ok: true, draft: result.draft ?? null });
    },
  );

  const authed = customerSession(ctx, true);

  add("GET", "/me");
  router.get("/me", customerSession(ctx, false), async (req, res) => {
    // No session is a normal state for this probe (first visit): answer 200, not 401.
    if (!req.customer) {
      res.json({ customer: null, whatsappUrl: await whatsappDeepLink(ctx) });
      return;
    }
    const s = await getSettings(ctx);
    const c = req.customer;
    res.json({
      customer: {
        id: c._id,
        displayName: c.displayName,
        language: c.language ?? "en",
        creditHold: c.creditHold,
        interstate: Boolean(s.business.stateCode) && c.stateCode !== s.business.stateCode,
      },
      business: {
        name: s.business.name,
        initials: s.business.initials,
        whatsappUrl: await whatsappDeepLink(ctx, "hi"),
        showPrices: s.business.showPrices,
        pricingBasis: s.business.pricingBasis,
        minOrderValuePaise: s.business.minOrderValuePaise,
        cutoffNote: s.business.cutoffNote,
        upiEnabled: Boolean(s.collections.upiVpa),
      },
    });
  });

  add("POST", "/logout");
  router.post("/logout", async (req, res) => {
    const token = readCookie(req, CUSTOMER_COOKIE);
    const session = await findSession(ctx, token, "customer", await customerPolicy(ctx));
    if (session) await deleteSession(ctx, token);
    clearSessionCookie(res, CUSTOMER_COOKIE, secure);
    res.json({ ok: true });
  });

  add("GET", "/catalog");
  router.get("/catalog", authed, async (req, res) => {
    res.json(await customerCatalog(ctx, req.customer!, await usualItemIds(ctx, req.customer!._id)));
  });

  add("POST", "/quote");
  router.post(
    "/quote",
    authed,
    customerLimiter(ctx, "quote", 60_000, 120, true),
    async (req, res) => {
      const { lines } = z.object({ lines: z.array(lineSchema).max(200) }).parse(req.body);
      const quote = await quoteFor(ctx, req.customer!, lines, { allowDiscount: false });
      res.json({ quote: customerQuoteView(quote) });
    },
  );

  add("POST", "/orders");
  router.post(
    "/orders",
    authed,
    customerLimiter(ctx, "orders", 60 * 60_000, 60, true),
    async (req, res) => {
      // Unknown keys (e.g. a tampered "price") are stripped: clients send itemId + qty only.
      const body = z
        .object({
          lines: z.array(lineSchema).min(1).max(200),
          fingerprint: z.string().max(20_000),
          idempotencyKey: z.string().min(8).max(64),
          note: z.string().trim().max(500).optional(),
          requestedDate: z.string().refine(isIsoDate).optional(),
          contactPhone: z.string().max(20).optional(),
        })
        .parse(req.body);
      const { order, created } = await placeCustomerOrder(ctx, req.customer!, {
        lines: body.lines,
        fingerprint: body.fingerprint,
        idempotencyKey: body.idempotencyKey,
        customerNote: body.note,
        requestedDate: body.requestedDate,
        contactPhone: body.contactPhone
          ? (normalizePhone(body.contactPhone) ?? undefined)
          : req.customer!.phones[0],
        source: "web",
      });
      res.status(created ? 201 : 200).json({ order: customerOrderView(order) });
    },
  );

  add("PATCH", "/me");
  router.patch("/me", authed, async (req, res) => {
    const body = z.object({ language: z.enum(["en", "hi"]) }).parse(req.body);
    await ctx.col.customers.updateOne(
      { _id: req.customer!._id },
      { $set: { language: body.language, updatedAt: ctx.clock.now() } },
    );
    res.json({ language: body.language });
  });

  add("GET", "/events");
  router.get("/events", authed, (req, res) => {
    const customer = req.customer!;
    openStream(ctx, req, res, (event) => customerMessage(ctx, customer, event));
  });

  add("GET", "/orders");
  router.get("/orders", authed, async (req, res) => {
    const orders = await ctx.col.orders
      .find({ customerId: req.customer!._id })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    res.json({ orders: orders.map(customerOrderView) });
  });

  add("GET", "/orders/:id");
  router.get("/orders/:id", authed, async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ order: customerOrderView(await getOrderForCustomer(ctx, req.customer!._id, id)) });
  });

  add("POST", "/orders/:id/cancel");
  router.post("/orders/:id/cancel", authed, async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { reason } = z
      .object({ reason: z.string().trim().max(200).optional() })
      .parse(req.body ?? {});
    const order = await cancelOrder(ctx, req.actor!, id, reason || "Cancelled by customer");
    res.json({ order: customerOrderView(order) });
  });

  add("POST", "/orders/:id/reorder");
  router.post("/orders/:id/reorder", authed, async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json(await reorderQuote(ctx, req.customer!, id));
  });

  add("GET", "/orders/:id/invoice");
  router.get("/orders/:id/invoice", authed, async (req, res) => {
    const { id } = idParam.parse(req.params);
    const order = await getOrderForCustomer(ctx, req.customer!._id, id);
    const html = renderInvoiceHtml(invoiceDocument(order, await getSettings(ctx)), {
      narrow: req.query.format === "narrow",
      pdfHref: `/api/c/orders/${order._id}/invoice.pdf`,
    });
    res.type("html").send(html);
  });

  add("GET", "/orders/:id/invoice.pdf");
  router.get("/orders/:id/invoice.pdf", authed, async (req, res) => {
    const { id } = idParam.parse(req.params);
    const order = await getOrderForCustomer(ctx, req.customer!._id, id);
    const pdf = await renderInvoicePdf(invoiceDocument(order, await getSettings(ctx)));
    res
      .type("application/pdf")
      .setHeader("Content-Disposition", `inline; filename="${invoiceFilename(order)}"`);
    res.send(pdf);
  });

  add("GET", "/account");
  router.get("/account", authed, async (req, res) => {
    const customer = req.customer!;
    const [summary, receipts, payment] = await Promise.all([
      customerReceivables(ctx, customer),
      ctx.col.receipts
        .find({ customerId: customer._id, status: { $in: ["pending", "confirmed"] } })
        .sort({ createdAt: -1 })
        .limit(50)
        .toArray(),
      paymentRequest(ctx, customer),
    ]);
    res.json({
      balancePaise: summary.balancePaise,
      overduePaise: summary.overduePaise,
      ageing: summary.ageing,
      creditDays: customer.creditDays,
      openInvoices: summary.openItems.map((i) => ({
        id: i.id,
        kind: i.kind,
        number: i.number,
        date: i.date,
        dueDate: i.dueDate,
        amountPaise: i.amountPaise,
        openPaise: i.openPaise,
        daysPastDue: i.daysPastDue,
      })),
      receipts: receipts.map((r) => {
        const v = receiptView(r);
        return {
          id: v.id,
          number: v.number,
          amountPaise: v.amountPaise,
          mode: v.mode,
          date: v.date,
          reference: v.reference,
          status: v.status,
        };
      }),
      payment: {
        ...payment,
        qrDataUrl: payment.link
          ? await QRCode.toDataURL(payment.link, { margin: 1, width: 240 })
          : null,
      },
    });
  });

  add("GET", "/payment-request");
  router.get("/payment-request", authed, async (req, res) => {
    const { orderId } = z.object({ orderId: z.string().uuid().optional() }).parse(req.query);
    const payment = await paymentRequest(ctx, req.customer!, { orderId });
    res.json({
      ...payment,
      qrDataUrl: payment.link
        ? await QRCode.toDataURL(payment.link, { margin: 1, width: 240 })
        : null,
    });
  });

  add("POST", "/payments");
  router.post(
    "/payments",
    authed,
    customerLimiter(ctx, "payments", 60 * 60_000, 20, true),
    async (req, res) => {
      const body = z
        .object({
          amountPaise: z.number().int().min(100).max(1_00_00_000_00),
          utr: z
            .string()
            .trim()
            .regex(/^[A-Za-z0-9]{6,30}$/, "Enter the UTR / reference number from your UPI app"),
          orderIds: z.array(z.string().uuid()).max(50).optional(),
        })
        .parse(req.body);
      const receipt = await claimPayment(ctx, req.customer!, body);
      res.status(201).json({
        receipt: { id: receipt._id, status: receipt.status, amountPaise: receipt.amountPaise },
      });
    },
  );

  router.use((_req, _res, next) => next(notFound("Endpoint")));
  return router;
}
