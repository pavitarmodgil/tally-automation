/**
 * Receivables maths (collections, not accounting).
 *
 * balance = opening + approved invoices − confirmed receipts ± adjustments
 * Receipts settle the invoices they were explicitly allocated to first; anything left
 * (and other credits) settles the oldest open items first (FIFO by due date).
 * Ageing buckets by days past due as of a date: not due · 1–30 · 31–60 · 60+.
 */
import { addDays, daysBetween, type IsoDate } from "./dates.ts";
import type { Paise } from "./money.ts";

export interface ReceivableInvoice {
  id: string;
  number: string;
  date: IsoDate;
  dueDate: IsoDate;
  amountPaise: Paise;
}

export interface ReceivableReceipt {
  id: string;
  date: IsoDate;
  amountPaise: Paise;
  allocations: ReadonlyArray<{ invoiceId: string; amountPaise: Paise }>;
}

export interface ReceivableAdjustment {
  id: string;
  date: IsoDate;
  /** Positive increases what the customer owes; negative reduces it. */
  amountPaise: Paise;
  reason?: string;
}

export interface ReceivablesInput {
  openingBalancePaise: Paise;
  openingDate: IsoDate;
  invoices: readonly ReceivableInvoice[];
  receipts: readonly ReceivableReceipt[];
  adjustments: readonly ReceivableAdjustment[];
  asOf: IsoDate;
}

export type OpenItemKind = "opening" | "invoice" | "adjustment";

export interface OpenItem {
  id: string;
  kind: OpenItemKind;
  number: string;
  date: IsoDate;
  dueDate: IsoDate;
  amountPaise: Paise;
  settledPaise: Paise;
  openPaise: Paise;
  daysPastDue: number;
}

export interface Ageing {
  notDuePaise: Paise;
  d1to30Paise: Paise;
  d31to60Paise: Paise;
  d60plusPaise: Paise;
}

export interface ReceivablesSummary {
  balancePaise: Paise;
  overduePaise: Paise;
  ageing: Ageing;
  /** Items with something still open, oldest first. */
  openItems: OpenItem[];
  /** Credit not yet matched to any debit (advance payment). */
  unallocatedCreditPaise: Paise;
  oldestOverdueDays: number;
}

interface Debit {
  id: string;
  kind: OpenItemKind;
  number: string;
  date: IsoDate;
  dueDate: IsoDate;
  amountPaise: Paise;
  settledPaise: Paise;
}

function byDue(a: Debit, b: Debit): number {
  if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return a.number.localeCompare(b.number, "en", { numeric: true });
}

export function computeReceivables(input: ReceivablesInput): ReceivablesSummary {
  const debits: Debit[] = [];
  let looseCredit = 0;

  if (input.openingBalancePaise > 0) {
    debits.push({
      id: "opening",
      kind: "opening",
      number: "Opening balance",
      date: input.openingDate,
      dueDate: input.openingDate,
      amountPaise: input.openingBalancePaise,
      settledPaise: 0,
    });
  } else {
    looseCredit += -input.openingBalancePaise;
  }
  for (const inv of input.invoices) {
    debits.push({ ...inv, kind: "invoice", settledPaise: 0 });
  }
  for (const adj of input.adjustments) {
    if (adj.amountPaise > 0) {
      debits.push({
        id: adj.id,
        kind: "adjustment",
        number: "Adjustment",
        date: adj.date,
        dueDate: adj.date,
        amountPaise: adj.amountPaise,
        settledPaise: 0,
      });
    } else {
      looseCredit += -adj.amountPaise;
    }
  }
  debits.sort(byDue);
  const byId = new Map(debits.map((d) => [d.id, d]));

  // 1. Explicit allocations.
  for (const r of input.receipts) {
    let remaining = r.amountPaise;
    for (const a of r.allocations) {
      const target = byId.get(a.invoiceId);
      if (!target || a.amountPaise <= 0) continue;
      const take = Math.min(a.amountPaise, remaining, target.amountPaise - target.settledPaise);
      target.settledPaise += take;
      remaining -= take;
    }
    looseCredit += remaining;
  }

  // 2. FIFO for everything else.
  for (const d of debits) {
    if (looseCredit <= 0) break;
    const take = Math.min(looseCredit, d.amountPaise - d.settledPaise);
    d.settledPaise += take;
    looseCredit -= take;
  }

  const ageing: Ageing = { notDuePaise: 0, d1to30Paise: 0, d31to60Paise: 0, d60plusPaise: 0 };
  const openItems: OpenItem[] = [];
  let oldestOverdueDays = 0;
  for (const d of debits) {
    const open = d.amountPaise - d.settledPaise;
    if (open <= 0) continue;
    const daysPastDue = daysBetween(d.dueDate, input.asOf);
    if (daysPastDue <= 0) ageing.notDuePaise += open;
    else if (daysPastDue <= 30) ageing.d1to30Paise += open;
    else if (daysPastDue <= 60) ageing.d31to60Paise += open;
    else ageing.d60plusPaise += open;
    if (daysPastDue > oldestOverdueDays) oldestOverdueDays = daysPastDue;
    openItems.push({ ...d, openPaise: open, daysPastDue });
  }
  const totalDebit = debits.reduce((s, d) => s + d.amountPaise, 0);
  const totalCredit =
    input.receipts.reduce((s, r) => s + r.amountPaise, 0) +
    Math.max(0, -input.openingBalancePaise) +
    input.adjustments.reduce((s, a) => s + Math.max(0, -a.amountPaise), 0);
  return {
    balancePaise: totalDebit - totalCredit,
    overduePaise: ageing.d1to30Paise + ageing.d31to60Paise + ageing.d60plusPaise,
    ageing,
    openItems,
    unallocatedCreditPaise: looseCredit,
    oldestOverdueDays,
  };
}

/** Suggest how to allocate a new payment: oldest open invoices first. */
export function suggestAllocation(
  openItems: readonly OpenItem[],
  amountPaise: Paise,
): Array<{ invoiceId: string; number: string; amountPaise: Paise }> {
  const out: Array<{ invoiceId: string; number: string; amountPaise: Paise }> = [];
  let left = amountPaise;
  for (const item of openItems) {
    if (left <= 0) break;
    if (item.kind !== "invoice") continue;
    const take = Math.min(left, item.openPaise);
    out.push({ invoiceId: item.id, number: item.number, amountPaise: take });
    left -= take;
  }
  return out;
}

export function dueDateFor(invoiceDate: IsoDate, creditDays: number): IsoDate {
  return addDays(invoiceDate, Math.max(0, Math.trunc(creditDays)));
}

export interface CreditHoldRule {
  overdueDaysThreshold: number;
  creditLimitPaise?: Paise | undefined;
}

/** The system only *suggests* a credit hold; staff set the flag. */
export function suggestCreditHold(
  summary: Pick<ReceivablesSummary, "oldestOverdueDays" | "balancePaise">,
  rule: CreditHoldRule,
): { suggest: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (rule.overdueDaysThreshold > 0 && summary.oldestOverdueDays > rule.overdueDaysThreshold) {
    reasons.push(`Overdue for ${summary.oldestOverdueDays} days`);
  }
  if (rule.creditLimitPaise !== undefined && summary.balancePaise > rule.creditLimitPaise) {
    reasons.push("Balance is above the credit limit");
  }
  return { suggest: reasons.length > 0, reasons };
}
