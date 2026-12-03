/**
 * Tally Bridge agent (ADR 0004). Runs on the Tally PC (or in-process for the direct
 * transport). Each round: check Tally, heartbeat, optionally report masters, claim jobs,
 * post XML to Tally on the LAN, report outcomes.
 *
 * Exactly-once in practice: a job claimed with `verifyBeforePost` (its previous attempt
 * may have reached Tally) is first looked up by voucher number. A post that may have
 * reached Tally but got no usable answer is reported as "ambiguous" (never "unreachable"),
 * so the API checks existence before trying again.
 */
import {
  mastersQuery,
  parseImportResponse,
  parseMastersResponse,
  parseVoucherExistsResponse,
  debtorImportQuery,
  importLineError,
  inheritFromGroups,
  parseDebtorImport,
  parseStockGroupImport,
  parseStockImport,
  stockGroupImportQuery,
  stockImportQuery,
  type TallyDebtor,
  type TallyStockItem,
} from "@tally/tally";

export const AGENT_VERSION = "1.1.0";

export interface ClaimedJob {
  jobId: string;
  kind: "sales" | "receipt";
  docNumber: string;
  xml: string;
  verifyBeforePost: boolean;
  existsQueryXml: string;
}

export type ReportOutcome = "created" | "rejected" | "unreachable" | "ambiguous";

export interface JobReport {
  jobId: string;
  outcome: ReportOutcome;
  raw?: string | undefined;
  existence?: "exists" | "absent" | "error" | undefined;
  error?: string | undefined;
}

export interface MastersReport {
  ledgers: string[];
  stockItems: Array<{ name: string; baseUnits?: string | undefined }>;
  units: string[];
}

/** Stock items and Sundry Debtors read from Tally for "Import from Tally" (V-1.15). */
export interface ImportReport {
  stockItems: TallyStockItem[];
  debtors: TallyDebtor[];
  /** Tally refused the query (e.g. the company is not open); the lists are then empty. */
  error?: string | undefined;
}

export interface HeartbeatReply {
  company: string;
  wantMasters: boolean;
  /** The owner pressed "Fetch from Tally"; older APIs omit it. */
  wantImport?: boolean | undefined;
}

/** How the agent talks to the API: over HTTPS (bridge) or in-process (direct). */
export interface BridgeApi {
  heartbeat(input: { agentVersion: string; tallyReachable: boolean }): Promise<HeartbeatReply>;
  claim(max: number): Promise<ClaimedJob[]>;
  report(report: JobReport): Promise<void>;
  masters(report: MastersReport): Promise<void>;
  importSnapshot(report: ImportReport): Promise<void>;
}

export type PostResult =
  | { kind: "response"; body: string }
  | { kind: "unreachable"; error: string }
  | { kind: "ambiguous"; error: string };

/** Errors that mean the request never reached Tally. */
const NOT_SENT = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
]);

function errorCode(err: unknown): string {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.cause?.code ?? e?.code ?? (err as Error)?.name ?? "UNKNOWN";
}

export async function postToTally(
  url: string,
  xml: string,
  timeoutMs = 30_000,
  fetchImpl: typeof fetch = fetch,
): Promise<PostResult> {
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8" },
      body: xml,
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { kind: "response", body: await res.text() };
  } catch (err) {
    const code = errorCode(err);
    return NOT_SENT.has(code)
      ? { kind: "unreachable", error: code }
      : { kind: "ambiguous", error: code };
  }
}

/** Tally's HTTP server answers GET with "…Server is Running". */
export async function isTallyReachable(
  url: string,
  timeoutMs = 5_000,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    await res.text();
    return true;
  } catch {
    return false;
  }
}

export interface AgentOptions {
  api: BridgeApi;
  tallyUrl: string;
  timeoutMs?: number;
  batch?: number;
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
}

async function fetchMasters(opts: AgentOptions, company: string): Promise<MastersReport | null> {
  const ask = async (
    kind: "Ledger" | "StockItem" | "Unit",
    tag: "LEDGER" | "STOCKITEM" | "UNIT",
  ) => {
    const r = await postToTally(
      opts.tallyUrl,
      mastersQuery(company, kind),
      opts.timeoutMs,
      opts.fetchImpl,
    );
    return r.kind === "response" ? parseMastersResponse(r.body, tag) : null;
  };
  const [ledgers, stock, units] = [
    await ask("Ledger", "LEDGER"),
    await ask("StockItem", "STOCKITEM"),
    await ask("Unit", "UNIT"),
  ];
  if (!ledgers || !stock || !units) return null;
  return {
    ledgers: ledgers.names,
    stockItems: stock.names.map((name) => ({ name, baseUnits: stock.stockUnits[name] })),
    units: units.names,
  };
}

