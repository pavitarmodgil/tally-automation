import type { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { notFound } from "../../http/errors.ts";
import { staffRoutes, type RouteInfo } from "../../http/guard.ts";
import {
  renderJobXml,
  requestMasters,
  resolveJob,
  retryJob,
  rotateBridgeKey,
  syncOverview,
} from "../../services/sync.ts";

const idParam = z.object({ id: z.string().uuid() });

export function syncRoutes(ctx: AppContext, router: Router, registry: RouteInfo[]): void {
  const r = staffRoutes(router, registry, "/api/admin");

  r.get("/sync", "sync.view", async (_req, res) => {
    res.json(await syncOverview(ctx));
  });

  /** XML for manual import (Gateway of Tally → Import → Transactions). */
  r.get("/sync/jobs/:id/xml", "sync.view", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const job = await ctx.col.syncJobs.findOne({ _id: id });
    if (!job) throw notFound("Sync job");
    const { xml } = await renderJobXml(ctx, job);
    res
      .type("application/xml")
      .setHeader(
        "Content-Disposition",
        `attachment; filename="${job.docNumber.replace(/\//g, "-")}.xml"`,
      )
      .send(xml);
  });

  r.get("/orders/:id/xml", "sync.view", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const job = await ctx.col.syncJobs.findOne({ kind: "sales", refId: id });
    if (!job) throw notFound("Voucher (the order isn't approved, or accounting mode is none)");
    const { xml } = await renderJobXml(ctx, job);
    res
      .type("application/xml")
      .setHeader(
        "Content-Disposition",
        `attachment; filename="${job.docNumber.replace(/\//g, "-")}.xml"`,
      )
      .send(xml);
  });

  r.post("/sync/jobs/:id/retry", "sync.retry", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const job = await retryJob(ctx, req.actor!, id);
    res.json({ state: job.state });
  });

  r.post("/sync/jobs/:id/resolve", "sync.resolve", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { action } = z.object({ action: z.enum(["mark_synced", "resend"]) }).parse(req.body);
    const job = await resolveJob(ctx, req.actor!, id, action);
    res.json({ state: job.state });
  });

  r.post("/sync/masters/refresh", "sync.retry", async (_req, res) => {
    await requestMasters(ctx);
    res.json({ ok: true });
  });

  r.post("/sync/bridge-key", "bridge.manage", async (req, res) => {
    const key = await rotateBridgeKey(ctx, req.actor!);
    res
      .status(201)
      .json({ key, note: "Copy this key into the bridge's .env now; it is not shown again." });
  });
}
