import type { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.ts";
import { staffRoutes, type RouteInfo } from "../../http/guard.ts";
import {
  CategoryInput,
  ItemInput,
  PricesInput,
  createItem,
  createPriceList,
  listCategories,
  listItems,
  listPriceLists,
  renamePriceList,
  setListPrices,
  updateItem,
  upsertCategory,
} from "../../services/catalog.ts";
import { exportItems, importItems } from "../../services/csv.ts";

const idParam = z.object({ id: z.string().uuid() });

export function catalogRoutes(ctx: AppContext, router: Router, registry: RouteInfo[]): void {
  const r = staffRoutes(router, registry, "/api/admin");

  r.get("/items", "catalog.view", async (_req, res) => {
    const items = await listItems(ctx);
    res.json({
      items: items.map((i) => ({
        id: i._id,
        tallyName: i.tallyName,
        displayName: i.displayName,
        categoryId: i.categoryId,
        aliases: i.aliases,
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
        sortOrder: i.sortOrder,
      })),
    });
  });

  r.post("/items", "catalog.manage", async (req, res) => {
    res.status(201).json({ item: await createItem(ctx, req.actor!, ItemInput.parse(req.body)) });
  });

  r.patch("/items/:id", "catalog.manage", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const patch = z.record(z.string(), z.unknown()).parse(req.body);
    res.json({ item: await updateItem(ctx, req.actor!, id, patch as Partial<ItemInput>) });
  });

  r.get("/items/export.csv", "catalog.manage", async (_req, res) => {
    res.type("text/csv").setHeader("Content-Disposition", 'attachment; filename="items.csv"');
    res.send(await exportItems(ctx));
  });

  r.post("/items/import", "catalog.manage", async (req, res) => {
    const body = z
      .object({ csv: z.string().min(1).max(2_000_000), dryRun: z.boolean().default(true) })
      .parse(req.body);
    res.json({ report: await importItems(ctx, req.actor!, body.csv, body.dryRun) });
  });

  r.get("/categories", "catalog.view", async (_req, res) => {
    const cats = await listCategories(ctx);
    res.json({
      categories: cats.map((c) => ({ id: c._id, name: c.name, sortOrder: c.sortOrder })),
    });
  });

  r.post("/categories", "catalog.manage", async (req, res) => {
    const c = await upsertCategory(ctx, req.actor!, null, CategoryInput.parse(req.body));
    res.status(201).json({ category: { id: c._id, name: c.name, sortOrder: c.sortOrder } });
  });

  r.patch("/categories/:id", "catalog.manage", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const c = await upsertCategory(ctx, req.actor!, id, CategoryInput.parse(req.body));
    res.json({ category: { id: c._id, name: c.name, sortOrder: c.sortOrder } });
  });

  r.get("/price-lists", "catalog.view", async (_req, res) => {
    const lists = await listPriceLists(ctx);
    res.json({ priceLists: lists.map((l) => ({ id: l._id, name: l.name, prices: l.prices })) });
  });

  r.post("/price-lists", "prices.manage", async (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(60) }).parse(req.body);
    const l = await createPriceList(ctx, req.actor!, name);
    res.status(201).json({ priceList: { id: l._id, name: l.name, prices: l.prices } });
  });

  r.patch("/price-lists/:id", "prices.manage", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { name } = z.object({ name: z.string().trim().min(1).max(60) }).parse(req.body);
    const l = await renamePriceList(ctx, req.actor!, id, name);
    res.json({ priceList: { id: l._id, name: l.name, prices: l.prices } });
  });

  r.put("/price-lists/:id/prices", "prices.manage", async (req, res) => {
    const { id } = idParam.parse(req.params);
    const l = await setListPrices(ctx, req.actor!, id, PricesInput.parse(req.body));
    res.json({ priceList: { id: l._id, name: l.name, prices: l.prices } });
  });
}
