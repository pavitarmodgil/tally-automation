/**
 * Pricing and quotes. Rule zero: the server is the only price authority.
 * Clients send `{ itemId, qty }`; everything else is resolved here from catalog data.
 *
 * Price lookup order: customer-specific price → the customer's price list → item base price.
 */
import type { BasisPoints, Paise } from "./money.ts";
import { computeLineTax, computeTotals, type InvoiceTotals, type LineTax } from "./tax.ts";
import type { PricingBasis } from "./tax.ts";

export interface PricedItem {
  id: string;
  tallyName: string;
  displayName: string;
  hsn: string;
  gstRateBp: BasisPoints;
  unit: string;
  packSize?: number | undefined;
  packLabel?: string | undefined;
  moq: number;
  step: number;
  maxQty?: number | undefined;
  basePricePaise: Paise;
  active: boolean;
  outOfStock: boolean;
}

export interface PricingCustomer {
  id: string;
  stateCode: string;
  priceListId?: string | undefined;
  itemPrices?: Readonly<Record<string, Paise>> | undefined;
}

export interface PriceListPrices {
  id: string;
  prices: Readonly<Record<string, Paise>>;
}

export interface PricingSettings {
  basis: PricingBasis;
  roundOff: boolean;
  companyStateCode: string;
  minOrderValuePaise: Paise;
}

export type PriceSource = "customer" | "priceList" | "base";

export function resolveUnitPrice(
  item: Pick<PricedItem, "id" | "basePricePaise">,
  customer: Pick<PricingCustomer, "itemPrices">,
  priceList?: PriceListPrices,
): { pricePaise: Paise; source: PriceSource } {
  const custom = customer.itemPrices?.[item.id];
  if (custom !== undefined) return { pricePaise: custom, source: "customer" };
  const listed = priceList?.prices[item.id];
  if (listed !== undefined) return { pricePaise: listed, source: "priceList" };
  return { pricePaise: item.basePricePaise, source: "base" };
}

export type QtyProblem =
  "INVALID_QTY" | "INACTIVE" | "OUT_OF_STOCK" | "BELOW_MOQ" | "NOT_MULTIPLE_OF_STEP" | "ABOVE_MAX";

/** Check a quantity against the item's rules. Returns null when the line is orderable. */
export function checkQty(item: PricedItem, qty: number): QtyProblem | null {
  if (!Number.isSafeInteger(qty) || qty <= 0) return "INVALID_QTY";
  if (!item.active) return "INACTIVE";
  if (item.outOfStock) return "OUT_OF_STOCK";
  if (qty < item.moq) return "BELOW_MOQ";
  if (item.step > 1 && qty % item.step !== 0) return "NOT_MULTIPLE_OF_STEP";
  if (item.maxQty !== undefined && qty > item.maxQty) return "ABOVE_MAX";
  return null;
}

/** The nearest valid quantity at or above `qty` (used by steppers and the parser). */
export function snapQty(item: Pick<PricedItem, "moq" | "step" | "maxQty">, qty: number): number {
  const step = Math.max(1, item.step);
  let q = Math.max(item.moq, Math.ceil(qty / step) * step);
  if (q % step !== 0) q = Math.ceil(q / step) * step;
  if (item.maxQty !== undefined && q > item.maxQty) {
    q = Math.floor(item.maxQty / step) * step;
  }
  return q;
}

export function qtyProblemMessage(problem: QtyProblem, item: PricedItem): string {
  switch (problem) {
    case "INVALID_QTY":
      return "Enter a whole number.";
    case "INACTIVE":
      return `${item.displayName} is no longer available.`;
    case "OUT_OF_STOCK":
      return `${item.displayName} is out of stock.`;
    case "BELOW_MOQ":
      return `Minimum ${item.moq} ${item.unit}.`;
    case "NOT_MULTIPLE_OF_STEP":
      return `Order in multiples of ${item.step} ${item.unit}.`;
    case "ABOVE_MAX":
      return `Maximum ${item.maxQty} ${item.unit} per order.`;
  }
}

export interface CartLine {
  itemId: string;
  qty: number;
  /** Staff-only; ignored unless the caller is allowed to discount. */
  discountBp?: BasisPoints | undefined;
}

export interface QuoteLine extends LineTax {
  itemId: string;
  tallyName: string;
  displayName: string;
  hsn: string;
  unit: string;
  qty: number;
  unitPricePaise: Paise;
  priceSource: PriceSource;
  discountBp: BasisPoints;
  gstRateBp: BasisPoints;
}

export type QuoteIssue =
  | { code: "UNKNOWN_ITEM"; itemId: string; message: string }
  | { code: QtyProblem; itemId: string; message: string }
  | { code: "MIN_ORDER_VALUE"; minPaise: Paise; message: string }
  | { code: "EMPTY_CART"; message: string };

export interface Quote {
  basis: PricingBasis;
  interstate: boolean;
  companyStateCode: string;
  customerStateCode: string;
  roundOff: boolean;
  lines: QuoteLine[];
  totals: InvoiceTotals;
  issues: QuoteIssue[];
  ok: boolean;
  /** Compared on submit; a different fingerprint means the price changed (409). */
  fingerprint: string;
}

export interface QuoteContext {
  items: ReadonlyMap<string, PricedItem>;
  customer: PricingCustomer;
  priceList?: PriceListPrices | undefined;
  settings: PricingSettings;
  allowDiscount: boolean;
}

