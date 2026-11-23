/** GET /api/admin/events: live updates for staff (server-sent events). */
import type { Router } from "express";
import type { AppContext } from "../../context.ts";
import { staffRoutes, type RouteInfo } from "../../http/guard.ts";
import { openStream, staffMessage } from "../../services/live.ts";

export function liveRoutes(ctx: AppContext, router: Router, registry: RouteInfo[]): void {
  const r = staffRoutes(router, registry, "/api/admin");
  r.get("/events", "dashboard.view", (req, res) => {
    const user = req.staff!;
    openStream(ctx, req, res, (event) => staffMessage(ctx, user, event));
  });
}
