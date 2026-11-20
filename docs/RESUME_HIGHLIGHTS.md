# Résumé and portfolio highlights: Tally Automation

> Rule: only claims backed by code, tests or measurements in this repo, as of 2026-11-20. No invented users, revenue or production metrics. The app has **not been deployed**, and the Tally XML has been accepted by a real TallyPrime only in its original prototype shape. Don't say otherwise.

## Short description (portfolio card)

**Tally Automation**: a WhatsApp-first ordering, invoicing and collections app for wholesale distributors that keeps TallyPrime as the books. Customers order on WhatsApp or a phone-friendly shop; staff approve in an admin; GST invoices and receipts post into TallyPrime exactly once through an outbound-only bridge agent.
*TypeScript · Node 24 · Express 5 · MongoDB · React 19 · WhatsApp Cloud API · TallyPrime XML*

## Bullets (true now)

- **Rebuilt a prototype into a production-ready TypeScript monorepo:** 8 workspaces (domain, Tally, WhatsApp, API, web, bridge, tools). **526 automated tests** run in CI, with line coverage of 99.5% on the domain package, 100% on the Tally and WhatsApp packages, and 97% on the API.
- **Designed exactly-once accounting sync** between a cloud app and a desktop accounting package:
  - a transactional outbox, plus a Windows bridge agent that polls over outbound HTTPS;
  - leases, and "unknown" outcomes resolved by an existence check before any re-post;
  - tests of crash-after-accept and three concurrent bridges posting each voucher exactly once.
- **Implemented Indian GST invoicing in integer paise:**
  - CGST/SGST vs IGST by place of supply, GST-inclusive and exclusive pricing, round-off;
  - GSTIN check digits;
  - gapless per-financial-year invoice numbers allocated inside a MongoDB transaction, with an IST financial-year rollover test.
- **Closed every critical audit finding:** server-only pricing (tampered prices ignored, 409 on change, idempotent submit), single-exchange hashed order links, HMAC-verified WhatsApp webhooks, CSRF protection, opaque hashed sessions with scrypt passwords and lockout, and a roles × routes permission matrix tested exhaustively.
- **Built a WhatsApp bot on Meta's Cloud API:**
  - menu, keywords, repeat-last-order, status, balance with UPI pay;
  - a Hinglish free-text parser that turns "10 kulfi 2 fries" into a pre-filled cart the customer confirms;
  - 24-hour-window handling with template fallback, opt-out, and delivery statuses.
- **Shipped an accessible, fast customer web app:** Lighthouse accessibility 100 on all three customer pages, 84 kB gzip initial JS, responsive from 375 px. A 5,000-order performance fixture showed every API request median under 100 ms on a laptop.
- **Made it easy to evaluate:**
  - `npm run demo` runs the whole flow offline (in-memory MongoDB, a fake TallyPrime, a WhatsApp simulator);
  - ADRs, threat model, and an owner go-live checklist;
  - Dockerfile, plus a dependency-free packaged bridge agent with an end-to-end test.

## Interview talking points

1. **Why an outbox and a bridge instead of calling Tally from the request.** Tally is a desktop app with an unauthenticated port, so it must stay off the internet. The PC may be off, and a slow Tally must not block staff. The bridge only makes outbound calls.
2. **"Sent but no answer" is not "failed".** The bridge separates connection-refused (safe to retry) from timeouts after sending (ambiguous). Ambiguous jobs are verified by asking Tally whether the voucher number exists before any re-post. That is the core of exactly-once.
3. **Names live, amounts frozen.** Ledger and stock names are resolved when the XML is built, so a name mismatch is fixed and retried. Amounts and the invoice number are fixed at approval and never change.
4. **Integer paise and basis points everywhere.** Rounding happens at fixed points (half away from zero). Seeded property tests check CGST = SGST and round-off ≤ 50 paise across 5,000 random carts, and debit = credit across 2,000 random Tally vouchers.
5. **Single-exchange links vs crawler previews.** WhatsApp's link-preview bot GETs every URL, so a GET never consumes a link; only the page's POST does.
6. **TypeScript without a build step.** Node 24 type stripping for the server (ADR 0001). The bridge is packaged by stripping types with Node's own API, giving plain JS with no dependencies for the Tally PC.
7. **Honest limits.** The Tally sign convention is behind a setting until the owner verifies it on a real Tally. There is no 2FA yet. The image was never built in Docker here. Saying this plainly is part of the story.

## Demo script (3 minutes, `npm run demo`)

1. Admin → **WhatsApp simulator**: send `hi` (menu), then `10 kulfi 2 fries`, and show the "I understood" reply with the Review & confirm link.
2. Open the customer link the demo printed, at phone width: shop, stepper with MOQ, review sheet with the server quote, place the order.
3. Admin → **Inbox** → To review → open the order: GST breakdown, timeline. **Approve**: an invoice number appears, and within a few seconds the chip reads **In Tally** (fake TallyPrime).
4. **Accounting sync**: counts, recent vouchers, Download XML. Explain the bridge protocol with `docs/ARCHITECTURE.md`.
5. **Invoice / Thermal** buttons: the A4 and 80 mm invoices. Then **Collections**: balances and ageing; record a receipt and watch it sync too.
