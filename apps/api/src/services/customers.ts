/**
 * Customers: Tally ledger name (exact), display name, phones (unique across customers),
 * GSTIN, state, credit terms, price list, salesman, opt-out.
 * Salesmen see and act on assigned customers only.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  gstinProblemMessage,
  isIsoDate,
  isScopedToAssigned,
  isValidStateCode,
  istDate,
  normalizePhone,
  validateGstin,
} from "@tally/core";
import type { AppContext } from "../context.ts";
import type { Actor, CustomerDoc, UserDoc } from "../db/collections.ts";
import { badRequest, conflict, forbidden, notFound } from "../http/errors.ts";
import { audit } from "./audit.ts";
import { getSettings } from "./settings.ts";

const phoneSchema = z.string().transform((v, ctx) => {
  const p = normalizePhone(v);
  if (!p) {
    ctx.addIssue({ code: "custom", message: `"${v}" is not a valid phone number` });
    return z.NEVER;
  }
  return p;
});

export const CustomerInput = z
  .object({
    displayName: z.string().trim().min(1).max(120),
    tallyLedgerName: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .refine((v) => !/["\r\n]/.test(v), "Cannot contain double quotes or line breaks"),
    phones: z.array(phoneSchema).max(10).default([]),
    gstin: z.string().trim().toUpperCase().optional().nullable(),
    stateCode: z.string().refine(isValidStateCode, "Unknown GST state code").optional(),
    registrationType: z.enum(["regular", "composition", "unregistered"]).optional(),
    address: z.string().trim().max(500).optional().nullable(),
    priceListId: z.string().uuid().optional().nullable(),
    salesmanId: z.string().uuid().optional().nullable(),
    creditDays: z.number().int().min(0).max(365).optional(),
    creditLimitPaise: z.number().int().min(0).optional().nullable(),
    creditHold: z.boolean().default(false),
    openingBalancePaise: z.number().int().default(0),
    openingBalanceDate: z.string().refine(isIsoDate, "Use YYYY-MM-DD").optional(),
    optedOut: z.boolean().default(false),
    active: z.boolean().default(true),
    notes: z.string().trim().max(1000).optional().nullable(),
  })
  .superRefine((v, ctx) => {
    if (new Set(v.phones).size !== v.phones.length) {
      ctx.addIssue({ code: "custom", path: ["phones"], message: "Duplicate phone number" });
    }
    if (v.gstin) {
      const g = validateGstin(v.gstin);
      if (!g.valid)
        ctx.addIssue({ code: "custom", path: ["gstin"], message: gstinProblemMessage(g.problem!) });
      else if (v.stateCode && v.stateCode !== g.stateCode) {
        ctx.addIssue({
          code: "custom",
          path: ["stateCode"],
          message: "State must match the GSTIN",
        });
      }
    } else if (!v.stateCode) {
      ctx.addIssue({
        code: "custom",
        path: ["stateCode"],
        message: "State is required when there is no GSTIN",
      });
    }
  });
export type CustomerInput = z.infer<typeof CustomerInput>;

/** Fill derived fields: state from GSTIN, registration type, default credit days. */
async function normalise(ctx: AppContext, input: CustomerInput) {
  const settings = await getSettings(ctx);
  const gstin = input.gstin ? validateGstin(input.gstin) : null;
  return {
    displayName: input.displayName,
    tallyLedgerName: input.tallyLedgerName,
    phones: input.phones,
    gstin: gstin?.gstin,
    stateCode: gstin?.stateCode ?? input.stateCode!,
    registrationType: input.registrationType ?? (gstin ? "regular" : "unregistered"),
    address: input.address ?? undefined,
    priceListId: input.priceListId ?? undefined,
    salesmanId: input.salesmanId ?? undefined,
    creditDays: input.creditDays ?? settings.collections.defaultCreditDays,
    creditLimitPaise: input.creditLimitPaise ?? undefined,
    creditHold: input.creditHold,
    openingBalancePaise: input.openingBalancePaise,
    openingBalanceDate: input.openingBalanceDate ?? istDate(ctx.clock.now()),
    optedOut: input.optedOut,
    active: input.active,
    notes: input.notes ?? undefined,
  } satisfies Omit<CustomerDoc, "_id" | "itemPrices" | "createdAt" | "updatedAt">;
}

async function assertRefs(
  ctx: AppContext,
  v: { priceListId?: string | undefined; salesmanId?: string | undefined },
) {
  if (v.priceListId && !(await ctx.col.priceLists.findOne({ _id: v.priceListId }))) {
    throw badRequest("Unknown price list.");
  }
  if (v.salesmanId && !(await ctx.col.users.findOne({ _id: v.salesmanId, role: "salesman" }))) {
    throw badRequest("Unknown salesman.");
  }
}

async function phonesConflict(
  ctx: AppContext,
  phones: string[],
  exceptId?: string,
): Promise<string | null> {
  if (phones.length === 0) return null;
  const other = await ctx.col.customers.findOne({
    phones: { $in: phones },
    ...(exceptId ? { _id: { $ne: exceptId } } : {}),
  });
  return other ? (other.phones.find((p) => phones.includes(p)) ?? null) : null;
}

