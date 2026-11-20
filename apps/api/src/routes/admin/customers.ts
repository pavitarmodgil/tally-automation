import { randomUUID } from "node:crypto";
import type { Router } from "express";
import { z } from "zod";
import { istDate, normalizePhone } from "@tally/core";
import type { AppContext } from "../../context.ts";
import { renderStatement, statementEntries } from "../../documents/operations.ts";
import { conflict, notFound } from "../../http/errors.ts";
import { staffRoutes, type RouteInfo } from "../../http/guard.ts";
import { audit } from "../../services/audit.ts";
import { PricesInput, setCustomerPrices } from "../../services/catalog.ts";
import { exportCustomers, importCustomers } from "../../services/csv.ts";
import {
  CustomerInput,
  createCustomer,
  customerView,
  getCustomerFor,
  searchCustomers,
  updateCustomer,
} from "../../services/customers.ts";
import { issueOrderLink } from "../../services/links.ts";
import {
  creditHoldSuggestion,
  customerReceivables,
  paymentRequest,
} from "../../services/receipts.ts";
import { revokeSessions } from "../../services/sessions.ts";
import { getSettings } from "../../services/settings.ts";
import { orderSummaryView, receiptView } from "../../services/views.ts";

const idParam = z.object({ id: z.string().uuid() });

export function customerRoutes(ctx: AppContext, router: Router, registry: RouteInfo[]): void {
  const r = staffRoutes(router, registry, "/api/admin");

  r.get("/customers", "customers.view", async (req, res) => {
    const q = z
      .object({
        search: z.string().max(100).optional(),
        includeInactive: z.enum(["true", "false"]).optional(),
      })
      .parse(req.query);
    const customers = await searchCustomers(ctx, req.staff!, {
      search: q.search,
      includeInactive: q.includeInactive === "true",
    });
    res.json({ customers: customers.map(customerView) });
  });

  r.get("/customers/export.csv", "customers.manage", async (_req, res) => {
    res.type("text/csv").setHeader("Content-Disposition", 'attachment; filename="customers.csv"');
    res.send(await exportCustomers(ctx));
  });

  r.post("/customers/import", "customers.manage", async (req, res) => {
    const body = z
      .object({ csv: z.string().min(1).max(2_000_000), dryRun: z.boolean().default(true) })
      .parse(req.body);
    res.json({ report: await importCustomers(ctx, req.actor!, body.csv, body.dryRun) });
  });

  r.get("/customers/:id", "customers.view", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const customer = await getCustomerFor(ctx, req.staff!, id);
    const settings = await getSettings(ctx);
    const [summary, orders, receipts, salesman] = await Promise.all([
      customerReceivables(ctx, customer),
      ctx.col.orders.find({ customerId: id }).sort({ createdAt: -1 }).limit(50).toArray(),
      ctx.col.receipts.find({ customerId: id }).sort({ createdAt: -1 }).limit(50).toArray(),
      customer.salesmanId ? ctx.col.users.findOne({ _id: customer.salesmanId }) : null,
    ]);
    res.json({
      customer: customerView(customer),
      salesmanName: salesman?.name,
      receivables: summary,
      creditHoldSuggestion: creditHoldSuggestion(
        summary,
        customer,
        settings.collections.creditHoldOverdueDays,
      ),
      orders: orders.map(orderSummaryView),
      receipts: receipts.map((x) => receiptView(x)),
    });
  });

  r.post("/customers", "customers.manage", async (req, res) => {
    const customer = await createCustomer(ctx, req.actor!, CustomerInput.parse(req.body));
    res.status(201).json({ customer: customerView(customer) });
  });

  r.patch("/customers/:id", "customers.manage", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const patch = z.record(z.string(), z.unknown()).parse(req.body);
    res.json({
      customer: customerView(
        await updateCustomer(ctx, req.actor!, id, patch as Partial<CustomerInput>),
      ),
    });
  });

  r.put("/customers/:id/prices", "prices.manage", async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({
      itemPrices: await setCustomerPrices(ctx, req.actor!, id, PricesInput.parse(req.body)),
    });
  });

  r.post("/customers/:id/link", "customers.send_link", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const customer = await getCustomerFor(ctx, req.staff!, id);
    const link = await issueOrderLink(ctx, req.actor!, customer);
    // Delivery over WhatsApp is handled by the notifications service (M4) when available.
    res.json({ url: link.url, expiresAt: link.expiresAt });
  });

  r.post("/customers/:id/revoke-sessions", "customers.revoke_sessions", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const customer = await getCustomerFor(ctx, req.staff!, id);
    const revoked = await revokeSessions(ctx, "customer", customer._id);
    await audit(
      ctx,
      req.actor!,
      "customer.revoke_sessions",
      { type: "customer", id },
      { meta: { revoked } },
    );
    res.json({ revoked });
  });

  r.get("/customers/:id/statement", "receipts.view", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const customer = await getCustomerFor(ctx, req.staff!, id);
    const [orders, receipts, adjustments, summary, settings] = await Promise.all([
      ctx.col.orders
        .find({ customerId: id, status: "approved", invoice: { $exists: true } })
        .toArray(),
      ctx.col.receipts.find({ customerId: id, status: "confirmed" }).toArray(),
      ctx.col.adjustments.find({ customerId: id }).toArray(),
      customerReceivables(ctx, customer),
      getSettings(ctx),
    ]);
    const entries = statementEntries(customer, orders, receipts, adjustments);
    res
      .type("html")
      .send(renderStatement(customer, entries, summary, settings, istDate(ctx.clock.now())));
  });

  r.get("/customers/:id/payment-request", "receipts.view", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const customer = await getCustomerFor(ctx, req.staff!, id);
    res.json(await paymentRequest(ctx, customer));
  });

  // Pending registrations (unknown numbers that wrote on WhatsApp)
  r.get("/registrations", "registrations.manage", async (_req, res) => {
    const regs = await ctx.col.registrations
      .find({ status: "pending" })
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();
    res.json({
      registrations: regs.map((x) => ({
        id: x._id,
        phone: x.phone,
        profileName: x.profileName,
        firstMessage: x.firstMessage,
        createdAt: x.createdAt,
      })),
    });
  });

  r.post("/registrations/:id/approve", "registrations.manage", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const reg = await ctx.col.registrations.findOne({ _id: id });
    if (!reg) throw notFound("Registration");
    if (reg.status !== "pending")
      throw conflict("ALREADY_HANDLED", "This registration was already handled.");
    const body = z
      .object({
        displayName: z.string().trim().min(1).max(120),
        tallyLedgerName: z.string().trim().min(1).max(120),
        stateCode: z.string().optional(),
        gstin: z.string().optional(),
      })
      .parse(req.body);
    const customer = await createCustomer(
      ctx,
      req.actor!,
      CustomerInput.parse({ ...body, phones: [reg.phone] }),
    );
    await ctx.col.registrations.updateOne(
      { _id: id },
      { $set: { status: "approved", customerId: customer._id, updatedAt: ctx.clock.now() } },
    );
    res.json({ customer: customerView(customer) });
  });

  r.post("/registrations/:id/dismiss", "registrations.manage", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const updated = await ctx.col.registrations.updateOne(
      { _id: id, status: "pending" },
      { $set: { status: "dismissed", updatedAt: ctx.clock.now() } },
    );
    if (updated.matchedCount === 0) throw notFound("Pending registration");
    await audit(ctx, req.actor!, "registration.dismiss", { type: "registration", id });
    res.json({ ok: true });
  });
}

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
