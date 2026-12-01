import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, FileText, MessageCircle, Package, RotateCcw } from "lucide-react";
import { formatINR, formatIsoDate, unitName } from "@tally/core";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Money,
  Skeleton,
  StatusChip,
  Timeline,
  useToast,
  type Tone,
} from "../components/ui.tsx";
import { t, tl } from "../i18n/en.ts";
import { ApiError, get, post, store } from "../lib/api.ts";
import { useLiveReload } from "../lib/live.ts";
import { Link, useRouter } from "../lib/router.tsx";
import { useSession } from "./CustomerApp.tsx";
import { DRAFT_KEY } from "./LinkExchange.tsx";
import type { CartLine, CustomerOrder } from "./types.ts";

export function toneFor(o: Pick<CustomerOrder, "status" | "statusLabel">): Tone {
  if (o.status === "placed") return "review";
  if (o.status === "rejected" || o.status === "cancelled") return "bad";
  return o.statusLabel === "Delivered" ? "good" : "approved";
}

const dateTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

export function OrdersPage() {
  const [orders, setOrders] = useState<CustomerOrder[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const load = useCallback(() => {
    get<{ orders: CustomerOrder[] }>("/api/c/orders")
      .then((r) => setOrders(r.orders))
      .catch((e: unknown) =>
        setError(e instanceof ApiError ? e : new ApiError(0, "UNKNOWN", String(e))),
      );
  }, []);
  useEffect(load, [load]);
  useLiveReload("/api/c/events", () => true, load);
  if (error) {
    return (
      <EmptyState title={error.message}>
        <Button onClick={load}>{t("retry")}</Button>
      </EmptyState>
    );
  }
  if (!orders) {
    return (
      <div className="stack" aria-busy="true">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} height={68} />
        ))}
      </div>
    );
  }
  return (
    <div className="stack">
      <h1>{t("ordersTitle")}</h1>
      {orders.length === 0 ? (
        <EmptyState icon={<Package size={32} aria-hidden="true" />} title={t("noOrdersYet")}>
          <Link className="btn btn-primary" to="/shop">
            {t("startOrder")}
          </Link>
        </EmptyState>
      ) : (
        <ul className="list card-list">
          {orders.map((o) => (
            <li key={o.id}>
              <Link to={`/orders/${o.id}`} className="order-row">
                <div className="grow">
                  <div className="row">
                    <strong>{o.label}</strong>
                    <StatusChip tone={toneFor(o)}>{tl(o.statusLabel)}</StatusChip>
                  </div>
                  <div className="muted small">
                    {dateTime.format(new Date(o.createdAt))} ·{" "}
                    {o.lines.length === 1
                      ? t("cartItem")
                      : t("cartItems", { count: o.lines.length })}
                    {o.invoiceNumber ? (
                      <>
                        {" · "}
                        <span className="mono">{o.invoiceNumber}</span>
                      </>
                    ) : null}
                  </div>
                </div>
                <Money paise={o.totals.grandTotalPaise} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function OrderDetail({ id }: { id: string }) {
  const { me } = useSession();
  const { search, navigate } = useRouter();
  const toast = useToast();
  const [order, setOrder] = useState<CustomerOrder | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [confirming, setConfirming] = useState(false);
  const placed = search.get("placed") === "1";
  const load = useCallback(() => {
    get<{ order: CustomerOrder }>(`/api/c/orders/${id}`)
      .then((r) => setOrder(r.order))
      .catch((e: unknown) =>
        setError(e instanceof ApiError ? e : new ApiError(0, "UNKNOWN", String(e))),
      );
  }, [id]);
  useEffect(load, [load]);
  useLiveReload("/api/c/events", (m) => m.orderId === id, load);

  if (error) {
    return (
      <EmptyState title={error.message}>
        <Link className="btn" to="/orders">
          {t("myOrders")}
        </Link>
      </EmptyState>
    );
  }
  if (!order) return <Skeleton height={240} />;

  const reorder = async () => {
    try {
      const r = await post<{ lines: CartLine[] }>(`/api/c/orders/${order.id}/reorder`);
      store.set(DRAFT_KEY, r.lines);
      toast(t("reorderNote"));
      navigate("/cart");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), "bad");
    }
  };
  const cancel = async () => {
    setConfirming(false);
    try {
      const r = await post<{ order: CustomerOrder }>(`/api/c/orders/${order.id}/cancel`, {});
      setOrder(r.order);
      toast(t("cancelled"));
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), "bad");
    }
  };

  return (
    <div className="stack">
      {placed ? (
        <section className="card thanks" aria-live="polite">
          <CheckCircle2 size={36} aria-hidden="true" />
          <h1>{t("thanksTitle", { order: order.label })}</h1>
          <p className="muted">{t("thanksBody")}</p>
          <div className="row wrap" style={{ justifyContent: "center" }}>
            <Link className="btn" to="/orders">
              {t("myOrders")}
            </Link>
            {me.business.whatsappUrl ? (
              <a className="btn btn-primary" href={me.business.whatsappUrl}>
                <MessageCircle size={18} aria-hidden="true" />
                {t("backToWhatsApp")}
              </a>
            ) : null}
          </div>
        </section>
      ) : (
        <div className="spread">
          <h1>{order.label}</h1>
          <StatusChip tone={toneFor(order)}>{tl(order.statusLabel)}</StatusChip>
        </div>
      )}
      {order.rejectReason ? <div className="notice bad">{order.rejectReason}</div> : null}
      <section className="card">
        <ul className="list review-lines">
          {order.lines.map((l) => (
            <li key={l.itemId} className="spread">
              <div className="grow">
                <div>{l.displayName}</div>
                <div className="muted small num">
                  {l.qty} {unitName(l.unit, l.qty)} × {formatINR(l.unitPricePaise)} /{" "}
                  {unitName(l.unit, 1)}
                </div>
              </div>
              <Money paise={l.totalPaise} />
            </li>
          ))}
        </ul>
        <div className="spread total-line">
          <strong>{t("total")}</strong>
          <strong>
            <Money paise={order.totals.grandTotalPaise} />
          </strong>
        </div>
        {order.invoiceNumber ? (
          <p className="muted small">
            {t("invoice")} <span className="mono">{order.invoiceNumber}</span>
            {order.invoiceDate ? ` · ${formatIsoDate(order.invoiceDate)}` : ""}
            {order.dueDate ? ` · ${t("dueOn", { date: formatIsoDate(order.dueDate) })}` : ""}
          </p>
        ) : null}
      </section>
      <div className="row wrap">
        <a
          className="btn"
          href={`/api/c/orders/${order.id}/invoice`}
          target="_blank"
          rel="noopener"
        >
          <FileText size={18} aria-hidden="true" />
          {order.invoiceNumber ? t("viewInvoice") : t("invoice")}
        </a>
        {order.invoiceNumber ? (
          <a className="btn" href={`/api/c/orders/${order.id}/invoice.pdf`} download>
            {t("downloadPdf")}
          </a>
        ) : null}
        <Button onClick={() => void reorder()}>
          <RotateCcw size={18} aria-hidden="true" />
          {t("reorder")}
        </Button>
        {order.canCancel ? (
          <Button variant="danger" onClick={() => setConfirming(true)}>
            {t("cancelOrder")}
          </Button>
        ) : null}
      </div>
      <section className="card">
        <h2 className="section-title">{t("history")}</h2>
        <Timeline
          items={order.history.map((h) => ({ at: h.at, title: tl(h.title), detail: h.note }))}
        />
      </section>
      {confirming ? (
        <ConfirmDialog
          title={t("cancelOrder")}
          body={t("cancelConfirm", { order: order.label })}
          confirmLabel={t("cancelOrder")}
          danger
          onConfirm={() => void cancel()}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
    </div>
  );
}
