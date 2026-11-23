import type { Router } from "express";
import { z } from "zod";
import { ROLES, addDays, isScopedToAssigned, istDate, istStartOfDay } from "@tally/core";
import type { AppContext } from "../../context.ts";
import { notFound } from "../../http/errors.ts";
import { staffRoutes, type RouteInfo } from "../../http/guard.ts";
import { allReceivables } from "../../services/receipts.ts";
import { getSettings, updateSettings } from "../../services/settings.ts";
import { createUser, publicUser, setPassword, updateUser } from "../../services/users.ts";
import { completeSetup, sendWhatsappTest, setupChecklist } from "../../services/setup.ts";
import { exportAll } from "../../services/export.ts";
import { audit } from "../../services/audit.ts";
import { listSessions, revokeSessions } from "../../services/sessions.ts";

const idParam = z.object({ id: z.string().uuid() });

export function systemRoutes(ctx: AppContext, router: Router, registry: RouteInfo[]): void {
  const r = staffRoutes(router, registry, "/api/admin");

  /** Inbox: every number leads to an action. Salesmen see their own customers only. */
  r.get("/dashboard", "dashboard.view", async (req, res) => {
    const user = req.staff!;
    const scoped = isScopedToAssigned(user.role);
    const mine = scoped
      ? (
          await ctx.col.customers
            .find({ salesmanId: user._id }, { projection: { _id: 1 } })
            .toArray()
        ).map((c) => c._id)
      : null;
    const scope = mine ? { customerId: { $in: mine } } : {};
    const now = ctx.clock.now();
    const today = istDate(now);
    const weekStart = istStartOfDay(addDays(today, -6));
    const [
      toReview,
      awaitingSync,
      syncProblems,
      pendingPayments,
      registrations,
      recent,
      bridge,
      settings,
      ledgers,
    ] = await Promise.all([
      ctx.col.orders.countDocuments({ ...scope, status: "placed" }),
      ctx.col.orders.countDocuments({ ...scope, "sync.state": { $in: ["queued", "syncing"] } }),
      ctx.col.orders.countDocuments({ ...scope, "sync.state": { $in: ["failed", "unknown"] } }),
      ctx.col.receipts
        .find({ ...scope, status: "pending" }, { projection: { amountPaise: 1 } })
        .toArray(),
      scoped ? 0 : ctx.col.registrations.countDocuments({ status: "pending" }),
      ctx.col.orders
        .find(
          { ...scope, createdAt: { $gte: weekStart }, status: { $in: ["placed", "approved"] } },
          { projection: { createdAt: 1, "pricing.totals.grandTotalPaise": 1 } },
        )
        .toArray(),
      ctx.col.bridge.findOne({ _id: "bridge" }),
      getSettings(ctx),
      allReceivables(ctx, user),
    ]);
    const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
    const byDay = new Map(days.map((d) => [d, 0]));
    for (const o of recent) {
      const d = istDate(o.createdAt);
      byDay.set(d, (byDay.get(d) ?? 0) + o.pricing.totals.grandTotalPaise);
    }
    res.json({
      toReview,
      awaitingSync,
      syncProblems,
      pendingPayments: {
        count: pendingPayments.length,
        amountPaise: pendingPayments.reduce((s, p) => s + p.amountPaise, 0),
      },
      pendingRegistrations: registrations,
      overduePaise: ledgers.reduce((s, l) => s + l.summary.overduePaise, 0),
      overdueCustomers: ledgers.filter((l) => l.summary.overduePaise > 0).length,
      todayOrderValuePaise: byDay.get(today) ?? 0,
      last7Days: days.map((d) => ({ date: d, valuePaise: byDay.get(d) ?? 0 })),
      accountingMode: settings.accounting.mode,
      tally:
        settings.accounting.mode === "tally"
          ? {
              transport: ctx.config.TALLY_TRANSPORT,
              lastHeartbeatAt: bridge?.lastHeartbeatAt ?? null,
              tallyReachable: bridge?.tallyReachable ?? false,
              lastSyncAt: bridge?.lastSyncAt ?? null,
              offlineSince: bridge?.offlineSince ?? null,
            }
          : null,
    });
  });

  r.get("/export/all.zip", "data.export", async (req, res) => {
    const { filename, data } = await exportAll(ctx, req.actor!);
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Cache-Control", "no-store");
    res.send(data);
  });

  r.get("/setup", "settings.manage", async (_req, res) => {
    res.json(await setupChecklist(ctx));
  });

  r.post("/setup/whatsapp-test", "settings.manage", async (req, res) => {
    const { phone } = z.object({ phone: z.string().trim().min(1).max(20) }).parse(req.body);
    const test = await sendWhatsappTest(ctx, req.actor!, phone);
    res.json({ test, checklist: await setupChecklist(ctx) });
  });

  r.post("/setup/complete", "settings.manage", async (req, res) => {
    await completeSetup(ctx, req.actor!);
    res.json(await setupChecklist(ctx));
  });

  r.get("/settings", "settings.view", async (_req, res) => {
    const settings = await getSettings(ctx);
    res.json({
      settings,
      deployment: {
        tallyTransport: ctx.config.TALLY_TRANSPORT,
        whatsappProvider: ctx.config.WHATSAPP_PROVIDER,
        graphVersion: ctx.config.WHATSAPP_GRAPH_VERSION,
        publicBaseUrl: ctx.config.PUBLIC_BASE_URL,
        demo: ctx.config.DEMO_MODE,
      },
    });
  });

  r.patch("/settings", "settings.manage", async (req, res) => {
    const patch = z.record(z.string(), z.unknown()).parse(req.body);
    res.json({ settings: await updateSettings(ctx, req.actor!, patch) });
  });

  r.get("/users", "users.manage", async (_req, res) => {
    const users = await ctx.col.users.find().sort({ role: 1, name: 1 }).toArray();
    res.json({ users: users.map(publicUser) });
  });

  r.post("/users", "users.manage", async (req, res) => {
    const body = z
      .object({
        username: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9._-]{3,32}$/, "3–32 letters, digits, . _ -"),
        name: z.string().trim().min(1).max(80),
        role: z.enum(ROLES),
        password: z.string().min(1).max(200),
        phone: z.string().trim().max(20).optional(),
      })
      .parse(req.body);
    const user = await createUser(ctx, req.actor!, body);
    res.status(201).json({ user: publicUser(user) });
  });

  r.patch("/users/:id", "users.manage", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        role: z.enum(ROLES).optional(),
        active: z.boolean().optional(),
        phone: z.string().trim().max(20).optional(),
      })
      .parse(req.body);
    res.json({ user: publicUser(await updateUser(ctx, req.actor!, id, body)) });
  });

  r.get("/users/:id/sessions", "users.manage", async (req, res) => {
    const { id } = idParam.parse(req.params);
    res.json({ sessions: await listSessions(ctx, id, req.sessionId) });
  });

  r.post("/users/:id/sign-out", "users.manage", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const n = await revokeSessions(ctx, "staff", id, req.sessionId);
    await audit(ctx, req.actor!, "user.sign_out", { type: "user", id }, { meta: { count: n } });
    res.json({ revoked: n });
  });

  r.post("/users/:id/reset-password", "users.manage", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { password } = z.object({ password: z.string().min(1).max(200) }).parse(req.body);
    if (!(await ctx.col.users.findOne({ _id: id }))) throw notFound("User");
    await setPassword(ctx, req.actor!, id, password);
    res.json({ ok: true });
  });

  r.get("/audit", "audit.view", async (req, res) => {
    const q = z
      .object({
        action: z.string().max(60).optional(),
        entityType: z.string().max(30).optional(),
        entityId: z.string().max(60).optional(),
        before: z.string().datetime().optional(),
        limit: z.coerce.number().int().min(1).max(500).optional(),
      })
      .parse(req.query);
    const filter: Record<string, unknown> = {};
    if (q.action) filter.action = { $regex: `^${q.action.replace(/[^a-z._]/gi, "")}` };
    if (q.entityType) filter["entity.type"] = q.entityType;
    if (q.entityId) filter["entity.id"] = q.entityId;
    if (q.before) filter.at = { $lt: new Date(q.before) };
    const entries = await ctx.col.auditLog
      .find(filter)
      .sort({ at: -1 })
      .limit(q.limit ?? 100)
      .toArray();
    res.json({
      entries: entries.map((e) => ({
        id: e._id,
        at: e.at,
        actor: e.actor,
        action: e.action,
        entity: e.entity,
        before: e.before,
        after: e.after,
        meta: e.meta,
      })),
    });
  });
}
