/**
 * Staff WhatsApp actions (send order link, invoice, reminder) and the WhatsApp
 * simulator (dev/demo only: the simulator provider must be active).
 */
import type { Router } from "express";
import { z } from "zod";
import { normalizePhone } from "@tally/core";
import type { AppContext } from "../../context.ts";
import { notFound } from "../../http/errors.ts";
import { staffRoutes, type RouteInfo } from "../../http/guard.ts";
import { getCustomerFor } from "../../services/customers.ts";
import { issueOrderLink } from "../../services/links.ts";
import { renderTemplateBody, text } from "../../services/messages.ts";
import { sendInvoiceDocument } from "../../services/notifications.ts";
import { send } from "../../services/notify.ts";
import { getOrderForStaff } from "../../services/orders.ts";
import { sendPaymentReminder } from "../../services/reminders.ts";
import { getSettings } from "../../services/settings.ts";
import { processEvents } from "../webhook.ts";
import type { SimEntry } from "@tally/whatsapp";
import { TEMPLATE_KEYS, type TemplateKey } from "../../settings.ts";

const idParam = z.object({ id: z.string().uuid() });

export function whatsappRoutes(ctx: AppContext, router: Router, registry: RouteInfo[]): void {
  const r = staffRoutes(router, registry, "/api/admin");

  r.post("/customers/:id/send-link", "customers.send_link", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const customer = await getCustomerFor(ctx, req.staff!, id);
    const link = await issueOrderLink(ctx, req.actor!, customer);
    const to = customer.phones[0];
    const settings = await getSettings(ctx);
    const body = text("orderLink", { name: customer.displayName }, settings.whatsapp.texts);
    const n = to
      ? await send(ctx, {
          to,
          customerId: customer._id,
          event: "order_link",
          summary: `${body} ${link.url}`,
          free: () =>
            ctx.whatsapp.sendCtaUrl(
              to,
              body,
              text("orderLinkButton", {}, settings.whatsapp.texts),
              link.url,
            ),
        })
      : null;
    res.json({
      url: link.url,
      expiresAt: link.expiresAt,
      whatsapp: n ? { status: n.status, reason: n.reason } : null,
    });
  });

  r.post("/orders/:id/send-invoice", "orders.approve", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const order = await getOrderForStaff(ctx, req.staff!, id);
    const customer = await ctx.col.customers.findOne({ _id: order.customerId });
    if (!customer || !order.invoice) throw notFound("Invoice");
    const n = await sendInvoiceDocument(ctx, order, customer);
    res.json({ whatsapp: n ? { status: n.status, reason: n.reason } : null });
  });

  r.post("/customers/:id/reminder", "reminders.send", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const customer = await getCustomerFor(ctx, req.staff!, id);
    const n = await sendPaymentReminder(ctx, customer, req.actor!);
    res.json({ whatsapp: n ? { status: n.status, reason: n.reason } : null });
  });

  // ── Simulator ─────────────────────────────────────────────────────────────
  const sim = () => {
    if (!ctx.simulator || ctx.config.isProduction) throw notFound("WhatsApp simulator");
    return ctx.simulator;
  };
  /** Show template sends the way the customer would see them: the approved body, filled in. */
  const renderConversation = async (entries: SimEntry[]) => {
    const settings = await getSettings(ctx);
    const byName = new Map<string, TemplateKey>();
    for (const key of TEMPLATE_KEYS) {
      byName.set(key, key);
      const configured = settings.whatsapp.templates[key]?.name;
      if (configured) byName.set(configured, key);
    }
    return entries.map((e) => {
      if (e.direction !== "out" || e.kind !== "template" || !e.template) return e;
      const key = byName.get(e.template.name);
      return key ? { ...e, text: renderTemplateBody(key, e.template.params) } : e;
    });
  };

  r.get("/simulator", "simulator.use", async (req, res) => {
    const s = sim();
    const q = z.object({ phone: z.string().optional() }).parse(req.query);
    const customers = await ctx.col.customers
      .find({ active: true }, { projection: { displayName: 1, phones: 1 } })
      .sort({ displayName: 1 })
      .toArray();
    const phone = q.phone ? normalizePhone(q.phone) : null;
    res.json({
      phones: [...new Set([...customers.flatMap((c) => c.phones), ...s.phones()])],
      customers: customers.map((c) => ({
        id: c._id,
        displayName: c.displayName,
        phones: c.phones,
      })),
      conversation: phone ? await renderConversation(s.conversation(phone)) : [],
    });
  });

  r.post("/simulator/send", "simulator.use", async (req, res) => {
    const s = sim();
    const body = z
      .object({
        from: z.string().min(6).max(20),
        text: z.string().max(1000).optional(),
        replyId: z.string().max(256).optional(),
        title: z.string().max(100).optional(),
        audio: z.boolean().optional(),
        profileName: z.string().max(60).optional(),
      })
      .parse(req.body);
    const from = normalizePhone(body.from);
    if (!from) throw notFound("Phone");
    const input = body.audio
      ? { audio: true as const }
      : body.replyId
        ? { replyId: body.replyId, title: body.title ?? body.replyId }
        : { text: body.text ?? "" };
    const wr = s.inbound(from, input, body.profileName);
    if (!ctx.whatsapp.verifyWebhook(wr).ok) throw notFound("Simulator");
    await processEvents(ctx, ctx.whatsapp.parseInbound(wr));
    await ctx.events.idle();
    res.json({ conversation: await renderConversation(s.conversation(from)) });
  });

  r.post("/simulator/status", "simulator.use", async (req, res) => {
    const s = sim();
    const body = z
      .object({ messageId: z.string().max(200), status: z.enum(["delivered", "read", "failed"]) })
      .parse(req.body);
    await processEvents(
      ctx,
      s.parseInbound(
        s.status(body.messageId, body.status, body.status === "failed" ? 131026 : undefined),
      ),
    );
    res.json({ ok: true });
  });
}
