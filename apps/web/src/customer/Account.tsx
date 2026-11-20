import { useCallback, useEffect, useState } from "react";
import { Wallet } from "lucide-react";
import { formatINR, formatIsoDate, parseRupees, toDecimalString } from "@tally/core";
import {
  Button,
  EmptyState,
  Field,
  Money,
  Sheet,
  Skeleton,
  StatusChip,
  useToast,
} from "../components/ui.tsx";
import { t } from "../i18n/en.ts";
import { ApiError, get, post } from "../lib/api.ts";
import type { Account } from "./types.ts";

/** Phones open the UPI app from a link; desktops show a QR code to scan. */
export function prefersQr(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: fine)").matches === true;
}

export function AccountPage() {
  const toast = useToast();
  const [acc, setAcc] = useState<Account | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [paidOpen, setPaidOpen] = useState(false);
  const load = useCallback(() => {
    get<Account>("/api/c/account")
      .then((a) => {
        setAcc(a);
        setError(null);
      })
      .catch((e: unknown) =>
        setError(e instanceof ApiError ? e : new ApiError(0, "UNKNOWN", String(e))),
      );
  }, []);
  useEffect(load, [load]);

  if (error) {
    return (
      <EmptyState title={error.message}>
        <Button onClick={load}>{t("retry")}</Button>
      </EmptyState>
    );
  }
  if (!acc) {
    return (
      <div className="stack" aria-busy="true">
        <Skeleton height={120} />
        <Skeleton height={200} />
      </div>
    );
  }
  const pay = acc.payment;
  const ageing: Array<[string, number]> = [
    [t("notDue"), acc.ageing.notDuePaise],
    [t("days1to30"), acc.ageing.d1to30Paise],
    [t("days31to60"), acc.ageing.d31to60Paise],
    [t("days60plus"), acc.ageing.d60plusPaise],
  ];
  return (
    <div className="stack">
      <h1>{t("accountTitle")}</h1>
      <section className="card stack">
        <div className="spread">
          <div>
            <div className="muted small">{t("balance")}</div>
            <div className="big-money">
              <Money paise={Math.max(0, acc.balancePaise)} />
            </div>
          </div>
          {acc.overduePaise > 0 ? (
            <div style={{ textAlign: "right" }}>
              <div className="muted small">{t("overdue")}</div>
              <StatusChip tone="bad">
                <Money paise={acc.overduePaise} />
              </StatusChip>
            </div>
          ) : null}
        </div>
        <dl className="ageing">
          {ageing.map(([label, v]) => (
            <div key={label}>
              <dt className="muted small">{label}</dt>
              <dd className="money">{formatINR(v)}</dd>
            </div>
          ))}
        </dl>
        {pay.link ? (
          <div className="stack pay">
            {prefersQr() && pay.qrDataUrl ? (
              <figure className="qr">
                <img
                  src={pay.qrDataUrl}
                  alt={`UPI QR code to pay ${formatINR(pay.amountPaise)}`}
                  width={200}
                  height={200}
                />
                <figcaption className="muted small">{t("payWithUpi")}</figcaption>
              </figure>
            ) : null}
            <a className="btn btn-primary btn-block" href={pay.link}>
              <Wallet size={20} aria-hidden="true" />
              {t("pay", { amount: formatINR(pay.amountPaise) })}
            </a>
            <Button block onClick={() => setPaidOpen(true)}>
              {t("paidButton")}
            </Button>
          </div>
        ) : (
          <p className="muted">{pay.reason ?? t("nothingToPay")}</p>
        )}
      </section>
      <section className="card">
        <h2 className="section-title">{t("openInvoices")}</h2>
        {acc.openInvoices.length === 0 ? (
          <p className="muted">{t("nothingToPay")}</p>
        ) : (
          <ul className="list">
            {acc.openInvoices.map((i) => (
              <li key={i.id} className="spread list-row">
                <div className="grow">
                  <div className={i.kind === "invoice" ? "mono" : ""}>{i.number}</div>
                  <div className="muted small">
                    {t("dueOn", { date: formatIsoDate(i.dueDate) })}
                    {i.daysPastDue > 0 ? ` · ${t("daysLate", { days: i.daysPastDue })}` : ""}
                  </div>
                </div>
                <Money paise={i.openPaise} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card">
        <h2 className="section-title">{t("payments")}</h2>
        {acc.receipts.length === 0 ? (
          <p className="muted">—</p>
        ) : (
          <ul className="list">
            {acc.receipts.map((r) => (
              <li key={r.id} className="spread list-row">
                <div className="grow">
                  <div>
                    {formatIsoDate(r.date)} · {r.mode.replace("_", " ").toUpperCase()}
                  </div>
                  <div className="muted small">{r.reference}</div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <Money paise={r.amountPaise} />
                  <div>
                    <StatusChip tone={r.status === "pending" ? "review" : "good"}>
                      {r.status === "pending" ? t("pending") : t("confirmed")}
                    </StatusChip>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {paidOpen ? (
        <PaidSheet
          defaultPaise={pay.amountPaise}
          onClose={() => setPaidOpen(false)}
          onDone={() => {
            setPaidOpen(false);
            toast(t("paymentThanks"));
            load();
          }}
        />
      ) : null}
    </div>
  );
}

function PaidSheet({
  defaultPaise,
  onClose,
  onDone,
}: {
  defaultPaise: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const [amount, setAmount] = useState(defaultPaise > 0 ? toDecimalString(defaultPaise) : "");
  const [utr, setUtr] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setError(null);
    let paise: number;
    try {
      paise = parseRupees(amount);
    } catch {
      setError(t("amountLabel"));
      return;
    }
    setBusy(true);
    try {
      await post("/api/c/payments", { amountPaise: paise, utr: utr.trim() });
      onDone();
    } catch (e) {
      setError(
        e instanceof ApiError
          ? ((e.details.issues as Array<{ message: string }> | undefined)?.[0]?.message ??
              e.message)
          : String(e),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title={t("paidTitle")} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field id="paid-amount" label={t("amountLabel")}>
          <input
            id="paid-amount"
            className="input"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </Field>
        <Field id="paid-utr" label={t("utrLabel")} help={t("utrHelp")} error={error ?? undefined}>
          <input
            id="paid-utr"
            className="input"
            inputMode="text"
            autoComplete="off"
            value={utr}
            onChange={(e) => setUtr(e.target.value)}
            aria-invalid={error ? "true" : undefined}
            aria-describedby={error ? "paid-utr-error" : "paid-utr-help"}
            required
          />
        </Field>
        <Button type="submit" variant="primary" block disabled={busy}>
          {t("submitPayment")}
        </Button>
      </form>
    </Sheet>
  );
}
