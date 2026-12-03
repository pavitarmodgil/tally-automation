/**
 * Server-side quotes. Rule zero: only the server prices anything (legacy defect C1).
 */
import {
  buildQuote,
  unitPriceInclusive,
  type CartLine,
  type Paise,
  type PricingSettings,
  type Quote,
} from "@tally/core";
import type { AppContext } from "../context.ts";
import type { CustomerDoc } from "../db/collections.ts";
import { conflict } from "../http/errors.ts";
import type { Settings } from "../settings.ts";
import { itemMap, listCategories, listItems } from "./catalog.ts";
import { getSettings } from "./settings.ts";

export function pricingSettings(s: Settings): PricingSettings {
  const companyStateCode = s.business.stateCode;
  if (!companyStateCode)
    throw conflict(
      "BUSINESS_STATE_MISSING",
      "Set the business state in Settings → Business first. It decides whether orders get CGST + SGST or IGST.",
    );
  return {
    basis: s.business.pricingBasis,
    roundOff: s.invoicing.roundOff,
    companyStateCode,
    minOrderValuePaise: s.business.minOrderValuePaise,
  };
}

export interface QuoteOptions {
  allowDiscount: boolean;
  /** Unit prices to keep (staff edits keep the prices the customer agreed to). */
  lockedPrices?: Record<string, Paise> | undefined;
  settings?: Settings | undefined;
}

export async function quoteFor(
  ctx: AppContext,
  customer: CustomerDoc,
  lines: readonly CartLine[],
  options: QuoteOptions,
): Promise<Quote> {
  const settings = options.settings ?? (await getSettings(ctx));
  const [items, priceList] = await Promise.all([
    itemMap(ctx, [...new Set(lines.map((l) => l.itemId))]),
    customer.priceListId ? ctx.col.priceLists.findOne({ _id: customer.priceListId }) : null,
  ]);
  return buildQuote(lines, {
    items,
    customer: {
      id: customer._id,
      stateCode: customer.stateCode,
      priceListId: customer.priceListId,
      itemPrices: { ...customer.itemPrices, ...options.lockedPrices },
    },
    priceList: priceList ? { id: priceList._id, prices: priceList.prices } : undefined,
    settings: pricingSettings(settings),
    allowDiscount: options.allowDiscount,
  });
}

/** What a customer may see of a quote (no Tally names, no price sources). */
export function customerQuoteView(q: Quote) {
  return {
    ok: q.ok,
    interstate: q.interstate,
    basis: q.basis,
    fingerprint: q.fingerprint,
    issues: q.issues,
    totals: q.totals,
    lines: q.lines.map((l) => ({
      itemId: l.itemId,
      displayName: l.displayName,
      unit: l.unit,
      qty: l.qty,
      unitPricePaise: l.unitPricePaise,
      gstRateBp: l.gstRateBp,
      taxablePaise: l.taxablePaise,
      cgstPaise: l.cgstPaise,
      sgstPaise: l.sgstPaise,
      igstPaise: l.igstPaise,
      totalPaise: l.totalPaise,
    })),
  };
}

/** Catalog at this customer's prices, for the shop. */
export async function customerCatalog(
  ctx: AppContext,
  customer: CustomerDoc,
  usualItemIds: string[],
) {
  const settings = await getSettings(ctx);
  const [items, categories, priceList] = await Promise.all([
    listItems(ctx, { activeOnly: true }),
    listCategories(ctx),
    customer.priceListId ? ctx.col.priceLists.findOne({ _id: customer.priceListId }) : null,
  ]);
  const show = settings.business.showPrices;
  return {
    showPrices: show,
    basis: settings.business.pricingBasis,
    minOrderValuePaise: settings.business.minOrderValuePaise,
    categories: categories.map((c) => ({ id: c._id, name: c.name })),
    usualItemIds: usualItemIds.filter((id) => items.some((i) => i._id === id)),
    items: items.map((i) => {
      const price = customer.itemPrices[i._id] ?? priceList?.prices[i._id] ?? i.basePricePaise;
      const { inclusivePaise, exclusivePaise } = unitPriceInclusive(
        price,
        i.gstRateBp,
        settings.business.pricingBasis,
      );
      return {
        id: i._id,
        displayName: i.displayName,
        categoryId: i.categoryId,
        unit: i.unit,
        packSize: i.packSize,
        packLabel: i.packLabel,
        unitName: i.unitName,
        moq: i.moq,
        step: i.step,
        maxQty: i.maxQty,
        outOfStock: i.outOfStock,
        gstRateBp: i.gstRateBp,
        ...(show ? { unitPricePaise: price, inclusivePaise, exclusivePaise } : {}),
      };
    }),
  };
}
