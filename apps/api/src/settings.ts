/**
 * Business settings (ADR 0012): one document, edited by the owner in the admin.
 * Every field has a default so a fresh database works; validation keeps Tally names
 * and number formats safe.
 */
import {
  isValidStateCode,
  isValidVpa,
  normalizePhone,
  parseClock,
  validateDocNumberFormat,
  validateGstin,
  formatProblemMessage,
  gstinProblemMessage,
  isIsoDate,
} from "@tally/core";
import { z } from "zod";

const tallyName = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((v) => !/["\r\n]/.test(v), "Tally names cannot contain double quotes or line breaks");

const clock = z.string().refine((v) => {
  try {
    parseClock(v);
    return true;
  } catch {
    return false;
  }
}, "Use HH:MM (24-hour)");

const phone = z.string().transform((v, ctx) => {
  const p = normalizePhone(v);
  if (!p) {
    ctx.addIssue({ code: "custom", message: "Not a valid phone number" });
    return z.NEVER;
  }
  return p;
});

export const TEMPLATE_KEYS = [
  "order_received",
  "order_approved",
  "order_changed",
  "order_rejected",
  "invoice_ready",
  "payment_reminder",
  "payment_received",
  "staff_alert",
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

const template = z.object({
  name: z.string().trim().min(1).max(512),
  language: z.string().trim().min(2).max(10),
});

export const SettingsSchema = z
  .object({
    business: z
      .object({
        name: z.string().trim().min(1).max(100).default("My Distribution Co"),
        initials: z.string().trim().min(1).max(3).default("MD"),
        whatsappNumber: phone.optional(),
        phone: z.string().trim().max(30).optional(),
        email: z.string().trim().max(120).optional(),
        address: z.string().trim().max(500).default(""),
        gstin: z.string().trim().optional(),
        // No default: a wrong state silently charges IGST instead of CGST + SGST (or the
        // reverse) on every order. Quotes refuse until the owner chooses it (quotes.ts).
        stateCode: z.string().refine(isValidStateCode, "Unknown GST state code").optional(),
        showPrices: z.boolean().default(true),
        pricingBasis: z.enum(["exclusive", "inclusive"]).default("exclusive"),
        minOrderValuePaise: z.number().int().min(0).default(0),
        cutoffNote: z.string().trim().max(200).optional(),
      })
      .prefault({}),
    invoicing: z
      .object({
        invoicePrefix: z.string().trim().max(8).default("TA"),
        invoiceFormat: z.string().trim().default("{prefix}/{fy}/{seq:0000}"),
        receiptPrefix: z.string().trim().max(8).default("RC"),
        receiptFormat: z.string().trim().default("{prefix}/{fy}/{seq:0000}"),
        roundOff: z.boolean().default(true),
        eInvoiceApplies: z.boolean().default(false),
        terms: z
          .string()
          .trim()
          .max(1000)
          .default("Goods once sold will not be taken back. Subject to local jurisdiction."),
        signatoryName: z.string().trim().max(100).optional(),
      })
      .prefault({}),
    orders: z
      .object({
        autoApproveStaffOrders: z.boolean().default(true),
        linkTtlDays: z.number().int().min(1).max(30).default(7),
        customerSessionDays: z.number().int().min(1).max(90).default(30),
        rejectReasons: z
          .array(z.string().trim().min(1).max(120))
          .max(12)
          .default([
            "Items out of stock",
            "Below minimum order value",
            "Customer on credit hold",
            "Duplicate order",
            "Delivery not possible on the requested date",
          ]),
      })
      .prefault({}),
    collections: z
      .object({
        upiVpa: z
          .string()
          .trim()
          .refine(isValidVpa, "Not a valid UPI ID (e.g. business@okaxis)")
          .optional(),
        upiPayeeName: z.string().trim().max(50).optional(),
        defaultCreditDays: z.number().int().min(0).max(365).default(15),
        creditHoldOverdueDays: z.number().int().min(0).max(365).default(45),
        reminders: z
          .object({
            enabled: z.boolean().default(false),
            minDaysBetween: z.number().int().min(1).max(60).default(7),
            quietStart: clock.default("09:00"),
            quietEnd: clock.default("20:00"),
          })
          .prefault({}),
      })
      .prefault({}),
    accounting: z
      .object({
        mode: z.enum(["tally", "none"]).default("tally"),
        company: tallyName.default("My Company"),
        salesVoucherType: tallyName.default("Sales"),
        receiptVoucherType: tallyName.default("Receipt"),
        ledgers: z
          .object({
            sales: tallyName.default("Sales"),
            salesByRate: z.record(z.string().regex(/^\d+$/), tallyName).default({}),
            cgst: tallyName.default("CGST"),
            sgst: tallyName.default("SGST"),
            igst: tallyName.default("IGST"),
            roundOff: tallyName.default("Round Off"),
            cash: tallyName.default("Cash"),
            upi: tallyName.default("Bank"),
            cheque: tallyName.default("Bank"),
            bankTransfer: tallyName.default("Bank"),
          })
          .prefault({}),
        billWise: z.boolean().default(false),
        dateMode: z.enum(["invoice", "fixed"]).default("invoice"),
        fixedDate: z.string().refine(isIsoDate, "Use YYYY-MM-DD").optional(),
        signConvention: z.enum(["legacy", "tally-export"]).default("tally-export"),
        narration: z.string().trim().max(200).default("Order {order} via {source}"),
      })
      .prefault({}),
    /** WhatsApp alerts to the staff alert numbers (services/alerts.ts). */
    alerts: z
      .object({
        dailySummary: z.boolean().default(false),
        dailySummaryAt: clock.default("20:00"),
        bridgeOffline: z.boolean().default(true),
        bridgeOfflineMinutes: z.number().int().min(5).max(240).default(15),
        businessHoursStart: clock.default("09:00"),
        businessHoursEnd: clock.default("21:00"),
      })
      .prefault({}),
    whatsapp: z
      .object({
        templates: z.partialRecord(z.enum(TEMPLATE_KEYS), template).default({}),
        staffAlertNumbers: z.array(phone).max(10).default([]),
        /** Overrides for the bot's message texts (keys of TEXTS in services/messages.ts). */
        texts: z.record(z.string().max(40), z.string().trim().min(1).max(1000)).default({}),
      })
      .prefault({}),
  })
  .superRefine((s, ctx) => {
    for (const key of ["invoice", "receipt"] as const) {
      const problem = validateDocNumberFormat({
        format: s.invoicing[`${key}Format`],
        prefix: s.invoicing[`${key}Prefix`],
      });
      if (problem) {
        ctx.addIssue({
          code: "custom",
          path: ["invoicing", `${key}Format`],
          message: formatProblemMessage(problem),
        });
      }
    }
    if (s.business.gstin) {
      const g = validateGstin(s.business.gstin);
      if (!g.valid) {
        ctx.addIssue({
          code: "custom",
          path: ["business", "gstin"],
          message: gstinProblemMessage(g.problem!),
        });
      } else if (s.business.stateCode && g.stateCode !== s.business.stateCode) {
        ctx.addIssue({
          code: "custom",
          path: ["business", "stateCode"],
          message: "State must match the GSTIN's first two digits",
        });
      }
    }
    if (s.accounting.dateMode === "fixed" && !s.accounting.fixedDate) {
      ctx.addIssue({
        code: "custom",
        path: ["accounting", "fixedDate"],
        message: "Required when the date mode is fixed",
      });
    }
  });

export type Settings = z.infer<typeof SettingsSchema>;

/** Parse stored settings, falling back to defaults for anything missing. */
export function readSettings(raw: unknown): Settings {
  const { _id, updatedAt, updatedBy, ...rest } = (raw ?? {}) as Record<string, unknown>;
  void _id;
  void updatedAt;
  void updatedBy;
  return SettingsSchema.parse(rest);
}

/** Deep-merge a partial patch into settings (objects merge; arrays and scalars replace). */
export function mergeSettings(current: Settings, patch: unknown): unknown {
  const merge = (a: unknown, b: unknown): unknown => {
    if (b === undefined) return a;
    if (
      a &&
      b &&
      typeof a === "object" &&
      typeof b === "object" &&
      !Array.isArray(a) &&
      !Array.isArray(b)
    ) {
      const out: Record<string, unknown> = { ...(a as Record<string, unknown>) };
      for (const [k, v] of Object.entries(b as Record<string, unknown>)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        out[k] = v === null ? undefined : merge(out[k], v);
      }
      return out;
    }
    return b;
  };
  return merge(current, patch);
}
