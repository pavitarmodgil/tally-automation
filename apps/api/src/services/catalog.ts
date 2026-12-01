/**
 * Catalog: items, categories, price lists, and customer-specific prices.
 * Tally names (stock item, unit) must match Tally exactly, including case.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PricedItem } from "@tally/core";
import type { AppContext } from "../context.ts";
import type { Actor, CategoryDoc, ItemDoc, PriceListDoc } from "../db/collections.ts";
import { badRequest, conflict, notFound } from "../http/errors.ts";
import { audit } from "./audit.ts";

const tallyText = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((v) => !/["\r\n]/.test(v), "Cannot contain double quotes or line breaks");

export const ItemInput = z
  .object({
    tallyName: tallyText,
    displayName: z.string().trim().min(1).max(120),
    categoryId: z.string().uuid().optional().nullable(),
    aliases: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
    hsn: z
      .string()
      .trim()
      .regex(/^\d{4,8}$/, "HSN is 4–8 digits"),
    gstRateBp: z.number().int().min(0).max(10_000),
    unit: tallyText.pipe(z.string().max(20)),
    packSize: z.number().int().min(2).max(10_000).optional().nullable(),
    packLabel: z.string().trim().min(1).max(20).optional().nullable(),
    unitName: z.string().trim().min(1).max(20).optional().nullable(),
    moq: z.number().int().min(1).max(1_000_000).default(1),
    step: z.number().int().min(1).max(10_000).default(1),
    maxQty: z.number().int().min(1).max(1_000_000).optional().nullable(),
    basePricePaise: z.number().int().min(0).max(1_00_00_000_00),
    active: z.boolean().default(true),
    outOfStock: z.boolean().default(false),
    sortOrder: z.number().int().min(0).max(100_000).default(0),
  })
  .superRefine((v, ctx) => {
    if (v.maxQty !== null && v.maxQty !== undefined && v.maxQty < v.moq) {
      ctx.addIssue({
        code: "custom",
        path: ["maxQty"],
        message: "Maximum must be at least the minimum",
      });
    }
  });
export type ItemInput = z.infer<typeof ItemInput>;

function stripNulls<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== null && v !== undefined),
  ) as T;
}

export function toPricedItem(i: ItemDoc): PricedItem {
  return {
    id: i._id,
    tallyName: i.tallyName,
    displayName: i.displayName,
    hsn: i.hsn,
    gstRateBp: i.gstRateBp,
    unit: i.unit,
    packSize: i.packSize,
    packLabel: i.packLabel,
    moq: i.moq,
    step: i.step,
    maxQty: i.maxQty,
    basePricePaise: i.basePricePaise,
    active: i.active,
    outOfStock: i.outOfStock,
  };
}

export async function listItems(
  ctx: AppContext,
  filter: { activeOnly?: boolean } = {},
): Promise<ItemDoc[]> {
  return ctx.col.items
    .find(filter.activeOnly ? { active: true } : {})
    .sort({ sortOrder: 1, displayName: 1 })
    .toArray();
}

export async function itemMap(ctx: AppContext, ids?: string[]): Promise<Map<string, PricedItem>> {
  const docs = await ctx.col.items.find(ids ? { _id: { $in: ids } } : {}).toArray();
  return new Map(docs.map((d) => [d._id, toPricedItem(d)]));
}

async function assertCategory(ctx: AppContext, id: string | null | undefined): Promise<void> {
  if (id && !(await ctx.col.categories.findOne({ _id: id }))) throw badRequest("Unknown category.");
}

export async function createItem(
  ctx: AppContext,
  actor: Actor,
  input: ItemInput,
): Promise<ItemDoc> {
  await assertCategory(ctx, input.categoryId);
  const now = ctx.clock.now();
  const doc: ItemDoc = {
    _id: randomUUID(),
    ...stripNulls(input),
    createdAt: now,
    updatedAt: now,
  } as ItemDoc;
  try {
    await ctx.col.items.insertOne(doc);
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      throw conflict("DUPLICATE_TALLY_NAME", "Another item already uses this Tally stock name.");
    }
    throw err;
  }
  await audit(ctx, actor, "item.create", { type: "item", id: doc._id }, { after: { ...doc } });
  return doc;
}

export async function updateItem(
  ctx: AppContext,
  actor: Actor,
  id: string,
  patch: Partial<ItemInput>,
): Promise<ItemDoc> {
  const before = await ctx.col.items.findOne({ _id: id });
  if (!before) throw notFound("Item");
  const merged = ItemInput.parse({ ...before, ...patch });
  await assertCategory(ctx, merged.categoryId);
  const unset: Record<string, ""> = {};
  for (const k of ["categoryId", "packSize", "packLabel", "unitName", "maxQty"] as const) {
    if (merged[k] === null || merged[k] === undefined) unset[k] = "";
  }
  let after: ItemDoc | null;
  try {
    after = await ctx.col.items.findOneAndUpdate(
      { _id: id },
      {
        $set: { ...(stripNulls(merged) as Partial<ItemDoc>), updatedAt: ctx.clock.now() },
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
      { returnDocument: "after" },
    );
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      throw conflict("DUPLICATE_TALLY_NAME", "Another item already uses this Tally stock name.");
    }
    throw err;
  }
  await audit(
    ctx,
    actor,
    "item.update",
    { type: "item", id },
    { before: { ...before }, after: { ...after! } },
  );
  return after!;
}

export const CategoryInput = z.object({
  name: z.string().trim().min(1).max(60),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
});

export async function listCategories(ctx: AppContext): Promise<CategoryDoc[]> {
  return ctx.col.categories.find().sort({ sortOrder: 1, name: 1 }).toArray();
}

export async function upsertCategory(
  ctx: AppContext,
  actor: Actor,
  id: string | null,
  input: z.infer<typeof CategoryInput>,
): Promise<CategoryDoc> {
  if (id) {
    const before = await ctx.col.categories.findOne({ _id: id });
    if (!before) throw notFound("Category");
    const after = await ctx.col.categories.findOneAndUpdate(
      { _id: id },
      { $set: input },
      { returnDocument: "after" },
    );
    await audit(
      ctx,
      actor,
      "category.update",
      { type: "category", id },
      { before: { ...before }, after: { ...after! } },
    );
    return after!;
  }
  const doc: CategoryDoc = { _id: randomUUID(), ...input };
  await ctx.col.categories.insertOne(doc);
  await audit(
    ctx,
    actor,
    "category.create",
    { type: "category", id: doc._id },
    { after: { ...doc } },
  );
  return doc;
}

// ── Price lists ──────────────────────────────────────────────────────────────

export const PricesInput = z.record(
  z.string().uuid(),
  z.number().int().min(0).max(1_00_00_000_00).nullable(),
);

export async function listPriceLists(ctx: AppContext): Promise<PriceListDoc[]> {
  return ctx.col.priceLists.find().sort({ name: 1 }).toArray();
}

export async function createPriceList(
  ctx: AppContext,
  actor: Actor,
  name: string,
): Promise<PriceListDoc> {
  const now = ctx.clock.now();
  const doc: PriceListDoc = {
    _id: randomUUID(),
    name: name.trim(),
    prices: {},
    createdAt: now,
    updatedAt: now,
  };
  try {
    await ctx.col.priceLists.insertOne(doc);
  } catch (err) {
    if ((err as { code?: number }).code === 11000)
      throw conflict("DUPLICATE_NAME", "A price list with this name already exists.");
    throw err;
  }
  await audit(
    ctx,
    actor,
    "priceList.create",
    { type: "priceList", id: doc._id },
    { after: { name: doc.name } },
  );
  return doc;
}

export async function renamePriceList(
  ctx: AppContext,
  actor: Actor,
  id: string,
  name: string,
): Promise<PriceListDoc> {
  const before = await ctx.col.priceLists.findOne({ _id: id });
  if (!before) throw notFound("Price list");
  const after = await ctx.col.priceLists.findOneAndUpdate(
    { _id: id },
    { $set: { name: name.trim(), updatedAt: ctx.clock.now() } },
    { returnDocument: "after" },
  );
  await audit(
    ctx,
    actor,
    "priceList.rename",
    { type: "priceList", id },
    { before: { name: before.name }, after: { name } },
  );
  return after!;
}

/** Set (number) or clear (null) prices for items in a list. Every change is audited. */
export async function setListPrices(
  ctx: AppContext,
  actor: Actor,
  id: string,
  prices: Record<string, number | null>,
): Promise<PriceListDoc> {
  const before = await ctx.col.priceLists.findOne({ _id: id });
  if (!before) throw notFound("Price list");
  const set: Record<string, unknown> = { updatedAt: ctx.clock.now() };
  const unset: Record<string, ""> = {};
  for (const [itemId, price] of Object.entries(prices)) {
    if (price === null) unset[`prices.${itemId}`] = "";
    else set[`prices.${itemId}`] = price;
  }
  const after = await ctx.col.priceLists.findOneAndUpdate(
    { _id: id },
    { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
    { returnDocument: "after" },
  );
  await audit(
    ctx,
    actor,
    "priceList.prices",
    { type: "priceList", id },
    { before: before.prices, after: after!.prices },
  );
  return after!;
}

export async function setCustomerPrices(
  ctx: AppContext,
  actor: Actor,
  customerId: string,
  prices: Record<string, number | null>,
): Promise<Record<string, number>> {
  const before = await ctx.col.customers.findOne({ _id: customerId });
  if (!before) throw notFound("Customer");
  const next = { ...before.itemPrices };
  for (const [itemId, price] of Object.entries(prices)) {
    if (price === null) delete next[itemId];
    else next[itemId] = price;
  }
  await ctx.col.customers.updateOne(
    { _id: customerId },
    { $set: { itemPrices: next, updatedAt: ctx.clock.now() } },
  );
  await audit(
    ctx,
    actor,
    "customer.prices",
    { type: "customer", id: customerId },
    { before: before.itemPrices, after: next },
  );
  return next;
}
