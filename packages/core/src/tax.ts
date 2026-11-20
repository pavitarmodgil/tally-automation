/**
 * GST per line and per invoice. Rates are data per item (never hardcoded slabs).
 *
 * Exclusive (default): taxable = unit × qty − discount; CGST = SGST = round(taxable × rate/2);
 *   IGST = round(taxable × rate). CGST == SGST by construction.
 * Inclusive: line total = inclusive unit × qty − discount exactly;
 *   taxable = round(total × 10000 / (10000 + rate)); tax = total − taxable.
 *   When the tax has an odd paisa, CGST takes the extra paisa: CGST = ceil(tax/2), SGST = floor(tax/2).
 * Round-off (optional): the invoice total is rounded to the nearest rupee (half away from zero),
 *   the difference is posted to the round-off ledger, and |round-off| ≤ 50 paise.
 */
import { applyBp, assertPaise, roundDiv, type BasisPoints, type Paise } from "./money.ts";

export type PricingBasis = "exclusive" | "inclusive";

export interface LineTaxInput {
  unitPricePaise: Paise;
  qty: number;
  discountBp: BasisPoints;
  gstRateBp: BasisPoints;
  basis: PricingBasis;
  interstate: boolean;
}

export interface LineTax {
  grossPaise: Paise;
  discountPaise: Paise;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  taxPaise: Paise;
  totalPaise: Paise;
}

export function computeLineTax(input: LineTaxInput): LineTax {
  const { unitPricePaise, qty, discountBp, gstRateBp, basis, interstate } = input;
  assertPaise(unitPricePaise, "unit price");
  if (!Number.isSafeInteger(qty) || qty < 0) throw new RangeError(`qty must be a whole number`);
  if (discountBp < 0 || discountBp > 10_000) throw new RangeError("discount must be 0–100%");
  if (gstRateBp < 0 || gstRateBp > 10_000) throw new RangeError("GST rate must be 0–100%");
  const gross = assertPaise(unitPricePaise * qty, "line gross");
  const discount = applyBp(gross, discountBp);
  const net = gross - discount;

  if (basis === "exclusive") {
    const taxable = net;
    if (interstate) {
      const igst = applyBp(taxable, gstRateBp);
      return line(gross, discount, taxable, 0, 0, igst);
    }
    const half = roundDiv(taxable * gstRateBp, 20_000);
    return line(gross, discount, taxable, half, half, 0);
  }

  const taxable = roundDiv(net * 10_000, 10_000 + gstRateBp);
  const tax = net - taxable;
  if (interstate) return line(gross, discount, taxable, 0, 0, tax);
  const sgst = Math.floor(tax / 2);
  return line(gross, discount, taxable, tax - sgst, sgst, 0);
}

function line(
  gross: Paise,
  discount: Paise,
  taxable: Paise,
  cgst: Paise,
  sgst: Paise,
  igst: Paise,
): LineTax {
  const tax = cgst + sgst + igst;
  return {
    grossPaise: gross,
    discountPaise: discount,
    taxablePaise: taxable,
    cgstPaise: cgst,
    sgstPaise: sgst,
    igstPaise: igst,
    taxPaise: tax,
    totalPaise: taxable + tax,
  };
}

export interface InvoiceTotals {
  grossPaise: Paise;
  discountPaise: Paise;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  taxPaise: Paise;
  /** taxable + tax, before round-off */
  subtotalPaise: Paise;
  /** grand − subtotal; positive when rounded up */
  roundOffPaise: Paise;
  grandTotalPaise: Paise;
}

export function computeTotals(lines: readonly LineTax[], roundOff: boolean): InvoiceTotals {
  const t = {
    grossPaise: 0,
    discountPaise: 0,
    taxablePaise: 0,
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 0,
  };
  for (const l of lines) {
    t.grossPaise += l.grossPaise;
    t.discountPaise += l.discountPaise;
    t.taxablePaise += l.taxablePaise;
    t.cgstPaise += l.cgstPaise;
    t.sgstPaise += l.sgstPaise;
    t.igstPaise += l.igstPaise;
  }
  const tax = t.cgstPaise + t.sgstPaise + t.igstPaise;
  const subtotal = assertPaise(t.taxablePaise + tax, "subtotal");
  const grand = roundOff ? roundDiv(subtotal, 100) * 100 : subtotal;
  return {
    ...t,
    taxPaise: tax,
    subtotalPaise: subtotal,
    roundOffPaise: grand - subtotal,
    grandTotalPaise: grand,
  };
}

/** Group taxable value and tax by HSN + rate (the HSN summary printed on invoices). */
export interface HsnSummaryRow {
  hsn: string;
  gstRateBp: BasisPoints;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
}

export function hsnSummary(
  lines: ReadonlyArray<LineTax & { hsn: string; gstRateBp: BasisPoints }>,
): HsnSummaryRow[] {
  const map = new Map<string, HsnSummaryRow>();
  for (const l of lines) {
    const key = `${l.hsn}|${l.gstRateBp}`;
    const row = map.get(key) ?? {
      hsn: l.hsn,
      gstRateBp: l.gstRateBp,
      taxablePaise: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
    };
    row.taxablePaise += l.taxablePaise;
    row.cgstPaise += l.cgstPaise;
    row.sgstPaise += l.sgstPaise;
    row.igstPaise += l.igstPaise;
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) =>
    a.hsn === b.hsn ? a.gstRateBp - b.gstRateBp : a.hsn.localeCompare(b.hsn),
  );
}
