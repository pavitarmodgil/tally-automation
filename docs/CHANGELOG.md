# Changelog

All notable changes to this project. Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Dates are commit dates.

## [Unreleased]

### Security
- Dev dependency `cross-spawn` 7.0.6 → 7.1.2 (GHSA-ghv9-86vm-4v8m, command injection on Windows) (2026-12-01).

### Fixed
- **Tally amount sign convention: the default is now `tally-export` (party Dr, Sales and taxes Cr).** Read-only check on real TallyPrime: all 1,923 Sales vouchers Tally created in a distributor's books record the party as `ISDEEMEDPOSITIVE=Yes`/negative; the legacy app's March vouchers had the party credited. `legacy` stays selectable, labelled inverted (ADR 0013) (2026-12-01).
- Import from Tally: when Tally refuses the lists (for example the company in Settings is not open in Tally), the page now shows Tally's error and what to check, instead of "Everything already matches Tally" over two empty lists. The bridge reports the refusal (2026-12-01).
- Import from Tally: items whose HSN or GST rate is set "As per Company/Stock Group" in Tally now take them from their stock group (and its parent groups), as Tally does, instead of being blocked with "No HSN code". The row says "(from group …)". The bridge reads the stock groups best effort; the verification kit's `--import-check` reports how many items inherit (2026-12-04).
- **Business state has no default any more** (it was Maharashtra, 27). A distributor elsewhere who missed the setting got IGST instead of CGST + SGST on every order. Until the state is chosen, pricing refuses with `BUSINESS_STATE_MISSING`, Settings shows "Choose your state…", and the setup checklist lists it as missing. Existing settings that store a state are unchanged (2026-12-04).
- New order: a "Find customer" search. The customer list stops at 200, so customers further down the alphabet could not be chosen (2026-12-01).

### Changed
- CI uses actions/checkout v7, actions/setup-node v7 and actions/cache v6 (Node 20 actions deprecated) (2026-12-01).

### Added
- `npm run demo -- --masters <file.json>`: load the fake Tally with your own company's masters (implies `--fresh`), so Import from Tally can be tried offline with real items and customers (2026-12-01).
- Dependabot for npm (weekly) and GitHub Actions (monthly); weekly full `npm audit` including dev dependencies (2026-12-01).
- RATE_LIMIT_STORE=mongo: several app instances share the rate-limit counters in MongoDB (V-2.8).
- My account page: change your password and sign out other browsers; owners can sign any user out everywhere, and get a WhatsApp when an account signs in from a new browser (V-2.6).
- Bridge: --check tests the app, key, Tally and company in plain words; optional rotating log file; PowerShell install/uninstall scripts for NSSM or Task Scheduler in the bridge package (V-2.5).
- Export all data: a ZIP of CSVs from Settings, owner only; docs/BACKUPS.md with mongodump, Atlas notes and a restore drill (V-2.4).
- Web tests for every data-changing button on Catalog, Users, Sync, Settings, order detail, customers and the customer's order page, plus the router and API client (21 → 40) (V-2.1).
- Tally-offline alert on WhatsApp: once per outage during business hours, then 'connected again'; Accounting sync shows when a newer bridge is available (V-2.3).
- Daily owner summary on WhatsApp (Settings → Alerts, off by default) (V-2.2).
- npm run demo -- --fresh starts the offline demo with no data to try the first-run setup.
- First-run setup: with no accounts the admin page creates the owner (setup code from the server log), then a Set up checklist walks through business, Tally, catalog, staff and a WhatsApp test (V-1.14).
- Tally kit: read-only --import-check saves Tally's answers to the import queries for checking on a real company.
- Import from Tally: fetch stock items and Sundry Debtors through the bridge, review new / changed / missing, and import only what you tick (V-1.15). Needs bridge 1.1.
- Customer app in Hindi: a switch in the header, remembered per customer (V-1.6).
- v1.1: customer-facing unit names (piece, packet, box; per-item override), per-unit and per-pack prices, and ordering in petis/packs; quantities read "48 pieces (2 peti)" (2026-11-23).
- v1.1: live updates over server-sent events: staff screens refresh themselves and announce new orders (optional sound); customers see their order status change live (2026-11-23).
- v1.1: keyboard shortcuts for the order desk: j/k/Enter/x on the orders list, a/r/u on an order, ? for help (2026-11-23).
- v1.1: `WHATSAPP_RECORD_DIR` / `--record <dir>` saves one redacted real webhook payload per kind as a parser test fixture (2026-11-23).
- v1.1: Tally verification kit `npm run tally:verify` (tools/tally-verify): posts both sign conventions to a test company, reads back Day Book and Trial Balance, prints which convention is correct; read-only `--inspect` for existing vouchers (2026-11-23). Not yet run against a real Tally.
- v1.1: CI job `docker` builds the production image and checks `/health`, `/ready`, the SPA, non-root, `create-user` and the HEALTHCHECK inside the container (2026-11-23).
- v1.1: end-to-end test of the whole loop (WhatsApp webhook → order → approval → bridge → Tally → receipt → balance), plus crash-after-accept, in `npm run check` (2026-11-23).
- M9 documentation (2026-11-20): root `README.md`; `docs/ARCHITECTURE.md`, `ACCOUNTING_INTEGRATION.md`, `INVOICING_AND_GST.md`, `WHATSAPP.md`, `SECURITY.md`; rewritten `DEPLOYMENT_GUIDE.md`, `PROJECT_OVERVIEW.md`, `PRODUCT_VISION.md`, `RESUME_HIGHLIGHTS.md`; Resolution column in `TECHNICAL_AUDIT.md`; old → new ID map and future scope in `IMPROVEMENT_ROADMAP.md`; final screenshots.
- M9 packaging (2026-11-20): multi-stage `Dockerfile` + `.dockerignore`, example `render.yaml`, `npm run package:bridge` (the Tally Bridge as plain JavaScript with no dependencies, tested end to end as its own process), `docs/OWNER_CHECKLIST.md`.

