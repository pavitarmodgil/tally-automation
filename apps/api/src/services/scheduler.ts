/**
 * Background work: one in-process scheduler (lease expiry, reminders) and, with
 * TALLY_TRANSPORT=direct, the bridge loop in-process. Safe with several API instances:
 * every round first takes a Mongo lease lock, so only one instance does the work.
 */
import { runOnce, type BridgeApi } from "@tally/bridge";
import type { AppContext } from "../context.ts";
import { runBridgeAlert, runDailySummary } from "./alerts.ts";
import { runReminders } from "./reminders.ts";
import { getSettings } from "./settings.ts";
import { claimJobs, expireLeases, heartbeat, reportJob, storeMasters } from "./sync.ts";
import { storeImport } from "./tally-import.ts";

/** Take (or renew) a named lock for `ttlMs`. True when this instance holds it. */
export async function acquireLock(ctx: AppContext, name: string, ttlMs: number): Promise<boolean> {
  const now = ctx.clock.now();
  try {
    const r = await ctx.col.locks.findOneAndUpdate(
      { _id: name, $or: [{ until: { $lt: now } }, { owner: ctx.instanceId }] },
      { $set: { owner: ctx.instanceId, until: new Date(now.getTime() + ttlMs) } },
      { upsert: true, returnDocument: "after" },
    );
    return r?.owner === ctx.instanceId;
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return false;
    throw err;
  }
}

export type BackgroundTask = (ctx: AppContext) => Promise<void>;

/** Tasks run on every scheduler round (lease expiry; M4 adds reminders). */
export const schedulerTasks: BackgroundTask[] = [
  async (ctx) => {
    await expireLeases(ctx);
  },
  async (ctx) => {
    await runReminders(ctx);
  },
  async (ctx) => {
    await runDailySummary(ctx);
  },
  async (ctx) => {
    await runBridgeAlert(ctx);
  },
];

export async function runSchedulerRound(
  ctx: AppContext,
  tasks: BackgroundTask[] = schedulerTasks,
): Promise<boolean> {
  const interval = Math.max(ctx.config.SCHEDULER_INTERVAL_MS, 1_000);
  if (!(await acquireLock(ctx, "scheduler", interval * 2))) return false;
  for (const task of tasks) {
    try {
      await task(ctx);
    } catch (err) {
      ctx.logger.error({ err }, "scheduler task failed");
    }
  }
  return true;
}

/** The bridge protocol, in-process (TALLY_TRANSPORT=direct). */
export function inProcessBridgeApi(ctx: AppContext): BridgeApi {
  const claimant = `direct:${ctx.instanceId}`;
  return {
    heartbeat: (input) => heartbeat(ctx, input),
    claim: (max) => claimJobs(ctx, claimant, max),
    report: async (r) => {
      await reportJob(ctx, r);
    },
    masters: (m) => storeMasters(ctx, m),
    importSnapshot: (r) => storeImport(ctx, r),
  };
}

export async function runDirectBridgeRound(ctx: AppContext): Promise<boolean> {
  if ((await getSettings(ctx)).accounting.mode !== "tally") return false;
  if (!(await acquireLock(ctx, "direct-bridge", 120_000))) return false;
  await runOnce({
    api: inProcessBridgeApi(ctx),
    tallyUrl: ctx.config.TALLY_URL,
    timeoutMs: 30_000,
  });
  return true;
}

export interface Background {
  stop(): Promise<void>;
}

export function startBackground(ctx: AppContext): Background {
  const interval = ctx.config.SCHEDULER_INTERVAL_MS;
  const timers: NodeJS.Timeout[] = [];
  let running: Promise<unknown> = Promise.resolve();
  let stopped = false;
  const loop = (fn: () => Promise<unknown>, every: number) => {
    const tick = () => {
      if (stopped) return;
      running = fn()
        .catch((err: unknown) => ctx.logger.error({ err }, "background round failed"))
        .finally(() => {
          if (!stopped) timers.push(setTimeout(tick, every).unref());
        });
    };
    timers.push(setTimeout(tick, Math.min(every, 1_000)).unref());
  };
  if (interval > 0) {
    loop(() => runSchedulerRound(ctx), interval);
    if (ctx.config.TALLY_TRANSPORT === "direct")
      loop(() => runDirectBridgeRound(ctx), Math.min(interval, 5_000));
  }
  return {
    async stop() {
      stopped = true;
      for (const t of timers) clearTimeout(t);
      await running;
    },
  };
}
