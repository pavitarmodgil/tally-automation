# Product Vision — Tally Automation

> Status: **proposal**. Items marked ❓ need the owner's decision before implementation.

## Problem

Small Indian distributors take most B2B orders over WhatsApp — free-text messages, voice notes, photos of handwritten lists — and then an accountant re-keys each order into TallyPrime as a Sales voucher. That double entry is slow, error-prone (wrong rate, wrong GST, wrong party ledger), and happens after hours because orders arrive all day.

## Solution (one sentence)

**Orders that start on WhatsApp land in Tally as correct, GST-split Sales vouchers with one click — and customers can reorder in seconds.**

## Target users

1. **Primary — distributor owner/accountant.** Already uses TallyPrime, already lives on WhatsApp, not technical. Wants fewer typing errors and same-day billing.
2. **Secondary — retail customer.** Orders weekly from a phone, mostly the same items. Wants a fast, predictable way to order and confirmation that it was received.

## Why this can be genuinely useful

- TallyPrime is the default accounting package for Indian SMEs, and WhatsApp is the default ordering channel. The gap between them is real and manual.
- The hard, unglamorous part — Tally voucher XML that Tally actually accepts, with GST maths that balances to the paisa — is already working in this codebase.
- The scope is small enough to finish and run for one real business, which is worth more on a résumé than a large unfinished platform.

## Product principles

1. **Tally is the source of truth for accounting.** The app never computes anything Tally will later disagree with; it sends exact amounts and stores what Tally replied.
2. **The server decides prices.** Customers choose items and quantities, never amounts.
3. **Nothing reaches the books without a human approving it** (admin review step stays).
4. **Mobile-first for customers, desk-first for the admin.**
5. **Works when the Tally PC is off.** Customers can always order; syncing to Tally can wait.

## v1.0 — "launchable for one real distributor"

| Capability | Today | v1.0 |
|---|---|---|
| WhatsApp "order" → link | ✅ (spoofable, sandbox) | Signed webhook, secure single-use link that expires |
| Customer order form | ✅ (client-side prices) | Server-priced, review step, confirmation with order number |
| Repeat ordering | ❌ locked after first order | Unlimited orders; "repeat last order" shortcut |
| Admin order queue | ✅ list + send | Search/filter, detail view with GST breakdown, reject/cancel, retry, XML download |
| Customers & catalog | JSON + seed script | Admin CRUD (and later: import from Tally) |
| Tally push | ✅ hardcoded company/ledgers/date | Configurable company, ledgers, voucher date, IGST, idempotent (no duplicates) |
| Customer notification | ❌ | WhatsApp message when order is accepted / invoiced |
| Hosting | Dev server via ngrok | Production build on a real host + secure Tally connection |
| Quality | No tests | Unit + API tests in CI, audited dependencies |

## Differentiators worth building after v1.0 (in order)

1. **Reorder in one tap** — retail orders repeat; this is the retention feature.
2. **Sync masters from Tally** — pull stock items, rates and ledgers from Tally instead of maintaining a second catalog.
3. **Free-text order parsing** — a customer types "10 kulfi, 5 fries" on WhatsApp; an LLM, constrained to the catalog, turns it into a draft cart the customer confirms. Genuinely useful because that is how customers already order. Only after the core is solid.
4. **Customer-aware data from Tally** — outstanding balance, credit limit warnings before accepting an order.

## Non-goals (for now)

- Becoming an accounting system or replacing Tally.
- Payments collection.
- Multi-tenant SaaS for many distributors (possible future; see roadmap "Future Scope").

## Open decisions ❓

1. **Who is the first real user?** Is there a real distributor (the sample data includes "RS Bakers") who would use v1.0, or is this primarily a portfolio piece? This decides how much to invest in WhatsApp production approval and on-site setup.
2. **Deployment architecture** — keep everything on the Tally PC behind a tunnel, or move to cloud hosting plus a small "Tally Bridge" agent on the Tally PC (recommended; see [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md)).
3. **Brand name** for the customer-facing pages (replace "Architectural Wholesale").
4. **Public repository?** Making the repo public for the portfolio requires scrubbing real phone numbers from `backend/data/customers.json` **and git history** first.

## Possible monetization (if it grows)

Per-distributor monthly subscription with setup fee; WhatsApp conversation costs passed through. Only relevant once more than one distributor uses it — not a v1.0 concern.
