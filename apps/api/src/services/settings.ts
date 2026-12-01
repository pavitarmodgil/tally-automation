import type { AppContext } from "../context.ts";
import type { Actor } from "../db/collections.ts";
import { mergeSettings, readSettings, SettingsSchema, type Settings } from "../settings.ts";
import { audit } from "./audit.ts";

const SETTINGS_ID = "settings";

export async function getSettings(ctx: AppContext): Promise<Settings> {
  return readSettings(await ctx.col.settings.findOne({ _id: SETTINGS_ID }));
}

/** First boot: seed accounting mode from env (ADR 0012). Never overwrites. */
export async function ensureSettings(ctx: AppContext): Promise<void> {
  const defaults = SettingsSchema.parse({ accounting: { mode: ctx.config.ACCOUNTING_MODE } });
  await ctx.col.settings.updateOne(
    { _id: SETTINGS_ID },
    { $setOnInsert: { ...defaults, updatedAt: ctx.clock.now() } },
    { upsert: true },
  );
}

/** Validate and store a partial update; returns the new settings. Throws ZodError. */
export async function updateSettings(
  ctx: AppContext,
  actor: Actor,
  patch: unknown,
): Promise<Settings> {
  const current = await getSettings(ctx);
  const next = SettingsSchema.parse(mergeSettings(current, patch));
  await ctx.col.settings.replaceOne(
    { _id: SETTINGS_ID },
    { ...next, updatedAt: ctx.clock.now(), updatedBy: actor.id },
    { upsert: true },
  );
  await audit(
    ctx,
    actor,
    "settings.update",
    { type: "settings", id: SETTINGS_ID },
    {
      before: current as unknown as Record<string, unknown>,
      after: next as unknown as Record<string, unknown>,
    },
  );
  return next;
}
