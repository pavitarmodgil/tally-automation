/**
 * Import from Tally (V-1.15). The owner presses "Fetch from Tally"; on its next round the
 * bridge reads stock items and Sundry Debtors and posts them here. We show a diff against
 * the app (new / changed / missing) and import only the rows the owner selects. Read-only
 * on the Tally side; nothing is deleted on ours ("missing" rows are a warning).
 */
import { ZodError } from "zod";
import type { ImportReport } from "@tally/bridge";
import {
  formatPhone,
  normalizePhone,
  stateCodeFromName,
  stateName,
  validateGstin,
} from "@tally/core";
import type { TallyDebtor, TallyStockItem } from "@tally/tally";
import type { AppContext } from "../context.ts";
import type { Actor, BridgeStatusDoc, CustomerDoc, ItemDoc } from "../db/collections.ts";
import { conflict } from "../http/errors.ts";
import { audit } from "./audit.ts";
import { CategoryInput, ItemInput, createItem, updateItem, upsertCategory } from "./catalog.ts";
import { CustomerInput, createCustomer, updateCustomer } from "./customers.ts";

/** A bridge that has not called in for this long is treated as offline. */
const BRIDGE_ONLINE_MS = 5 * 60_000;
const HSN = /^\d{4,8}$/;

export interface ImportChange {
  field: string;
  label: string;
  from: string;
  to: string;
}

export interface ImportRow {
  /** The Tally name: stock item name or ledger name. Rows are selected by it. */
  name: string;
  status: "new" | "changed";
  /** The app record a "changed" row updates. */
  id?: string | undefined;
  /** What a new row will look like ("pcs · HSN 2105 · 18% GST"). */
  summary: string;
  changes: ImportChange[];
  /** Why this row cannot be imported (fix it in Tally and fetch again). */
  problem?: string | undefined;
  /** Imported anyway, but worth knowing. */
  notes: string[];
  /** An app record Tally lacks whose name is close: likely the same thing, so not preselected. */
  similarTo?: string | undefined;
}

const nameKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** "Corner Kirana" vs "Corner Kirana Stores", "Kulfi_Mango" vs "Kulfi Mango": one contains the other. */
export function similarNames(a: string, b: string): boolean {
  const x = nameKey(a);
  const y = nameKey(b);
  if (x.length < 4 || y.length < 4) return false;
  return x.includes(y) || y.includes(x);
}

export interface ImportSection {
  rows: ImportRow[];
  same: number;
  /** Active app records Tally does not have: their syncs would fail. Never deleted here. */
  missing: string[];
}

export interface ImportView {
  requestedAt: Date | null;
  fetchedAt: Date | null;
  /** Requested and the bridge has not answered yet. */
  waiting: boolean;
  bridge: { online: boolean; agentVersion: string | null };
  /** Tally refused the last fetch (e.g. the company in Settings is not open in Tally). */
  error: string | null;
  items: ImportSection;
  customers: ImportSection;
}