### Changed
- v1.1 shop: minimum-order progress in the cart bar (Review disabled with the reason), no duplicate "usual" rows, and a repeat-last-order card (2026-11-23).
- v1.1: the WhatsApp simulator shows templates with their real text and replies as WhatsApp-style chips (2026-11-23).
- v1.1: order items table fits at 1024 px and on phones (Amount always visible), actions panel stays in view; the order’s customer card shows the live Tally ledger name (2026-11-23).
- v1.1: GST state codes shown with their names ("27 · Maharashtra") in the admin (2026-11-23).
- v1.1: inbox tiles look and read as links, and "Today’s orders" opens today’s orders (2026-11-23).
- v1.1: richer demo data: overdue customers (31–60, 60+), a Tally rejection to fix and retry, an unclear voucher, a pending "I've paid", a new number (2026-11-23).
- M8 polish (2026-11-20): gzip compression for every text response; out-of-stock rows keep full text contrast; admin skip link, Escape closes the drawer; admin order totals right-aligned; 7-day chart labelled; thermal invoice really prints at 80 mm; slip/picking tick column; print break rules; two API messages reworded. `npm run perf` (500 items / 200 customers / 5,000 orders) and `npm run lighthouse`; results in `docs/QUALITY_REPORT.md`.

### Removed
- Legacy prototype `backend/` and `frontend/` (2026-11-20), after the parity checklist (`docs/PARITY_CHECKLIST.md`) showed every capability exists in the rebuild. `backend/data/*.json` (real customer data) went with it; demo data is fictional. Git history keeps the old code.

