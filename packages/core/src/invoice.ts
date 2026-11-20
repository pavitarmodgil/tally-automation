/**
 * Our own invoice document, rendered from the order's pricing snapshot. The HTML page,
 * the PDF and the Tally voucher all come from the same snapshot, so they always agree.
 *
 * Tally mode: this document is a copy of the sales voucher in the books.
 * None mode: it is the final tax invoice — unless e-invoicing applies (aggregate
 * turnover above the legal threshold), in which case it is labelled "Order confirmation".
 */
import { stateName } from "./gstin.ts";
import type { BasisPoints, Paise } from "./money.ts";
import type { OrderStatus } from "./orders.ts";
import type { QuoteLine } from "./pricing.ts";
import { hsnSummary, type HsnSummaryRow, type InvoiceTotals } from "./tax.ts";
import type { PricingBasis } from "./tax.ts";
import { amountInWords } from "./words.ts";

export type RegistrationType = "regular" | "composition" | "unregistered";
export type AccountingMode = "tally" | "none";

export interface PricingSnapshot {
  basis: PricingBasis;
  interstate: boolean;
  companyStateCode: string;
  customerStateCode: string;
  roundOff: boolean;
  lines: QuoteLine[];
  totals: InvoiceTotals;
  fingerprint: string;
}

export interface InvoiceSupplier {
  name: string;
  address: string;
  gstin?: string | undefined;
  stateCode: string;
  phone?: string | undefined;
}

export interface InvoiceRecipient {
  name: string;
  address?: string | undefined;
  gstin?: string | undefined;
  stateCode: string;
  registrationType: RegistrationType;
}

export interface InvoiceInput {
  supplier: InvoiceSupplier;
  recipient: InvoiceRecipient;
  orderNumber: number;
  invoiceNumber?: string | undefined;
  invoiceDate?: string | undefined;
  dueDate?: string | undefined;
  pricing: PricingSnapshot;
  mode: AccountingMode;
  eInvoiceApplies: boolean;
  status: OrderStatus;
  terms?: string | undefined;
  signatoryName?: string | undefined;
}

export interface InvoiceLine {
  sn: number;
  description: string;
  hsn: string;
  qty: number;
  unit: string;
  ratePaise: Paise;
  discountBp: BasisPoints;
  discountPaise: Paise;
  taxablePaise: Paise;
  gstRateBp: BasisPoints;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  totalPaise: Paise;
}

export type InvoiceTitle = "Tax Invoice" | "Order confirmation" | "Order summary";

export interface InvoiceDocument {
  title: InvoiceTitle;
  banner?: string | undefined;
  copyNote?: string | undefined;
  cancelled: boolean;
  supplier: InvoiceSupplier & { stateName: string };
  recipient: InvoiceRecipient & { stateName: string };
  placeOfSupply: { code: string; name: string };
  number?: string | undefined;
  date?: string | undefined;
  dueDate?: string | undefined;
  orderNumber: number;
  interstate: boolean;
  ratesIncludeTax: boolean;
  lines: InvoiceLine[];
  hsnSummary: HsnSummaryRow[];
  totals: InvoiceTotals;
  amountInWords: string;
  reverseCharge: "No";
  terms?: string | undefined;
  signatoryLine: string;
  signatoryName?: string | undefined;
}

export function buildInvoiceDocument(input: InvoiceInput): InvoiceDocument {
  const { pricing } = input;
  let title: InvoiceTitle = "Tax Invoice";
  let banner: string | undefined;
  let copyNote: string | undefined;
  if (!input.invoiceNumber) {
    title = "Order summary";
    banner = "This order has not been approved yet. Prices are as quoted when it was placed.";
  } else if (input.mode === "none" && input.eInvoiceApplies) {
    title = "Order confirmation";
    banner =
      "Not a tax invoice. E-invoicing applies to this business; the tax invoice with IRN is issued separately.";
  } else if (input.mode === "tally") {
    copyNote = "Copy of the sales voucher recorded in our books.";
  }
  const lines: InvoiceLine[] = pricing.lines.map((l, i) => ({
    sn: i + 1,
    description: l.displayName,
    hsn: l.hsn,
    qty: l.qty,
    unit: l.unit,
    ratePaise: l.unitPricePaise,
    discountBp: l.discountBp,
    discountPaise: l.discountPaise,
    taxablePaise: l.taxablePaise,
    gstRateBp: l.gstRateBp,
    cgstPaise: l.cgstPaise,
    sgstPaise: l.sgstPaise,
    igstPaise: l.igstPaise,
    totalPaise: l.totalPaise,
  }));
  const pos = input.recipient.stateCode;
  return {
    title,
    banner,
    copyNote,
    cancelled: input.status === "cancelled",
    supplier: { ...input.supplier, stateName: stateName(input.supplier.stateCode) ?? "" },
    recipient: { ...input.recipient, stateName: stateName(input.recipient.stateCode) ?? "" },
    placeOfSupply: { code: pos, name: stateName(pos) ?? "" },
    number: input.invoiceNumber,
    date: input.invoiceDate,
    dueDate: input.dueDate,
    orderNumber: input.orderNumber,
    interstate: pricing.interstate,
    ratesIncludeTax: pricing.basis === "inclusive",
    lines,
    hsnSummary: hsnSummary(pricing.lines),
    totals: pricing.totals,
    amountInWords: amountInWords(pricing.totals.grandTotalPaise),
    reverseCharge: "No",
    terms: input.terms,
    signatoryLine: `For ${input.supplier.name}`,
    signatoryName: input.signatoryName,
  };
}
