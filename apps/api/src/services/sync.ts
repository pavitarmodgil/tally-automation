/**
 * Accounting sync: the outbox (syncJobs) and the bridge protocol (ADR 0004).
 *
 * claim  → queued/unknown jobs become `syncing` with a 2-minute lease (findOneAndUpdate,
 *          so two bridges never get the same job); XML is rendered now from the snapshot
 *          and current names (ADR 0014).
 * report → created ⇒ synced · rejected ⇒ failed (+ plain-language hint) ·
 *          unreachable ⇒ back to queued with backoff · ambiguous ⇒ unknown (verify first).
 * lease expiry (scheduler) → unknown with verifyBeforePost: the bridge asks Tally whether
 *          the voucher number exists before re-posting.
 */
import { AGENT_VERSION } from "@tally/bridge";
import type { ClaimedJob, HeartbeatReply, JobReport, MastersReport } from "@tally/bridge";
import {
  buildReceiptVoucherXml,
  buildSalesVoucherXml,
  parseImportResponse,
  salesVoucherFromSnapshot,
  voucherExistsQuery,
} from "@tally/tally";
import { formatOrderNumber } from "@tally/core";
import type { AppContext } from "../context.ts";
import type { Actor, SyncAttempt, SyncJobDoc, SyncJobState } from "../db/collections.ts";
import { conflict, notFound } from "../http/errors.ts";
import type { Settings } from "../settings.ts";
import { audit } from "./audit.ts";
import { constantTimeEqual, newToken, sha256 } from "./crypto.ts";
import { getSettings } from "./settings.ts";
import { importWanted } from "./tally-import.ts";

export const LEASE_MS = 2 * 60_000;
export const MAX_CHECK_FAILURES = 5;
const MASTERS_MAX_AGE_MS = 30 * 60_000;
const RAW_LIMIT = 4_000;

/** $set for defined values, $unset for undefined ones (the client ignores undefined). */
export function su(fields: Record<string, unknown>): {
  $set: Record<string, unknown>;
  $unset?: Record<string, "">;
} {
  const $set: Record<string, unknown> = {};
  const $unset: Record<string, ""> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) $unset[k] = "";
    else $set[k] = v;
  }
  return Object.keys($unset).length ? { $set, $unset } : { $set };
}

export function backoffMs(attempts: number): number {
  return Math.min(15_000 * 2 ** Math.max(0, attempts - 1), 30 * 60_000);
}

const SOURCE_LABEL: Record<string, string> = {
  web: "WhatsApp link",
  whatsapp: "WhatsApp",
  staff: "order desk",
  legacy: "legacy system",
};

const MODE_LABEL: Record<string, string> = {
  upi: "UPI",
  cash: "Cash",
  cheque: "Cheque",
  bank_transfer: "Bank transfer",
};

