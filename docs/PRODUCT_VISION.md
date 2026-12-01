# Product vision: Tally Automation

> Updated 2026-11-20. v1 is built (see the status column); the decisions marked ❓ are still the owner's.

## Problem

Small Indian distributors take most B2B orders over WhatsApp: free-text messages, voice notes, photos of handwritten lists. An accountant then re-keys each order into TallyPrime as a Sales voucher. That double entry is slow and error-prone (wrong rate, wrong GST, wrong party), and it happens after hours because orders arrive all day. Collections are chased by phone, with no shared view of who owes what.

## Solution in one sentence

**Own the front office, connect to the books:** orders that start on WhatsApp become server-priced, GST-correct invoices that land in Tally exactly once, and customers can reorder, see their balance and pay in seconds.

## Users

1. **Primary: distributor owner and staff.** Already on TallyPrime and WhatsApp, not technical. They want fewer typing errors, same-day billing, and to know who owes what.
2. **Secondary: retail customer.** Orders weekly from a phone, mostly the same items. They want a fast, predictable way to order, confirmation, and their invoices and balance in one place.

## Principles (kept from the proposal and enforced in code)

1. **Tally is the books.** The app sends exact, frozen amounts and never rebuilds accounting (no GST returns, IRN, e-way bills, inventory valuation).
2. **The server decides prices.** Customers choose items and quantities, never amounts.
3. **A human approves what reaches the books.** Staff orders can auto-approve (a setting); customer orders are reviewed.
4. **Mobile-first for customers, desk-first for staff.**
5. **Works when the Tally PC is off.** Customers can always order; vouchers sync later.
6. **Accounting is a connector.** With mode `none`, the app works without Tally.

## v1: "launchable for one real distributor"

| Capability | Prototype | v1 (built) |
|---|---|---|
| WhatsApp | Twilio sandbox, unsigned, "order" keyword only | Meta Cloud API, signed webhook, menu + keywords + Hinglish free-text parsing into a pre-filled cart, repeat last order, status, balance, opt-out, 24 h window with templates, delivery statuses |
| Customer ordering | Phone number in the URL, client prices, one order ever | Single-exchange links → sessions, server pricing with 409 on change, idempotent submit, unlimited orders, reorder, cancel while pending |
| Invoicing | `TA-<id>` voucher number | GST-compliant numbering per FY, gapless, at approval; A4 + thermal invoice; PDF with ₹ |
| Admin | Order list + "Send to Tally" | Inbox, orders with search/filters/bulk approve, edits, reject reasons, fulfilment, picking, slips, collections, customers, catalog, price lists, settings, users, audit log, simulator |
| Tally | Hardcoded company/ledgers/date, CGST/SGST only, could duplicate | Configurable ledgers, IGST, round-off, bill-wise, receipts, name checks before approval, outbox + bridge with exactly-once posting |
| Payments | — | Balances and ageing, UPI pay link + QR, "I've paid" with UTR, receipts allocated oldest-first, reminders |
| Hosting | Vite dev server via ngrok | Production build served by the API; Dockerfile; bridge for the Tally PC (not deployed) |
| Quality | No tests | 526 tests, coverage gates, CI, Lighthouse a11y 100, 0 audit findings |

## After v1 (in order of value)

1. **Payment gateway** (UPI collect/intent with webhooks) to replace "I've paid" claims (ADR 0007).
2. **Masters from Tally:** import stock items, rates and ledgers instead of keeping a second catalog. The bridge already reads master names.
3. **LLM order parsing** behind the existing parser interface, for messages the rules can't read (ADR 0010). Voice-note transcription after that.
4. **Hindi UI** and other languages. The texts are already centralised.
5. **WhatsApp Flows / catalog** messages.
6. **GSP / e-invoice integration** for businesses above the threshold.
7. **Other books:** Busy, Marg, Zoho Books exports through the same connector interface.

## Non-goals (for now)

- Replacing Tally or doing GST compliance.
- Multi-tenant SaaS for many distributors (the data model is single-business).

## Decisions

| Decision | Status |
|---|---|
| Deployment architecture | Recommended and built: cloud app + Tally Bridge. Choosing the host is the owner's ❓ |
| Brand name on customer pages | Comes from Settings → Business (the template name "Architectural Wholesale" is gone) |
| Public repository | ❓ Real phone numbers remain in **git history**; a history rewrite needs the owner's approval |
| First real user | ❓ The owner's call; `docs/OWNER_CHECKLIST.md` is the go-live path |
| WhatsApp number | ❓ Coexistence check before migrating an existing Business-app number (`docs/WHATSAPP.md`) |
