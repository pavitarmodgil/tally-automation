import { randomUUID } from "node:crypto";
import type { ClientSession } from "mongodb";
import type { AppContext } from "../context.ts";
import type { Actor } from "../db/collections.ts";

const SECRET_KEYS = /password|token|hash|secret/i;

function clean(value: unknown): unknown {
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value))
      out[k] = SECRET_KEYS.test(k) ? "[redacted]" : clean(v);
    return out;
  }
  return value;
}

/** Keys whose values differ between two objects (shallow, JSON comparison). */
export function diffKeys(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (key === "updatedAt" || key === "createdAt") continue;
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      b[key] = clean(before[key]);
      a[key] = clean(after[key]);
    }
  }
  return { before: b, after: a };
}

/** Append-only audit trail. Nothing updates or deletes audit documents. */
export async function audit(
  ctx: AppContext,
  actor: Actor,
  action: string,
  entity: { type: string; id: string },
  change: {
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
    meta?: Record<string, unknown>;
    session?: ClientSession;
  } = {},
): Promise<void> {
  let before = change.before;
  let after = change.after;
  if (before && after) ({ before, after } = diffKeys(before, after));
  await ctx.col.auditLog.insertOne(
    {
      _id: randomUUID(),
      at: ctx.clock.now(),
      actor,
      action,
      entity,
      before: before ? (clean(before) as Record<string, unknown>) : undefined,
      after: after ? (clean(after) as Record<string, unknown>) : undefined,
      meta: change.meta,
    },
    { session: change.session },
  );
}