export async function createCustomer(
  ctx: AppContext,
  actor: Actor,
  input: CustomerInput,
): Promise<CustomerDoc> {
  const data = await normalise(ctx, input);
  await assertRefs(ctx, data);
  const clash = await phonesConflict(ctx, data.phones);
  if (clash) throw conflict("PHONE_TAKEN", `${clash} already belongs to another customer.`);
  const now = ctx.clock.now();
  const doc: CustomerDoc = {
    _id: randomUUID(),
    ...data,
    itemPrices: {},
    createdAt: now,
    updatedAt: now,
  };
  try {
    await ctx.col.customers.insertOne(doc);
  } catch (err) {
    if ((err as { code?: number }).code === 11000)
      throw conflict("PHONE_TAKEN", "A phone already belongs to another customer.");
    throw err;
  }
  await audit(
    ctx,
    actor,
    "customer.create",
    { type: "customer", id: doc._id },
    { after: { ...doc } },
  );
  return doc;
}

export async function updateCustomer(
  ctx: AppContext,
  actor: Actor,
  id: string,
  patch: Partial<CustomerInput>,
): Promise<CustomerDoc> {
  const before = await ctx.col.customers.findOne({ _id: id });
  if (!before) throw notFound("Customer");
  const merged = CustomerInput.parse({ ...before, ...patch });
  const data = await normalise(ctx, merged);
  await assertRefs(ctx, data);
  const clash = await phonesConflict(ctx, data.phones, id);
  if (clash) throw conflict("PHONE_TAKEN", `${clash} already belongs to another customer.`);
  const unset: Record<string, ""> = {};
  for (const [k, v] of Object.entries(data)) if (v === undefined) unset[k] = "";
  const set = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  const after = await ctx.col.customers.findOneAndUpdate(
    { _id: id },
    {
      $set: { ...set, updatedAt: ctx.clock.now() },
      ...(Object.keys(unset).length ? { $unset: unset } : {}),
    },
    { returnDocument: "after" },
  );
  await audit(
    ctx,
    actor,
    "customer.update",
    { type: "customer", id },
    { before: { ...before }, after: { ...after! } },
  );
  return after!;
}

/** Salesman scoping: true when this staff user may act on this customer. */
export function canAccessCustomer(
  user: UserDoc,
  customer: Pick<CustomerDoc, "salesmanId">,
): boolean {
  return !isScopedToAssigned(user.role) || customer.salesmanId === user._id;
}

export async function getCustomerFor(
  ctx: AppContext,
  user: UserDoc,
  id: string,
): Promise<CustomerDoc> {
  const c = await ctx.col.customers.findOne({ _id: id });
  if (!c) throw notFound("Customer");
  if (!canAccessCustomer(user, c)) throw forbidden("This customer isn't assigned to you.");
  return c;
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function searchCustomers(
  ctx: AppContext,
  user: UserDoc,
  q: {
    search?: string | undefined;
    limit?: number | undefined;
    includeInactive?: boolean | undefined;
  },
): Promise<CustomerDoc[]> {
  const filter: Record<string, unknown> = {};
  if (!q.includeInactive) filter.active = true;
  if (isScopedToAssigned(user.role)) filter.salesmanId = user._id;
  if (q.search) {
    const s = q.search.trim();
    const phone = normalizePhone(s);
    filter.$or = [
      { displayName: { $regex: escapeRegex(s), $options: "i" } },
      { tallyLedgerName: { $regex: escapeRegex(s), $options: "i" } },
      ...(phone ? [{ phones: phone }] : []),
      ...(/^[0-9A-Z]{4,}$/i.test(s) ? [{ gstin: s.toUpperCase() }] : []),
    ];
  }
  return ctx.col.customers
    .find(filter)
    .sort({ displayName: 1 })
    .limit(Math.min(q.limit ?? 200, 1000))
    .toArray();
}

export async function findCustomerByPhone(
  ctx: AppContext,
  phone: string,
): Promise<CustomerDoc | null> {
  return ctx.col.customers.findOne({ phones: phone });
}

export function customerView(c: CustomerDoc) {
  return {
    id: c._id,
    displayName: c.displayName,
    tallyLedgerName: c.tallyLedgerName,
    phones: c.phones,
    gstin: c.gstin,
    stateCode: c.stateCode,
    registrationType: c.registrationType,
    address: c.address,
    priceListId: c.priceListId,
    salesmanId: c.salesmanId,
    creditDays: c.creditDays,
    creditLimitPaise: c.creditLimitPaise,
    creditHold: c.creditHold,
    openingBalancePaise: c.openingBalancePaise,
    openingBalanceDate: c.openingBalanceDate,
    optedOut: c.optedOut,
    active: c.active,
    notes: c.notes,
    itemPrices: c.itemPrices,
  };
}
