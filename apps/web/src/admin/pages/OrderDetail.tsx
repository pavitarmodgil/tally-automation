import { useState } from "react";
import { AlertTriangle, ExternalLink, FileDown, Printer, Send } from "lucide-react";
import { bpToPercent, formatINR, parseRupees } from "@tally/core";
import {
  Button,
  Field,
  Sheet,
  StatusChip,
  Stepper,
  Timeline,
  useToast,
} from "../../components/ui.tsx";
import { patch, post } from "../../lib/api.ts";
import { useLiveReload } from "../../lib/live.ts";
import { Link } from "../../lib/router.tsx";
import {
  Loaded,
  PageHeader,
  errorText,
  fmtDate,
  rupees,
  stateLabel,
  useAdmin,
  useLoad,
} from "../lib.tsx";
import { ShortcutHelp, ShortcutsButton, useShortcuts, type Shortcut } from "../shortcuts.tsx";
import { statusTone, syncTone, type OrderSummary } from "./Orders.tsx";

interface PricedLine {
  itemId: string;
  tallyName: string;
  displayName: string;
  hsn: string;
  unit: string;
  qty: number;
  unitPricePaise: number;
  discountBp: number;
  gstRateBp: number;
  taxablePaise: number;
  totalPaise: number;
}

export interface StaffOrder extends OrderSummary {
  customer: {
    displayName: string;
    tallyLedgerName: string;
    gstin?: string;
    stateCode: string;
    registrationType: string;
    address?: string;
  };
  pricing: {
    interstate: boolean;
    basis: string;
    lines: PricedLine[];
    totals: {
      taxablePaise: number;
      cgstPaise: number;
      sgstPaise: number;
      igstPaise: number;
      roundOffPaise: number;
      grandTotalPaise: number;
    };
  };
  invoice?: { number: string; date: string; dueDate: string };
  customerNote?: string;
  internalNote?: string;
  rejectReason?: string;
  cancelReason?: string;
  requestedDate?: string;
  sync: (OrderSummary["sync"] & { jobId?: string }) | null;
}

interface Detail {
  order: StaffOrder;
  timeline: Array<{
    at: string;
    title: string;
    detail?: string;
    tone: "neutral" | "good" | "warn" | "bad";
  }>;
  masterIssues: string[] | null;
}

interface CustomerInfo {
  customer: {
    id: string;
    phones: string[];
    creditHold: boolean;
    creditDays: number;
    tallyLedgerName: string;
  };
  salesmanName?: string;
  receivables: { balancePaise: number; overduePaise: number };
  creditHoldSuggestion: { suggest: boolean; reasons: string[] };
}

export function OrderDetailPage({ id }: { id: string }) {
  const state = useLoad<Detail>(`/api/admin/orders/${id}`);
  return <Loaded state={state}>{(d) => <OrderView detail={d} reload={state.reload} />}</Loaded>;
}

