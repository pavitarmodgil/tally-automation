/**
 * Owner alerts on WhatsApp, sent to Settings → WhatsApp → staff alert numbers:
 * - V-2.2 daily summary (default 20:00 IST, off until switched on): today's orders and
 *   value, waiting for review, sync problems, overdue total and the top 3 overdue customers;
 * - V-2.3 bridge offline: no heartbeat (or Tally unreachable) for N minutes during business
 *   hours, once per outage, plus one "connected again" message when it recovers.
 * Both run on the scheduler round; a small state document stops repeats across restarts.
 */
import {
  formatINR,
  isWithinIstWindow,
  istDate,
  istMinutesOfDay,
  istStartOfDay,
  parseClock,
} from "@tally/core";
import type { AppContext } from "../context.ts";
import { staffAlert } from "./notifications.ts";
import { allReceivables } from "./receipts.ts";
import { getSettings } from "./settings.ts";

const STATE_ID = "alerts-state";

interface AlertState {
  _id: typeof STATE_ID;
  /** IST date of the last daily summary sent. */
  dailySummaryDate?: string | undefined;
  /** The outage we last alerted about, identified by when it started. */
  bridgeAlert?: { since: Date; sentAt: Date; recoveredAt?: Date | undefined } | undefined;
}

async function readState(ctx: AppContext): Promise<AlertState> {
  return (
    ((await ctx.col.settings.findOne({ _id: STATE_ID })) as AlertState | null) ?? {
      _id: STATE_ID,
    }
  );
}

async function saveState(ctx: AppContext, set: Partial<AlertState>): Promise<void> {
  await ctx.col.settings.updateOne({ _id: STATE_ID }, { $set: set }, { upsert: true });
}

const istTime = (at: Date) =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(at)
    .replace(/\s/g, " ")
    .toLowerCase();

const istDay = (at: Date) =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  }).format(at);

/** The summary as lines (WhatsApp text) — templates get them joined on one line. */
export async function dailySummaryLines(ctx: AppContext): Promise<string[]> {
  const now = ctx.clock.now();
  const start = istStartOfDay(istDate(now));
  const [settings, today, toReview, syncProblems, ledgers] = await Promise.all([
    getSettings(ctx),
    ctx.col.orders
      .find(
        { createdAt: { $gte: start }, status: { $in: ["placed", "approved"] } },
        { projection: { "pricing.totals.grandTotalPaise": 1 } },
      )
      .toArray(),
    ctx.col.orders.countDocuments({ status: "placed" }),
    ctx.col.syncJobs.countDocuments({ state: { $in: ["failed", "unknown"] } }),
    allReceivables(ctx),
  ]);
  const value = today.reduce((s, o) => s + o.pricing.totals.grandTotalPaise, 0);
  const overdue = ledgers
    .filter((l) => l.summary.overduePaise > 0)
    .sort((a, b) => b.summary.overduePaise - a.summary.overduePaise);
  const overdueTotal = overdue.reduce((s, l) => s + l.summary.overduePaise, 0);
  const lines = [
    `Daily summary, ${istDay(now)} (${settings.business.name})`,
    `Orders today: ${today.length} · ${formatINR(value)}`,
    `Waiting for review: ${toReview}`,
  ];
  if (settings.accounting.mode === "tally") lines.push(`Sync problems: ${syncProblems}`);
  lines.push(`Overdue: ${formatINR(overdueTotal)}`);
  if (overdue.length)
    lines.push(
      `Top overdue: ${overdue
        .slice(0, 3)
        .map((l) => `${l.customer.displayName} ${formatINR(l.summary.overduePaise)}`)
        .join("; ")}`,
    );
  return lines;
}

/** Scheduler task: send the daily summary once a day, at or after the chosen time. */
export async function runDailySummary(ctx: AppContext): Promise<boolean> {
  const settings = await getSettings(ctx);
  const a = settings.alerts;
  if (!a.dailySummary || settings.whatsapp.staffAlertNumbers.length === 0) return false;
  const now = ctx.clock.now();
  const today = istDate(now);
  if (istMinutesOfDay(now) < parseClock(a.dailySummaryAt)) return false;
  const state = await readState(ctx);
  if (state.dailySummaryDate === today) return false;
  // Mark first: a crash mid-send must not turn into a summary every round.
  await saveState(ctx, { dailySummaryDate: today });
  const lines = await dailySummaryLines(ctx);
  await staffAlert(ctx, lines.join("\n"), "daily_summary", lines.join(" · "));
  return true;
}

export type BridgeAlertResult = "alerted" | "recovered" | null;

/** Scheduler task: tell the owner when the Tally PC / bridge has gone quiet, and when it is back. */
export async function runBridgeAlert(ctx: AppContext): Promise<BridgeAlertResult> {
  const settings = await getSettings(ctx);
  const a = settings.alerts;
  if (settings.accounting.mode !== "tally" || !a.bridgeOffline) return null;
  const bridge = await ctx.col.bridge.findOne({ _id: "bridge" });
  if (!bridge?.lastHeartbeatAt) return null; // never connected: the setup checklist covers it
  const now = ctx.clock.now();
  const limit = a.bridgeOfflineMinutes * 60_000;
  const quiet = now.getTime() - bridge.lastHeartbeatAt.getTime() > limit;
  const unreachable =
    !quiet &&
    !bridge.tallyReachable &&
    bridge.offlineSince !== undefined &&
    now.getTime() - bridge.offlineSince.getTime() > limit;
  const since = quiet ? bridge.lastHeartbeatAt : unreachable ? bridge.offlineSince! : null;
  const state = await readState(ctx);
  const inHours = isWithinIstWindow(now, a.businessHoursStart, a.businessHoursEnd);

  if (since) {
    if (state.bridgeAlert?.since.getTime() === since.getTime() || !inHours) return null;
    await saveState(ctx, { bridgeAlert: { since, sentAt: now } });
    const minutes = Math.round((now.getTime() - since.getTime()) / 60_000);
    const message = quiet
      ? `Tally bridge has not called in since ${istTime(since)} (${minutes} min). New vouchers wait in the queue: check that the Tally PC is on and the bridge is running.`
      : `The bridge cannot reach Tally since ${istTime(since)} (${minutes} min). Open Tally on the Tally PC with its HTTP server on; vouchers wait in the queue.`;
    await staffAlert(ctx, message, "bridge_offline");
    return "alerted";
  }
  if (state.bridgeAlert && !state.bridgeAlert.recoveredAt) {
    await saveState(ctx, { bridgeAlert: { ...state.bridgeAlert, recoveredAt: now } });
    if (!inHours) return null;
    await staffAlert(
      ctx,
      "Tally is connected again. Queued vouchers are going in now.",
      "bridge_back",
    );
    return "recovered";
  }
  return null;
}
