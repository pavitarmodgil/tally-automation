import { Router } from "express";
import type { AppContext } from "../context.ts";
import { pingDb } from "../db/mongo.ts";

export function healthRoutes(ctx: AppContext): Router {
  const r = Router();
  // Liveness: the process is up. Never touches the database.
  r.get("/health", (_req, res) => {
    res.json({ status: "ok", uptimeSeconds: Math.round(process.uptime()) });
  });
  // Readiness: the database answers a ping within 2 s.
  r.get("/ready", async (_req, res) => {
    const dbOk = await pingDb(ctx.db);
    res.status(dbOk ? 200 : 503).json({ status: dbOk ? "ready" : "unavailable", db: dbOk });
  });
  return r;
}
