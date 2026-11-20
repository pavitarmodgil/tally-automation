/**
 * Opaque sessions (ADR 0003): random token in an httpOnly cookie, SHA-256 hash in Mongo.
 * Staff: 12 h idle, 7 d absolute. Customers: idle = absolute = settings.customerSessionDays.
 */
import type { AppContext } from "../context.ts";
import type { SessionDoc } from "../db/collections.ts";
import { newToken, sha256 } from "./crypto.ts";

export const STAFF_IDLE_MS = 12 * 3600_000;
export const STAFF_ABSOLUTE_MS = 7 * 24 * 3600_000;
const TOUCH_EVERY_MS = 5 * 60_000;

export interface SessionPolicy {
  idleMs: number;
  absoluteMs: number;
}

export async function createSession(
  ctx: AppContext,
  kind: SessionDoc["kind"],
  subjectId: string,
  policy: SessionPolicy,
): Promise<{ token: string; session: SessionDoc }> {
  const token = newToken();
  const now = ctx.clock.now();
  const absoluteExpiresAt = new Date(now.getTime() + policy.absoluteMs);
  const session: SessionDoc = {
    _id: sha256(token),
    kind,
    subjectId,
    createdAt: now,
    lastSeenAt: now,
    absoluteExpiresAt,
    expiresAt: new Date(Math.min(now.getTime() + policy.idleMs, absoluteExpiresAt.getTime())),
  };
  await ctx.col.sessions.insertOne(session);
  return { token, session };
}

/** Find a live session for a token; extends the idle deadline at most every 5 minutes. */
export async function findSession(
  ctx: AppContext,
  token: string | undefined,
  kind: SessionDoc["kind"],
  policy: SessionPolicy,
): Promise<SessionDoc | null> {
  if (!token || token.length > 100) return null;
  const now = ctx.clock.now();
  const session = await ctx.col.sessions.findOne({ _id: sha256(token), kind });
  if (!session || session.expiresAt <= now || session.absoluteExpiresAt <= now) return null;
  if (now.getTime() - session.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
    const expiresAt = new Date(
      Math.min(now.getTime() + policy.idleMs, session.absoluteExpiresAt.getTime()),
    );
    await ctx.col.sessions.updateOne(
      { _id: session._id },
      { $set: { lastSeenAt: now, expiresAt } },
    );
    session.lastSeenAt = now;
    session.expiresAt = expiresAt;
  }
  return session;
}

export async function deleteSession(ctx: AppContext, token: string | undefined): Promise<void> {
  if (token) await ctx.col.sessions.deleteOne({ _id: sha256(token) });
}

/** Revoke every session of a subject (logout everywhere, password change, lost phone). */
export async function revokeSessions(
  ctx: AppContext,
  kind: SessionDoc["kind"],
  subjectId: string,
  exceptSessionId?: string,
): Promise<number> {
  const filter = exceptSessionId
    ? { kind, subjectId, _id: { $ne: exceptSessionId } }
    : { kind, subjectId };
  const r = await ctx.col.sessions.deleteMany(filter);
  return r.deletedCount;
}