function OrderView({ detail, reload }: { detail: Detail; reload: () => void }) {
  const { me, can } = useAdmin();
  const toast = useToast();
  const o = detail.order;
  useLiveReload("/api/admin/events", (m) => m.orderId === o.id, reload);
  const customer = useLoad<CustomerInfo>(
    can("customers.view") ? `/api/admin/customers/${o.customerId}` : null,
  );
  const [edit, setEdit] = useState<Record<string, { qty: number; discountBp: number }> | null>(
    null,
  );
  const [dialog, setDialog] = useState<null | "reject" | "cancel" | "deliver">(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(o.internalNote ?? "");

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      toast(label);
      setDialog(null);
      reload();
    } catch (e) {
      toast(errorText(e), "bad");
    } finally {
      setBusy(false);
    }
  };
  const t = o.pricing.totals;
  const placed = o.status === "placed";
  const syncState = o.sync?.state;
  const jobId = o.sync?.jobId;
  const lines = o.pricing.lines;
  // The discount column only when there is a discount, or staff can set one while editing.
  const showDiscount =
    lines.some((l) => l.discountBp > 0) || (Boolean(edit) && can("orders.discount"));

  const approve = () =>
    void act("Approved. Invoice allocated.", () => post(`/api/admin/orders/${o.id}/approve`));
  const shortcuts: Shortcut[] = [
    {
      key: "a",
      label: "Approve this order",
      run: () => !busy && !edit && approve(),
      enabled: placed && can("orders.approve"),
    },
    {
      key: "r",
      label: "Reject this order",
      run: () => setDialog("reject"),
      enabled: placed && can("orders.reject"),
    },
    { key: "u", label: "Back to the orders list", run: () => history.back() },
  ];
  const { helpOpen, setHelpOpen } = useShortcuts(shortcuts);

  return (
    <>
      <ShortcutHelp shortcuts={shortcuts} open={helpOpen} onClose={() => setHelpOpen(false)} />
      <PageHeader title={`Order ${o.label}`}>
        <ShortcutsButton onClick={() => setHelpOpen(true)} />
        <StatusChip tone={statusTone(o.status)}>{o.statusLabel}</StatusChip>
        {o.sync && syncState !== "not_applicable" ? (
          <StatusChip tone={syncTone(syncState!)}>{o.sync.label}</StatusChip>
        ) : null}
        {o.status === "approved" ? (
          <StatusChip tone="neutral">{o.fulfilmentLabel}</StatusChip>
        ) : null}
      </PageHeader>
      {detail.masterIssues?.length && placed ? (
        <div className="notice bad" role="note" style={{ marginBottom: 12 }}>
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>Tally will reject this voucher unless these names are fixed:</strong>
            <ul>
              {detail.masterIssues.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      {o.sync?.hint ? (
        <div className="notice bad" role="note" style={{ marginBottom: 12 }}>
          <AlertTriangle size={18} aria-hidden="true" />
          <span>{o.sync.hint}</span>
        </div>
      ) : null}
      {o.creditHold && placed ? (
        <div className="notice" style={{ marginBottom: 12 }}>
          <AlertTriangle size={18} aria-hidden="true" />
          <span>This customer is on credit hold. Check before approving.</span>
        </div>
      ) : null}
      <div className="grid-2">
        <div className="stack">
          <section className="card">
            <div className="spread" style={{ marginBottom: 8 }}>
              <h2>Items</h2>
              {placed && can("orders.edit") && !edit ? (
                <Button
                  size="sm"
                  onClick={() =>
                    setEdit(
                      Object.fromEntries(
                        lines.map((l) => [l.itemId, { qty: l.qty, discountBp: l.discountBp }]),
                      ),
                    )
                  }
                >
                  Edit
                </Button>
              ) : null}
            </div>
            <div className="table-wrap" style={{ border: 0 }}>
              <table className="data items-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num">Qty</th>
                    <th className="num">Rate</th>
                    {showDiscount ? <th className="num">Disc.</th> : null}
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.itemId}>
                      <td>
                        {l.displayName}
                        <div className="muted small item-sub">
                          <span className="mono">{l.tallyName}</span> · GST{" "}
                          {bpToPercent(l.gstRateBp)}%
                        </div>
                      </td>
                      <td className="num">
                        {edit ? (
                          <Stepper
                            value={edit[l.itemId]?.qty ?? 0}
                            onChange={(n) =>
                              setEdit({
                                ...edit,
                                [l.itemId]: { qty: n, discountBp: edit[l.itemId]?.discountBp ?? 0 },
                              })
                            }
                            moq={1}
                            step={1}
                            label={l.displayName}
                          />
                        ) : (
                          `${l.qty} ${l.unit}`
                        )}
                      </td>
                      <td className="num money">{formatINR(l.unitPricePaise)}</td>
                      {showDiscount ? (
                        <td className="num">
                          {edit && can("orders.discount") ? (
                            <input
                              className="input cell-input"
                              aria-label={`Discount % for ${l.displayName}`}
                              inputMode="decimal"
                              defaultValue={bpToPercent(edit[l.itemId]?.discountBp ?? 0)}
                              onBlur={(e) => {
                                let bp: number;
                                try {
                                  bp = parseRupees(e.target.value || "0");
                                } catch {
                                  bp = 0;
                                }
                                setEdit({
                                  ...edit,
                                  [l.itemId]: {
                                    qty: edit[l.itemId]?.qty ?? l.qty,
                                    discountBp: Math.min(10_000, Math.max(0, bp)),
                                  },
                                });
                              }}
                            />
                          ) : l.discountBp ? (
                            `${bpToPercent(l.discountBp)}%`
                          ) : (
                            "—"
                          )}
                        </td>
                      ) : null}
                      <td className="num money">{formatINR(l.totalPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {edit ? (
              <div className="actions" style={{ marginTop: 8 }}>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      "Changes saved. The customer will be told when you approve.",
                      async () => {
                        await patch(`/api/admin/orders/${o.id}/lines`, {
                          lines: Object.entries(edit).map(([itemId, v]) => ({
                            itemId,
                            qty: v.qty,
                            ...(can("orders.discount") ? { discountBp: v.discountBp } : {}),
                          })),
                        });
                        setEdit(null);
                      },
                    )
                  }
                >
                  Save changes
                </Button>
                <Button onClick={() => setEdit(null)}>Discard</Button>
              </div>
            ) : null}
            <dl className="kv sum">
              <dt>Taxable value</dt>
              <dd className="money">{rupees(t.taxablePaise)}</dd>
              {o.pricing.interstate ? (
                <>
                  <dt>IGST</dt>
                  <dd className="money">{rupees(t.igstPaise)}</dd>
                </>
              ) : (
                <>
                  <dt>CGST</dt>
                  <dd className="money">{rupees(t.cgstPaise)}</dd>
                  <dt>SGST</dt>
                  <dd className="money">{rupees(t.sgstPaise)}</dd>
                </>
              )}
              {t.roundOffPaise ? (
                <>
                  <dt>Round off</dt>
                  <dd className="money">{rupees(t.roundOffPaise)}</dd>
                </>
              ) : null}
              <dt className="grand">Total</dt>
              <dd className="money grand">{rupees(t.grandTotalPaise)}</dd>
            </dl>
          </section>
          <section className="card stack">
            <h2>Notes</h2>
            {o.customerNote ? (
              <p>
                <span className="muted small">From the customer: </span>
                {o.customerNote}
              </p>
            ) : null}
            {o.requestedDate ? (
              <p className="small">Requested delivery: {fmtDate(o.requestedDate)}</p>
            ) : null}
            {o.rejectReason ? <p className="notice bad">Rejected: {o.rejectReason}</p> : null}
            {o.cancelReason ? <p className="notice bad">Cancelled: {o.cancelReason}</p> : null}
            {can("orders.edit") ? (
              <Field id="internal-note" label="Internal note (staff only)">
                <textarea
                  id="internal-note"
                  className="textarea"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  onBlur={() => {
                    if (note !== (o.internalNote ?? ""))
                      void act("Note saved", () =>
                        patch(`/api/admin/orders/${o.id}/notes`, { internalNote: note }),
                      );
                  }}
                />
              </Field>
            ) : o.internalNote ? (
              <p>{o.internalNote}</p>
            ) : null}
          </section>
          <section className="card">
            <h2 style={{ marginBottom: 8 }}>Timeline</h2>
            <Timeline items={detail.timeline} />
          </section>
        </div>
        <aside className="stack sticky-col">
          <section className="card stack">
            <h2>Actions</h2>
            <div className="actions">
              {placed && can("orders.approve") ? (
                <Button
                  variant="primary"
                  disabled={busy || Boolean(edit)}
                  onClick={approve}
                  aria-keyshortcuts="a"
                >
                  Approve
                </Button>
              ) : null}
              {placed && can("orders.reject") ? (
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => setDialog("reject")}
                  aria-keyshortcuts="r"
                >
                  Reject
                </Button>
              ) : null}
              {o.status === "approved" && can("orders.fulfil") ? (
                <>
                  {o.fulfilment === "pending" ? (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void act("Marked packed", () =>
                          post(`/api/admin/orders/${o.id}/fulfilment`, { state: "packed" }),
                        )
                      }
                    >
                      Mark packed
                    </Button>
                  ) : null}
                  {o.fulfilment === "pending" || o.fulfilment === "packed" ? (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void act("Marked dispatched", () =>
                          post(`/api/admin/orders/${o.id}/fulfilment`, { state: "dispatched" }),
                        )
                      }
                    >
                      Mark dispatched
                    </Button>
                  ) : null}
                  {o.fulfilment !== "delivered" ? (
                    <Button disabled={busy} onClick={() => setDialog("deliver")}>
                      Mark delivered
                    </Button>
                  ) : null}
                </>
              ) : null}
              {(placed ||
                (o.status === "approved" &&
                  ["queued", "failed", "not_applicable"].includes(syncState ?? ""))) &&
              can("orders.cancel") ? (
                <Button variant="danger" disabled={busy} onClick={() => setDialog("cancel")}>
                  Cancel order
                </Button>
              ) : null}
            </div>
            <div className="actions">
              <a
                className="btn btn-sm"
                href={`/api/admin/orders/${o.id}/invoice`}
                target="_blank"
                rel="noopener"
              >
                <ExternalLink size={16} aria-hidden="true" />{" "}
                {o.invoiceNumber ? "Invoice" : "Order summary"}
              </a>
              {o.invoiceNumber ? (
                <a
                  className="btn btn-sm"
                  href={`/api/admin/orders/${o.id}/invoice?format=narrow`}
                  target="_blank"
                  rel="noopener"
                >
                  <Printer size={16} aria-hidden="true" /> Thermal
                </a>
              ) : null}
              {can("reports.picking") ? (
                <a
                  className="btn btn-sm"
                  href={`/api/admin/orders/${o.id}/slip`}
                  target="_blank"
                  rel="noopener"
                >
                  <Printer size={16} aria-hidden="true" /> Slip
                </a>
              ) : null}
              {o.invoiceNumber && can("orders.approve") ? (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void act("Invoice sent on WhatsApp (see timeline)", () =>
                      post(`/api/admin/orders/${o.id}/send-invoice`),
                    )
                  }
                >
                  <Send size={16} aria-hidden="true" /> Send invoice
                </Button>
              ) : null}
              {jobId && can("sync.view") ? (
                <a className="btn btn-sm" href={`/api/admin/orders/${o.id}/xml`}>
                  <FileDown size={16} aria-hidden="true" /> Tally XML
                </a>
              ) : null}
              {jobId && syncState === "failed" && can("sync.retry") ? (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void act("Queued for Tally again", () =>
                      post(`/api/admin/sync/jobs/${jobId}/retry`),
                    )
                  }
                >
                  Retry sync
                </Button>
              ) : null}
              {jobId &&
              (syncState === "unknown" || syncState === "failed") &&
              can("sync.resolve") ? (
                <>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void act("Marked as synced", () =>
                        post(`/api/admin/sync/jobs/${jobId}/resolve`, { action: "mark_synced" }),
                      )
                    }
                  >
                    Mark as synced
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void act("Will check Tally, then send", () =>
                        post(`/api/admin/sync/jobs/${jobId}/resolve`, { action: "resend" }),
                      )
                    }
                  >
                    Re-send
                  </Button>
                </>
              ) : null}
            </div>
          </section>
          <section className="card stack">
            <h2>Customer</h2>
            <dl className="kv">
              <dt>Name</dt>
              <dd>
                <Link to={`/admin/customers/${o.customerId}`}>{o.customer.displayName}</Link>
              </dd>
              <dt>Tally ledger</dt>
              {/* The live name: vouchers use it when they are built (ADR 0014). */}
              <dd className="mono">
                {customer.data?.customer.tallyLedgerName ?? o.customer.tallyLedgerName}
              </dd>
              <dt>GSTIN</dt>
              <dd className="mono">{o.customer.gstin ?? "Unregistered"}</dd>
              <dt>State</dt>
              <dd>{stateLabel(o.customer.stateCode)}</dd>
              {customer.data ? (
                <>
                  <dt>Balance</dt>
                  <dd className="money">{rupees(customer.data.receivables.balancePaise)}</dd>
                  <dt>Overdue</dt>
                  <dd
                    className={`money${customer.data.receivables.overduePaise ? " bad-text" : ""}`}
                  >
                    {rupees(customer.data.receivables.overduePaise)}
                  </dd>
                  <dt>Credit</dt>
                  <dd>
                    {customer.data.customer.creditDays} days
                    {customer.data.customer.creditHold ? " · on hold" : ""}
                  </dd>
                  {customer.data.salesmanName ? (
                    <>
                      <dt>Salesman</dt>
                      <dd>{customer.data.salesmanName}</dd>
                    </>
                  ) : null}
                </>
              ) : null}
            </dl>
            {customer.data?.creditHoldSuggestion.suggest && !customer.data.customer.creditHold ? (
              <p className="notice small">
                Consider a credit hold: {customer.data.creditHoldSuggestion.reasons.join("; ")}
              </p>
            ) : null}
            {can("customers.send_link") ? (
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void act("Order link sent (see timeline for delivery)", () =>
                    post(`/api/admin/customers/${o.customerId}/send-link`),
                  )
                }
              >
                Send order link
              </Button>
            ) : null}
            {o.invoice ? (
              <p className="small muted">
                Invoice <span className="mono">{o.invoice.number}</span> · {fmtDate(o.invoice.date)}{" "}
                · due {fmtDate(o.invoice.dueDate)}
              </p>
            ) : null}
          </section>
        </aside>
      </div>
      {dialog === "reject" ? (
        <ReasonDialog
          title={`Reject ${o.label}`}
          reasons={me.rejectReasons ?? []}
          confirm="Reject order"
          onCancel={() => setDialog(null)}
          onConfirm={(reason) =>
            void act("Order rejected; the customer is told why", () =>
              post(`/api/admin/orders/${o.id}/reject`, { reason }),
            )
          }
        />
      ) : null}
      {dialog === "cancel" ? (
        <ReasonDialog
          title={`Cancel ${o.label}`}
          reasons={["Customer asked to cancel", "Duplicate order", "Entered by mistake"]}
          confirm="Cancel order"
          onCancel={() => setDialog(null)}
          onConfirm={(reason) =>
            void act("Order cancelled", () => post(`/api/admin/orders/${o.id}/cancel`, { reason }))
          }
        />
      ) : null}
      {dialog === "deliver" ? (
        <DeliverDialog
          total={t.grandTotalPaise}
          onCancel={() => setDialog(null)}
          onConfirm={(cash) =>
            void act(cash ? "Delivered; cash recorded as a receipt" : "Marked delivered", () =>
              post(`/api/admin/orders/${o.id}/fulfilment`, {
                state: "delivered",
                ...(cash ? { cashCollectedPaise: cash } : {}),
              }),
            )
          }
        />
      ) : null}
    </>
  );
}

