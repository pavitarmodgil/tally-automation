# Invoicing and GST

How the app prices orders, computes GST, numbers documents and prints invoices, and what it deliberately leaves to Tally and the CA. It is not tax advice: the owner confirms these choices with their CA (`docs/OWNER_CHECKLIST.md` §7).

## One snapshot, three outputs

When an order is placed, the **server** prices it. Customer-specific price, then price list, then base price; MOQ, step, stock and minimum order value are checked; tax and totals are computed. The result is stored as the order's pricing snapshot. The invoice HTML, the invoice PDF and the Tally voucher are all rendered from that one snapshot, so they always agree to the paisa. Prices sent by a browser are ignored; a changed price returns "prices changed" (409) and the customer confirms again (ADR 0008, rule zero in the build brief).

All money is integer **paise**, and rates are integer **basis points** (5% = 500). Rounding is half away from zero at fixed points only, so there is no floating-point drift (`packages/core/src/money.ts`).

## Invoice particulars

The A4 tax invoice (`apps/api/src/documents/invoice.ts`, sample in `docs/QUALITY_REPORT.md` § Print) shows:

- **Supplier:** name, address, GSTIN, state name and code, phone (Settings → Business).
- **Document:** "Tax Invoice", invoice number, invoice date, due date (from the customer's credit days), order number.
- **Recipient:** name, address, GSTIN, or "Unregistered" with the state.
- **Supply:** place of supply (state name and code), reverse charge "No", and the tax type (CGST + SGST intra-state, or IGST inter-state).
- **Lines:** description, HSN, quantity and unit, rate, discount, taxable value, GST rate, CGST and SGST (or IGST), and line amount.
- **Totals:** taxable value, each tax, round-off, grand total, and the amount in words (Indian numbering, "Rupees … Only").
- **HSN summary:** taxable value and tax per HSN and rate.
- **Footer:** terms (Settings → Invoicing), "For <business>", and the authorised signatory line.

The narrow (80 mm) layout carries the same particulars in one column, without the HSN summary.

Document titles:

| Situation | Title |
|---|---|
| Not approved yet | "Order summary", with a banner that prices are as quoted |
| Approved, accounting mode `tally` | "Tax Invoice", with the note "Copy of the sales voucher recorded in our books" |
| Approved, mode `none` | "Tax Invoice" |
| Approved, mode `none`, Settings → Invoicing → "e-invoicing applies" on | "Order confirmation", with a banner that it is not a tax invoice and the IRN invoice is issued separately |

## Numbering

- The format comes from Settings → Invoicing, for example `{prefix}/{fy}/{seq:0000}` → `TA/25-26/0007`. Tokens: `{prefix}`, `{fy}` (`25-26`), `{fyfull}` (`2025-26`), `{seq}` with zero padding.
- The GST rule (CGST Rules, rule 46(b)) is enforced when the format is saved: **at most 16 characters**; letters, digits, `-` and `/` only; unique within the financial year. The check renders the widest number the format must support (99,999 per year).
- **The number is allocated at approval, not when the order is placed.** Rejected or cancelled orders never consume one. The per-FY counter is incremented in the same MongoDB transaction that approves the order; an aborted approval rolls it back, so numbers have **no gaps**. Parallel approvals of one order produce exactly one number (`apps/api/test/orders.test.ts`).
- The financial year runs 1 April to 31 March, using the **IST** date. An order approved at 23:30 IST on 31 March belongs to the old year.
- Receipts have their own prefix, format and per-FY counter.

## CGST + SGST or IGST

- **Intra-state** (customer's state = the business's state): CGST and SGST, each half the rate. CGST = SGST by construction.
- **Inter-state** (different states): IGST at the full rate.

The customer's state comes from their GSTIN's first two digits. If they have no GSTIN, it comes from the state chosen on the customer record, which is required for unregistered customers. The app refuses a GSTIN whose state code disagrees with the chosen state, and checks every GSTIN's mod-36 check digit.

## Exclusive and inclusive prices

Settings → Business → "Prices are":

- **Before GST** (default): taxable value = rate × qty − discount, and tax is added on top.
- **Including GST:** the line total is exactly rate × qty − discount. The taxable value is backed out as `round(total × 100 / (100 + rate))` and the tax is the remainder. With an odd paisa of tax, CGST takes the extra paisa. The invoice still shows the ex-tax rate per line, as Tally expects.

Line discounts (basis points) reduce the taxable value. Applying them needs the discount permission (manager and above).

## Round-off

With Settings → Invoicing → round-off on (the default), the invoice total is rounded to the nearest rupee, half away from zero. The difference (never more than 50 paise either way) is shown as "Round off" and posted to the round-off ledger in Tally. Turn it off for paisa-exact totals.

## Receipts, balances and ageing

- Receipts (cash, UPI, cheque, bank transfer) are allocated to the customer's invoices **oldest first**; anything left over sits on account.
- A customer's "I've paid" with a UTR creates a pending receipt. It doesn't count until staff confirm it.
- Balances and ageing (not due, 1–30, 31–60, 60+ days past due) are computed from invoices, receipts and adjustments.
- Adjustments (manager and above, with a reason, audited) correct balances without touching invoices.

## E-invoicing (IRN)

Businesses above the e-invoicing turnover threshold must report each B2B invoice to the Invoice Registration Portal and print the IRN and QR on the invoice. The threshold was **₹5 crore** aggregate turnover in any financial year since 2017-18, under the notification effective 1 August 2023. **Confirm the current rule with your CA**; it has been lowered in steps before.

- The app does **not** generate IRNs.
- In `tally` mode, use TallyPrime's own e-invoicing, which works on the voucher the app posted.
- In `none` mode with e-invoicing on, the app labels its document "Order confirmation" so it's never mistaken for the tax invoice.

## What the app deliberately does not do

These stay with Tally, the CA, or a GSP:

- double-entry bookkeeping beyond posting the sales and receipt vouchers;
- GST return filing (GSTR-1, GSTR-3B), IRN generation, e-way bills;
- credit and debit notes as GST documents (adjustments here are balance corrections, not tax documents);
- inventory valuation, purchases, payroll;
- TDS/TCS, reverse charge supplies, exports and SEZ supplies, cess;
- invoices from a composition-scheme supplier (a "Bill of Supply").

## Where the rules are tested

- `packages/core/test/`: tax (exclusive, inclusive, IGST, discounts, round-off, odd paisa), money, GSTIN check digits, IST/FY dates, numbering formats, amount in words, receivables and ageing, and seeded invariants (debit = credit, CGST = SGST).
- `packages/tally/test/`: voucher builders for every case, 2,000 random carts.
- `apps/api/test/orders.test.ts`: gapless numbering, FY rollover at IST midnight, parallel approvals.
