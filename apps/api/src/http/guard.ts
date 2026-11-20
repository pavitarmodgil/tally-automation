/**
 * Request guards: staff and customer authentication, permissions, CSRF, and the
 * route registry used by the table-driven roles × routes test.
 */
import type { NextFunction, Request, RequestHandler, Response, Router } from "express";
import { can, type Permission } from "@tally/core";
import type { AppContext } from "../context.ts";
import type { Actor, CustomerDoc, UserDoc } from "../db/collections.ts";
import { getSettings } from "../services/settings.ts";
import { findSession, STAFF_ABSOLUTE_MS, STAFF_IDLE_MS } from "../services/sessions.ts";
import { CUSTOMER_COOKIE, STAFF_COOKIE, readCookie } from "./cookies.ts";
import { AppError, forbidden, unauthorized } from "./errors.ts";

declare module "express-serve-static-core" {
  interface Request {
    actor?: Actor;
    staff?: UserDoc;
    customer?: CustomerDoc;
    sessionId?: string;
  }
}

export type Access =
  | { kind: "staff"; permission: Permission }
  | { kind: "staff-any" }
  | { kind: "customer" }
  | { kind: "public" }
  | { kind: "bridge" }
  | { kind: "webhook" };

export interface RouteInfo {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
  access: Access;
}

export type Handler = (req: Request, res: Response) => unknown;

/** Mount staff routes that each declare exactly one permission, and record them. */
export function staffRoutes(router: Router, registry: RouteInfo[], base: string) {
  const add =
    (method: RouteInfo["method"]) =>
    (path: string, permission: Permission, handler: Handler): void => {
      registry.push({ method, path: base + path, access: { kind: "staff", permission } });
      const m = method.toLowerCase() as "get" | "post" | "patch" | "put" | "delete";
      router[m](path, requirePermission(permission), handler as RequestHandler);
    };
  return {
    get: add("GET"),
    post: add("POST"),
    patch: add("PATCH"),
    put: add("PUT"),
    delete: add("DELETE"),
  };
}

export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.staff) return next(unauthorized());
    if (!can(req.staff.role, permission)) return next(forbidden());
    next();
  };
}

export const STAFF_POLICY = { idleMs: STAFF_IDLE_MS, absoluteMs: STAFF_ABSOLUTE_MS };

/** Loads the staff session if present; rejects with 401 when `required`. */
export function staffSession(ctx: AppContext, required: boolean): RequestHandler {
  return async (req, _res, next) => {
    const session = await findSession(ctx, readCookie(req, STAFF_COOKIE), "staff", STAFF_POLICY);
    if (session) {
      const user = await ctx.col.users.findOne({ _id: session.subjectId, active: true });
      if (user) {
        req.staff = user;
        req.sessionId = session._id;
        req.actor = { kind: "staff", id: user._id, name: user.name, role: user.role };
        return next();
      }
    }
    if (required) return next(unauthorized());
    next();
  };
}

export async function customerPolicy(ctx: AppContext) {
  const days = (await getSettings(ctx)).orders.customerSessionDays;
  const ms = days * 24 * 3600_000;
  return { idleMs: ms, absoluteMs: ms };
}

export function customerSession(ctx: AppContext, required: boolean): RequestHandler {
  return async (req, _res, next) => {
    const token = readCookie(req, CUSTOMER_COOKIE);
    if (token) {
      const session = await findSession(ctx, token, "customer", await customerPolicy(ctx));
      if (session) {
        const customer = await ctx.col.customers.findOne({ _id: session.subjectId, active: true });
        if (customer) {
          req.customer = customer;
          req.sessionId = session._id;
          req.actor = { kind: "customer", id: customer._id, name: customer.displayName };
          return next();
        }
      }
    }
    if (required) {
      return next(
        new AppError(
          401,
          "SESSION_EXPIRED",
          "Your session has ended. Ask for a new link on WhatsApp.",
        ),
      );
    }
    next();
  };
}

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * CSRF (§12): for unsafe methods require `X-Requested-With: tally-app` (a custom header
 * forces a CORS preflight we never grant) and, when the browser sends Origin, an
 * allowed origin. Webhook and bridge routes authenticate by signature / API key instead.
 */
export function csrfGuard(ctx: AppContext): RequestHandler {
  const allowed = new Set(ctx.config.allowedOrigins);
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!UNSAFE.has(req.method)) return next();
    if (req.path.startsWith("/webhooks/") || req.path.startsWith("/bridge/")) return next();
    if (req.get("x-requested-with") !== "tally-app") {
      return next(new AppError(403, "CSRF", "Missing request header."));
    }
    const origin = req.get("origin");
    if (origin && !allowed.has(origin)) {
      return next(new AppError(403, "CSRF", "Request origin not allowed."));
    }
    const site = req.get("sec-fetch-site");
    if (!origin && site && site !== "same-origin" && site !== "none") {
      return next(new AppError(403, "CSRF", "Cross-site request refused."));
    }
    next();
  };
}
