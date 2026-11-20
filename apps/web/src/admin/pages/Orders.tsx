import { useEffect, useState } from "react";
import { Button, StatusChip, useToast, type Tone } from "../../components/ui.tsx";
import { get, post } from "../../lib/api.ts";
import { Link, useRouter } from "../../lib/router.tsx";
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
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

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
        className="row wrap no-print"
        style={{ marginBottom: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <label className="sr-only" htmlFor="o-search">
          Search orders
        </label>
        <input
          id="o-search"
          className="input"
          style={{ maxWidth: 280 }}
          placeholder="Customer, #order or invoice"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <label className="small muted" htmlFor="o-from">
          From
        </label>
        <input
          id="o-from"
          className="input"
          style={{ maxWidth: 160 }}
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <label className="small muted" htmlFor="o-to">
          To
        </label>
        <input
          id="o-to"
          className="input"
          style={{ maxWidth: 160 }}
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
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
              {orders.map((o) => (
                <tr key={o.id}>
                  {tab === "review" && can("orders.approve") ? (
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${o.label}`}
                        checked={selected.has(o.id)}
                        onChange={(e) => {
                          const next = new Set(selected);
                          if (e.target.checked) next.add(o.id);
                          else next.delete(o.id);
                          setSelected(next);
                        }}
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
    </>
  );
}
