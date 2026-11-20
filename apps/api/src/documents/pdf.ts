/**
 * Invoice PDF (pdfkit) from the same InvoiceDocument as the HTML. Embeds Noto Sans
 * (SIL OFL, apps/api/assets/fonts) so ₹ renders on every viewer.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import {
  bpToPercent,
  formatINR,
  formatIsoDate,
  formatOrderNumber,
  type InvoiceDocument,
} from "@tally/core";

const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../assets/fonts");
const REGULAR = path.join(FONT_DIR, "NotoSans-Regular.ttf");
const BOLD = path.join(FONT_DIR, "NotoSans-Bold.ttf");

const INK = "#1c1b19";
const MUTED = "#5d5a54";
const LINE = "#d9d4ca";
const ACCENT = "#0f5c5a";

export function renderInvoicePdf(doc: InvoiceDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({
      size: "A4",
      margin: 36,
      info: {
        Title: `${doc.title} ${doc.number ?? formatOrderNumber(doc.orderNumber)}`,
        Author: doc.supplier.name,
      },
    });
    const chunks: Buffer[] = [];
    pdf.on("data", (c: Buffer) => chunks.push(c));
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
    pdf.registerFont("R", REGULAR);
    pdf.registerFont("B", BOLD);

    const left = 36;
    const right = pdf.page.width - 36;
    const width = right - left;

    // Header
    pdf
      .fillColor(INK)
      .font("B")
      .fontSize(16)
      .text(doc.supplier.name, left, 36, { width: width / 2 });
    pdf
      .font("R")
      .fontSize(9)
      .fillColor(MUTED)
      .text(doc.supplier.address, { width: width / 2 });
    if (doc.supplier.gstin) pdf.fillColor(INK).text(`GSTIN ${doc.supplier.gstin}`);
    pdf.text(`State: ${doc.supplier.stateName} (${doc.supplier.stateCode})`);
    const headerBottom = pdf.y;
    pdf
      .font("B")
      .fontSize(16)
      .fillColor(ACCENT)
      .text(doc.title, left + width / 2, 36, { width: width / 2, align: "right" });
    pdf.font("R").fontSize(9).fillColor(INK);
    const meta = [
      doc.number ? `Invoice no. ${doc.number}` : "",
      doc.date ? `Date: ${formatIsoDate(doc.date)}` : "",
      doc.dueDate ? `Due: ${formatIsoDate(doc.dueDate)}` : "",
      `Order ${formatOrderNumber(doc.orderNumber)}`,
    ].filter(Boolean);
    for (const m of meta)
      pdf.text(m, left + width / 2, pdf.y, { width: width / 2, align: "right" });
    let y = Math.max(headerBottom, pdf.y) + 6;
    pdf.moveTo(left, y).lineTo(right, y).lineWidth(1.5).strokeColor(INK).stroke();
    y += 8;

    if (doc.banner) {
      pdf.rect(left, y, width, 26).fillAndStroke("#fef3c7", "#b45309");
      pdf
        .fillColor("#78350f")
        .fontSize(9)
        .text(doc.banner, left + 6, y + 7, { width: width - 12 });
      y += 34;
    }

    // Parties
    pdf.fillColor(MUTED).fontSize(8).text("BILL TO", left, y);
    pdf.text("SUPPLY", left + width / 2, y);
    y += 11;
    pdf
      .fillColor(INK)
      .font("B")
      .fontSize(10)
      .text(doc.recipient.name, left, y, { width: width / 2 - 10 });
    pdf.font("R").fontSize(9);
    if (doc.recipient.address) pdf.text(doc.recipient.address, { width: width / 2 - 10 });
    pdf.text(doc.recipient.gstin ? `GSTIN ${doc.recipient.gstin}` : "Unregistered", {
      width: width / 2 - 10,
    });
    const partyBottom = pdf.y;
    pdf.text(
      `Place of supply: ${doc.placeOfSupply.name} (${doc.placeOfSupply.code})`,
      left + width / 2,
      y,
      { width: width / 2 },
    );
    pdf.text(`Reverse charge: ${doc.reverseCharge}`, left + width / 2, pdf.y, { width: width / 2 });
    pdf.text(
      doc.interstate ? "IGST (inter-state)" : "CGST + SGST (intra-state)",
      left + width / 2,
      pdf.y,
      { width: width / 2 },
    );
    y = Math.max(partyBottom, pdf.y) + 10;

    // Table
    const taxCols = doc.interstate ? ["IGST"] : ["CGST", "SGST"];
    const cols = [
      { h: "#", w: 18, a: "left" as const },
      { h: "Description", w: 0, a: "left" as const },
      { h: "HSN", w: 40, a: "left" as const },
      { h: "Qty", w: 50, a: "right" as const },
      { h: doc.ratesIncludeTax ? "Rate (incl.)" : "Rate", w: 62, a: "right" as const },
      { h: "Taxable", w: 66, a: "right" as const },
      { h: "GST", w: 30, a: "right" as const },
      ...taxCols.map((h) => ({ h, w: 56, a: "right" as const })),
      { h: "Amount", w: 66, a: "right" as const },
    ];
    const fixed = cols.reduce((s, c) => s + c.w, 0);
    cols[1]!.w = width - fixed;
    const drawRow = (cells: string[], bold: boolean) => {
      pdf
        .font(bold ? "B" : "R")
        .fontSize(8)
        .fillColor(bold ? MUTED : INK);
      let x = left;
      let h = 0;
      cells.forEach((cell, i) => {
        const c = cols[i]!;
        h = Math.max(h, pdf.heightOfString(cell, { width: c.w - 4 }));
        pdf.text(cell, x + 2, y, { width: c.w - 4, align: c.a });
        x += c.w;
      });
      y += h + 5;
      pdf
        .moveTo(left, y - 2)
        .lineTo(right, y - 2)
        .lineWidth(0.5)
        .strokeColor(LINE)
        .stroke();
    };
    drawRow(
      cols.map((c) => c.h),
      true,
    );
    for (const l of doc.lines) {
      if (y > pdf.page.height - 160) {
        pdf.addPage();
        y = 36;
      }
      drawRow(
        [
          String(l.sn),
          l.discountBp ? `${l.description} (disc. ${bpToPercent(l.discountBp)}%)` : l.description,
          l.hsn,
          `${l.qty} ${l.unit}`,
          formatINR(l.ratePaise),
          formatINR(l.taxablePaise),
          `${bpToPercent(l.gstRateBp)}%`,
          ...(doc.interstate
            ? [formatINR(l.igstPaise)]
            : [formatINR(l.cgstPaise), formatINR(l.sgstPaise)]),
          formatINR(l.totalPaise),
        ],
        false,
      );
    }

    // Totals
    y += 6;
    const t = doc.totals;
    const totals: Array<[string, number, boolean]> = [
      ["Taxable value", t.taxablePaise, false],
      ...(doc.interstate
        ? ([["IGST", t.igstPaise, false]] as Array<[string, number, boolean]>)
        : ([
            ["CGST", t.cgstPaise, false],
            ["SGST", t.sgstPaise, false],
          ] as Array<[string, number, boolean]>)),
      ...(t.roundOffPaise
        ? ([["Round off", t.roundOffPaise, false]] as Array<[string, number, boolean]>)
        : []),
      ["Total", t.grandTotalPaise, true],
    ];
    for (const [label, value, bold] of totals) {
      pdf
        .font(bold ? "B" : "R")
        .fontSize(bold ? 11 : 9)
        .fillColor(INK);
      pdf.text(label, right - 220, y, { width: 110 });
      pdf.text(formatINR(value), right - 110, y, { width: 110, align: "right" });
      y += bold ? 16 : 13;
    }
    pdf
      .font("R")
      .fontSize(9)
      .fillColor(INK)
      .text(doc.amountInWords, left, y + 4, { width });
    y = pdf.y + 10;
    if (doc.terms) pdf.fillColor(MUTED).fontSize(8).text(doc.terms, left, y, { width });
    if (doc.copyNote)
      pdf
        .fillColor(MUTED)
        .fontSize(8)
        .text(doc.copyNote, left, pdf.y + 2, { width });
    y = pdf.y + 30;
    pdf.fillColor(INK).fontSize(9).text(doc.signatoryLine, left, y, { width, align: "right" });
    pdf.text(
      `${doc.signatoryName ? `${doc.signatoryName} · ` : ""}Authorised signatory`,
      left,
      pdf.y + 24,
      { width, align: "right" },
    );

    if (doc.cancelled) {
      pdf.save().rotate(-20, { origin: [pdf.page.width / 2, pdf.page.height / 2] });
      pdf
        .font("B")
        .fontSize(80)
        .fillColor("#b91c1c")
        .opacity(0.15)
        .text("CANCELLED", 60, pdf.page.height / 2 - 40, {
          width: pdf.page.width - 120,
          align: "center",
        });
      pdf.restore();
    }
    pdf.end();
  });
}