/** Render the voucher XML and the existence query for a job. */
export async function renderJobXml(
  ctx: AppContext,
  job: SyncJobDoc,
  settings?: Settings,
): Promise<{ xml: string; existsQueryXml: string }> {
  const s = settings ?? (await getSettings(ctx));
  const acc = s.accounting;
  const voucherType = job.kind === "sales" ? acc.salesVoucherType : acc.receiptVoucherType;
  const existsQueryXml = voucherExistsQuery({
    company: acc.company,
    voucherType,
    voucherNumber: job.docNumber,
    date: job.docDate,
  });
  if (job.kind === "sales") {
    const order = await ctx.col.orders.findOne({ _id: job.refId });
    if (!order) throw notFound("Order");
    const [customer, items] = await Promise.all([
      ctx.col.customers.findOne({ _id: order.customerId }),
      ctx.col.items.find({ _id: { $in: order.pricing.lines.map((l) => l.itemId) } }).toArray(),
    ]);
    const live = new Map(items.map((i) => [i._id, i]));
    const narration = acc.narration
      .replace("{order}", formatOrderNumber(order.number))
      .replace("{source}", SOURCE_LABEL[order.source] ?? order.source);
    const xml = buildSalesVoucherXml(
      salesVoucherFromSnapshot(order.pricing, {
        company: acc.company,
        voucherType,
        voucherNumber: job.docNumber,
        date: job.docDate,
        partyLedger: customer?.tallyLedgerName ?? order.customer.tallyLedgerName,
        narration,
        ledgers: acc.ledgers,
        billWise: acc.billWise,
        signConvention: acc.signConvention,
        stockName: (id, fallback) => live.get(id)?.tallyName ?? fallback,
        unitName: (id, fallback) => live.get(id)?.unit ?? fallback,
      }),
    );
    return { xml, existsQueryXml };
  }
  const receipt = await ctx.col.receipts.findOne({ _id: job.refId });
  if (!receipt) throw notFound("Receipt");
  const customer = await ctx.col.customers.findOne({ _id: receipt.customerId });
  const ledgerByMode = {
    cash: acc.ledgers.cash,
    upi: acc.ledgers.upi,
    cheque: acc.ledgers.cheque,
    bank_transfer: acc.ledgers.bankTransfer,
  };
  const xml = buildReceiptVoucherXml({
    company: acc.company,
    voucherType,
    voucherNumber: job.docNumber,
    date: job.docDate,
    partyLedger: customer?.tallyLedgerName ?? "",
    cashBankLedger: ledgerByMode[receipt.mode],
    amountPaise: receipt.amountPaise,
    narration: `${MODE_LABEL[receipt.mode]}${receipt.reference ? ` ${receipt.reference}` : ""}`,
    billWise: acc.billWise,
    allocations: receipt.allocations.map((a) => ({
      invoiceNumber: a.invoiceNumber,
      amountPaise: a.amountPaise,
    })),
    signConvention: acc.signConvention,
  });
  return { xml, existsQueryXml };
}

/** Mirror a job's state onto its order or receipt. */
async function mirrorState(
  ctx: AppContext,
  job: SyncJobDoc,
  state: SyncJobState,
  hint?: string,
): Promise<void> {
  const set = { "sync.state": state, "sync.hint": hint, "sync.updatedAt": ctx.clock.now() };
  if (job.kind === "sales")
    await ctx.col.orders.updateOne({ _id: job.refId, "sync.jobId": job._id }, su(set));
  else await ctx.col.receipts.updateOne({ _id: job.refId, "sync.jobId": job._id }, su(set));
  ctx.events.emit({ type: "sync.changed", kind: job.kind, refId: job.refId, state });
}

function attempt(
  ctx: AppContext,
  outcome: SyncAttempt["outcome"],
  summary: string,
  raw?: string,
): SyncAttempt {
  return { at: ctx.clock.now(), outcome, summary, raw: raw ? raw.slice(0, RAW_LIMIT) : undefined };
}

async function failJob(
  ctx: AppContext,
  job: SyncJobDoc,
  hint: string,
  lineErrors: string[],
  raw?: string,
) {
  await ctx.col.syncJobs.updateOne(
    { _id: job._id },
    {
      ...su({
        state: "failed",
        hint,
        lineErrors,
        leaseUntil: undefined,
        updatedAt: ctx.clock.now(),
      }),
      $push: { log: attempt(ctx, "rejected", hint, raw) },
    },
  );
  await mirrorState(ctx, job, "failed", hint);
}

