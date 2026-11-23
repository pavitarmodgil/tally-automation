import type { Request, Response, Router } from "express";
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
import {
  createSession,
  deleteSession,
  listSessions,
  revokeSessionById,
  revokeSessions,
} from "../../services/sessions.ts";
import {
  DEVICE_COOKIE,
  DEVICE_COOKIE_MS,
  deviceLabel,
  maskIp,
  noteDevice,
} from "../../services/devices.ts";
import { newToken } from "../../services/crypto.ts";
import { conflict, notFound } from "../../http/errors.ts";
import type { UserDoc } from "../../db/collections.ts";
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

  /** New staff session, labelled with the device; a device new to the account alerts the owners. */
  const startStaffSession = async (req: Request, res: Response, user: UserDoc) => {
    let device = readCookie(req, DEVICE_COOKIE);
    if (!device || !/^[A-Za-z0-9_-]{20,100}$/.test(device)) device = newToken();
    const label = deviceLabel(req.get("user-agent"));
    const { token } = await createSession(ctx, "staff", user._id, STAFF_POLICY, {
      device: label,
      ip: maskIp(req.ip),
    });
    setSessionCookie(res, STAFF_COOKIE, token, STAFF_POLICY.absoluteMs, secure);
    // Long-lived and only sent to /api/admin: recognises this browser at the next sign-in.
    res.cookie(DEVICE_COOKIE, device, {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/api/admin",
      maxAge: DEVICE_COOKIE_MS,
    });
    // In the background: the alert must not slow down or break the sign-in.
    ctx.events.track(noteDevice(ctx, user, device, label));
  };

  registry.push({ method: "POST", path: "/api/admin/login", access: { kind: "public" } });
  router.post("/login", loginLimiter, async (req, res) => {
    const body = z
      .object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(200) })
      .parse(req.body);
    const user = await login(ctx, { ...body, ip: req.ip ?? "unknown" });
    // Rotate: drop any session this browser already had.
    await deleteSession(ctx, readCookie(req, STAFF_COOKIE));
    await startStaffSession(req, res, user);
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
    await startStaffSession(req, res, user);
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

  // Where am I signed in? (any staff user, own sessions only)
  registry.push({ method: "GET", path: "/api/admin/sessions", access: { kind: "staff-any" } });
  router.get("/sessions", authed, async (req, res) => {
    res.json({ sessions: await listSessions(ctx, req.staff!._id, req.sessionId) });
  });

  registry.push({
    method: "POST",
    path: "/api/admin/sessions/:id/revoke",
    access: { kind: "staff-any" },
  });
  router.post("/sessions/:id/revoke", authed, async (req, res) => {
    const id = String(req.params.id ?? "");
    if (req.sessionId?.startsWith(id))
      throw conflict("CURRENT_SESSION", "That is this browser. Use Sign out instead.");
    if (!(await revokeSessionById(ctx, req.staff!._id, id))) throw notFound("Session");
    await audit(ctx, req.actor!, "auth.revoke_session", { type: "user", id: req.staff!._id });
    res.json({ sessions: await listSessions(ctx, req.staff!._id, req.sessionId) });
  });

  registry.push({
    method: "POST",
    path: "/api/admin/sessions/revoke-others",
    access: { kind: "staff-any" },
  });
  router.post("/sessions/revoke-others", authed, async (req, res) => {
    const n = await revokeSessions(ctx, "staff", req.staff!._id, req.sessionId);
    await audit(
      ctx,
      req.actor!,
      "auth.revoke_other_sessions",
      { type: "user", id: req.staff!._id },
      { meta: { count: n } },
    );
    res.json({ revoked: n, sessions: await listSessions(ctx, req.staff!._id, req.sessionId) });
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
