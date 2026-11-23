/** Customers, customer detail, pending registrations, CSV import/export. */
import { useState } from "react";
import { GST_STATES, parseRupees, toDecimalString } from "@tally/core";
import { Button, Field, Sheet, StatusChip, useToast } from "../../components/ui.tsx";
import { patch, post } from "../../lib/api.ts";
import { Link, useRouter } from "../../lib/router.tsx";
import {
  Loaded,
  PageHeader,
  errorText,
  fmtDateTime,
  rupees,
  stateLabel,
  useAdmin,
  useLoad,
} from "../lib.tsx";
import { statusTone, type OrderSummary } from "./Orders.tsx";

export interface CustomerFull {
  id: string;
  displayName: string;
  tallyLedgerName: string;
  phones: string[];
  gstin?: string;
  stateCode: string;
  registrationType: string;
  address?: string;
  priceListId?: string;
  salesmanId?: string;
  creditDays: number;
  creditLimitPaise?: number;
  creditHold: boolean;
  openingBalancePaise: number;
  optedOut: boolean;
  active: boolean;
  notes?: string;
}

export function CustomersPage() {
  const { me, can } = useAdmin();
  const { search, navigate } = useRouter();
  const tab = search.get("tab") === "registrations" ? "registrations" : "customers";
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const list = useLoad<{ customers: CustomerFull[] }>(
    `/api/admin/customers?search=${encodeURIComponent(query)}&includeInactive=true`,
  );
  const [editing, setEditing] = useState<CustomerFull | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  return (
    <>
      <PageHeader title="Customers">
        {can("customers.manage") ? (
          <>
            <Button variant="primary" onClick={() => setEditing("new")}>
              Add customer
            </Button>
            <a className="btn" href="/api/admin/customers/export.csv">
              Export CSV
            </a>
            <Button onClick={() => setImporting(true)}>Import CSV</Button>
            {me.accountingMode === "tally" ? (
              <Link className="btn" to="/admin/import">
                Import from Tally
              </Link>
            ) : null}
          </>
        ) : null}
      </PageHeader>
      {can("registrations.manage") ? (
        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "customers"}
            onClick={() => navigate("/admin/customers", { replace: true })}
          >
            Customers
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "registrations"}
            onClick={() => navigate("/admin/customers?tab=registrations", { replace: true })}
          >
            New numbers
          </button>
        </div>
      ) : null}
      {tab === "registrations" ? (
        <Registrations />
      ) : (
        <>
          <form
            className="row"
            style={{ marginBottom: 12 }}
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(q);
            }}
          >
            <label htmlFor="c-search" className="sr-only">
              Search customers
            </label>
            <input
              id="c-search"
              className="input"
              style={{ maxWidth: 320 }}
              placeholder="Name, phone or GSTIN"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <Button type="submit">Search</Button>
          </form>
          <Loaded state={list}>
            {(d) => (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Tally ledger</th>
                      <th>Phones</th>
                      <th>GSTIN / state</th>
                      <th>Credit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.customers.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <Link to={`/admin/customers/${c.id}`}>{c.displayName}</Link>
                          {!c.active ? <StatusChip tone="neutral">inactive</StatusChip> : null}
                          {c.creditHold ? <StatusChip tone="bad">hold</StatusChip> : null}
                          {c.optedOut ? <StatusChip tone="neutral">opted out</StatusChip> : null}
                        </td>
                        <td className="mono small">{c.tallyLedgerName}</td>
                        <td className="small">{c.phones.join(", ")}</td>
                        <td className="small">
                          {c.gstin ? (
                            <span className="mono">{c.gstin}</span>
                          ) : (
                            `Unregistered · ${stateLabel(c.stateCode)}`
                          )}
                        </td>
                        <td className="small">{c.creditDays} days</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Loaded>
        </>
      )}
      {editing ? (
        <CustomerForm
          customer={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(c) => {
            setEditing(null);
            navigate(`/admin/customers/${c.id}`);
          }}
        />
      ) : null}
      {importing ? (
        <CsvImport
          title="Import customers"
          endpoint="/api/admin/customers/import"
          help="Columns: displayName, tallyLedgerName, phones (separate with ;), gstin, stateCode, priceList, salesman, creditDays, creditLimit, openingBalance… Export first to get a template."
          onClose={() => {
            setImporting(false);
            list.reload();
          }}
        />
      ) : null}
    </>
  );
}

