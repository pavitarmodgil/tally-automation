/**
 * WhatsApp webhook (/api/webhooks/whatsapp). GET: Meta's verification handshake.
 * POST: the raw body is kept (only on this route) to check X-Hub-Signature-256; a bad
 * signature gets 403. Valid requests are acknowledged with 200 at once and processed
 * after the response. Messages are idempotent on the WhatsApp message id.
 */
import express, { Router, type Request } from "express";
import type { InboundEvent, WebhookRequest } from "@tally/whatsapp";
import type { AppContext } from "../context.ts";
import type { RouteInfo } from "../http/guard.ts";
import { maskPhone } from "@tally/core";
import { handleInbound } from "../services/conversation.ts";
import { applyStatus } from "../services/notify.ts";
import { recordWebhookFixture } from "../services/webhook-recorder.ts";

function toWebhookRequest(req: Request): WebhookRequest {
  const headers: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v[0] : v;
  const query: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(req.query)) query[k] = typeof v === "string" ? v : undefined;
  return {
    method: req.method,
    headers,
    query,
    rawBody: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
  };
}

/** Process verified events: idempotent messages, delivery statuses. */
export async function processEvents(ctx: AppContext, events: InboundEvent[]): Promise<void> {
  for (const event of events) {
    if (event.kind === "status") {
      await applyStatus(ctx, event.messageId, event.status, event.error?.reason);
      continue;
    }
    try {
      await ctx.col.waInbound.insertOne({ _id: event.id, from: event.from, at: ctx.clock.now() });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) continue; // duplicate delivery from Meta
      throw err;
    }
    await ctx.col.waContacts.updateOne(
      { _id: event.from },
      { $set: { lastInboundAt: ctx.clock.now() } },
      { upsert: true },
    );
    ctx.logger.info({ from: maskPhone(event.from), type: event.type }, "whatsapp inbound");
    await handleInbound(ctx, event);
  }
}

export function webhookRoutes(ctx: AppContext, registry: RouteInfo[]): Router {
  const router = Router();
  registry.push({ method: "GET", path: "/api/webhooks/whatsapp", access: { kind: "webhook" } });
  registry.push({ method: "POST", path: "/api/webhooks/whatsapp", access: { kind: "webhook" } });

  router.get("/whatsapp", (req, res) => {
    const result = ctx.whatsapp.verifyWebhook(toWebhookRequest(req));
    if (!result.ok) {
      res.status(result.status).type("text/plain").send("Forbidden");
      return;
    }
    res
      .status(200)
      .type("text/plain")
      .send(result.challenge ?? "");
  });

  router.post("/whatsapp", express.raw({ type: "*/*", limit: "1mb" }), (req, res) => {
    const wr = toWebhookRequest(req);
    const verified = ctx.whatsapp.verifyWebhook(wr);
    if (!verified.ok) {
      ctx.logger.warn("whatsapp webhook with a bad signature refused");
      res
        .status(403)
        .json({ error: { code: "BAD_SIGNATURE", message: "Signature check failed." } });
      return;
    }
    const events = ctx.whatsapp.parseInbound(wr);
    res.status(200).json({ ok: true });
    if (ctx.config.WHATSAPP_RECORD_DIR)
      recordWebhookFixture(ctx, ctx.config.WHATSAPP_RECORD_DIR, wr.rawBody);
    ctx.events.track(processEvents(ctx, events));
  });
  return router;
}