/** Tally stock names often use underscores ("Kulfi_Punjabi_60ml"); show them with spaces. */
export function displayNameFor(tallyName: string): string {
  return tallyName.replace(/_+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
}

/** True when the bridge should read the import lists on this round. */
export function importWanted(
  bridge: Pick<BridgeStatusDoc, "importRequestedAt"> | null,
  fetchedAt: Date | undefined,
): boolean {
  const asked = bridge?.importRequestedAt;
  return Boolean(asked && (!fetchedAt || asked > fetchedAt));
}

export async function requestImport(ctx: AppContext, actor: Actor): Promise<void> {
  await ctx.col.bridge.updateOne(
    { _id: "bridge" },
    { $set: { importRequestedAt: ctx.clock.now() }, $setOnInsert: { tallyReachable: false } },
    { upsert: true },
  );
  await audit(ctx, actor, "tally_import.request", { type: "settings", id: "tally-import" });
}

export async function storeImport(ctx: AppContext, report: ImportReport): Promise<void> {
  await ctx.col.tallyImport.replaceOne(
    { _id: "latest" },
    {
      fetchedAt: ctx.clock.now(),
      stockItems: report.stockItems,
      debtors: report.debtors,
      ...(report.error ? { error: report.error } : {}),
    },
    { upsert: true },
  );
}

const rate = (bp: number) => `${bp / 100}%`;
const nameProblem = (name: string) =>
  /["\r\n]/.test(name)
    ? "The Tally name has a double quote; rename it in Tally first."
    : name.length > 120
      ? "The Tally name is longer than 120 characters."
      : undefined;

function itemRow(t: TallyStockItem, cur: ItemDoc | undefined): ImportRow | null {
  const hsn = t.hsn && HSN.test(t.hsn) ? t.hsn : undefined;
  if (!cur) {
    const summary = [
      t.unit,
      hsn ? `HSN ${hsn}${t.hsnFrom ? ` (from group ${t.hsnFrom})` : ""}` : null,
      t.gstRateBp !== undefined
        ? `${rate(t.gstRateBp)} GST${t.gstRateFrom ? ` (from group ${t.gstRateFrom})` : ""}`
        : null,
      t.group ? `group ${t.group}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const problem =
      nameProblem(t.name) ??
      (!t.unit
        ? "No unit in Tally."
        : !hsn
          ? "No HSN code in Tally (4–8 digits), on the item or its stock group."
          : t.gstRateBp === undefined
            ? "No GST rate in Tally."
            : undefined);
    return { name: t.name, status: "new", summary, changes: [], problem, notes: [] };
  }
  const changes: ImportChange[] = [];
  if (t.unit && t.unit !== cur.unit)
    changes.push({ field: "unit", label: "Unit", from: cur.unit, to: t.unit });
  if (hsn && hsn !== cur.hsn) changes.push({ field: "hsn", label: "HSN", from: cur.hsn, to: hsn });
  if (t.gstRateBp !== undefined && t.gstRateBp !== cur.gstRateBp)
    changes.push({
      field: "gstRateBp",
      label: "GST",
      from: rate(cur.gstRateBp),
      to: rate(t.gstRateBp),
    });
  if (!changes.length) return null;
  return { name: t.name, status: "changed", id: cur._id, summary: "", changes, notes: [] };
}

/** What a debtor would set on a customer: GSTIN, state, address, a phone if the app has none. */
function debtorFields(
  d: TallyDebtor,
  cur: CustomerDoc | undefined,
  phoneOwners: Map<string, string>,
) {
  const notes: string[] = [];
  const g = d.gstin ? validateGstin(d.gstin) : null;
  if (g && !g.valid) notes.push(`GSTIN ${d.gstin} in Tally is not valid; left out.`);
  const tallyGstin = g?.valid ? g.gstin : undefined;
  const gstin = tallyGstin ?? cur?.gstin;
  const stateCode = tallyGstin
    ? g!.stateCode!
    : cur?.gstin
      ? cur.stateCode
      : (stateCodeFromName(d.stateName) ?? cur?.stateCode);
  if (d.stateName && !stateCodeFromName(d.stateName) && !tallyGstin)
    notes.push(`State "${d.stateName}" in Tally is not a GST state name.`);
  const address =
    [d.address, d.pincode && !d.address?.includes(d.pincode) ? d.pincode : undefined]
      .filter(Boolean)
      .join(" ")
      .slice(0, 500) || undefined;
  let phone: string | undefined;
  if (d.mobile && !cur?.phones.length) {
    const p = normalizePhone(d.mobile);
    const owner = p ? phoneOwners.get(p) : undefined;
    if (!p) notes.push(`Mobile ${d.mobile} in Tally is not a valid number; left out.`);
    else if (owner && owner !== cur?._id)
      notes.push(`Mobile ${formatPhone(p)} already belongs to another customer; left out.`);
    else phone = p;
  }
  return { gstin, stateCode, address, phone, notes };
}

function customerRow(
  d: TallyDebtor,
  cur: CustomerDoc | undefined,
  phoneOwners: Map<string, string>,
): ImportRow | null {
  const f = debtorFields(d, cur, phoneOwners);
  const state = (code: string | undefined) => (code ? (stateName(code) ?? code) : "—");
  if (!cur) {
    const summary = [
      f.gstin ? `GSTIN ${f.gstin}` : "Unregistered",
      f.stateCode ? state(f.stateCode) : null,
      f.phone ? formatPhone(f.phone) : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const problem =
      nameProblem(d.name) ?? (!f.stateCode ? "No GSTIN or state in Tally." : undefined);
    return { name: d.name, status: "new", summary, changes: [], problem, notes: f.notes };
  }
  const changes: ImportChange[] = [];
  if (f.gstin && f.gstin !== cur.gstin)
    changes.push({ field: "gstin", label: "GSTIN", from: cur.gstin ?? "—", to: f.gstin });
  if (f.stateCode && f.stateCode !== cur.stateCode)
    changes.push({
      field: "stateCode",
      label: "State",
      from: state(cur.stateCode),
      to: state(f.stateCode),
    });
  if (f.address && f.address !== cur.address)
    changes.push({ field: "address", label: "Address", from: cur.address ?? "—", to: f.address });
  if (f.phone)
    changes.push({ field: "phones", label: "WhatsApp", from: "—", to: formatPhone(f.phone) });
  if (!changes.length) return null;
  return {
    name: d.name,
    status: "changed",
    id: cur._id,
    summary: "",
    changes,
    notes: f.notes,
  };
}

interface Computed {
  view: ImportView;
  stock: Map<string, TallyStockItem>;
  debtors: Map<string, TallyDebtor>;
  phoneOwners: Map<string, string>;
  customers: Map<string, CustomerDoc>;
}

async function compute(ctx: AppContext): Promise<Computed> {
  const [bridge, snap, items, customers] = await Promise.all([
    ctx.col.bridge.findOne({ _id: "bridge" }),
    ctx.col.tallyImport.findOne({ _id: "latest" }),
    ctx.col.items.find().toArray(),
    ctx.col.customers.find().toArray(),
  ]);
  const now = ctx.clock.now().getTime();
  const online = Boolean(
    bridge?.lastHeartbeatAt &&
    now - bridge.lastHeartbeatAt.getTime() < BRIDGE_ONLINE_MS &&
    bridge.tallyReachable,
  );
  const phoneOwners = new Map(customers.flatMap((c) => c.phones.map((p) => [p, c._id] as const)));
  const itemsByName = new Map(items.map((i) => [i.tallyName, i]));
  const customersByLedger = new Map(customers.map((c) => [c.tallyLedgerName, c]));
  const stock = new Map((snap?.stockItems ?? []).map((s) => [s.name, s]));
  const debtors = new Map((snap?.debtors ?? []).map((d) => [d.name, d]));

  const section = <T, C>(
    list: Map<string, T>,
    current: Map<string, C>,
    row: (t: T, cur: C | undefined) => ImportRow | null,
    active: Array<{ key: string; active: boolean }>,
  ): ImportSection => {
    const rows: ImportRow[] = [];
    let same = 0;
    for (const [name, t] of list) {
      const r = row(t, current.get(name));
      if (r) rows.push(r);
      else same += 1;
    }
    rows.sort((a, b) => a.status.localeCompare(b.status) || a.name.localeCompare(b.name));
    const missing = snap
      ? active
          .filter((a) => a.active && !list.has(a.key))
          .map((a) => a.key)
          .sort()
      : [];
    // A "new" Tally name that looks like a "missing" app name is probably a typo on one side.
    for (const r of rows) {
      if (r.status !== "new") continue;
      const near = missing.find((m) => similarNames(m, r.name));
      if (near) {
        r.similarTo = near;
        r.notes.push(
          `Looks like "${near}" in the app. If it is the same, fix the Tally name there instead of importing.`,
        );
      }
    }
    return { rows, same, missing };
  };

  const view: ImportView = {
    requestedAt: bridge?.importRequestedAt ?? null,
    fetchedAt: snap?.fetchedAt ?? null,
    waiting: importWanted(bridge, snap?.fetchedAt),
    bridge: { online, agentVersion: bridge?.agentVersion ?? null },
    error: snap?.error ?? null,
    items: section(
      stock,
      itemsByName,
      itemRow,
      items.map((i) => ({ key: i.tallyName, active: i.active })),
    ),
    customers: section(
      debtors,
      customersByLedger,
      (d, cur) => customerRow(d, cur, phoneOwners),
      customers.map((c) => ({ key: c.tallyLedgerName, active: c.active })),
    ),
  };
  return { view, stock, debtors, phoneOwners, customers: customersByLedger };
}

export async function importView(ctx: AppContext): Promise<ImportView> {
  return (await compute(ctx)).view;
}

export interface ApplyResult {
  created: { items: number; customers: number };
  updated: { items: number; customers: number };
  skipped: string[];
  failed: Array<{ name: string; error: string }>;
}

async function categoryFor(
  ctx: AppContext,
  actor: Actor,
  group: string | undefined,
  cache: Map<string, string>,
): Promise<string | undefined> {
  if (!group) return undefined;
  const key = group.trim().toLowerCase();
  if (!cache.has(key)) {
    const existing = (await ctx.col.categories.find().toArray()).find(
      (c) => c.name.trim().toLowerCase() === key,
    );
    const id =
      existing?._id ??
      (await upsertCategory(ctx, actor, null, CategoryInput.parse({ name: group.slice(0, 60) })))
        ._id;
    cache.set(key, id);
  }
  return cache.get(key);
}

/**
 * Import the selected rows. New items arrive hidden from customers (price 0, inactive) until
 * someone sets a price. Each row stands alone: one failure does not stop the rest.
 */
export async function applyImport(
  ctx: AppContext,
  actor: Actor,
  selection: { items: string[]; customers: string[] },
): Promise<ApplyResult> {
  const c = await compute(ctx);
  if (!c.view.fetchedAt) throw conflict("NOTHING_FETCHED", "Fetch from Tally first.");
  const result: ApplyResult = {
    created: { items: 0, customers: 0 },
    updated: { items: 0, customers: 0 },
    skipped: [],
    failed: [],
  };
  const rowsBy = (s: ImportSection) => new Map(s.rows.map((r) => [r.name, r]));
  const itemRows = rowsBy(c.view.items);
  const customerRows = rowsBy(c.view.customers);
  const categories = new Map<string, string>();
  const attempt = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      const error =
        err instanceof ZodError
          ? err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
          : ((err as Error).message ?? "Could not import");
      result.failed.push({ name, error });
    }
  };

  for (const name of new Set(selection.items)) {
    const row = itemRows.get(name);
    const t = c.stock.get(name);
    if (!row || !t || row.problem) {
      result.skipped.push(name);
      continue;
    }
    await attempt(name, async () => {
      if (row.status === "new") {
        await createItem(
          ctx,
          actor,
          ItemInput.parse({
            tallyName: t.name,
            displayName: displayNameFor(t.name),
            categoryId: await categoryFor(ctx, actor, t.group, categories),
            hsn: t.hsn,
            gstRateBp: t.gstRateBp,
            unit: t.unit,
            basePricePaise: 0,
            active: false,
          }),
        );
        result.created.items += 1;
      } else {
        const patch = Object.fromEntries(
          row.changes.map((ch) => [
            ch.field,
            ch.field === "gstRateBp" ? t.gstRateBp : t[ch.field as "unit" | "hsn"],
          ]),
        );
        await updateItem(ctx, actor, row.id!, patch);
        result.updated.items += 1;
      }
    });
  }

  const owners = new Map(c.phoneOwners);
  for (const name of new Set(selection.customers)) {
    const row = customerRows.get(name);
    const d = c.debtors.get(name);
    if (!row || !d || row.problem) {
      result.skipped.push(name);
      continue;
    }
    await attempt(name, async () => {
      const cur = c.customers.get(name);
      // Owners are kept current as rows import: an earlier row may have taken a number.
      const f = debtorFields(d, cur, owners);
      if (row.status === "new") {
        const created = await createCustomer(
          ctx,
          actor,
          CustomerInput.parse({
            displayName: d.name,
            tallyLedgerName: d.name,
            phones: f.phone ? [f.phone] : [],
            gstin: f.gstin ?? null,
            stateCode: f.stateCode,
            address: f.address ?? null,
          }),
        );
        if (f.phone) owners.set(f.phone, created._id);
        result.created.customers += 1;
      } else {
        const patch: Partial<CustomerInput> = {};
        for (const ch of row.changes) {
          if (ch.field === "gstin") {
            patch.gstin = f.gstin ?? null;
            // A GSTIN makes an unregistered party regular (composition dealers stay as they are).
            if (cur?.registrationType === "unregistered") patch.registrationType = "regular";
          }
          if (ch.field === "stateCode") patch.stateCode = f.stateCode;
          if (ch.field === "address") patch.address = f.address ?? null;
          if (ch.field === "phones" && f.phone) patch.phones = [f.phone];
        }
        await updateCustomer(ctx, actor, row.id!, patch);
        if (patch.phones && f.phone) owners.set(f.phone, row.id!);
        result.updated.customers += 1;
      }
    });
  }

  await audit(
    ctx,
    actor,
    "tally_import.apply",
    { type: "settings", id: "tally-import" },
    { meta: { ...result.created, updated: result.updated, failed: result.failed.length } },
  );
  return result;
}