/** Atomically claim up to `max` due jobs for one bridge. */
export async function claimJobs(
  ctx: AppContext,
  claimant: string,
  max: number,
): Promise<ClaimedJob[]> {
  const settings = await getSettings(ctx);
  if (settings.accounting.mode !== "tally") return [];
  const out: ClaimedJob[] = [];
  for (let i = 0; i < Math.min(max, 50); i++) {
    const now = ctx.clock.now();
    const job = await ctx.col.syncJobs.findOneAndUpdate(
      {
        state: { $in: ["queued", "unknown"] },
        nextAttemptAt: { $lte: now },
        manualOnly: { $ne: true },
      },
      {
        ...su({
          state: "syncing",
          leaseUntil: new Date(now.getTime() + LEASE_MS),
          claimedBy: claimant,
          updatedAt: now,
        }),
        $inc: { attempts: 1 },
      },
      { sort: { nextAttemptAt: 1, createdAt: 1 }, returnDocument: "after" },
    );
    if (!job) break;
    await mirrorState(ctx, job, "syncing");
    try {
      const { xml, existsQueryXml } = await renderJobXml(ctx, job, settings);
      out.push({
        jobId: job._id,
        kind: job.kind,
        docNumber: job.docNumber,
        xml,
        verifyBeforePost: job.verifyBeforePost,
        existsQueryXml,
      });
    } catch (err) {
      await failJob(ctx, job, `Couldn't build the voucher: ${(err as Error).message}`, []);
    }
  }
  return out;
}

/** Apply a bridge's report. Idempotent for jobs that already reached a final state. */
export async function reportJob(ctx: AppContext, report: JobReport): Promise<SyncJobDoc> {
  const job = await ctx.col.syncJobs.findOne({ _id: report.jobId });
  if (!job) throw notFound("Sync job");
  if (job.state === "synced" || job.state === "cancelled") return job;
  if (job.state !== "syncing" && job.state !== "unknown") {
    throw conflict("NOT_SYNCING", "This job isn't being synced.");
  }
  const now = ctx.clock.now();
  const raw = report.raw;
  const synced = async (outcome: SyncAttempt["outcome"], summary: string, lastVchId?: string) => {
    await ctx.col.syncJobs.updateOne(
      { _id: job._id },
      {
        ...su({
          state: "synced",
          hint: undefined,
          leaseUntil: undefined,
          lastVchId,
          verifyBeforePost: false,
          updatedAt: now,
        }),
        $push: { log: attempt(ctx, outcome, summary, raw) },
      },
    );
    await mirrorState(ctx, job, "synced");
    await ctx.col.bridge.updateOne(
      { _id: "bridge" },
      { ...su({ lastSyncAt: now }) },
      { upsert: true },
    );
  };

  if (report.existence === "exists") {
    await synced("exists", `Voucher ${job.docNumber} already exists in Tally; not posted again.`);
  } else if (report.outcome === "created" || report.outcome === "rejected") {
    const parsed = parseImportResponse(raw);
    if (parsed.status === "rejected") {
      await failJob(ctx, job, parsed.hint ?? "Tally rejected the voucher.", parsed.lineErrors, raw);
    } else if (parsed.status === "created") {
      await synced(
        "created",
        `Created in Tally${parsed.lastVchId ? ` (voucher id ${parsed.lastVchId})` : ""}.`,
        parsed.lastVchId,
      );
    } else {
      // The bridge thinks it worked but we can't read the answer: verify before anything else.
      await markUnknown(
        ctx,
        job,
        "check_failed",
        "Tally's answer couldn't be read; checking whether the voucher exists.",
        raw,
      );
    }
  } else if (report.outcome === "unreachable") {
    const state = job.verifyBeforePost ? "unknown" : "queued";
    await ctx.col.syncJobs.updateOne(
      { _id: job._id },
      {
        ...su({
          state,
          leaseUntil: undefined,
          nextAttemptAt: new Date(now.getTime() + backoffMs(job.attempts)),
          updatedAt: now,
        }),
        $push: {
          log: attempt(
            ctx,
            "unreachable",
            `Tally offline (${report.error ?? "no connection"}); will retry.`,
          ),
        },
      },
    );
    await mirrorState(ctx, job, state);
  } else {
    await markUnknown(
      ctx,
      job,
      report.existence === "error" ? "check_failed" : "unreachable",
      report.existence === "error"
        ? "Couldn't confirm with Tally whether the voucher exists."
        : `Sent to Tally but no clear answer (${report.error ?? "unreadable reply"}); will check before re-sending.`,
      raw,
      report.existence === "error",
    );
  }
  return (await ctx.col.syncJobs.findOne({ _id: job._id }))!;
}

