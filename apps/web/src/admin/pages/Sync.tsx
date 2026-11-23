import { CheckCircle2, PlugZap } from "lucide-react";
import { Button, StatusChip, useToast } from "../../components/ui.tsx";
import { post } from "../../lib/api.ts";
import { useLiveReload } from "../../lib/live.ts";
import { Link } from "../../lib/router.tsx";
import {
  Loaded,
  PageHeader,
  errorText,
  fmtDateTime,
  relative,
  useAdmin,
  useLoad,
} from "../lib.tsx";
import { syncTone } from "./Orders.tsx";

interface Job {
  id: string;
  kind: "sales" | "receipt";
  refId: string;
  docNumber: string;
  docDate: string;
  state: string;
  attempts: number;
  hint?: string;
  lineErrors?: string[];
  manualOnly: boolean;
  updatedAt: string;
  lastEvent?: string;
}
interface Overview {
  mode: string;
  transport: string;
  bridge: {
    lastHeartbeatAt: string | null;
    tallyReachable: boolean;
    offlineSince: string | null;
    lastSyncAt: string | null;
    agentVersion: string | null;
    latestAgentVersion?: string;
    keyPrefix: string | null;
  };
  counts: Record<string, number>;
  problems: Job[];
  recent: Job[];
  masters: { fetchedAt: string; ledgers: number; stockItems: number; units: number } | null;
}

/** "1.0.0" is older than "1.1.0" (numeric parts, so 1.10 > 1.9). */
export function olderVersion(have: string, latest: string): boolean {
  const a = have.split(".").map(Number);
  const b = latest.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

export function SyncPage() {
  const { can } = useAdmin();
  const toast = useToast();
  const state = useLoad<Overview>("/api/admin/sync");
  useLiveReload("/api/admin/events", (m) => m.type === "sync.changed", state.reload);
  const act = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      toast(label);
      state.reload();
    } catch (e) {
      toast(errorText(e), "bad");
    }
  };
  const jobLink = (j: Job) =>
    j.kind === "sales" ? (
      <Link to={`/admin/orders/${j.refId}`}>{j.docNumber}</Link>
    ) : (
      <span className="mono">{j.docNumber}</span>
    );
  return (
    <>
      <PageHeader title="Accounting sync">
        <Button onClick={state.reload}>Refresh</Button>
        {can("catalog.manage") ? (
          <Link className="btn" to="/admin/import">
            Import from Tally
          </Link>
        ) : null}
        {can("sync.retry") ? (
          <Button
            onClick={() =>
              void act("The bridge will fetch Tally's names on its next round", () =>
                post("/api/admin/sync/masters/refresh"),
              )
            }
          >
            Check Tally names
          </Button>
        ) : null}
      </PageHeader>
      <Loaded state={state}>
        {(o) => {
          const fresh =
            o.bridge.lastHeartbeatAt &&
            Date.now() - new Date(o.bridge.lastHeartbeatAt).getTime() < 5 * 60_000;
          const ok = fresh && o.bridge.tallyReachable;
          return (
            <div className="stack">
              <div className={`notice ${ok ? "info" : "bad"}`}>
                {ok ? (
                  <CheckCircle2 size={18} aria-hidden="true" />
                ) : (
                  <PlugZap size={18} aria-hidden="true" />
                )}
                <div>
                  <strong>
                    {ok
                      ? "Tally connected"
                      : o.bridge.lastHeartbeatAt
                        ? "Tally PC offline"
                        : "Bridge not connected yet"}
                  </strong>
                  <div className="small">
                    Transport: {o.transport} · last heartbeat {relative(o.bridge.lastHeartbeatAt)} ·
                    last sync {relative(o.bridge.lastSyncAt)}
                    {o.bridge.agentVersion ? ` · bridge ${o.bridge.agentVersion}` : ""}
                    {o.bridge.agentVersion &&
                    o.bridge.latestAgentVersion &&
                    olderVersion(o.bridge.agentVersion, o.bridge.latestAgentVersion)
                      ? ` (update to ${o.bridge.latestAgentVersion} available)`
                      : ""}
                    {o.bridge.offlineSince && !ok
                      ? ` · offline since ${fmtDateTime(o.bridge.offlineSince)}`
                      : ""}
                  </div>
                </div>
              </div>
              <div className="grid-cards">
                {["queued", "syncing", "synced", "failed", "unknown"].map((s) => (
                  <div key={s} className="card stat">
                    <span className="muted small">{s}</span>
                    <span
                      className={`value${(s === "failed" || s === "unknown") && o.counts[s] ? " bad-text" : ""}`}
                    >
                      {o.counts[s] ?? 0}
                    </span>
                  </div>
                ))}
              </div>
              <p className="small muted">
                {o.masters
                  ? `Tally names checked ${relative(o.masters.fetchedAt)}: ${o.masters.ledgers} ledgers, ${o.masters.stockItems} stock items, ${o.masters.units} units.`
                  : "Tally names haven't been checked yet."}
              </p>
              <section className="card stack">
                <h2>Needs attention</h2>
                {o.problems.length === 0 ? (
                  <p className="muted">Nothing. Every voucher is in Tally or on its way.</p>
                ) : null}
                <ul className="list">
                  {o.problems.map((j) => (
                    <li key={j.id} className="stack" style={{ padding: "10px 0" }}>
                      <div className="spread wrap">
                        <span>
                          {j.kind === "sales" ? "Invoice" : "Receipt"} {jobLink(j)} · {j.docDate} ·{" "}
                          {j.attempts} attempts
                        </span>
                        <StatusChip tone={syncTone(j.state)}>{j.state}</StatusChip>
                      </div>
                      {j.hint ? (
                        <p className="small">{j.hint}</p>
                      ) : (
                        <p className="small muted">{j.lastEvent}</p>
                      )}
                      <div className="actions">
                        <a className="btn btn-sm" href={`/api/admin/sync/jobs/${j.id}/xml`}>
                          Download XML
                        </a>
                        {j.state === "failed" && can("sync.retry") ? (
                          <Button
                            size="sm"
                            onClick={() =>
                              void act("Queued again", () =>
                                post(`/api/admin/sync/jobs/${j.id}/retry`),
                              )
                            }
                          >
                            Retry
                          </Button>
                        ) : null}
                        {can("sync.resolve") ? (
                          <>
                            <Button
                              size="sm"
                              onClick={() =>
                                void act("Marked as synced", () =>
                                  post(`/api/admin/sync/jobs/${j.id}/resolve`, {
                                    action: "mark_synced",
                                  }),
                                )
                              }
                            >
                              It's in Tally
                            </Button>
                            {j.state === "unknown" ? (
                              <Button
                                size="sm"
                                onClick={() =>
                                  void act("Will check Tally, then send", () =>
                                    post(`/api/admin/sync/jobs/${j.id}/resolve`, {
                                      action: "resend",
                                    }),
                                  )
                                }
                              >
                                Re-send
                              </Button>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
              <section className="card">
                <h2 style={{ marginBottom: 8 }}>Recent</h2>
                <ul className="list">
                  {o.recent.map((j) => (
                    <li key={j.id} className="spread" style={{ padding: "6px 0" }}>
                      <span>
                        {j.kind === "sales" ? "Invoice" : "Receipt"} {jobLink(j)}
                      </span>
                      <span className="row">
                        <span className="small muted">{relative(j.updatedAt)}</span>
                        <StatusChip tone={syncTone(j.state)}>{j.state}</StatusChip>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          );
        }}
      </Loaded>
    </>
  );
}
