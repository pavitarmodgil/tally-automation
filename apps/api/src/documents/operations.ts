/**
 * Warehouse and collections documents: packing slip, daily picking summary, customer statement.
 */
import {
  formatOrderNumber,
  formatPhone,
  type IsoDate,
  type Paise,
  type ReceivablesSummary,
} from "@tally/core";
import type { AdjustmentDoc, CustomerDoc, OrderDoc, ReceiptDoc } from "../db/collections.ts";
import type { Settings } from "../settings.ts";
import { date, h, money, page } from "./html.ts";

export function renderSlip(order: OrderDoc, settings: Settings, phone?: string): string {
  const rows = order.pricing.lines
    .map(
      (l) =>
        `<tr><td class="tick"><span class="check"></span></td><td>${h(l.displayName)}<div class="muted">${h(l.tallyName)}</div></td><td class="num"><strong>${l.qty}</strong> ${h(l.unit)}</td></tr>`,
    )
    .join("");
  return page(
    `Slip ${formatOrderNumber(order.number)}`,
    `<header class="head"><div><h1>Packing slip</h1><div class="muted">${h(settings.business.name)}</div></div>
<div class="title"><h1>${h(formatOrderNumber(order.number))}</h1>${order.invoice ? `<div class="num-doc">${h(order.invoice.number)}</div>` : ""}<div>${date(order.invoice?.date)}</div></div></header>
<section class="grid"><div class="box"><h3>Deliver to</h3><strong>${h(order.customer.displayName)}</strong>${order.customer.address ? `<div>${h(order.customer.address)}</div>` : ""}${phone ? `<div>${h(formatPhone(phone))}</div>` : ""}</div>
<div class="box"><h3>Delivery</h3><div class="kv"><span>Requested</span><span>${order.requestedDate ? date(order.requestedDate) : "As soon as possible"}</span><span>Lines</span><span>${order.pricing.lines.length}</span></div></div></section>
${order.customerNote ? `<p class="note"><strong>Customer note:</strong> ${h(order.customerNote)}</p>` : ""}
${order.internalNote ? `<p class="note"><strong>Internal note:</strong> ${h(order.internalNote)}</p>` : ""}
<table><thead><tr><th class="tick"><span class="sr-only">Packed</span></th><th>Item</th><th class="num">Qty</th></tr></thead><tbody>${rows}</tbody></table>
<div class="sign"><div class="line">Packed by</div></div>`,
  );
}

export interface PickingRow {
  itemId: string;
  displayName: string;
  tallyName: string;
  unit: string;
  qty: number;
  orders: number;
}

