import { AlertTriangle, CheckCircle2, ChevronRight, PlugZap, ListChecks } from "lucide-react";
import { useLiveReload } from "../../lib/live.ts";
import { Link } from "../../lib/router.tsx";
import { Loaded, PageHeader, relative, rupees, todayIst, useAdmin, useLoad } from "../lib.tsx";

interface Dashboard {
  toReview: number;
  awaitingSync: number;
  syncProblems: number;
  pendingPayments: { count: number; amountPaise: number };
  pendingRegistrations: number;
  overduePaise: number;
  overdueCustomers: number;
  todayOrderValuePaise: number;
  last7Days: Array<{ date: string; valuePaise: number }>;
  accountingMode: "tally" | "none";
  tally: {
    transport: string;
    lastHeartbeatAt: string | null;
    tallyReachable: boolean;
    lastSyncAt: string | null;
    offlineSince: string | null;
  } | null;
}

function Stat({
  to,
  label,
  value,
  hint,
  tone,
}: {
  to: string;
  label: string;
  value: string | number;
  hint?: string;
  tone?: "warn" | "bad" | undefined;
}) {
  return (
    <Link
      to={to}
      className="card stat"
      aria-label={`${label}: ${value}${hint ? `, ${hint}` : ""}. Open the list`}
    >
      <span className="stat-head">
        <span className="muted small">{label}</span>
        <ChevronRight size={16} aria-hidden="true" className="stat-go" />
      </span>
      <span className={`value${tone === "bad" ? " bad-text" : ""}`}>{value}</span>
      {hint ? <span className="small muted">{hint}</span> : null}
    </Link>
  );
}

/** "2026-11-20" → "Fri" (the date is already an IST business date). */
const weekday = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });

export function InboxPage() {
  const { me, can } = useAdmin();
  const state = useLoad<Dashboard>("/api/admin/dashboard");
  useLiveReload("/api/admin/events", () => true, state.reload);
  return (
    <>
      <PageHeader title={`Good day, ${me.user.name.split(" ")[0]}`}>
        {can("orders.create") ? (
          <Link className="btn btn-primary" to="/admin/orders/new">
            New order
          </Link>
        ) : null}
      </PageHeader>
      {can("settings.manage") && !me.setupComplete ? <SetupBanner /> : null}
      <Loaded state={state}>
        {(d) => {
          const max = Math.max(1, ...d.last7Days.map((x) => x.valuePaise));
          const tally = d.tally;
          const tallyOk =
            tally?.tallyReachable &&
            tally.lastHeartbeatAt &&
            Date.now() - new Date(tally.lastHeartbeatAt).getTime() < 5 * 60_000;
          return (
            <div className="stack">
              {tally ? (
                <Link
                  to="/admin/sync"
                  className={`notice ${tallyOk ? "info" : "bad"}`}
                  style={{ textDecoration: "none" }}
                >
                  {tallyOk ? (
                    <CheckCircle2 size={18} aria-hidden="true" />
                  ) : (
                    <PlugZap size={18} aria-hidden="true" />
                  )}
                  <span>
                    {tallyOk
                      ? `Tally connected · last sync ${relative(tally.lastSyncAt)}`
                      : tally.lastHeartbeatAt
                        ? `Tally PC offline since ${relative(tally.offlineSince ?? tally.lastHeartbeatAt)}. Orders keep coming in; they sync when it's back.`
                        : "The Tally bridge hasn't connected yet. Set it up in Settings → Accounting."}
                  </span>
                </Link>
              ) : null}
              <div className="grid-cards">
                <Stat to="/admin/orders?tab=review" label="To review" value={d.toReview} />
                {d.accountingMode === "tally" ? (
                  <>
                    <Stat to="/admin/sync" label="Waiting for Tally" value={d.awaitingSync} />
                    <Stat
                      to="/admin/orders?tab=sync"
                      label="Sync problems"
                      value={d.syncProblems}
                      tone={d.syncProblems ? "bad" : undefined}
                    />
                  </>
                ) : null}
                <Stat
                  to="/admin/collections"
                  label={`"I've paid" to confirm`}
                  value={d.pendingPayments.count}
                  hint={d.pendingPayments.count ? rupees(d.pendingPayments.amountPaise) : undefined}
                />
                <Stat
                  to="/admin/collections"
                  label="Overdue"
                  value={rupees(d.overduePaise)}
                  hint={`${d.overdueCustomers} customers`}
                  tone={d.overduePaise ? "bad" : undefined}
                />
                {d.pendingRegistrations ? (
                  <Stat
                    to="/admin/customers?tab=registrations"
                    label="New numbers to add"
                    value={d.pendingRegistrations}
                  />
                ) : null}
                <Stat
                  to={`/admin/orders?tab=all&from=${todayIst()}&to=${todayIst()}`}
                  label="Today's orders"
                  value={rupees(d.todayOrderValuePaise)}
                />
              </div>
              <section className="card">
                <div className="spread">
                  <h2>Last 7 days</h2>
                  <span className="muted small">
                    order value{" "}
                    <strong className="money">
                      {rupees(d.last7Days.reduce((sum, x) => sum + x.valuePaise, 0))}
                    </strong>
                  </span>
                </div>
                <div
                  className="sparkline"
                  role="img"
                  aria-label={`Order value per day: ${d.last7Days.map((x) => `${x.date} ${rupees(x.valuePaise)}`).join(", ")}`}
                >
                  {d.last7Days.map((x) => (
                    <div key={x.date} className="bar" title={`${x.date}: ${rupees(x.valuePaise)}`}>
                      <span style={{ height: `${Math.max(4, (x.valuePaise / max) * 100)}%` }} />
                      <small aria-hidden="true">{weekday(x.date)}</small>
                    </div>
                  ))}
                </div>
              </section>
              {d.syncProblems ? (
                <Link
                  to="/admin/orders?tab=sync"
                  className="notice bad"
                  style={{ textDecoration: "none" }}
                >
                  <AlertTriangle size={18} aria-hidden="true" />
                  <span>
                    {d.syncProblems === 1
                      ? "1 voucher needs attention before it reaches Tally."
                      : `${d.syncProblems} vouchers need attention before they reach Tally.`}
                  </span>
                </Link>
              ) : null}
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

/** Until the owner finishes the checklist: how far along it is, and a way back to it. */
function SetupBanner() {
  const setup = useLoad<{ doneCount: number; steps: unknown[]; completedAt: string | null }>(
    "/api/admin/setup",
  );
  const s = setup.data;
  if (!s || s.completedAt) return null;
  return (
    <div className="notice info setup-banner">
      <ListChecks size={18} aria-hidden="true" />
      <div className="grow">
        <strong>Finish setting up</strong>{" "}
        <span className="small">
          {s.doneCount} of {s.steps.length} steps done.
        </span>
      </div>
      <Link className="btn btn-sm" to="/admin/setup">
        Continue
      </Link>
    </div>
  );
}
