import { useEffect, useState } from "react";
import { Button, StatusChip, useToast, type Tone } from "../../components/ui.tsx";
import { get, post } from "../../lib/api.ts";
import { useLiveReload } from "../../lib/live.ts";
import { Link, useRouter } from "../../lib/router.tsx";
import { ShortcutHelp, ShortcutsButton, useShortcuts, type Shortcut } from "../shortcuts.tsx";
import { PageHeader, errorText, fmtDateTime, rupees, useAdmin } from "../lib.tsx";

export interface OrderSummary {
  id: string;
  number: number;
  label: string;
  customerId: string;
  customerName: string;
  status: "placed" | "approved" | "rejected" | "cancelled";
  statusLabel: string;
  sync: { state: string; label: string; hint?: string } | null;
  fulfilment: string;
  fulfilmentLabel: string;
  invoiceNumber?: string;
  totalPaise: number;
  lineCount: number;
  source: string;
  creditHold: boolean;
  edited: boolean;
  createdAt: string;
}

export const statusTone = (s: OrderSummary["status"]): Tone =>
  s === "placed"
    ? "review"
    : s === "approved"
      ? "approved"
      : s === "rejected" || s === "cancelled"
        ? "bad"
        : "neutral";
export const syncTone = (s: string): Tone =>
  s === "synced"
    ? "good"
    : s === "failed" || s === "unknown"
      ? "bad"
      : s === "queued" || s === "syncing"
        ? "review"
        : "neutral";

const TABS = [
  ["review", "To review"],
  ["approved", "Approved"],
  ["sync", "Sync issues"],
  ["all", "All"],
] as const;

export function OrdersPage() {
  const { search: qs, navigate } = useRouter();
  const { can } = useAdmin();
  const toast = useToast();
  const tab = (qs.get("tab") as (typeof TABS)[number][0] | null) ?? "review";
  const [search, setSearch] = useState(qs.get("q") ?? "");
  const [from, setFrom] = useState(qs.get("from") ?? "");
  const [to, setTo] = useState(qs.get("to") ?? "");
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const canSelect = tab === "review" && can("orders.approve");
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    setSelected(next);
  };
  const move = (by: number) => {
    if (!orders?.length) return;
    const i = Math.min(orders.length - 1, Math.max(0, active + by));
    setActive(i);
    document.getElementById(`order-row-${orders[i]!.id}`)?.scrollIntoView?.({ block: "nearest" });
  };
  const current = orders && active >= 0 ? orders[active] : undefined;
  const shortcuts: Shortcut[] = [
    { key: "j", label: "Next order", run: () => move(1) },
    { key: "k", label: "Previous order", run: () => move(-1) },
    {
      key: "Enter",
      label: "Open the highlighted order",
      run: () => current && navigate(`/admin/orders/${current.id}`),
    },
    {
      key: "x",
      label: "Select the highlighted order for bulk approve",
      run: () => current && toggle(current.id, !selected.has(current.id)),
      enabled: canSelect,
    },
  ];
  const { helpOpen, setHelpOpen } = useShortcuts(shortcuts);
  useLiveReload(
    "/api/admin/events",
    (m) => m.type.startsWith("order.") || (m.type === "sync.changed" && Boolean(m.orderId)),
    () => void load(),
  );

  const query = (c?: string | null) => {
    const p = new URLSearchParams({ tab, limit: "50" });
    if (search.trim()) p.set("search", search.trim());
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    if (c) p.set("cursor", c);
    return `/api/admin/orders?${p}`;
  };
  const load = async (append = false) => {
    try {
      const r = await get<{ orders: OrderSummary[]; nextCursor: string | null }>(
        query(append ? cursor : null),
      );
      setOrders((prev) => (append && prev ? [...prev, ...r.orders] : r.orders));
      setCursor(r.nextCursor);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => {
    setSelected(new Set());
    setActive(-1);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const bulkApprove = async () => {
    const r = await post<{ results: Array<{ ok: boolean; error?: string }> }>(
      "/api/admin/orders/bulk-approve",
      { orderIds: [...selected] },
    );
    const ok = r.results.filter((x) => x.ok).length;
    toast(
      `${ok} approved${r.results.length - ok ? `, ${r.results.length - ok} not approved` : ""}`,
      ok === r.results.length ? "info" : "bad",
    );
    setSelected(new Set());
    void load();
  };

  return (
    <>
      <PageHeader title="Orders">
        {can("orders.create") ? (
          <Link className="btn btn-primary" to="/admin/orders/new">
            New order
          </Link>
        ) : null}
        <ShortcutsButton onClick={() => setHelpOpen(true)} />
      </PageHeader>
      <div className="tabs" role="tablist" aria-label="Order views">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            onClick={() => navigate(`/admin/orders?tab=${key}`, { replace: true })}
          >
            {label}
          </button>
        ))}
      </div>
      <form
        className="filters no-print"
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <div className="field grow">
          <label htmlFor="o-search">Search</label>
          <input
            id="o-search"
            className="input"
            placeholder="Customer, #order or invoice"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="o-from">From</label>
          <input
            id="o-from"
            className="input"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="o-to">To</label>
          <input
            id="o-to"
            className="input"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <Button type="submit">Search</Button>
        {tab === "review" && can("orders.approve") && selected.size ? (
          <Button variant="primary" onClick={() => void bulkApprove()}>
            Approve {selected.size}
          </Button>
        ) : null}
      </form>
      {error ? <p className="notice bad">{error}</p> : null}
      {!orders ? (
        <p className="muted">Loading…</p>
      ) : orders.length === 0 ? (
        <p className="card muted">Nothing here.</p>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                {tab === "review" && can("orders.approve") ? (
                  <th>
                    <span className="sr-only">Select</span>
                  </th>
                ) : null}
                <th>Order</th>
                <th>Customer</th>
                <th>Status</th>
                <th>Invoice</th>
                <th className="num">Total</th>
                <th>Placed</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o, i) => (
                <tr
                  key={o.id}
                  id={`order-row-${o.id}`}
                  className={i === active ? "is-active" : undefined}
                  aria-current={i === active ? "true" : undefined}
                >
                  {tab === "review" && can("orders.approve") ? (
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${o.label}`}
                        checked={selected.has(o.id)}
                        onChange={(e) => toggle(o.id, e.target.checked)}
                      />
                    </td>
                  ) : null}
                  <td>
                    <Link to={`/admin/orders/${o.id}`}>{o.label}</Link>
                    {o.creditHold ? (
                      <>
                        {" "}
                        <StatusChip tone="bad">hold</StatusChip>
                      </>
                    ) : null}
                  </td>
                  <td>{o.customerName}</td>
                  <td>
                    <div className="row wrap">
                      <StatusChip tone={statusTone(o.status)}>{o.statusLabel}</StatusChip>
                      {o.sync && o.sync.state !== "not_applicable" ? (
                        <StatusChip tone={syncTone(o.sync.state)}>{o.sync.label}</StatusChip>
                      ) : null}
                    </div>
                  </td>
                  <td className="mono">{o.invoiceNumber ?? "—"}</td>
                  <td className="num money">{rupees(o.totalPaise)}</td>
                  <td className="small muted">{fmtDateTime(o.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {cursor ? (
        <div style={{ marginTop: 12 }}>
          <Button onClick={() => void load(true)}>Load more</Button>
        </div>
      ) : null}
      <ShortcutHelp shortcuts={shortcuts} open={helpOpen} onClose={() => setHelpOpen(false)} />
    </>
  );
}