export function pickingRows(orders: OrderDoc[]): PickingRow[] {
  const map = new Map<string, PickingRow>();
  for (const o of orders) {
    for (const l of o.pricing.lines) {
      const row = map.get(l.itemId) ?? {
        itemId: l.itemId,
        displayName: l.displayName,
        tallyName: l.tallyName,
        unit: l.unit,
        qty: 0,
        orders: 0,
      };
      row.qty += l.qty;
      row.orders += 1;
      map.set(l.itemId, row);
    }
  }
  return [...map.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export function renderPicking(day: IsoDate, orders: OrderDoc[], settings: Settings): string {
  const rows = pickingRows(orders)
    .map(
      (r) =>
        `<tr><td class="tick"><span class="check"></span></td><td>${h(r.displayName)}<div class="muted">${h(r.tallyName)}</div></td><td class="num"><strong>${r.qty}</strong> ${h(r.unit)}</td><td class="num">${r.orders}</td></tr>`,
    )
    .join("");
  const list = orders
    .map(
      (o) =>
        `<li>${h(formatOrderNumber(o.number))} · ${h(o.customer.displayName)}${o.requestedDate ? ` · for ${date(o.requestedDate)}` : ""}</li>`,
    )
    .join("");
  return page(
    `Picking ${day}`,
    `<header class="head"><div><h1>Picking summary</h1><div class="muted">${h(settings.business.name)}</div></div><div class="title"><h1>${date(day)}</h1><div>${orders.length} orders</div></div></header>
${orders.length === 0 ? `<p>No approved orders are waiting to be packed.</p>` : `<table><thead><tr><th class="tick"><span class="sr-only">Packed</span></th><th>Item</th><th class="num">Total qty</th><th class="num">Orders</th></tr></thead><tbody>${rows}</tbody></table><h2>Orders included</h2><ul>${list}</ul>`}`,
  );
}

export interface StatementEntry {
  date: IsoDate;
  label: string;
  debitPaise: Paise;
  creditPaise: Paise;
}

export function statementEntries(
  customer: CustomerDoc,
  orders: OrderDoc[],
  receipts: ReceiptDoc[],
  adjustments: AdjustmentDoc[],
): StatementEntry[] {
  const out: StatementEntry[] = [];
  if (customer.openingBalancePaise) {
    out.push({
      date: customer.openingBalanceDate,
      label: "Opening balance",
      debitPaise: Math.max(0, customer.openingBalancePaise),
      creditPaise: Math.max(0, -customer.openingBalancePaise),
    });
  }
  for (const o of orders) {
    if (!o.invoice) continue;
    out.push({
      date: o.invoice.date,
      label: `Invoice ${o.invoice.number}`,
      debitPaise: o.pricing.totals.grandTotalPaise,
      creditPaise: 0,
    });
  }
  for (const r of receipts) {
    out.push({
      date: r.date,
      label: `Receipt ${r.number ?? ""} (${r.mode.replace("_", " ")}${r.reference ? ` ${r.reference}` : ""})`,
      debitPaise: 0,
      creditPaise: r.amountPaise,
    });
  }
  for (const a of adjustments) {
    out.push({
      date: a.date,
      label: `Adjustment: ${a.reason}`,
      debitPaise: Math.max(0, a.amountPaise),
      creditPaise: Math.max(0, -a.amountPaise),
    });
  }
  return out.sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1));
}

export function renderStatement(
  customer: CustomerDoc,
  entries: StatementEntry[],
  summary: ReceivablesSummary,
  settings: Settings,
  asOf: IsoDate,
): string {
  let running = 0;
  const rows = entries
    .map((e) => {
      running += e.debitPaise - e.creditPaise;
      return `<tr><td>${date(e.date)}</td><td>${h(e.label)}</td><td class="num">${e.debitPaise ? money(e.debitPaise) : ""}</td><td class="num">${e.creditPaise ? money(e.creditPaise) : ""}</td><td class="num">${money(running)}</td></tr>`;
    })
    .join("");
  const a = summary.ageing;
  return page(
    `Statement ${customer.displayName}`,
    `<header class="head"><div><h1>${h(settings.business.name)}</h1><div class="muted">${h(settings.business.address)}</div></div><div class="title"><h1>Statement of account</h1><div>As of ${date(asOf)}</div></div></header>
<section class="grid"><div class="box"><h3>Customer</h3><strong>${h(customer.displayName)}</strong>${customer.gstin ? `<div class="mono">${h(customer.gstin)}</div>` : ""}<div>Credit: ${customer.creditDays} days</div></div>
<div class="box"><h3>Balance</h3><div class="kv"><span>Outstanding</span><strong class="num">${money(summary.balancePaise)}</strong><span>Overdue</span><span class="num">${money(summary.overduePaise)}</span></div></div></section>
<div class="scroll"><table><thead><tr><th>Date</th><th>Particulars</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead><tbody>${rows || `<tr><td colspan="5">No transactions yet.</td></tr>`}</tbody></table></div>
<h2>Ageing</h2>
<table><thead><tr><th class="num">Not due</th><th class="num">1–30 days</th><th class="num">31–60 days</th><th class="num">60+ days</th></tr></thead>
<tbody><tr><td class="num">${money(a.notDuePaise)}</td><td class="num">${money(a.d1to30Paise)}</td><td class="num">${money(a.d31to60Paise)}</td><td class="num">${money(a.d60plusPaise)}</td></tr></tbody></table>`,
  );
}
