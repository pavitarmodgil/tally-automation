import type { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { PERMISSIONS, can } from "@tally/core";
import type { AppContext } from "../../context.ts";
import {
  STAFF_COOKIE,
  clearSessionCookie,
  readCookie,
  setSessionCookie,
} from "../../http/cookies.ts";
import { STAFF_POLICY, staffSession, type RouteInfo } from "../../http/guard.ts";
import { createSession, deleteSession, revokeSessions } from "../../services/sessions.ts";
import { changeOwnPassword, login, publicUser } from "../../services/users.ts";
import { audit } from "../../services/audit.ts";
import { getSettings } from "../../services/settings.ts";
import { ClaimInput, claimOwner, needsOwner, setupComplete } from "../../services/setup.ts";

export function authRoutes(ctx: AppContext, router: Router, registry: RouteInfo[]): void {
  const secure = ctx.config.isProduction;
  const loginLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: "Too many sign-in attempts. Please wait a few minutes.",
        },
      });
    },
  });

  registry.push({ method: "POST", path: "/api/admin/login", access: { kind: "public" } });
  router.post("/login", loginLimiter, async (req, res) => {
    const body = z
      .object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(200) })
      .parse(req.body);
    const user = await login(ctx, { ...body, ip: req.ip ?? "unknown" });
    // Rotate: drop any session this browser already had.
    await deleteSession(ctx, readCookie(req, STAFF_COOKIE));
    const { token } = await createSession(ctx, "staff", user._id, STAFF_POLICY);
    setSessionCookie(res, STAFF_COOKIE, token, STAFF_POLICY.absoluteMs, secure);
    res.json({ user: publicUser(user), permissions: PERMISSIONS.filter((p) => can(user.role, p)) });
  });

  // First-run setup (V-1.14): create the first owner with the code from the server log.
  const claimLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: { code: "RATE_LIMITED", message: "Too many tries. Please wait a few minutes." },
      });
    },
  });
  registry.push({ method: "POST", path: "/api/admin/setup/claim", access: { kind: "public" } });
  router.post("/setup/claim", claimLimiter, async (req, res) => {
    const user = await claimOwner(ctx, ClaimInput.parse(req.body));
    await deleteSession(ctx, readCookie(req, STAFF_COOKIE));
    const { token } = await createSession(ctx, "staff", user._id, STAFF_POLICY);
    setSessionCookie(res, STAFF_COOKIE, token, STAFF_POLICY.absoluteMs, secure);
    res
      .status(201)
      .json({ user: publicUser(user), permissions: PERMISSIONS.filter((p) => can(user.role, p)) });
  });

  const authed = staffSession(ctx, true);

  registry.push({ method: "POST", path: "/api/admin/logout", access: { kind: "staff-any" } });
  router.post("/logout", authed, async (req, res) => {
    await revokeSessions(ctx, "staff", req.staff!._id);
    await audit(ctx, req.actor!, "auth.logout", { type: "user", id: req.staff!._id });
    clearSessionCookie(res, STAFF_COOKIE, secure);
    res.json({ ok: true });
  });

  registry.push({ method: "GET", path: "/api/admin/me", access: { kind: "staff-any" } });
  router.get("/me", staffSession(ctx, false), async (req, res) => {
    // Signed out is a normal state for this probe (login page): 200, not 401.
    if (!req.staff) {
      // needsSetup only says whether any account exists yet (the first-run page needs it).
      res.json({ user: null, needsSetup: await needsOwner(ctx) });
      return;
    }
    const settings = await getSettings(ctx);
    res.json({
      user: publicUser(req.staff),
      permissions: PERMISSIONS.filter((p) => can(req.staff!.role, p)),
      business: { name: settings.business.name, initials: settings.business.initials },
      accountingMode: settings.accounting.mode,
      rejectReasons: settings.orders.rejectReasons,
      demo: ctx.config.DEMO_MODE,
      simulator: Boolean(ctx.simulator),
      setupComplete: await setupComplete(ctx),
    });
  });

  registry.push({ method: "POST", path: "/api/admin/password", access: { kind: "staff-any" } });
  router.post("/password", authed, async (req, res) => {
    const body = z
      .object({
        currentPassword: z.string().min(1).max(200),
        newPassword: z.string().min(1).max(200),
      })
      .parse(req.body);
    await changeOwnPassword(
      ctx,
      req.staff!,
      body.currentPassword,
      body.newPassword,
      req.sessionId!,
    );
    res.json({ ok: true });
  });
}
