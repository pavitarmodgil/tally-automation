import { useState } from "react";
import { Printer } from "lucide-react";
import { Loaded, PageHeader, todayIst, useLoad } from "../lib.tsx";
import { Link } from "../../lib/router.tsx";

interface Picking {
  date: string;
  orders: Array<{ id: string; label: string; customerName: string; fulfilmentLabel: string }>;
  items: Array<{
    itemId: string;
    displayName: string;
    tallyName: string;
    unit: string;
    qty: number;
    orders: number;
  }>;
}

/** Item-wise totals across approved orders that haven't been dispatched. */
export function PickingPage() {
  const [date, setDate] = useState(todayIst());
  const state = useLoad<Picking>(`/api/admin/picking?date=${date}`);
  return (
    <>
      <PageHeader title="Picking summary">
        <label htmlFor="pick-date" className="small muted">
          Up to
        </label>
        <input
          id="pick-date"
          className="input"
          style={{ maxWidth: 180 }}
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <a
          className="btn"
          href={`/api/admin/picking?date=${date}&format=html`}
          target="_blank"
          rel="noopener"
        >
          <Printer size={16} aria-hidden="true" /> Print
        </a>
      </PageHeader>
      <Loaded state={state}>
        {(p) =>
          p.items.length === 0 ? (
            <p className="card muted">No approved orders are waiting to be packed.</p>
          ) : (
            <div className="grid-2">
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th className="num">Total</th>
                      <th className="num">Orders</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.items.map((i) => (
                      <tr key={i.itemId}>
                        <td>
                          {i.displayName}
                          <div className="mono small muted">{i.tallyName}</div>
                        </td>
                        <td className="num">
                          <strong>{i.qty}</strong> {i.unit}
                        </td>
                        <td className="num">{i.orders}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <section className="card">
                <h2 style={{ marginBottom: 8 }}>{p.orders.length} orders</h2>
                <ul className="list">
                  {p.orders.map((o) => (
                    <li key={o.id} className="spread" style={{ padding: "6px 0" }}>
                      <Link to={`/admin/orders/${o.id}`}>
                        {o.label} · {o.customerName}
                      </Link>
                      <a
                        className="btn btn-sm"
                        href={`/api/admin/orders/${o.id}/slip`}
                        target="_blank"
                        rel="noopener"
                      >
                        Slip
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          )
        }
      </Loaded>
    </>
  );
}
