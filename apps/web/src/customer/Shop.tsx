import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, PackageOpen, RotateCcw, Search } from "lucide-react";
import { bpToPercent, describeQty, formatINR, pluralize, unitName, unitNames } from "@tally/core";
import {
  Button,
  EmptyState,
  Field,
  Money,
  Sheet,
  Skeleton,
  Stepper,
  useToast,
} from "../components/ui.tsx";
import { t } from "../i18n/en.ts";
import { ApiError, get, newKey, post, store } from "../lib/api.ts";
import { useRouter } from "../lib/router.tsx";
import { estimateTotal, useCart, useQuote } from "./cart.ts";
import { useSession } from "./CustomerApp.tsx";
import { DRAFT_KEY } from "./LinkExchange.tsx";
import type { CartLine, Catalog, CatalogItem, CustomerOrder, Quote } from "./types.ts";

/** "₹26.25 / piece incl. GST", "₹25.00 + 5% GST" and, for pack items, "₹630.00 per peti". */
function priceText(
  item: CatalogItem,
  unit: string,
  pack: number,
  packLabel: string,
): { main: string; sub: string; pack?: string } | null {
  if (item.inclusivePaise === undefined || item.exclusivePaise === undefined) return null;
  return {
    main: `${t("perUnit", { price: formatINR(item.inclusivePaise), unit })} ${t("inclGst")}`,
    sub: `${formatINR(item.exclusivePaise)} ${t("plusGst", { rate: bpToPercent(item.gstRateBp) })}`,
    pack: pack
      ? t("perPack", { price: formatINR(item.inclusivePaise * pack), pack: packLabel })
      : undefined,
  };
}

function ItemRow({
  item,
  qty,
  onQty,
  usual = false,
  inPacks = false,
  onPacks,
}: {
  item: CatalogItem;
  qty: number;
  onQty: (n: number) => void;
  usual?: boolean;
  inPacks?: boolean;
  onPacks?: (on: boolean) => void;
}) {
  const names = unitNames(item.unit, item.unitName);
  const pack = item.packSize && item.packSize > 1 ? item.packSize : 0;
  const packLabel = item.packLabel ?? t("packWord");
  // Packs only when whole packs respect the item's step and maximum.
  const canPack =
    pack > 0 && pack % item.step === 0 && (!item.maxQty || item.maxQty >= pack) && Boolean(onPacks);
  const packs = canPack && inPacks;
  const price = priceText(item, names.one, pack, packLabel);
  const meta = [
    item.packSize && item.packLabel
      ? t("pack", { label: item.packLabel, size: item.packSize })
      : null,
    item.moq > 1 ? t("minQty", { moq: item.moq }) : null,
    item.step > 1 ? t("stepQty", { step: item.step }) : null,
  ].filter(Boolean);
  return (
    <li className={`item-row${item.outOfStock ? " oos" : ""}`}>
      <div className="grow">
        <div className="item-name">
          {item.displayName}
          {usual ? <span className="usual-tag">{t("usualTag")}</span> : null}
        </div>
        {meta.length ? <div className="muted small">{meta.join(" · ")}</div> : null}
        {price ? (
          <div className="item-price">
            <span className="money">{price.main}</span>{" "}
            <span className="muted small money">{price.sub}</span>
            {price.pack ? <div className="muted small money">{price.pack}</div> : null}
          </div>
        ) : null}
      </div>
      {item.outOfStock ? (
        <span className="chip">{t("outOfStock")}</span>
      ) : (
        <div className="qty-col">
          {packs ? (
            <Stepper
              value={Math.floor(qty / pack)}
              onChange={(n) => onQty(n * pack)}
              moq={Math.max(1, Math.ceil(item.moq / pack))}
              step={1}
              max={item.maxQty ? Math.floor(item.maxQty / pack) : undefined}
              label={`${item.displayName}, ${pluralize(packLabel)}`}
            />
          ) : (
            <Stepper
              value={qty}
              onChange={onQty}
              moq={item.moq}
              step={item.step}
              max={item.maxQty}
              label={item.displayName}
            />
          )}
          {qty > 0 ? (
            <div className="small muted qty-desc">
              {describeQty(qty, item.unit, { size: pack, label: packLabel }, item.unitName)}
            </div>
          ) : null}
          {canPack ? (
            <button
              type="button"
              className="link-btn small"
              aria-pressed={packs}
              onClick={() => {
                // Switching to packs rounds a loose quantity up to whole packs.
                if (!packs && qty % pack) onQty(Math.ceil(qty / pack) * pack);
                onPacks!(!packs);
              }}
            >
              {packs
                ? t("orderInUnits", { units: names.many })
                : t("orderInPacks", { packs: pluralize(packLabel) })}
            </button>
          ) : null}
        </div>
      )}
    </li>
  );
}