### Added
- v1 rebuild, M6 admin web (2026-11-20): lazy-loaded admin app with sign-in, inbox dashboard, orders (tabs, search, date filters, bulk approve), order detail with edits, approve/reject, fulfilment, documents and timeline, staff new order, collections (balances, ageing, receipts, "I've paid" confirmation, reminders, statements, adjustments), customers with detail, links and CSV, pending registrations, catalog with categories and CSV, price-list grid, picking summary, accounting sync page, settings, users, audit log, WhatsApp simulator; responsive drawer down to 375 px; not-found page.
- v1 rebuild, M5 customer web (2026-11-20): in-house router, design tokens and shared components, link exchange, shop with steppers honouring MOQ/step, sticky cart with server quote, review sheet with "prices changed" handling and idempotent placing, confirmation, my orders with timeline/invoice/reorder/cancel, account with ageing, UPI pay and QR, "I've paid"; 84 kB gzip initial JS.
- v1 rebuild, M4 WhatsApp (2026-11-20): signed webhook with idempotency and delivery statuses, conversation (menu, order link, repeat last order, status, balance, help, free text → pre-filled cart, unregistered → pending registration, STOP/START, voice notes), 24-hour window with template fallback and "not sent" reasons, customer and staff notifications, invoice PDF document via signed links, payment reminders with caps and quiet hours, admin simulator.
- v1 rebuild, M3 accounting sync (2026-11-20): outbox with claim leases and backoff, bridge protocol (`/api/bridge/heartbeat|claim|report|masters`) with a hashed, rotatable key, `apps/bridge` agent, direct transport in-process, full fake Tally, lease expiry → existence check before any re-post, manual resolution, XML download, master-name check before approval, sync overview, Tally/None connectors, scheduler with a Mongo lease lock.
- v1 rebuild, M2 API (2026-11-20): MongoDB collections and indexes, settings, staff auth (scrypt, opaque sessions, lockout), role permissions on every route, CSRF guard, customer order links and sessions, server-side quotes with 409 on price change, idempotent orders, approval with gapless per-FY invoice numbers in a transaction, edits, reject/cancel, fulfilment, invoice HTML/PDF, slip, picking summary, statement, receipts and "I've paid", adjustments, balances and ageing, CSV import/export, registrations, users, audit log, dashboard.

### Fixed
- The daily-summary test no longer races the new-order alert.
- Settings checkboxes keep their size when the label wraps on phones.
- Adding a GSTIN to an unregistered customer through the import makes them a regular (GST-registered) party.
- Shop price lines wrap beside the quantity stepper instead of running under it on phones.
- Tally Bridge: the standalone agent exited after its first polling round because its timer was unref’d; with more than one batch of vouchers (10) the rest waited for a restart. Found by the packaged-bridge end-to-end test once the demo seed had 11 vouchers; regression test added (2026-11-23).
- MongoDB stored optional `undefined` fields as `null`; the client now uses `ignoreUndefined`.

### Added (earlier)
- v1 rebuild, M1 domain packages (2026-11-20): `@tally/core` (integer-paise money, GST with CGST/SGST/IGST and inclusive/exclusive pricing, round-off, GSTIN mod-36 validation, E.164 phones, IST/financial-year dates, server-side pricing and quotes, order/sync/fulfilment state machines, role permissions, GST-compliant document numbering, invoice model with amount in words, receivables and ageing, UPI links, Hinglish text-order parser); `@tally/tally` (escaped sales and receipt voucher builders keeping the Tally-verified shape, export queries, tolerant response parser with plain-language hints, XML parser); `@tally/whatsapp` (provider interface, Meta Cloud API client with signature verification, simulator). `docs/tally-samples/` for manual Tally verification.
- v1 rebuild, M0 foundation (2026-11-20): npm workspaces monorepo (`apps/api`, `apps/web`, `apps/bridge`, `packages/{core,tally,whatsapp,fake-tally}`, `tools/`), TypeScript strict via Node 24 type stripping, ESLint + Prettier, `node:test` + Vitest, CI workflow, Zod-validated config that fails fast, pino logging with PII masking, uniform error model, `/health` + `/ready`, `npm run demo` skeleton (in-memory MongoDB + fake Tally), fixed `.claude/launch.json`, ADRs 0001–0014.
- `docs/` — project overview, product vision, technical audit, improvement roadmap, implementation tracker, deployment guide, résumé highlights, and this changelog (2026-11-20).

## [0.1.0] — 2026-04-05 (prototype, reconstructed from git history)

### Added
- Initial Tally Automation system (2026-03-21): Express API with MongoDB, Twilio WhatsApp webhook, GST calculator, TallyPrime voucher XML builder, JWT admin login, Zod validation, rate limiting, Winston logging; React order form and admin panel.
- `.claude/launch.json` dev launch configuration (2026-03-21).

### Fixed
- Proxy `/whatsapp` through Vite so Twilio requests reach Express (PR #1, 2026-03-21).
- Restore direct HTTP push to Tally in `POST /api/orders/:id/send` (PR #2, 2026-03-21).
- Allow external hosts in Vite for ngrok/Twilio (PR #3, 2026-03-21).

### Changed
- Synced local changes to `main` (2026-04-05).
