# Project overview: Tally Automation

> Updated 2026-11-20 at the end of the v1 rebuild (branch `claude/zealous-mestorf-749fdb`, not merged, not pushed, not deployed). The original audit of the prototype is summarised in §5. The full findings, with their resolutions, are in [TECHNICAL_AUDIT.md](TECHNICAL_AUDIT.md).

## 1. What it is

A front office for a wholesale distributor that keeps its books in **TallyPrime**:

- Customers (bakeries, shops, hotels) order on **WhatsApp** or from a phone-friendly shop.
- Staff review, invoice, pack and collect in one admin.
- Every approved invoice and confirmed receipt lands in Tally as a voucher, **exactly once**.

The app owns the front office; Tally stays the books.

```mermaid
flowchart LR
  C[Customer on WhatsApp] -->|"hi" / "10 kulfi 2 fries"| A[App]
  C -->|order link| S[Shop: server-priced cart]
  S --> A
  A --> R[Staff: review, approve]
  R -->|GST invoice no. + PDF| C
  R -->|outbox → Tally Bridge| T[(TallyPrime)]
  C -->|UPI pay / I've paid| A
  A -->|receipt voucher| T
```

## 2. Who uses it

| Person | Uses |
|---|---|
| Owner | Everything: settings, users, prices, the audit log, accounting sync |
| Manager | Orders, customers, catalog, price lists, discounts, adjustments |
| Order desk | Review and approve orders, record and confirm receipts, dispatch, picking |
| Salesman | Orders and collections for their own customers |
| Warehouse | Picking summary and packing slips (printed) |
| Customer | WhatsApp bot, shop, my orders, account (balance, invoices, pay) |

## 3. How it is built

TypeScript on Node 24, run directly through type stripping (no server build). It is an npm-workspaces monorepo:

| Workspace | Role |
|---|---|
| `packages/core` | Money in paise, GST (CGST/SGST/IGST, inclusive/exclusive, round-off), GSTIN, IST/FY dates, pricing, state machines, permissions, numbering, invoice model, receivables, UPI, text-order parser |
| `packages/tally` | Escaped sales/receipt voucher XML, export queries, response parser with hints |
| `packages/whatsapp` | Meta Cloud API client + signature check, simulator |
| `packages/fake-tally` | A TallyPrime fake for tests and the demo |
| `apps/api` | Express 5 + MongoDB (native driver, transactions), sessions, permissions, documents (HTML/PDF), outbox + scheduler, WhatsApp conversation and notifications |
| `apps/web` | React 19 SPA: customer shop + lazy admin (84 kB gzip initial JS) |
| `apps/bridge` | Tally Bridge agent for the Tally PC (no third-party dependencies) |
| `tools` | demo, seed, create-user, migrate-legacy, perf, lighthouse, package-bridge |

Details: [ARCHITECTURE.md](ARCHITECTURE.md); decisions: [adr/](adr/README.md).

## 4. State on 2026-11-20

- **Feature-complete for v1:** every MUST item in [IMPLEMENTATION_TRACKER.md](IMPLEMENTATION_TRACKER.md) is Tested with evidence, except a few owner-only checks marked "needs owner verification". [PARITY_CHECKLIST.md](PARITY_CHECKLIST.md) maps every legacy capability to its replacement.
- **Tests:** 526 automated tests, all passing:
  - core 306, tally 60, whatsapp 35, fake-tally 8, bridge 9, api 90, tools 6, web 12.
  - Line coverage: core 99.5%, tally/whatsapp/fake-tally/bridge 100%, api 97.4%.
- **Quality:** Lighthouse accessibility 100 on shop, orders and account. A 5,000-order perf fixture runs with every request median under 100 ms. `npm audit`: 0 vulnerabilities. See [QUALITY_REPORT.md](QUALITY_REPORT.md).
- **Try it:** `npm run demo` runs the whole flow offline (WhatsApp → order → review → Tally voucher).
- **Not done (owner actions):** hosting, Meta/WhatsApp setup, real Tally verification of the XML samples, data migration, the git-history decision. See [OWNER_CHECKLIST.md](OWNER_CHECKLIST.md).

## 5. Where it started (audit of the prototype, commit `325abf2`)

The prototype (`backend/` Express + Mongoose + Twilio, `frontend/` React + Vite) proved the hardest piece: a Tally-accepted Sales voucher with a balanced GST split (three vouchers created on 2026-03-29). Around it:

- prices came from the customer's browser;
- order links were the customer's phone number, and each customer could order only once;
- the Twilio webhook was unsigned, and vouchers could be posted twice;
- XML values weren't escaped, and the company, ledgers and date were hardcoded, with no IGST;
- the public site was the Vite dev server behind ngrok;
- the admin was only an order list;
- there were no tests, and real customer phone numbers were in the repository.

The legacy folders were removed in M7 after the parity checklist; git history keeps them.