export function ShopPage({ reviewOpen = false }: { reviewOpen?: boolean }) {
  const { me } = useSession();
  const { navigate } = useRouter();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const cart = useCart(me.customer.id);
  const [last, setLast] = useState<CustomerOrder | null>(null);
  const packKey = `ta.c.packs.${me.customer.id}`;
  const [packMode, setPackMode] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(window.localStorage.getItem(packKey) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const setPacks = (id: string, on: boolean) => {
    const next = new Set(packMode);
    if (on) next.add(id);
    else next.delete(id);
    setPackMode(next);
    try {
      window.localStorage.setItem(packKey, JSON.stringify([...next]));
    } catch {
      // Remembered for this visit only.
    }
  };
  const toast = useToast();
  const { quote, accept, loading, fresh } = useQuote(cart.lines);

  const load = () =>
    get<Catalog>("/api/c/catalog")
      .then((c) => {
        setCatalog(c);
        setError(null);
      })
      .catch((e: unknown) =>
        setError(e instanceof ApiError ? e : new ApiError(0, "UNKNOWN", String(e))),
      );
  useEffect(() => {
    void load();
    get<{ orders: CustomerOrder[] }>("/api/c/orders")
      .then((r) =>
        setLast(r.orders.find((o) => o.status === "approved" || o.status === "placed") ?? null),
      )
      .catch(() => setLast(null));
    const draft = store.get<CartLine[]>(DRAFT_KEY);
    if (draft?.length) {
      cart.replace(draft);
      store.remove(DRAFT_KEY);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const items = useMemo(() => new Map((catalog?.items ?? []).map((i) => [i.id, i])), [catalog]);
  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (catalog?.items ?? []).filter(
      (i) =>
        (!cat || i.categoryId === cat) && (!needle || i.displayName.toLowerCase().includes(needle)),
    );
  }, [catalog, q, cat]);
  const usualIds = useMemo(() => new Set(catalog?.usualItemIds ?? []), [catalog]);
  const usual =
    !q && !cat
      ? (catalog?.usualItemIds ?? [])
          .map((id) => items.get(id))
          .filter((i): i is CatalogItem => Boolean(i))
      : [];
  // When "usual" is shown at the top, the main list leaves those items out (no duplicates);
  // in a search or a category they stay in place with a small "usual" tag.
  const listed = usual.length ? visible.filter((i) => !usualIds.has(i.id)) : visible;

  if (error) {
    return (
      <EmptyState title={error.message}>
        <Button onClick={() => void load()}>{t("retry")}</Button>
      </EmptyState>
    );
  }
  if (!catalog) {
    return (
      <div className="stack" aria-busy="true">
        <Skeleton height={44} />
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} height={72} />
        ))}
      </div>
    );
  }

  const count = cart.lines.length;
  const total = fresh && quote ? quote.totals.grandTotalPaise : estimateTotal(cart.lines, items);
  const rows = (list: CatalogItem[], tagUsual = false) => (
    <ul className="list items">
      {list.map((i) => (
        <ItemRow
          key={i.id}
          item={i}
          qty={cart.qty[i.id] ?? 0}
          onQty={(n) => cart.set(i.id, n)}
          usual={tagUsual && usualIds.has(i.id)}
          inPacks={packMode.has(i.id)}
          onPacks={(on) => setPacks(i.id, on)}
        />
      ))}
    </ul>
  );
  const min = me.business.minOrderValuePaise;
  const short = min > 0 && total < min ? min - total : 0;
  const repeat = async () => {
    if (!last) return;
    try {
      const r = await post<{ lines: CartLine[] }>(`/api/c/orders/${last.id}/reorder`);
      cart.replace(r.lines);
      toast(t("reorderNote"));
      navigate("/cart");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : String(e), "bad");
    }
  };

  return (
    <div className="stack shop">
      {me.customer.creditHold ? (
        <div className="notice" role="note">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>{t("creditHold")}</span>
        </div>
      ) : null}
      {me.business.cutoffNote ? <p className="muted small">{me.business.cutoffNote}</p> : null}
      <div className="search">
        <Search size={18} aria-hidden="true" />
        <label className="sr-only" htmlFor="shop-search">
          {t("search")}
        </label>
        <input
          id="shop-search"
          className="input"
          type="search"
          placeholder={t("search")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      {catalog.categories.length > 1 ? (
        <div className="filter-chips" role="group" aria-label="Categories">
          <button
            type="button"
            className="filter-chip"
            aria-pressed={cat === null}
            onClick={() => setCat(null)}
          >
            {t("allItems")}
          </button>
          {catalog.categories.map((c) => (
            <button
              key={c.id}
              type="button"
              className="filter-chip"
              aria-pressed={cat === c.id}
              onClick={() => setCat(c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>
      ) : null}
      {last && count === 0 && !q && !cat ? (
        <section className="card repeat-card" aria-labelledby="repeat-h">
          <div className="grow">
            <h2 id="repeat-h" className="repeat-title">
              {t("repeatTitle", { label: last.label })}
            </h2>
            <p className="muted small">
              {t("repeatMeta", {
                count: last.lines.length,
                total: formatINR(last.totals.grandTotalPaise),
              })}
            </p>
          </div>
          <Button onClick={() => void repeat()}>
            <RotateCcw size={18} aria-hidden="true" /> {t("repeatAction")}
          </Button>
        </section>
      ) : null}
      {usual.length ? (
        <section aria-labelledby="usual-h">
          <h2 id="usual-h" className="section-title">
            {t("usualItems")}
          </h2>
          {rows(usual)}
        </section>
      ) : null}
      <section aria-label={t("allItems")}>
        {usual.length && listed.length ? (
          <h2 className="section-title">{t("otherItems")}</h2>
        ) : null}
        {listed.length ? (
          rows(listed, !usual.length)
        ) : (
          <EmptyState
            icon={<PackageOpen size={32} aria-hidden="true" />}
            title={t("noResults", { q })}
          />
        )}
      </section>
      <div className="cart-spacer" />
      {count > 0 ? (
        <div className="cart-bar">
          <div className="grow" aria-live="polite" aria-atomic="true">
            <div className="small muted">
              {count === 1 ? t("cartItem") : t("cartItems", { count })}
            </div>
            <div className="cart-total">
              <Money paise={total} />
              {!fresh || loading ? <span className="muted small"> ({t("estimate")})</span> : null}
            </div>
            {min > 0 ? (
              <div className="min-progress">
                <div
                  className="bar"
                  role="progressbar"
                  aria-label={t("minReached")}
                  aria-valuemin={0}
                  aria-valuemax={min}
                  aria-valuenow={Math.min(total, min)}
                >
                  <span style={{ width: `${Math.min(100, (total / min) * 100)}%` }} />
                </div>
                <div id="min-note" className={`small${short ? "" : " muted"}`}>
                  {short
                    ? t("addForMin", { more: formatINR(short), min: formatINR(min) })
                    : t("minReached")}
                </div>
              </div>
            ) : null}
          </div>
          <Button
            variant="primary"
            disabled={short > 0}
            aria-describedby={short ? "min-note" : undefined}
            onClick={() => navigate("/cart")}
          >
            {t("reviewOrder")}
          </Button>
        </div>
      ) : null}
      {reviewOpen ? (
        <ReviewSheet
          lines={cart.lines}
          items={items}
          quote={fresh ? quote : null}
          onQuote={accept}
          onClose={() => navigate("/shop", { replace: true })}
          onPlaced={(order) => {
            cart.clear();
            navigate(`/orders/${order.id}?placed=1`, { replace: true });
          }}
        />
      ) : null}
    </div>
  );
}

interface Diff {
  name: string;
  text: string;
}

function diffQuotes(before: Quote, after: Quote): Diff[] {
  const out: Diff[] = [];
  for (const b of before.lines) {
    const a = after.lines.find((x) => x.itemId === b.itemId);
    if (!a) out.push({ name: b.displayName, text: t("removedItem") });
    else if (a.unitPricePaise !== b.unitPricePaise) {
      out.push({
        name: a.displayName,
        text: t("priceWas", { old: formatINR(b.unitPricePaise), new: formatINR(a.unitPricePaise) }),
      });
    }
  }
  return out;
}

export function ReviewSheet({
  lines,
  items,
  quote,
  onQuote,
  onClose,
  onPlaced,
}: {
  lines: CartLine[];
  items?: Map<string, CatalogItem>;
  quote: Quote | null;
  onQuote: (q: Quote) => void;
  onClose: () => void;
  onPlaced: (order: CustomerOrder) => void;
}) {
  const { me } = useSession();
  const toast = useToast();
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [changes, setChanges] = useState<Diff[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());

  if (lines.length === 0) {
    return (
      <Sheet title={t("reviewTitle")} onClose={onClose}>
        <EmptyState title={t("emptyCart")} />
      </Sheet>
    );
  }
  const place = async () => {
    if (!quote) return;
    setBusy(true);
    setError(null);
    try {
      const r = await post<{ order: CustomerOrder }>("/api/c/orders", {
        lines,
        fingerprint: quote.fingerprint,
        idempotencyKey: key.current,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(date ? { requestedDate: date } : {}),
      });
      onPlaced(r.order);
    } catch (e) {
      if (e instanceof ApiError && e.code === "PRICE_CHANGED") {
        const next = e.details.quote as Quote;
        setChanges(diffQuotes(quote, next));
        onQuote(next);
      } else {
        const msg = e instanceof ApiError ? e.message : String(e);
        setError(msg);
        toast(msg, "bad");
      }
    } finally {
      setBusy(false);
    }
  };
  const totals = quote?.totals;
  const min = me.business.minOrderValuePaise;
  const short = quote?.issues.find((i) => i.code === "MIN_ORDER_VALUE");
  return (
    <Sheet title={t("reviewTitle")} onClose={onClose}>
      <div className="stack">
        {changes ? (
          <div className="notice" role="alert">
            <AlertTriangle size={18} aria-hidden="true" />
            <div>
              <p>{t("pricesChanged")}</p>
              {changes.length ? (
                <ul>
                  {changes.map((c) => (
                    <li key={c.name}>
                      {c.name}: {c.text}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        ) : null}
        {me.customer.creditHold ? <div className="notice">{t("creditHold")}</div> : null}
        {!quote ? (
          <div className="stack" aria-busy="true">
            <Skeleton height={20} />
            <Skeleton height={20} />
            <Skeleton height={20} />
          </div>
        ) : (
          <>
            <ul className="list review-lines">
              {quote.lines.map((l) => (
                <li key={l.itemId} className="spread">
                  <div className="grow">
                    <div>{l.displayName}</div>
                    <div className="muted small num">
                      {(() => {
                        const it = items?.get(l.itemId);
                        return `${describeQty(l.qty, l.unit, { size: it?.packSize, label: it?.packLabel }, it?.unitName)} × ${formatINR(l.unitPricePaise)} / ${unitName(l.unit, 1, it?.unitName)}`;
                      })()}
                    </div>
                  </div>
                  <Money paise={l.totalPaise} />
                </li>
              ))}
            </ul>
            {quote.issues
              .filter((i) => i.code !== "MIN_ORDER_VALUE")
              .map((i) => (
                <div key={`${i.code}-${i.itemId ?? ""}`} className="notice bad">
                  {i.message}
                </div>
              ))}
            <dl className="totals">
              <dt>{t("taxable")}</dt>
              <dd>
                <Money paise={totals!.taxablePaise} />
              </dd>
              {quote.interstate ? (
                <>
                  <dt>{t("igst")}</dt>
                  <dd>
                    <Money paise={totals!.igstPaise} />
                  </dd>
                </>
              ) : (
                <>
                  <dt>{t("cgst")}</dt>
                  <dd>
                    <Money paise={totals!.cgstPaise} />
                  </dd>
                  <dt>{t("sgst")}</dt>
                  <dd>
                    <Money paise={totals!.sgstPaise} />
                  </dd>
                </>
              )}
              {totals!.roundOffPaise ? (
                <>
                  <dt>{t("roundOff")}</dt>
                  <dd>
                    <Money paise={totals!.roundOffPaise} />
                  </dd>
                </>
              ) : null}
              <dt className="grand">{t("total")}</dt>
              <dd className="grand" aria-live="polite">
                <Money paise={totals!.grandTotalPaise} />
              </dd>
            </dl>
            {short ? (
              <div className="notice">
                {t("minOrder", {
                  min: formatINR(min),
                  more: formatINR(min - totals!.grandTotalPaise),
                })}
              </div>
            ) : null}
          </>
        )}
        <Field id="order-note" label={t("noteLabel")}>
          <textarea
            id="order-note"
            className="textarea"
            maxLength={500}
            placeholder={t("notePlaceholder")}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <Field id="order-date" label={t("dateLabel")}>
          <input
            id="order-date"
            className="input"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        {error ? (
          <p className="notice bad" role="alert">
            {error}
          </p>
        ) : null}
        <Button
          variant="primary"
          block
          disabled={!quote || !quote.ok || busy}
          onClick={() => void place()}
        >
          {busy ? t("placing") : t("placeOrder")}
        </Button>
      </div>
    </Sheet>
  );
}
