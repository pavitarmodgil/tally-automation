/**
 * Invoice rendering. HTML (customer and admin views, A4 and narrow thermal) and the
 * PDF both come from the core InvoiceDocument, which comes from the order snapshot.
 */
import { buildInvoiceDocument, formatOrderNumber, type InvoiceDocument } from "@tally/core";
import type { OrderDoc } from "../db/collections.ts";
import type { Settings } from "../settings.ts";
import { date, h, money, page, pct } from "./html.ts";

export function invoiceDocument(order: OrderDoc, settings: Settings): InvoiceDocument {
  return buildInvoiceDocument({
    supplier: {
      name: settings.business.name,
      address: settings.business.address,
      gstin: settings.business.gstin,
      stateCode: settings.business.stateCode ?? "",
      phone: settings.business.phone,
    },
    recipient: {
      name: order.customer.displayName,
      address: order.customer.address,
      gstin: order.customer.gstin,
      stateCode: order.customer.stateCode,
      registrationType: order.customer.registrationType,
    },
    orderNumber: order.number,
    invoiceNumber: order.invoice?.number,
    invoiceDate: order.invoice?.date,
    dueDate: order.invoice?.dueDate,
    pricing: order.pricing,
    mode: settings.accounting.mode,
    eInvoiceApplies: settings.invoicing.eInvoiceApplies,
    status: order.status,
    terms: settings.invoicing.terms,
    signatoryName: settings.invoicing.signatoryName,
  });
}

export function invoiceFilename(order: OrderDoc): string {
  return `${(order.invoice?.number ?? `order-${order.number}`).replace(/\//g, "-")}.pdf`;
}

export function renderInvoiceHtml(
  doc: InvoiceDocument,
  options: { narrow?: boolean; pdfHref?: string | undefined } = {},
): string {
  const tax = doc.interstate
    ? `<th class="num">IGST</th>`
    : `<th class="num">CGST</th><th class="num">SGST</th>`;
  const rows = doc.lines
    .map(
      (l) => `<tr>
<td>${l.sn}</td>
<td>${h(l.description)}<div class="muted wide-only">HSN ${h(l.hsn)}</div></td>
<td class="num">${l.qty} ${h(l.unit)}</td>
<td class="num">${money(l.ratePaise)}</td>
<td class="num wide-only">${l.discountBp ? pct(l.discountBp) : "—"}</td>
<td class="num">${money(l.taxablePaise)}</td>
<td class="num wide-only">${pct(l.gstRateBp)}</td>
${doc.interstate ? `<td class="num">${money(l.igstPaise)}</td>` : `<td class="num">${money(l.cgstPaise)}</td><td class="num">${money(l.sgstPaise)}</td>`}
<td class="num">${money(l.totalPaise)}</td>
</tr>`,
    )
    .join("\n");
  const hsn = doc.hsnSummary
    .map(
      (r) =>
        `<tr><td>${h(r.hsn)}</td><td class="num">${pct(r.gstRateBp)}</td><td class="num">${money(r.taxablePaise)}</td>${
          doc.interstate
            ? `<td class="num">${money(r.igstPaise)}</td>`
            : `<td class="num">${money(r.cgstPaise)}</td><td class="num">${money(r.sgstPaise)}</td>`
        }</tr>`,
    )
    .join("");
  const t = doc.totals;
  const body = `
${options.pdfHref ? `<div class="toolbar"><a href="${h(options.pdfHref)}">Download PDF</a></div>` : ""}
<header class="head">
  <div>
    <h1>${h(doc.supplier.name)}</h1>
    <div class="muted">${h(doc.supplier.address)}</div>
    ${doc.supplier.gstin ? `<div>GSTIN <span class="mono">${h(doc.supplier.gstin)}</span></div>` : ""}
    <div>State: ${h(doc.supplier.stateName)} (${h(doc.supplier.stateCode)})</div>
    ${doc.supplier.phone ? `<div>Phone: ${h(doc.supplier.phone)}</div>` : ""}
  </div>
  <div class="title">
    <h1>${h(doc.title)}</h1>
    ${doc.number ? `<div>Invoice no. <strong class="num-doc">${h(doc.number)}</strong></div>` : ""}
    ${doc.date ? `<div>Date: ${date(doc.date)}</div>` : ""}
    ${doc.dueDate ? `<div>Due: ${date(doc.dueDate)}</div>` : ""}
    <div>Order ${h(formatOrderNumber(doc.orderNumber))}</div>
  </div>
</header>
${doc.banner ? `<div class="banner" role="note">${h(doc.banner)}</div>` : ""}
<section class="grid">
  <div class="box">
    <h3>Bill to</h3>
    <strong>${h(doc.recipient.name)}</strong>
    ${doc.recipient.address ? `<div>${h(doc.recipient.address)}</div>` : ""}
    <div>${doc.recipient.gstin ? `GSTIN <span class="mono">${h(doc.recipient.gstin)}</span>` : "Unregistered"}</div>
  </div>
  <div class="box">
    <h3>Supply</h3>
    <div class="kv">
      <span>Place of supply</span><span>${h(doc.placeOfSupply.name)} (${h(doc.placeOfSupply.code)})</span>
      <span>Reverse charge</span><span>${h(doc.reverseCharge)}</span>
      <span>Tax type</span><span>${doc.interstate ? "IGST (inter-state)" : "CGST + SGST (intra-state)"}</span>
    </div>
  </div>
</section>
<div class="scroll">
<table>
<thead><tr><th>#</th><th>Description</th><th class="num">Qty</th><th class="num">Rate${doc.ratesIncludeTax ? " (incl. GST)" : ""}</th><th class="num wide-only">Disc.</th><th class="num">Taxable</th><th class="num wide-only">GST</th>${tax}<th class="num">Amount</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</div>
<table class="totals">
<tbody>
<tr><td>Taxable value</td><td class="num">${money(t.taxablePaise)}</td></tr>
${doc.interstate ? `<tr><td>IGST</td><td class="num">${money(t.igstPaise)}</td></tr>` : `<tr><td>CGST</td><td class="num">${money(t.cgstPaise)}</td></tr><tr><td>SGST</td><td class="num">${money(t.sgstPaise)}</td></tr>`}
${t.roundOffPaise ? `<tr><td>Round off</td><td class="num">${money(t.roundOffPaise)}</td></tr>` : ""}
<tr class="grand"><td>Total</td><td class="num">${money(t.grandTotalPaise)}</td></tr>
</tbody>
</table>
<p class="words">${h(doc.amountInWords)}</p>
<h2 class="wide-only">HSN summary</h2>
<table class="wide-only">
<thead><tr><th>HSN</th><th class="num">Rate</th><th class="num">Taxable</th>${doc.interstate ? `<th class="num">IGST</th>` : `<th class="num">CGST</th><th class="num">SGST</th>`}</tr></thead>
<tbody>${hsn}</tbody>
</table>
${doc.terms ? `<p class="footer">${h(doc.terms)}</p>` : ""}
${doc.copyNote ? `<p class="footer">${h(doc.copyNote)}</p>` : ""}
<div class="sign">
  <div>${h(doc.signatoryLine)}</div>
  <div class="line">${doc.signatoryName ? `${h(doc.signatoryName)} · ` : ""}Authorised signatory</div>
</div>`;
  return page(`${doc.title} ${doc.number ?? formatOrderNumber(doc.orderNumber)}`, body, {
    narrow: options.narrow,
    watermark: doc.cancelled ? "CANCELLED" : undefined,
  });
}