async function fetchImport(opts: AgentOptions, company: string): Promise<ImportReport | null> {
  const post = (xml: string) => postToTally(opts.tallyUrl, xml, opts.timeoutMs, opts.fetchImpl);
  const stock = await post(stockImportQuery(company));
  const debtors = await post(debtorImportQuery(company));
  if (stock.kind !== "response" || debtors.kind !== "response") return null;
  const refused = importLineError(stock.body) ?? importLineError(debtors.body);
  if (refused) return { stockItems: [], debtors: [], error: refused };
  const stockItems = parseStockImport(stock.body);
  const debtorList = parseDebtorImport(debtors.body);
  if (!stockItems || !debtorList) return null;
  // Items set to "As per Company/Stock Group" keep their HSN and rate on the group. Reading the
  // groups is best effort: without them (older Tally, a refusal) items are sent as they are.
  const groupsAnswer = await post(stockGroupImportQuery(company));
  const groups =
    groupsAnswer.kind === "response" && !importLineError(groupsAnswer.body)
      ? parseStockGroupImport(groupsAnswer.body)
      : null;
  return {
    stockItems: groups ? inheritFromGroups(stockItems, groups) : stockItems,
    debtors: debtorList,
  };
}

async function processJob(opts: AgentOptions, job: ClaimedJob): Promise<JobReport> {
  const post = (xml: string) => postToTally(opts.tallyUrl, xml, opts.timeoutMs, opts.fetchImpl);
  if (job.verifyBeforePost) {
    const check = await post(job.existsQueryXml);
    if (check.kind === "unreachable")
      return { jobId: job.jobId, outcome: "unreachable", error: check.error };
    if (check.kind === "ambiguous")
      return { jobId: job.jobId, outcome: "ambiguous", existence: "error", error: check.error };
    const answer = parseVoucherExistsResponse(check.body, job.docNumber);
    if (answer === "exists")
      return { jobId: job.jobId, outcome: "created", existence: "exists", raw: check.body };
    if (answer === "unknown")
      return { jobId: job.jobId, outcome: "ambiguous", existence: "error", raw: check.body };
  }
  const result = await post(job.xml);
  const existence = job.verifyBeforePost ? ("absent" as const) : undefined;
  if (result.kind !== "response")
    return { jobId: job.jobId, outcome: result.kind, error: result.error, existence };
  const parsed = parseImportResponse(result.body);
  const outcome: ReportOutcome =
    parsed.status === "created"
      ? "created"
      : parsed.status === "rejected"
        ? "rejected"
        : "ambiguous";
  return { jobId: job.jobId, outcome, raw: result.body, existence };
}

/** One round of the agent loop. */
export async function runOnce(
  opts: AgentOptions,
): Promise<{ tallyReachable: boolean; reports: JobReport[] }> {
  const log = opts.log ?? (() => {});
  const tallyReachable = await isTallyReachable(
    opts.tallyUrl,
    Math.min(opts.timeoutMs ?? 5_000, 5_000),
    opts.fetchImpl,
  );
  const hb = await opts.api.heartbeat({ agentVersion: AGENT_VERSION, tallyReachable });
  if (!tallyReachable) {
    log("Tally is not reachable; jobs stay queued.");
    return { tallyReachable, reports: [] };
  }
  if (hb.wantMasters) {
    const masters = await fetchMasters(opts, hb.company);
    if (masters) {
      await opts.api.masters(masters);
      log(
        `Sent master list (${masters.ledgers.length} ledgers, ${masters.stockItems.length} stock items).`,
      );
    }
  }
  if (hb.wantImport) {
    const snapshot = await fetchImport(opts, hb.company);
    if (snapshot) {
      await opts.api.importSnapshot(snapshot);
      log(
        snapshot.error
          ? `Tally refused the import list: ${snapshot.error}`
          : `Sent import list (${snapshot.stockItems.length} stock items, ${snapshot.debtors.length} debtors).`,
      );
    } else log("Could not read the import list from Tally; will try again.");
  }
  const jobs = await opts.api.claim(opts.batch ?? 10);
  const reports: JobReport[] = [];
  for (const job of jobs) {
    const report = await processJob(opts, job);
    await opts.api.report(report);
    reports.push(report);
    log(
      `${job.kind} ${job.docNumber}: ${report.outcome}${report.existence ? ` (existence ${report.existence})` : ""}`,
    );
  }
  return { tallyReachable, reports };
}

export interface RunningAgent {
  stop(): Promise<void>;
}

/** Poll forever until stopped. Errors (API down, etc.) are logged and retried with backoff. */
export function startAgent(opts: AgentOptions & { intervalMs: number }): RunningAgent {
  const log = opts.log ?? (() => {});
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let current: Promise<unknown> = Promise.resolve();
  let failures = 0;
  const tick = () => {
    if (stopped) return;
    current = runOnce(opts)
      .then(() => {
        failures = 0;
      })
      .catch((err: unknown) => {
        failures += 1;
        log(`Round failed: ${(err as Error).message}`);
      })
      .finally(() => {
        if (stopped) return;
        const delay = failures
          ? Math.min(opts.intervalMs * 2 ** failures, 5 * 60_000)
          : opts.intervalMs;
        // Not unref'd: in the standalone bridge this timer is what keeps the process alive
        // between rounds (an unref'd timer let the process exit after its first round).
        timer = setTimeout(tick, delay);
      });
  };
  tick();
  return {
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      await current;
    },
  };
}
