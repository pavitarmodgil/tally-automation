/** Collections: who owes how much since when, "I've paid" confirmations, receipts, reminders. */
import { useState } from "react";
import { parseRupees, toDecimalString } from "@tally/core";
import { Button, Field, Sheet, StatusChip, useToast } from "../../components/ui.tsx";
import { post } from "../../lib/api.ts";
import { useLiveReload } from "../../lib/live.ts";
import { Link } from "../../lib/router.tsx";
import {
  Loaded,
  PageHeader,
  errorText,
  fmtDate,
  rupees,
  todayIst,
  useAdmin,
  useLoad,
} from "../lib.tsx";

interface Row {
  customerId: string;
  displayName: string;
  creditHold: boolean;
  balancePaise: number;
  overduePaise: number;
  oldestOverdueDays: number;
  ageing: { notDuePaise: number; d1to30Paise: number; d31to60Paise: number; d60plusPaise: number };
}
interface Receipt {
  id: string;
  number?: string;
  customerId: string;
  customerName?: string;
  amountPaise: number;
  mode: string;
  date: string;
  reference?: string;
  status: "pending" | "confirmed" | "rejected";
  source: string;
  createdBy: string;
}

export function CollectionsPage() {
  const { can } = useAdmin();
  const toast = useToast();
  const balances = useLoad<{ rows: Row[]; totals: { balancePaise: number; overduePaise: number } }>(
    "/api/admin/collections",
  );
  const pending = useLoad<{ receipts: Receipt[] }>("/api/admin/receipts?status=pending");
  const recent = useLoad<{ receipts: Receipt[] }>("/api/admin/receipts?status=confirmed");
  useLiveReload(
    "/api/admin/events",
    (m) => m.type.startsWith("receipt.") || m.type === "order.approved" || Boolean(m.receiptId),
    () => {
      balances.reload();
      pending.reload();
      recent.reload();
    },
  );
  const [record, setRecord] = useState<Row | null>(null);
  const [adjust, setAdjust] = useState<Row | null>(null);
  const refresh = () => {
    balances.reload();
    pending.reload();
    recent.reload();
  };
  const act = async (label: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      toast(label);
      refresh();
    } catch (e) {
      toast(errorText(e), "bad");
    }
  };
  return (
    <>
      <PageHeader title="Collections" />
      <div className="stack">
        <Loaded state={pending}>
          {(p) =>
            p.receipts.length ? (
              <section className="card stack">
                <h2>"I've paid" to confirm</h2>
                <ul className="list">
                  {p.receipts.map((r) => (
                    <li key={r.id} className="spread wrap" style={{ padding: "8px 0" }}>
                      <div className="grow">
                        <strong>{r.customerName}</strong> ·{" "}
                        <span className="money">{rupees(r.amountPaise)}</span>
                        <div className="muted small">
                          UTR <span className="mono">{r.reference}</span> · {fmtDate(r.date)}
                        </div>
                      </div>
                      {can("receipts.confirm") ? (
                        <div className="actions">
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() =>
                              void act("Payment confirmed", () =>
                                post(`/api/admin/receipts/${r.id}/confirm`, {}),
                              )
                            }
                          >
                            Confirm
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() =>
                              void act("Marked as not received", () =>
                                post(`/api/admin/receipts/${r.id}/reject`, {
                                  reason: "Not found in the bank statement",
                                }),
                              )
                            }
                          >
                            Not received
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null
          }
        </Loaded>
        <Loaded state={balances}>
          {(b) => (
            <section className="stack">
              <div className="grid-cards">
                <div className="card stat">
                  <span className="muted small">Outstanding</span>
                  <span className="value">{rupees(b.totals.balancePaise)}</span>
                </div>
                <div className="card stat">
                  <span className="muted small">Overdue</span>
                  <span className={`value${b.totals.overduePaise ? " bad-text" : ""}`}>
                    {rupees(b.totals.overduePaise)}
                  </span>
                </div>
              </div>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th className="num">Balance</th>
                      <th className="num">Not due</th>
                      <th className="num">1–30</th>
                      <th className="num">31–60</th>
                      <th className="num">60+</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r) => (
                      <tr key={r.customerId}>
                        <td>
                          <Link to={`/admin/customers/${r.customerId}`}>{r.displayName}</Link>
                          {r.creditHold ? (
                            <>
                              {" "}
                              <StatusChip tone="bad">hold</StatusChip>
                            </>
                          ) : null}
                          {r.oldestOverdueDays > 0 ? (
                            <div className="muted small">{r.oldestOverdueDays} days overdue</div>
                          ) : null}
                        </td>
                        <td className="num money">{rupees(r.balancePaise)}</td>
                        <td className="num money">{rupees(r.ageing.notDuePaise)}</td>
                        <td className="num money">{rupees(r.ageing.d1to30Paise)}</td>
                        <td className="num money">{rupees(r.ageing.d31to60Paise)}</td>
                        <td className={`num money${r.ageing.d60plusPaise ? " bad-text" : ""}`}>
                          {rupees(r.ageing.d60plusPaise)}
                        </td>
                        <td>
                          <div className="actions">
                            {can("receipts.record") ? (
                              <Button size="sm" onClick={() => setRecord(r)}>
                                Record payment
                              </Button>
                            ) : null}
                            {can("reminders.send") && r.balancePaise > 0 ? (
                              <Button
                                size="sm"
                                onClick={() =>
                                  void act("Reminder sent (see the customer's timeline)", () =>
                                    post(`/api/admin/customers/${r.customerId}/reminder`),
                                  )
                                }
                              >
                                Remind
                              </Button>
                            ) : null}
                            <a
                              className="btn btn-sm"
                              href={`/api/admin/customers/${r.customerId}/statement`}
                              target="_blank"
                              rel="noopener"
                            >
                              Statement
                            </a>
                            {can("adjustments.manage") ? (
                              <Button size="sm" onClick={() => setAdjust(r)}>
                                Adjust
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </Loaded>
        <Loaded state={recent}>
          {(r) => (
            <section className="card">
              <h2 style={{ marginBottom: 8 }}>Recent receipts</h2>
              {r.receipts.length === 0 ? (
                <p className="muted">None yet.</p>
              ) : (
                <ul className="list">
                  {r.receipts.slice(0, 15).map((x) => (
                    <li key={x.id} className="spread" style={{ padding: "6px 0" }}>
                      <span>
                        <span className="mono">{x.number}</span> · {x.customerName} ·{" "}
                        {x.mode.replace("_", " ")} {x.reference ? `· ${x.reference}` : ""}
                      </span>
                      <span className="money">{rupees(x.amountPaise)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </Loaded>
      </div>
      {record ? (
        <RecordReceipt
          row={record}
          onClose={() => setRecord(null)}
          onSaved={() => {
            setRecord(null);
            refresh();
          }}
        />
      ) : null}
      {adjust ? (
        <Adjustment
          row={adjust}
          onClose={() => setAdjust(null)}
          onSaved={() => {
            setAdjust(null);
            refresh();
          }}
        />
      ) : null}
    </>
  );
}

function RecordReceipt({
  row,
  onClose,
  onSaved,
}: {
  row: Row;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [amount, setAmount] = useState(
    row.balancePaise > 0 ? toDecimalString(row.balancePaise) : "",
  );
  const [mode, setMode] = useState("upi");
  const [date, setDate] = useState(todayIst());
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      const amountPaise = parseRupees(amount);
      await post("/api/admin/receipts", {
        customerId: row.customerId,
        amountPaise,
        mode,
        date,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
      });
      toast("Receipt recorded; oldest invoices settled first");
      onSaved();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Sheet title={`Payment from ${row.displayName}`} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="form-grid">
          <Field id="r-amount" label="Amount (₹)">
            <input
              id="r-amount"
              className="input"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </Field>
          <Field id="r-mode" label="Mode">
            <select
              id="r-mode"
              className="select"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
            >
              <option value="upi">UPI</option>
              <option value="cash">Cash</option>
              <option value="cheque">Cheque</option>
              <option value="bank_transfer">Bank transfer</option>
            </select>
          </Field>
          <Field id="r-date" label="Date">
            <input
              id="r-date"
              className="input"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </Field>
          <Field id="r-ref" label="UTR / cheque no.">
            <input
              id="r-ref"
              className="input"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </Field>
        </div>
        {error ? <p className="notice bad">{error}</p> : null}
        <Button type="submit" variant="primary">
          Save receipt
        </Button>
      </form>
    </Sheet>
  );
}

function Adjustment({
  row,
  onClose,
  onSaved,
}: {
  row: Row;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      await post("/api/admin/adjustments", {
        customerId: row.customerId,
        amountPaise: parseRupees(amount),
        reason,
      });
      toast("Adjustment saved (audited)");
      onSaved();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Sheet title={`Adjust ${row.displayName}'s balance`} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field
          id="a-amount"
          label="Amount (₹)"
          help="Positive increases what they owe; negative reduces it (e.g. -150 for a damaged box)."
        >
          <input
            id="a-amount"
            className="input"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </Field>
        <Field id="a-reason" label="Reason">
          <input
            id="a-reason"
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            minLength={3}
            required
          />
        </Field>
        {error ? <p className="notice bad">{error}</p> : null}
        <Button type="submit" variant="primary">
          Save adjustment
        </Button>
      </form>
    </Sheet>
  );
}