async function markUnknown(
  ctx: AppContext,
  job: SyncJobDoc,
  outcome: SyncAttempt["outcome"],
  summary: string,
  raw?: string,
  checkFailed = false,
): Promise<void> {
  const now = ctx.clock.now();
  const failures = checkFailed ? (job.checkFailures ?? 0) + 1 : (job.checkFailures ?? 0);
  const manualOnly = failures >= MAX_CHECK_FAILURES;
  const hint = manualOnly
    ? "Automatic checks failed several times. Check Tally's Day Book for this voucher number, then choose Mark as synced or Re-send."
    : undefined;
  await ctx.col.syncJobs.updateOne(
    { _id: job._id },
    {
      ...su({
        state: "unknown",
        verifyBeforePost: true,
        checkFailures: failures,
        manualOnly,
        hint,
        leaseUntil: undefined,
        nextAttemptAt: new Date(now.getTime() + backoffMs(job.attempts)),
        updatedAt: now,
      }),
      $push: { log: attempt(ctx, outcome, summary, raw) },
    },
  );
  await mirrorState(ctx, job, "unknown", hint);
}

/** Leases that ran out without a report: the bridge may have posted before it died. */
export async function expireLeases(ctx: AppContext): Promise<number> {
  const now = ctx.clock.now();
  const expired = await ctx.col.syncJobs
    .find({ state: "syncing", leaseUntil: { $lt: now } })
    .toArray();
  for (const job of expired) {
    const r = await ctx.col.syncJobs.updateOne(
      { _id: job._id, state: "syncing", leaseUntil: job.leaseUntil },
      {
        ...su({
          state: "unknown",
          verifyBeforePost: true,
          leaseUntil: undefined,
          nextAttemptAt: now,
          updatedAt: now,
        }),
        $push: {
          log: attempt(
            ctx,
            "lease_expired",
            "The bridge stopped answering mid-sync; will check Tally before re-sending.",
          ),
        },
      },
    );
    if (r.modifiedCount) await mirrorState(ctx, job, "unknown");
  }
  return expired.length;
}

/** Failed → queued (after fixing names or settings). */
export async function retryJob(ctx: AppContext, actor: Actor, jobId: string): Promise<SyncJobDoc> {
  const now = ctx.clock.now();
  const job = await ctx.col.syncJobs.findOneAndUpdate(
    { _id: jobId, state: "failed" },
    {
      ...su({
        state: "queued",
        nextAttemptAt: now,
        hint: undefined,
        lineErrors: undefined,
        updatedAt: now,
      }),
    },
    { returnDocument: "after" },
  );
  if (!job) throw conflict("NOT_FAILED", "Only failed syncs can be retried.");
  await mirrorState(ctx, job, "queued");
  await audit(
    ctx,
    actor,
    "sync.retry",
    { type: "syncJob", id: jobId },
    { meta: { docNumber: job.docNumber } },
  );
  return job;
}

/** Resolve an unknown job by hand: confirmed in Tally, or send it (with an existence check). */
export async function resolveJob(
  ctx: AppContext,
  actor: Actor,
  jobId: string,
  action: "mark_synced" | "resend",
): Promise<SyncJobDoc> {
  const now = ctx.clock.now();
  const update =
    action === "mark_synced"
      ? {
          ...su({ state: "synced" as const, manualOnly: false, hint: undefined, updatedAt: now }),
          $push: { log: attempt(ctx, "manual", `Marked as synced by ${actor.name}.`) },
        }
      : {
          ...su({
            state: "queued" as const,
            verifyBeforePost: true,
            manualOnly: false,
            checkFailures: 0,
            hint: undefined,
            nextAttemptAt: now,
            updatedAt: now,
          }),
          $push: { log: attempt(ctx, "manual", `Re-send requested by ${actor.name}.`) },
        };
  const job = await ctx.col.syncJobs.findOneAndUpdate(
    { _id: jobId, state: { $in: ["unknown", "failed"] } },
    update,
    {
      returnDocument: "after",
    },
  );
  if (!job)
    throw conflict("NOT_RESOLVABLE", "Only failed or unclear syncs can be resolved by hand.");
  await mirrorState(ctx, job, job.state);
  await audit(
    ctx,
    actor,
    `sync.${action}`,
    { type: "syncJob", id: jobId },
    { meta: { docNumber: job.docNumber } },
  );
  return job;
}