/** Merge duplicate item lines (summing quantities) while keeping first-seen order. */
export function mergeCart(lines: readonly CartLine[]): CartLine[] {
  const merged = new Map<string, CartLine>();
  for (const l of lines) {
    const prev = merged.get(l.itemId);
    if (prev) prev.qty += l.qty;
    else merged.set(l.itemId, { ...l });
  }
  return [...merged.values()];
}

export function buildQuote(cart: readonly CartLine[], ctx: QuoteContext): Quote {
  const { settings, customer } = ctx;
  const interstate = customer.stateCode !== settings.companyStateCode;
  const issues: QuoteIssue[] = [];
  const lines: QuoteLine[] = [];
  for (const entry of mergeCart(cart)) {
    const item = ctx.items.get(entry.itemId);
    if (!item) {
      issues.push({
        code: "UNKNOWN_ITEM",
        itemId: entry.itemId,
        message: "This item is no longer in the catalog.",
      });
      continue;
    }
    const problem = checkQty(item, entry.qty);
    if (problem) {
      issues.push({ code: problem, itemId: item.id, message: qtyProblemMessage(problem, item) });
      if (problem === "INVALID_QTY") continue;
    }
    const { pricePaise, source } = resolveUnitPrice(item, customer, ctx.priceList);
    const discountBp = ctx.allowDiscount ? Math.min(10_000, Math.max(0, entry.discountBp ?? 0)) : 0;
    const tax = computeLineTax({
      unitPricePaise: pricePaise,
      qty: entry.qty,
      discountBp,
      gstRateBp: item.gstRateBp,
      basis: settings.basis,
      interstate,
    });
    lines.push({
      itemId: item.id,
      tallyName: item.tallyName,
      displayName: item.displayName,
      hsn: item.hsn,
      unit: item.unit,
      qty: entry.qty,
      unitPricePaise: pricePaise,
      priceSource: source,
      discountBp,
      gstRateBp: item.gstRateBp,
      ...tax,
    });
  }
  const totals = computeTotals(lines, settings.roundOff);
  if (lines.length === 0 && issues.length === 0) {
    issues.push({ code: "EMPTY_CART", message: "Add at least one item." });
  }
  if (lines.length > 0 && totals.grandTotalPaise < settings.minOrderValuePaise) {
    issues.push({
      code: "MIN_ORDER_VALUE",
      minPaise: settings.minOrderValuePaise,
      message: "Order total is below the minimum order value.",
    });
  }
  return {
    basis: settings.basis,
    interstate,
    companyStateCode: settings.companyStateCode,
    customerStateCode: customer.stateCode,
    roundOff: settings.roundOff,
    lines,
    totals,
    issues,
    ok: issues.length === 0 && lines.length > 0,
    fingerprint: quoteFingerprint(lines, totals),
  };
}

export function quoteFingerprint(lines: readonly QuoteLine[], totals: InvoiceTotals): string {
  const parts = lines.map(
    (l) =>
      `${l.itemId}:${l.qty}:${l.unitPricePaise}:${l.discountBp}:${l.gstRateBp}:${l.totalPaise}`,
  );
  return `${parts.join(",")}|${totals.grandTotalPaise}`;
}

/** Human-readable differences between a quote the customer saw and the current one. */
export interface PriceChange {
  itemId: string;
  displayName: string;
  oldUnitPricePaise?: Paise | undefined;
  newUnitPricePaise?: Paise | undefined;
  kind: "price" | "removed" | "added" | "tax";
}

export function diffQuotes(
  previous: Pick<Quote, "lines">,
  current: Pick<Quote, "lines">,
): PriceChange[] {
  const before = new Map(previous.lines.map((l) => [l.itemId, l]));
  const after = new Map(current.lines.map((l) => [l.itemId, l]));
  const changes: PriceChange[] = [];
  for (const [id, old] of before) {
    const now = after.get(id);
    if (!now) {
      changes.push({ itemId: id, displayName: old.displayName, kind: "removed" });
    } else if (now.unitPricePaise !== old.unitPricePaise) {
      changes.push({
        itemId: id,
        displayName: now.displayName,
        oldUnitPricePaise: old.unitPricePaise,
        newUnitPricePaise: now.unitPricePaise,
        kind: "price",
      });
    } else if (now.gstRateBp !== old.gstRateBp) {
      changes.push({ itemId: id, displayName: now.displayName, kind: "tax" });
    }
  }
  for (const [id, now] of after) {
    if (!before.has(id)) changes.push({ itemId: id, displayName: now.displayName, kind: "added" });
  }
  return changes;
}

/** Inclusive-of-GST unit price for display ("₹300.60 incl. GST"). */
export function unitPriceInclusive(
  unitPricePaise: Paise,
  gstRateBp: BasisPoints,
  basis: PricingBasis,
): { inclusivePaise: Paise; exclusivePaise: Paise } {
  if (basis === "inclusive") {
    const ex = computeLineTax({
      unitPricePaise,
      qty: 1,
      discountBp: 0,
      gstRateBp,
      basis,
      interstate: true,
    }).taxablePaise;
    return { inclusivePaise: unitPricePaise, exclusivePaise: ex };
  }
  const t = computeLineTax({
    unitPricePaise,
    qty: 1,
    discountBp: 0,
    gstRateBp,
    basis,
    interstate: true,
  });
  return { inclusivePaise: t.totalPaise, exclusivePaise: unitPricePaise };
}
