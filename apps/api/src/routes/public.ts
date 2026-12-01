/**
 * Public, signed, expiring links (no session): the invoice PDF that WhatsApp downloads
 * when we send a document message.
 */
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { invoiceDocument, invoiceFilename } from "../documents/invoice.ts";
import { renderInvoicePdf } from "../documents/pdf.ts";
import { AppError } from "../http/errors.ts";
import type { RouteInfo } from "../http/guard.ts";
import { verifySignedToken } from "../services/crypto.ts";
import { getSettings } from "../services/settings.ts";

export function publicRoutes(ctx: AppContext, registry: RouteInfo[]): Router {
  const router = Router();
  registry.push({ method: "GET", path: "/api/public/invoice/:token", access: { kind: "public" } });
  router.get("/invoice/:token", async (req, res) => {
    const { token } = z.object({ token: z.string().max(400) }).parse(req.params);
    const payload = verifySignedToken<{ o?: string; exp?: number }>(token, ctx.config.APP_SECRET);
    if (!payload?.o || !payload.exp || payload.exp < ctx.clock.now().getTime()) {
      throw new AppError(
        404,
        "LINK_EXPIRED",
        "This invoice link has expired. Ask us on WhatsApp for a new one.",
      );
    }
    const order = await ctx.col.orders.findOne({ _id: payload.o });
    if (!order?.invoice) throw new AppError(404, "NOT_FOUND", "Invoice not found.");
    const pdf = await renderInvoicePdf(invoiceDocument(order, await getSettings(ctx)));
    res
      .type("application/pdf")
      .setHeader("Content-Disposition", `inline; filename="${invoiceFilename(order)}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(pdf);
  });
  return router;
}