export async function heartbeat(
  ctx: AppContext,
  input: { agentVersion: string; tallyReachable: boolean },
): Promise<HeartbeatReply> {
  const now = ctx.clock.now();
  const before = await ctx.col.bridge.findOne({ _id: "bridge" });
  const offlineSince = input.tallyReachable ? undefined : (before?.offlineSince ?? now);
  await ctx.col.bridge.updateOne(
    { _id: "bridge" },
    {
      ...su({
        lastHeartbeatAt: now,
        tallyReachable: input.tallyReachable,
        agentVersion: input.agentVersion,
        offlineSince,
      }),
    },
    { upsert: true },
  );
  const [settings, masters, imported] = await Promise.all([
    getSettings(ctx),
    ctx.col.masters.findOne({ _id: "tally" }),
    before?.importRequestedAt
      ? ctx.col.tallyImport.findOne({ _id: "latest" }, { projection: { fetchedAt: 1 } })
      : null,
  ]);
  const stale = !masters || now.getTime() - masters.fetchedAt.getTime() > MASTERS_MAX_AGE_MS;
  const requested = Boolean(
    before?.mastersRequestedAt && (!masters || before.mastersRequestedAt > masters.fetchedAt),
  );
  return {
    company: settings.accounting.company,
    wantMasters: stale || requested,
    wantImport: importWanted(before, imported?.fetchedAt),
  };
}

export async function storeMasters(ctx: AppContext, report: MastersReport): Promise<void> {
  await ctx.col.masters.replaceOne(
    { _id: "tally" },
    {
      fetchedAt: ctx.clock.now(),
      ledgers: report.ledgers,
      stockItems: report.stockItems,
      units: report.units,
    },
    { upsert: true },
  );
}

export async function requestMasters(ctx: AppContext): Promise<void> {
  await ctx.col.bridge.updateOne(
    { _id: "bridge" },
    { ...su({ mastersRequestedAt: ctx.clock.now() }) },
    { upsert: true },
  );
}

/** Name mismatches that would make Tally reject this order's voucher (shown before approval). */
export async function masterIssues(ctx: AppContext, orderId: string): Promise<string[] | null> {
  const [masters, order, settings] = await Promise.all([
    ctx.col.masters.findOne({ _id: "tally" }),
    ctx.col.orders.findOne({ _id: orderId }),
    getSettings(ctx),
  ]);
  if (!masters || !order || settings.accounting.mode !== "tally") return null;
  const issues: string[] = [];
  const ledgers = new Set(masters.ledgers);
  const customer = await ctx.col.customers.findOne({ _id: order.customerId });
  const party = customer?.tallyLedgerName ?? order.customer.tallyLedgerName;
  if (!ledgers.has(party)) issues.push(`Customer ledger "${party}" is not in Tally.`);
  const items = await ctx.col.items
    .find({ _id: { $in: order.pricing.lines.map((l) => l.itemId) } })
    .toArray();
  for (const l of order.pricing.lines) {
    const item = items.find((i) => i._id === l.itemId);
    const name = item?.tallyName ?? l.tallyName;
    const unit = item?.unit ?? l.unit;
    const tallyItem = masters.stockItems.find((s) => s.name === name);
    if (!tallyItem) issues.push(`Stock item "${name}" is not in Tally.`);
    else if (tallyItem.baseUnits && tallyItem.baseUnits !== unit) {
      issues.push(`"${name}" uses unit "${tallyItem.baseUnits}" in Tally, not "${unit}".`);
    }
    if (!masters.units.includes(unit)) issues.push(`Unit "${unit}" is not in Tally.`);
  }
  const acc = settings.accounting.ledgers;
  const taxLedgers = order.pricing.interstate ? [acc.igst] : [acc.cgst, acc.sgst];
  for (const l of [
    acc.sales,
    ...taxLedgers,
    ...(order.pricing.totals.roundOffPaise ? [acc.roundOff] : []),
  ]) {
    if (!ledgers.has(l)) issues.push(`Ledger "${l}" (Settings → Accounting) is not in Tally.`);
  }
  return [...new Set(issues)];
}

