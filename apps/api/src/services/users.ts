/**
 * Staff users and login. Login is throttled per IP + username with exponential
 * lockout; unknown usernames cost the same as wrong passwords (no enumeration).
 */
import { randomUUID } from "node:crypto";
import type { Role } from "@tally/core";
import type { AppContext } from "../context.ts";
import type { Actor, UserDoc } from "../db/collections.ts";
import { AppError, badRequest, conflict, notFound } from "../http/errors.ts";
import { audit } from "./audit.ts";
import { hashPassword, needsRehash, verifyPassword } from "./crypto.ts";
import { revokeSessions } from "./sessions.ts";

export const MAX_FAILURES_BEFORE_LOCK = 5;
const LOCK_BASE_MS = 30_000;
const LOCK_MAX_MS = 15 * 60_000;

let dummyHash: Promise<string> | undefined;

/** Password policy: at least 10 characters; not all one character. */
export function passwordProblem(password: string): string | null {
  if (password.length < 10) return "Use at least 10 characters.";
  if (password.length > 200) return "Use at most 200 characters.";
  if (new Set(password).size < 4) return "Use a less repetitive password.";
  return null;
}

export function publicUser(u: UserDoc) {
  return {
    id: u._id,
    username: u.username,
    name: u.name,
    role: u.role,
    active: u.active,
    phone: u.phone,
  };
}

export interface LoginInput {
  username: string;
  password: string;
  ip: string;
}

export async function login(ctx: AppContext, input: LoginInput): Promise<UserDoc> {
  const username = input.username.trim().toLowerCase();
  const key = `${input.ip}|${username}`;
  const now = ctx.clock.now();
  const attempt = await ctx.col.loginAttempts.findOne({ _id: key });
  if (attempt?.lockedUntil && attempt.lockedUntil > now) {
    const seconds = Math.ceil((attempt.lockedUntil.getTime() - now.getTime()) / 1000);
    throw new AppError(429, "LOCKED", `Too many attempts. Try again in ${seconds} seconds.`, {
      details: { retryAfterSeconds: seconds },
    });
  }
  const user = await ctx.col.users.findOne({ username, active: true });
  const ok = user
    ? await verifyPassword(input.password, user.passwordHash)
    : await verifyPassword(
        input.password,
        await (dummyHash ??= hashPassword("not-a-real-password")),
      );
  if (!user || !ok) {
    const failures = (attempt?.failures ?? 0) + 1;
    const lockMs =
      failures >= MAX_FAILURES_BEFORE_LOCK
        ? Math.min(LOCK_BASE_MS * 2 ** (failures - MAX_FAILURES_BEFORE_LOCK), LOCK_MAX_MS)
        : 0;
    await ctx.col.loginAttempts.updateOne(
      { _id: key },
      {
        $set: {
          failures,
          updatedAt: now,
          lockedUntil: lockMs ? new Date(now.getTime() + lockMs) : undefined,
        },
      },
      { upsert: true },
    );
    throw new AppError(401, "BAD_CREDENTIALS", "Wrong username or password.");
  }
  await ctx.col.loginAttempts.deleteOne({ _id: key });
  // Upgrade hashes made with weaker parameters (dev/test users keep their cheap hashes).
  if (ctx.config.isProduction && needsRehash(user.passwordHash)) {
    await ctx.col.users.updateOne(
      { _id: user._id },
      { $set: { passwordHash: await hashPassword(input.password) } },
    );
  }
  await audit(
    ctx,
    { kind: "staff", id: user._id, name: user.name, role: user.role },
    "auth.login",
    {
      type: "user",
      id: user._id,
    },
  );
  return user;
}

export interface CreateUserInput {
  username: string;
  name: string;
  role: Role;
  password: string;
  phone?: string | undefined;
}

export async function createUser(
  ctx: AppContext,
  actor: Actor,
  input: CreateUserInput,
  options: { logN?: number } = {},
): Promise<UserDoc> {
  const problem = passwordProblem(input.password);
  if (problem) throw badRequest(problem, [{ path: "password", message: problem }]);
  const now = ctx.clock.now();
  const user: UserDoc = {
    _id: randomUUID(),
    username: input.username.trim().toLowerCase(),
    name: input.name.trim(),
    role: input.role,
    phone: input.phone,
    passwordHash: await hashPassword(input.password, options),
    active: true,
    createdAt: now,
    updatedAt: now,
    passwordChangedAt: now,
  };
  try {
    await ctx.col.users.insertOne(user);
  } catch (err) {
    if ((err as { code?: number }).code === 11000)
      throw conflict("USERNAME_TAKEN", "That username is already taken.");
    throw err;
  }
  await audit(
    ctx,
    actor,
    "user.create",
    { type: "user", id: user._id },
    { after: publicUser(user) },
  );
  return user;
}

export async function updateUser(
  ctx: AppContext,
  actor: Actor,
  id: string,
  patch: {
    name?: string | undefined;
    role?: Role | undefined;
    active?: boolean | undefined;
    phone?: string | undefined;
  },
): Promise<UserDoc> {
  const before = await ctx.col.users.findOne({ _id: id });
  if (!before) throw notFound("User");
  if (
    before._id === actor.id &&
    (patch.active === false || (patch.role && patch.role !== "owner"))
  ) {
    throw badRequest("You can't deactivate or demote yourself.");
  }
  if (
    before.role === "owner" &&
    (patch.active === false || (patch.role && patch.role !== "owner"))
  ) {
    const owners = await ctx.col.users.countDocuments({ role: "owner", active: true });
    if (owners <= 1) throw badRequest("At least one active owner is required.");
  }
  const set: Partial<UserDoc> = { updatedAt: ctx.clock.now() };
  if (patch.name !== undefined) set.name = patch.name.trim();
  if (patch.role !== undefined) set.role = patch.role;
  if (patch.active !== undefined) set.active = patch.active;
  if (patch.phone !== undefined) set.phone = patch.phone;
  const after = await ctx.col.users.findOneAndUpdate(
    { _id: id },
    { $set: set },
    { returnDocument: "after" },
  );
  if (patch.active === false || (patch.role && patch.role !== before.role)) {
    await revokeSessions(ctx, "staff", id);
  }
  await audit(
    ctx,
    actor,
    "user.update",
    { type: "user", id },
    { before: publicUser(before), after: publicUser(after!) },
  );
  return after!;
}

export async function setPassword(
  ctx: AppContext,
  actor: Actor,
  userId: string,
  password: string,
  keepSessionId?: string,
): Promise<void> {
  const problem = passwordProblem(password);
  if (problem) throw badRequest(problem, [{ path: "password", message: problem }]);
  const now = ctx.clock.now();
  const r = await ctx.col.users.updateOne(
    { _id: userId },
    {
      $set: { passwordHash: await hashPassword(password), passwordChangedAt: now, updatedAt: now },
    },
  );
  if (r.matchedCount === 0) throw notFound("User");
  await revokeSessions(ctx, "staff", userId, keepSessionId);
  await audit(ctx, actor, "user.password", { type: "user", id: userId });
}

export async function changeOwnPassword(
  ctx: AppContext,
  user: UserDoc,
  currentPassword: string,
  newPassword: string,
  sessionId: string,
): Promise<void> {
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new AppError(400, "BAD_CREDENTIALS", "Your current password is wrong.");
  }
  await setPassword(
    ctx,
    { kind: "staff", id: user._id, name: user.name, role: user.role },
    user._id,
    newPassword,
    sessionId,
  );
}