export function CsvImport({
  title,
  endpoint,
  help,
  onClose,
}: {
  title: string;
  endpoint: string;
  help: string;
  onClose: () => void;
}) {
  const [csv, setCsv] = useState("");
  const [report, setReport] = useState<{
    dryRun: boolean;
    created: number;
    updated: number;
    errors: Array<{ row: number; message: string }>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (dryRun: boolean) => {
    try {
      const r = await post<{ report: NonNullable<typeof report> }>(endpoint, { csv, dryRun });
      setReport(r.report);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="stack">
        <p className="small muted">{help}</p>
        <Field id="csv-file" label="CSV file">
          <input
            id="csv-file"
            type="file"
            accept=".csv,text/csv"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) setCsv(await file.text());
            }}
          />
        </Field>
        <div className="actions">
          <Button disabled={!csv} onClick={() => void run(true)}>
            Check
          </Button>
          <Button
            variant="primary"
            disabled={!csv || !report || report.errors.length > 0}
            onClick={() => void run(false)}
          >
            Import
          </Button>
        </div>
        {error ? <p className="notice bad">{error}</p> : null}
        {report ? (
          <div className={`notice ${report.errors.length ? "bad" : "info"}`} role="status">
            <div>
              {report.dryRun ? "Check: " : "Imported: "}
              {report.created} new, {report.updated} updated, {report.errors.length} errors.
              {report.errors.length ? (
                <ul>
                  {report.errors.slice(0, 20).map((x) => (
                    <li key={x.row}>
                      Row {x.row}: {x.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}

function CustomerForm({
  customer,
  onClose,
  onSaved,
}: {
  customer: CustomerFull | null;
  onClose: () => void;
  onSaved: (c: CustomerFull) => void;
}) {
  const lists = useLoad<{ priceLists: Array<{ id: string; name: string }> }>(
    "/api/admin/price-lists",
  );
  const [f, setF] = useState({
    displayName: customer?.displayName ?? "",
    tallyLedgerName: customer?.tallyLedgerName ?? "",
    phones: customer?.phones.join(", ") ?? "",
    gstin: customer?.gstin ?? "",
    stateCode: customer?.stateCode ?? "27",
    address: customer?.address ?? "",
    priceListId: customer?.priceListId ?? "",
    creditDays: String(customer?.creditDays ?? 15),
    creditLimit:
      customer?.creditLimitPaise !== undefined ? toDecimalString(customer.creditLimitPaise) : "",
    openingBalance: toDecimalString(customer?.openingBalancePaise ?? 0),
    creditHold: customer?.creditHold ?? false,
    optedOut: customer?.optedOut ?? false,
    active: customer?.active ?? true,
    notes: customer?.notes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const save = async () => {
    try {
      const body = {
        displayName: f.displayName,
        tallyLedgerName: f.tallyLedgerName,
        phones: f.phones
          .split(/[,;]/)
          .map((p) => p.trim())
          .filter(Boolean),
        gstin: f.gstin.trim() || null,
        stateCode: f.stateCode,
        address: f.address || null,
        priceListId: f.priceListId || null,
        creditDays: Number(f.creditDays),
        creditLimitPaise: f.creditLimit ? parseRupees(f.creditLimit) : null,
        openingBalancePaise: parseRupees(f.openingBalance || "0"),
        creditHold: f.creditHold,
        optedOut: f.optedOut,
        active: f.active,
        notes: f.notes || null,
      };
      const r = customer
        ? await patch<{ customer: CustomerFull }>(`/api/admin/customers/${customer.id}`, body)
        : await post<{ customer: CustomerFull }>("/api/admin/customers", body);
      onSaved(r.customer);
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Sheet title={customer ? `Edit ${customer.displayName}` : "Add customer"} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="form-grid">
          <Field id="cf-name" label="Display name">
            <input
              id="cf-name"
              className="input"
              value={f.displayName}
              onChange={set("displayName")}
              required
            />
          </Field>
          <Field
            id="cf-ledger"
            label="Tally ledger name (exact)"
            help="Spelled exactly as in Tally, including case."
          >
            <input
              id="cf-ledger"
              className="input"
              value={f.tallyLedgerName}
              onChange={set("tallyLedgerName")}
              required
            />
          </Field>
          <Field id="cf-phones" label="WhatsApp numbers" help="Separate several with commas.">
            <input id="cf-phones" className="input" value={f.phones} onChange={set("phones")} />
          </Field>
          <Field id="cf-gstin" label="GSTIN (optional)" help="The state comes from the GSTIN.">
            <input id="cf-gstin" className="input" value={f.gstin} onChange={set("gstin")} />
          </Field>
          <Field id="cf-state" label="State">
            <select
              id="cf-state"
              className="select"
              value={f.stateCode}
              onChange={set("stateCode")}
            >
              {GST_STATES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.code} · {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="cf-list" label="Price list">
            <select
              id="cf-list"
              className="select"
              value={f.priceListId}
              onChange={set("priceListId")}
            >
              <option value="">Base prices</option>
              {(lists.data?.priceLists ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="cf-days" label="Credit days">
            <input
              id="cf-days"
              className="input"
              inputMode="numeric"
              value={f.creditDays}
              onChange={set("creditDays")}
            />
          </Field>
          <Field id="cf-limit" label="Credit limit (₹, optional)">
            <input
              id="cf-limit"
              className="input"
              inputMode="decimal"
              value={f.creditLimit}
              onChange={set("creditLimit")}
            />
          </Field>
          <Field id="cf-opening" label="Opening balance (₹)">
            <input
              id="cf-opening"
              className="input"
              inputMode="decimal"
              value={f.openingBalance}
              onChange={set("openingBalance")}
            />
          </Field>
        </div>
        <Field id="cf-address" label="Address">
          <textarea
            id="cf-address"
            className="textarea"
            value={f.address}
            onChange={set("address")}
          />
        </Field>
        <div className="row wrap">
          <label className="toggle">
            <input
              type="checkbox"
              checked={f.creditHold}
              onChange={(e) => setF({ ...f, creditHold: e.target.checked })}
            />{" "}
            Credit hold
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={f.optedOut}
              onChange={(e) => setF({ ...f, optedOut: e.target.checked })}
            />{" "}
            Opted out of WhatsApp updates
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={f.active}
              onChange={(e) => setF({ ...f, active: e.target.checked })}
            />{" "}
            Active
          </label>
        </div>
        <Field id="cf-notes" label="Notes">
          <textarea id="cf-notes" className="textarea" value={f.notes} onChange={set("notes")} />
        </Field>
        {error ? <p className="notice bad">{error}</p> : null}
        <Button type="submit" variant="primary">
          Save
        </Button>
      </form>
    </Sheet>
  );
}

interface CustomerDetail {
  customer: CustomerFull;
  salesmanName?: string;
  receivables: {
    balancePaise: number;
    overduePaise: number;
    ageing: {
      notDuePaise: number;
      d1to30Paise: number;
      d31to60Paise: number;
      d60plusPaise: number;
    };
  };
  creditHoldSuggestion: { suggest: boolean; reasons: string[] };
  orders: OrderSummary[];
  receipts: Array<{
    id: string;
    number?: string;
    amountPaise: number;
    mode: string;
    date: string;
    status: string;
  }>;
}

export function CustomerDetailPage({ id }: { id: string }) {
  const { can } = useAdmin();
  const toast = useToast();
  const state = useLoad<CustomerDetail>(`/api/admin/customers/${id}`);
  const [editing, setEditing] = useState(false);
  const act = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      toast(label);
      state.reload();
    } catch (e) {
      toast(errorText(e), "bad");
    }
  };
  return (
    <Loaded state={state}>
      {(d) => (
        <>
          <PageHeader title={d.customer.displayName}>
            {can("customers.manage") ? (
              <Button onClick={() => setEditing(true)}>Edit</Button>
            ) : null}
            {can("customers.send_link") ? (
              <Button
                variant="primary"
                onClick={() =>
                  void act("Order link sent on WhatsApp (if within 24 h)", () =>
                    post(`/api/admin/customers/${id}/send-link`),
                  )
                }
              >
                Send order link
              </Button>
            ) : null}
            {can("orders.create") ? (
              <Link className="btn" to="/admin/orders/new">
                New order
              </Link>
            ) : null}
            <a
              className="btn"
              href={`/api/admin/customers/${id}/statement`}
              target="_blank"
              rel="noopener"
            >
              Statement
            </a>
            {can("customers.revoke_sessions") ? (
              <Button
                variant="danger"
                onClick={() =>
                  void act("Signed out on all phones", () =>
                    post(`/api/admin/customers/${id}/revoke-sessions`),
                  )
                }
              >
                Sign out everywhere
              </Button>
            ) : null}
          </PageHeader>
          {d.creditHoldSuggestion.suggest && !d.customer.creditHold ? (
            <p className="notice" style={{ marginBottom: 12 }}>
              Suggest a credit hold: {d.creditHoldSuggestion.reasons.join("; ")}
            </p>
          ) : null}
          <div className="grid-2">
            <div className="stack">
              <section className="card">
                <h2 style={{ marginBottom: 8 }}>Orders</h2>
                <div className="table-wrap" style={{ border: 0 }}>
                  <table className="data">
                    <tbody>
                      {d.orders.map((o) => (
                        <tr key={o.id}>
                          <td>
                            <Link to={`/admin/orders/${o.id}`}>{o.label}</Link>
                          </td>
                          <td>
                            <StatusChip tone={statusTone(o.status)}>{o.statusLabel}</StatusChip>
                          </td>
                          <td className="mono small">{o.invoiceNumber ?? ""}</td>
                          <td className="num money">{rupees(o.totalPaise)}</td>
                          <td className="small muted">{fmtDateTime(o.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <section className="card">
                <h2 style={{ marginBottom: 8 }}>Receipts</h2>
                <ul className="list">
                  {d.receipts.map((r) => (
                    <li key={r.id} className="spread" style={{ padding: "6px 0" }}>
                      <span>
                        {r.number ?? "pending"} · {r.mode.replace("_", " ")} · {r.date}
                      </span>
                      <span className="money">{rupees(r.amountPaise)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
            <aside className="card stack">
              <dl className="kv">
                <dt>Balance</dt>
                <dd className="money">{rupees(d.receivables.balancePaise)}</dd>
                <dt>Overdue</dt>
                <dd className="money">{rupees(d.receivables.overduePaise)}</dd>
                <dt>Tally ledger</dt>
                <dd className="mono">{d.customer.tallyLedgerName}</dd>
                <dt>Phones</dt>
                <dd>{d.customer.phones.join(", ") || "—"}</dd>
                <dt>GSTIN</dt>
                <dd className="mono">{d.customer.gstin ?? "Unregistered"}</dd>
                <dt>State</dt>
                <dd>{stateLabel(d.customer.stateCode)}</dd>
                <dt>Credit</dt>
                <dd>
                  {d.customer.creditDays} days
                  {d.customer.creditLimitPaise !== undefined
                    ? ` · limit ${rupees(d.customer.creditLimitPaise)}`
                    : ""}
                </dd>
                {d.salesmanName ? (
                  <>
                    <dt>Salesman</dt>
                    <dd>{d.salesmanName}</dd>
                  </>
                ) : null}
              </dl>
            </aside>
          </div>
          {editing ? (
            <CustomerForm
              customer={d.customer}
              onClose={() => setEditing(false)}
              onSaved={() => {
                setEditing(false);
                state.reload();
              }}
            />
          ) : null}
        </>
      )}
    </Loaded>
  );
}

function Registrations() {
  const toast = useToast();
  const state = useLoad<{
    registrations: Array<{
      id: string;
      phone: string;
      profileName?: string;
      firstMessage: string;
      createdAt: string;
    }>;
  }>("/api/admin/registrations");
  const [adding, setAdding] = useState<{ id: string; phone: string; profileName?: string } | null>(
    null,
  );
  const [name, setName] = useState("");
  const [ledger, setLedger] = useState("");
  const [gstin, setGstin] = useState("");
  return (
    <Loaded state={state}>
      {(d) => (
        <>
          {d.registrations.length === 0 ? (
            <p className="card muted">No new numbers waiting.</p>
          ) : null}
          <ul className="list card">
            {d.registrations.map((r) => (
              <li key={r.id} className="spread wrap" style={{ padding: "8px 0" }}>
                <div className="grow">
                  <strong>{r.profileName ?? "No name"}</strong> · {r.phone}
                  <div className="muted small">
                    "{r.firstMessage}" · {fmtDateTime(r.createdAt)}
                  </div>
                </div>
                <div className="actions">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      setAdding(r);
                      setName(r.profileName ?? "");
                      setLedger(r.profileName ?? "");
                    }}
                  >
                    Add as customer
                  </Button>
                  <Button
                    size="sm"
                    onClick={() =>
                      void post(`/api/admin/registrations/${r.id}/dismiss`)
                        .then(() => state.reload())
                        .catch((e: unknown) => toast(errorText(e), "bad"))
                    }
                  >
                    Dismiss
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {adding ? (
            <Sheet title={`Add ${adding.phone}`} onClose={() => setAdding(null)}>
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  void post(`/api/admin/registrations/${adding.id}/approve`, {
                    displayName: name,
                    tallyLedgerName: ledger,
                    ...(gstin ? { gstin } : { stateCode: "27" }),
                  })
                    .then(() => {
                      toast("Customer added");
                      setAdding(null);
                      state.reload();
                    })
                    .catch((err: unknown) => toast(errorText(err), "bad"));
                }}
              >
                <Field id="rg-name" label="Display name">
                  <input
                    id="rg-name"
                    className="input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </Field>
                <Field id="rg-ledger" label="Tally ledger name (exact)">
                  <input
                    id="rg-ledger"
                    className="input"
                    value={ledger}
                    onChange={(e) => setLedger(e.target.value)}
                    required
                  />
                </Field>
                <Field id="rg-gstin" label="GSTIN (optional)">
                  <input
                    id="rg-gstin"
                    className="input"
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value)}
                  />
                </Field>
                <Button type="submit" variant="primary">
                  Add customer
                </Button>
              </form>
            </Sheet>
          ) : null}
        </>
      )}
    </Loaded>
  );
}