export async function syncOverview(ctx: AppContext) {
  const [bridge, settings, masters, counts, problems, recent] = await Promise.all([
    ctx.col.bridge.findOne({ _id: "bridge" }),
    getSettings(ctx),
    ctx.col.masters.findOne({ _id: "tally" }),
    ctx.col.syncJobs
      .aggregate<{ _id: string; n: number }>([{ $group: { _id: "$state", n: { $sum: 1 } } }])
      .toArray(),
    ctx.col.syncJobs
      .find({ state: { $in: ["failed", "unknown"] } })
      .sort({ updatedAt: -1 })
      .limit(100)
      .toArray(),
    ctx.col.syncJobs
      .find({ state: { $in: ["queued", "syncing", "synced"] } })
      .sort({ updatedAt: -1 })
      .limit(30)
      .toArray(),
  ]);
  const view = (j: SyncJobDoc) => ({
    id: j._id,
    kind: j.kind,
    refId: j.refId,
    docNumber: j.docNumber,
    docDate: j.docDate,
    state: j.state,
    attempts: j.attempts,
    hint: j.hint,
    lineErrors: j.lineErrors,
    manualOnly: j.manualOnly ?? false,
    nextAttemptAt: j.nextAttemptAt,
    updatedAt: j.updatedAt,
    lastEvent: j.log.at(-1)?.summary,
  });
  return {
    mode: settings.accounting.mode,
    transport: ctx.config.TALLY_TRANSPORT,
    bridge: {
      lastHeartbeatAt: bridge?.lastHeartbeatAt ?? null,
      tallyReachable: bridge?.tallyReachable ?? false,
      offlineSince: bridge?.offlineSince ?? null,
      lastSyncAt: bridge?.lastSyncAt ?? null,
      agentVersion: bridge?.agentVersion ?? null,
      latestAgentVersion: AGENT_VERSION,
      keyPrefix: bridge?.keyPrefix ?? null,
      keyCreatedAt: bridge?.keyCreatedAt ?? null,
    },
    counts: Object.fromEntries(counts.map((c) => [c._id, c.n])),
    problems: problems.map(view),
    recent: recent.map(view),
    masters: masters
      ? {
          fetchedAt: masters.fetchedAt,
          ledgers: masters.ledgers.length,
          stockItems: masters.stockItems.length,
          units: masters.units.length,
        }
      : null,
  };
}

/** Create or rotate the bridge API key. The plaintext is returned once and never stored. */
export async function rotateBridgeKey(ctx: AppContext, actor: Actor): Promise<string> {
  const key = `tb_${newToken()}`;
  await ctx.col.bridge.updateOne(
    { _id: "bridge" },
    {
      ...su({ keyHash: sha256(key), keyPrefix: key.slice(0, 7), keyCreatedAt: ctx.clock.now() }),
      $setOnInsert: { tallyReachable: false },
    },
    { upsert: true },
  );
  await audit(ctx, actor, "bridge.key", { type: "bridge", id: "bridge" });
  return key;
}

export async function verifyBridgeKey(
  ctx: AppContext,
  presented: string | undefined,
): Promise<boolean> {
  if (!presented || presented.length > 200) return false;
  const bridge = await ctx.col.bridge.findOne({ _id: "bridge" });
  return Boolean(bridge?.keyHash && constantTimeEqual(sha256(presented), bridge.keyHash));
}