function ReasonDialog({
  title,
  reasons,
  confirm,
  onCancel,
  onConfirm,
}: {
  title: string;
  reasons: string[];
  confirm: string;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState(reasons[0] ?? "");
  return (
    <Sheet title={title} onClose={onCancel}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim().length >= 3) onConfirm(reason.trim());
        }}
      >
        <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="small muted">Reason (the customer sees this)</legend>
          {reasons.map((r) => (
            <label key={r} className="toggle">
              <input
                type="radio"
                name="reason"
                checked={reason === r}
                onChange={() => setReason(r)}
              />{" "}
              {r}
            </label>
          ))}
        </fieldset>
        <Field id="reason-text" label="Or write one">
          <input
            id="reason-text"
            className="input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            minLength={3}
            required
          />
        </Field>
        <div className="actions">
          <Button type="submit" variant="danger">
            {confirm}
          </Button>
          <Button onClick={onCancel}>Back</Button>
        </div>
      </form>
    </Sheet>
  );
}

function DeliverDialog({
  total,
  onCancel,
  onConfirm,
}: {
  total: number;
  onCancel: () => void;
  onConfirm: (cashPaise: number | null) => void;
}) {
  const [cash, setCash] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title="Mark delivered" onClose={onCancel}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (!cash.trim()) return onConfirm(null);
          try {
            const p = parseRupees(cash);
            if (p <= 0) throw new Error();
            onConfirm(p);
          } catch {
            setError("Enter an amount like 1250 or 1250.50");
          }
        }}
      >
        <Field
          id="cash"
          label="Cash collected (optional, ₹)"
          help={`Invoice total ${formatINR(total)}. Leave empty if nothing was collected.`}
          error={error ?? undefined}
        >
          <input
            id="cash"
            className="input"
            inputMode="decimal"
            value={cash}
            onChange={(e) => setCash(e.target.value)}
          />
        </Field>
        <div className="actions">
          <Button type="submit" variant="primary">
            Mark delivered
          </Button>
          <Button onClick={onCancel}>Back</Button>
        </div>
      </form>
    </Sheet>
  );
}
