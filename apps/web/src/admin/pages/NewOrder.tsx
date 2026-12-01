/** New order on behalf of a customer (order desk and salesmen, e.g. from a phone call). */
import { useEffect, useMemo, useRef, useState } from "react";
import { formatINR } from "@tally/core";
import { Button, Field, Stepper, useToast } from "../../components/ui.tsx";
import { newKey, post } from "../../lib/api.ts";
import { useRouter } from "../../lib/router.tsx";
import { PageHeader, errorText, rupees, useAdmin, useLoad } from "../lib.tsx";

interface CustomerRow {
  id: string;
  displayName: string;
  phones: string[];
  creditHold: boolean;
}
interface ItemRow {
  id: string;
  displayName: string;
  unit: string;
  moq: number;
  step: number;
  maxQty?: number;
  active: boolean;
  outOfStock: boolean;
}
interface StaffQuote {
  ok: boolean;
  issues: Array<{ message: string }>;
  interstate: boolean;
  totals: {
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    roundOffPaise: number;
    grandTotalPaise: number;
  };
  lines: Array<{
    itemId: string;
    displayName: string;
    qty: number;
    unitPricePaise: number;
    totalPaise: number;
  }>;
}

export function NewOrderPage() {
  const { can } = useAdmin();
  const { navigate } = useRouter();
  const toast = useToast();
  // The list API returns at most 200 customers, so a distributor with more must search.
  const [customerQuery, setCustomerQuery] = useState("");
  const q = customerQuery.trim();
  const customers = useLoad<{ customers: CustomerRow[] }>(
    q ? `/api/admin/customers?search=${encodeURIComponent(q)}` : "/api/admin/customers",
  );
  const items = useLoad<{ items: ItemRow[] }>("/api/admin/items");
  const [customerId, setCustomerId] = useState("");
  const [chosenRow, setChosenRow] = useState<CustomerRow | null>(null);
  const [filter, setFilter] = useState("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [quote, setQuote] = useState<StaffQuote | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  const lines = useMemo(
    () =>
      Object.entries(qty)
        .filter(([, n]) => n > 0)
        .map(([itemId, n]) => ({ itemId, qty: n })),
    [qty],
  );

  useEffect(() => {
    if (!customerId || lines.length === 0) {
      setQuote(null);
      return;
    }
    const timer = setTimeout(() => {
      post<{ quote: StaffQuote }>("/api/admin/orders/quote", { customerId, lines })
        .then((r) => setQuote(r.quote))
        .catch((e: unknown) => toast(errorText(e), "bad"));
    }, 300);
    return () => clearTimeout(timer);
  }, [customerId, lines, toast]);

  const place = async () => {
    setBusy(true);
    try {
      const r = await post<{ order: { id: string; status: string; label: string } }>(
        "/api/admin/orders",
        {
          customerId,
          lines,
          idempotencyKey: key.current,
          ...(note.trim() ? { internalNote: note.trim() } : {}),
        },
      );
      toast(
        r.order.status === "approved"
          ? `${r.order.label} created and approved`
          : `${r.order.label} created; waiting for review`,
      );
      navigate(`/admin/orders/${r.order.id}`);
    } catch (e) {
      toast(errorText(e), "bad");
    } finally {
      setBusy(false);
    }
  };
  const visible = (items.data?.items ?? []).filter(
    (i) => i.active && i.displayName.toLowerCase().includes(filter.toLowerCase()),
  );
  const found = customers.data?.customers ?? [];
  // Keep the chosen customer selectable while a later search no longer lists them.
  const options =
    chosenRow && !found.some((c) => c.id === chosenRow.id) ? [chosenRow, ...found] : found;
  const chosen = options.find((c) => c.id === customerId);
  return (
    <>
      <PageHeader title="New order" />
      <div className="grid-2">
        <section className="card stack">
          <Field id="no-customer-search" label="Find customer">
            <input
              id="no-customer-search"
              className="input"
              value={customerQuery}
              onChange={(e) => setCustomerQuery(e.target.value)}
              placeholder="Name, phone or GSTIN"
            />
          </Field>
          {!q && found.length >= 200 ? (
            <p className="small muted">
              Showing the first 200 customers. Type above to find the others.
            </p>
          ) : null}
          {q && customers.data && !found.length ? (
            <p className="small muted">No customer matches “{q}”.</p>
          ) : null}
          <Field id="no-customer" label="Customer">
            <select
              id="no-customer"
              className="select"
              value={customerId}
              onChange={(e) => {
                setCustomerId(e.target.value);
                setChosenRow(options.find((c) => c.id === e.target.value) ?? null);
              }}
            >
              <option value="">Choose a customer…</option>
              {options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.displayName} {c.phones[0] ? `· ${c.phones[0]}` : ""}
                </option>
              ))}
            </select>
          </Field>
          {chosen?.creditHold ? <p className="notice">This customer is on credit hold.</p> : null}
          <Field id="no-filter" label="Find items">
            <input
              id="no-filter"
              className="input"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Type to filter"
            />
          </Field>
          <ul className="list">
            {visible.map((i) => (
              <li key={i.id} className="spread" style={{ padding: "8px 0" }}>
                <div className="grow">
                  <div>{i.displayName}</div>
                  <div className="muted small">
                    {i.outOfStock
                      ? "Out of stock"
                      : `${i.unit}${i.moq > 1 ? ` · min ${i.moq}` : ""}${i.step > 1 ? ` · in ${i.step}s` : ""}`}
                  </div>
                </div>
                <Stepper
                  value={qty[i.id] ?? 0}
                  onChange={(n) => setQty({ ...qty, [i.id]: n })}
                  moq={i.moq}
                  step={i.step}
                  max={i.maxQty}
                  label={i.displayName}
                  disabled={i.outOfStock}
                />
              </li>
            ))}
          </ul>
        </section>
        <aside className="card stack">
          <h2>Summary</h2>
          {!quote ? (
            <p className="muted">Choose a customer and add items.</p>
          ) : (
            <>
              <ul className="list">
                {quote.lines.map((l) => (
                  <li key={l.itemId} className="spread" style={{ padding: "6px 0" }}>
                    <span>
                      {l.qty} × {l.displayName}
                    </span>
                    <span className="money">{formatINR(l.totalPaise)}</span>
                  </li>
                ))}
              </ul>
              <div className="spread">
                <strong>Total</strong>
                <strong className="money" aria-live="polite">
                  {rupees(quote.totals.grandTotalPaise)}
                </strong>
              </div>
              <p className="small muted">
                {quote.interstate ? "IGST (inter-state)" : "CGST + SGST"}
              </p>
              {quote.issues.map((i) => (
                <p key={i.message} className="notice bad small">
                  {i.message}
                </p>
              ))}
            </>
          )}
          <Field id="no-note" label="Internal note (optional)">
            <textarea
              id="no-note"
              className="textarea"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <Button
            variant="primary"
            block
            disabled={!quote?.ok || busy}
            onClick={() => void place()}
          >
            {can("orders.approve") ? "Create order" : "Create order for review"}
          </Button>
          <p className="small muted">
            {can("orders.approve")
              ? "Staff orders are approved at once when Settings say so."
              : "Your orders go to the order desk for approval."}
          </p>
        </aside>
      </div>
    </>
  );
}
