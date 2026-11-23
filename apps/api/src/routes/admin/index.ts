import { Router } from "express";
import type { AppContext } from "../../context.ts";
import { notFound } from "../../http/errors.ts";
import { staffSession, type RouteInfo } from "../../http/guard.ts";
import { authRoutes } from "./auth.ts";
import { catalogRoutes } from "./catalog.ts";
import { liveRoutes } from "./live.ts";
import { collectionRoutes } from "./collections.ts";
import { customerRoutes as adminCustomerRoutes } from "./customers.ts";
import { orderRoutes } from "./orders.ts";
import { syncRoutes } from "./sync.ts";
import { systemRoutes } from "./system.ts";
import { whatsappRoutes } from "./whatsapp.ts";

export type AdminExtension = (ctx: AppContext, router: Router, registry: RouteInfo[]) => void;

/** Staff API at /api/admin. Everything after the auth routes requires a staff session. */
export function adminRouter(
  ctx: AppContext,
  registry: RouteInfo[],
  extensions: AdminExtension[] = [],
): Router {
  const router = Router();
  authRoutes(ctx, router, registry);
  router.use(staffSession(ctx, true));
  orderRoutes(ctx, router, registry);
  adminCustomerRoutes(ctx, router, registry);
  catalogRoutes(ctx, router, registry);
  collectionRoutes(ctx, router, registry);
  systemRoutes(ctx, router, registry);
  syncRoutes(ctx, router, registry);
  whatsappRoutes(ctx, router, registry);
  liveRoutes(ctx, router, registry);
  for (const ext of extensions) ext(ctx, router, registry);
  router.use((_req, _res, next) => next(notFound("Endpoint")));
  return router;
}
