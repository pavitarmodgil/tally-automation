/**
 * Bridge protocol (/api/bridge/*). Authenticated by the bridge API key (Bearer), compared
 * as a SHA-256 hash in constant time. No cookies, so CSRF does not apply.
 */
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../context.ts";
import { AppError } from "../http/errors.ts";
import type { RouteInfo } from "../http/guard.ts";
import {
  claimJobs,
  heartbeat,
  reportJob,
  storeMasters,
  verifyBridgeKey,
} from "../services/sync.ts";

export function bridgeRoutes(ctx: AppContext, registry: RouteInfo[]): Router {
  const router = Router();
  for (const p of ["heartbeat", "claim", "report", "masters"]) {
    registry.push({ method: "POST", path: `/api/bridge/${p}`, access: { kind: "bridge" } });
  }

  router.use(async (req, _res, next) => {
    const header = req.get("authorization") ?? "";
    const key = header.startsWith("Bearer ") ? header.slice(7).trim() : req.get("x-bridge-key");
    if (!(await verifyBridgeKey(ctx, key))) {
      return next(
        new AppError(
          401,
          "BAD_BRIDGE_KEY",
          "Bridge key missing or wrong. Create one in Settings → Accounting.",
        ),
      );
    }
    req.actor = { kind: "bridge", id: "bridge", name: "Tally bridge" };
    next();
  });

  router.post("/heartbeat", async (req, res) => {
    const body = z
      .object({ agentVersion: z.string().max(40), tallyReachable: z.boolean() })
      .parse(req.body);
    res.json(await heartbeat(ctx, body));
  });

  router.post("/claim", async (req, res) => {
    const { max } = z
      .object({ max: z.number().int().min(1).max(50).default(10) })
      .parse(req.body ?? {});
    res.json({ jobs: await claimJobs(ctx, `bridge:${req.ip ?? "?"}`, max) });
  });

  router.post("/report", async (req, res) => {
    const report = z
      .object({
        jobId: z.string().uuid(),
        outcome: z.enum(["created", "rejected", "unreachable", "ambiguous"]),
        raw: z.string().max(200_000).optional(),
        existence: z.enum(["exists", "absent", "error"]).optional(),
        error: z.string().max(200).optional(),
      })
      .parse(req.body);
    const job = await reportJob(ctx, report);
    res.json({ state: job.state });
  });

  router.post("/masters", async (req, res) => {
    const names = z.array(z.string().max(200)).max(20_000);
    const body = z
      .object({
        ledgers: names,
        stockItems: z
          .array(z.object({ name: z.string().max(200), baseUnits: z.string().max(40).optional() }))
          .max(20_000),
        units: names,
      })
      .parse(req.body);
    await storeMasters(ctx, body);
    res.json({ ok: true });
  });

  return router;
}
