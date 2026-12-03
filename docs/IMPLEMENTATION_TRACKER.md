# Implementation Tracker — Tally Automation v1 (rebuild)

**Next up:** merge PR #5 once the main checkout's untracked `docs/` are moved (audit A-02/A-04). Owner: P0.2 real-Tally verification, Atlas password rotation, V-1.15 --import-check, V-2.5 bridge scripts on the Tally PC, V-2.7 Atlas perf, V-2.9 history. Audit and roadmap of 2026-12-01: `planning/audit-2026-12-01/` in the main checkout.

> **Source of truth for the rebuild** (`docs/BUILD_PROMPT.md`). Re-read at the start of every milestone; update in the same commit as the work.
>
> Status: **Proposed** · **In progress** · **Implemented** (code committed) · **Tested** (automated tests or a recorded check pass; evidence in Notes) · **Implemented — needs owner verification** (cannot be verified offline; steps in `OWNER_CHECKLIST.md`).
> Priority: **MUST** / **SHOULD** / **COULD** as in the build prompt.
> Nothing is deployed. Branch `claude/zealous-mestorf-749fdb` is pushed (private repo) with draft PR #5; not merged.

Last updated: 2026-12-01

## M0 · Foundation

| ID | Item | Pri | Status | Evidence / notes |
|---|---|---|---|---|
| F-01 | npm workspaces, TS strict (type stripping), ESLint + Prettier, `node:test`, Vitest, CI workflow | MUST | Tested | `npm run check` green; `.github/workflows/ci.yml` committed (not run on GitHub: not pushed) |
| F-02 | `config.ts`: Zod env, fail fast listing all problems, `.env` resolved from repo root | MUST | Tested | `apps/api/test/config.test.ts` (8 tests) |
| F-03 | pino logger, PII masking, secret redaction | MUST | Tested | `packages/core/test/phone.test.ts` (mask), logger wired in `app.ts`; URL token scrubbing |
| F-04 | Error model `{error:{code,message,issues?}}`, generic 5xx with requestId | MUST | Tested | `apps/api/test/errors.test.ts` (Zod issues present: legacy B5 fixed; 500 hides message: B6 fixed) |
| F-05 | `.claude/launch.json` fixed (demo, api, web) | MUST | Tested | `demo` config boots on :4000 via `node tools/demo.ts` |
| F-06 | App shells boot (api, web, bridge, fake-tally) | MUST | Tested | `apps/api/test/health.test.ts`; `vite build`; fake-tally test |
| F-07 | `npm run demo` skeleton: memory Mongo + fake Tally + serves built web | MUST | Tested | Manual run 2026-11-20: `/ready` → `{"status":"ready","db":true}`, `/admin` serves index.html |
| F-08 | Audit docs imported | MUST | Tested | commit `8df3a6f` |
| F-09 | `/health` liveness, `/ready` 503 when DB down, exit on boot DB failure | MUST | Tested | `health.test.ts` "/ready is 503 when the db is down" (legacy H8 fixed) |

## M1 · Domain packages

| ID | Item | Pri | Status | Evidence / notes |
|---|---|---|---|---|
| D-01 | `core/money`: paise, parse decimal strings, half-away rounding, INR format | MUST | Tested | `money.test.ts`: `parseRupees("1.005")` = 101 while `Math.round(1.005*100)` = 100 on this machine |
| D-02 | `core/tax`: CGST/SGST/IGST, exclusive/inclusive, line discount, round-off | MUST | Tested | `tax.test.ts` (inclusive odd paisa → CGST documented in `tax.ts`) |
| D-03 | `core/gstin`: format, state code table, mod-36 check digit | MUST | Tested | 3 real public GSTINs validate; 8 invalid cases (`gstin-dates.test.ts`) |
| D-04 | `core/phone`: E.164, masking | MUST | Tested | `phone.test.ts` 21 tests, 100% lines |
| D-05 | `core/dates`: IST business date, FY label, due dates, quiet hours | MUST | Tested | 23:30 IST 31 Mar → FY 2025-26; 00:30 IST 1 Apr (still 31 Mar UTC) → 2026-27 |
| D-06 | `core/pricing`: resolution order, MOQ/step/max/active/OOS, min order value, quote + fingerprint | MUST | Tested | `pricing.test.ts` (client discount ignored without permission; diffQuotes for 409) |
| D-07 | `core/orders`: status, sync, fulfilment state machines | MUST | Tested | `lifecycle.test.ts`: every from×to pair for status and sync |
| D-08 | `core/permissions`: roles × permissions matrix | MUST | Tested | `lifecycle.test.ts` (route × role table test follows in M2) |
| D-09 | `core/numbering`: `{prefix}/{fy}/{seq:0000}`, ≤16 chars, allowed chars | MUST | Tested | `documents.test.ts` (format must include {fy}; validated with a 5-digit sequence) |
| D-10 | `core/invoice`: invoice model from snapshot, amount in words (Indian) | MUST | Tested | `documents.test.ts` (tally copy / none final / e-invoice "Order confirmation") |
| D-11 | `core/receivables`: balance, FIFO allocation, ageing buckets | MUST | Tested | `receivables.test.ts` |
| D-12 | `core/upi`: `upi://pay` link builder | MUST | Tested | `documents.test.ts` (encodes `@ / & =`) |
| D-13 | `core/parser`: text-order parser (Hinglish numbers, packs, aliases, fuzzy, history ties), ≥40 messages | MUST | Tested | `parser.test.ts`: 48-message table + uncertainty cases. Note: *sawa/paune N* use the linguistic meaning (N ± ¼; ×1.25/×0.75 for sau) |
| D-14 | Invariants with seeded PRNG: debit == credit, CGST == SGST, \|round-off\| ≤ 50 | MUST | Tested | 5,000 random carts (`tax.test.ts`) + 2,000 random vouchers whose XML amounts sum to 0 (`vouchers.test.ts`) |
| T-01 | `tally`: sales voucher builder (proven shape, escaping, ledgers from settings, discount, round-off, IGST, bill-wise) | MUST | Tested — new elements need owner verification | 11 XML snapshots; proven shape unchanged except added `NARRATION`; sign convention switch (ADR 0013) |
| T-02 | `tally`: receipt voucher builder | MUST | Tested — needs owner verification | 4 snapshots (cash, UPI bill-wise, cheque, tally-export signs) |
| T-03 | `tally`: export queries (voucher exists; masters; outstanding) | MUST | Tested — needs owner verification | snapshots `query-*.xml` |
| T-04 | `tally`: tolerant response parser + plain-language hints | MUST | Tested | `response.test.ts` (CRLF, IMPORTRESULT shape, never throws, 10 hint patterns) |
| T-05 | `docs/tally-samples/*.xml` for owner import | MUST | Tested | 20 files + README with import steps and a verification table |
| W-01 | `whatsapp`: provider interface | MUST | Tested | `types.ts`; limits validated (≤3 buttons, ≤10 rows) |
| W-02 | `whatsapp`: Meta Cloud API client (verify, signature, send*, parse, error mapping) | MUST | Tested — live API needs owner verification | signature valid/tampered/wrong secret; handshake; text/interactive/audio/status parsing; payloads via mocked fetch. Graph default v26.0 (Meta docs, checked 2026-11-20) |
| W-03 | `whatsapp`: simulator | MUST | Tested | emits signed Meta-shaped webhooks; emulates the 24 h window (131047) |

## M2 · API & data

| ID | Item | Pri | Status | Evidence / notes |
|---|---|---|---|---|
| A-01 | Repositories + indexes on every query path | MUST | Tested | `db/collections.ts` `ensureIndexes` runs at boot in every API test; client uses `ignoreUndefined` (found: driver stored `undefined` as null) |
| A-02 | Settings document (defaults, validation, owner-only edit) | MUST | Tested | `admin.test.ts` "settings": 16-char format check, GSTIN/state match, deep merge, manager 403 |
| A-03 | Staff auth: scrypt, sessions (TTL, idle 12 h, absolute 7 d, rotate, revoke), login throttle with backoff | MUST | Tested | `auth.test.ts`: hashed tokens, httpOnly/SameSite cookie, lockout after 5, logout + password change revoke, idle expiry |
| A-04 | Roles × routes permission matrix, table-driven test | MUST | Tested | `auth.test.ts` sweeps every registered staff route × 4 roles (403 iff permission missing) |
| A-05 | CSRF: Origin check + `X-Requested-With: tally-app` | MUST | Tested | `auth.test.ts`: missing header, foreign Origin, cross-site Sec-Fetch-Site → 403 |
| A-06 | helmet CSP/HSTS, 100 kB JSON limit, trust proxy, rate limits | MUST | Tested | `health.test.ts` (CSP), `errors.test.ts` (413), `auth.test.ts` (X-Forwarded-For with 1 trusted hop keeps lockouts per client; legacy B10) |
| A-07 | Customers CRUD (multi-phone, GSTIN, state, credit, salesman) | MUST | Tested | `admin.test.ts` "customers" (unique phones, GSTIN check digit, salesman scoping) |
| A-08 | Catalog: items + categories | MUST | Tested | `admin.test.ts` "items" |
| A-09 | Price lists + customer-specific prices | MUST | Tested | `admin.test.ts` "price lists"; `customer.test.ts` catalog shows HoReCa price |
| A-10 | Pending registrations | MUST | Tested | `admin.test.ts` "registrations" (WhatsApp trigger lands in M4) |
| A-11 | Order links (hashed, 7 d, single exchange) + customer sessions | MUST | Tested | `customer.test.ts`: crawler GET doesn't consume, same browser continues, other browser 410 + wa.me link, expiry, revoke |
| A-12 | `POST /quote` | MUST | Tested | `customer.test.ts` (IGST for Karnataka customer, MOQ/step/OOS issues) |
| A-13 | Customer order submit: server re-price, 409 on change, idempotency key | MUST | Tested | `customer.test.ts`: tampered `finalPrice`/`unitPricePaise` ignored (legacy C1), 409 PRICE_CHANGED, retry returns same order, unlimited orders (S4) |
| A-14 | Staff/salesman create order for a customer; auto-approve setting | MUST | Tested | `orders.test.ts` (staff auto-approve, salesman → review, assigned customers only) |
| A-15 | Edit while placed (diff stored) | MUST | Tested | `orders.test.ts`: prices locked to what the customer agreed, diff recorded, no-op edits ignored |
| A-16 | Approve: invoice number at approval (atomic per-FY counter, transaction) | MUST | Tested | `orders.test.ts`: TA/25-26/0001.., no gap after a rejection, FY rollover at 00:00 IST, 6 parallel approvals → 1 invoice + 1 job (legacy C4/H9) |
| A-17 | Reject (reason) / cancel (customer while placed; staff before sync) | MUST | Tested | `orders.test.ts`, `customer.test.ts` |
| A-18 | Fulfilment: packed / dispatched / delivered (+ cash collected) | SHOULD | Tested | `orders.test.ts` (cash at delivery → confirmed receipt allocated to the invoice) |
| A-19 | Invoice HTML (GST particulars, print CSS) | MUST | Tested | `customer.test.ts`/`orders.test.ts`: Tax Invoice, reverse charge, amount in words, narrow format, CANCELLED watermark, e-invoice "Order confirmation" |
| A-20 | Invoice PDF (Noto Sans, ₹) | SHOULD | Tested | `%PDF-` returned; Noto Sans 400/700 TTF vendored (OFL) with ₹ glyph verified via fontkit |
| A-21 | Receipts (modes, allocation oldest-first, per-FY numbering) | MUST | Tested | `admin.test.ts` "collections" (RC/xx-xx/0001, oldest-first, explicit allocation validation) |
| A-22 | Balances + ageing | MUST | Tested | `admin.test.ts` (opening balance, adjustments, statement) |
| A-23 | Adjustments (manager+, reason, audited) | MUST | Tested | `admin.test.ts` (staff 403, manager 201) |
| A-24 | "I've paid" → pending receipt → staff confirm | MUST | Tested | `customer.test.ts` + `admin.test.ts` (pending never reduces balance; duplicate UTR 409) |
| A-25 | Append-only audit log | MUST | Tested | `admin.test.ts` "audit" (before/after, secrets redacted) |
| A-26 | CSV import/export (customers, items) | MUST | Tested | `admin.test.ts` "CSV": round trip, dry run, row errors, formula-injection guard |
| A-27 | `tools/migrate-legacy.ts` (dry-run default, idempotent, fixtures only) | MUST | Tested | `tools/test/tools.test.ts`: dry run writes nothing, apply imports, re-run idempotent, legacy DB byte-identical; `finalPrice` treated as inclusive (300.60 × 10 → ₹3,006.00). Running on Atlas = owner action |
| A-28 | `tools/create-user.ts` | MUST | Implemented — needs owner verification | uses the tested `createUser` service; password from `NEW_USER_PASSWORD` or hidden prompt; run against the real DB is an owner action |
| A-31 | `tools/seed-demo.ts` (fictional Demo Frozen Foods, fake phones, refused in production) | MUST | Tested | `tools.test.ts` (6 customers, valid-format GSTINs, history orders, production refusal); `npm run demo` prints credentials + a customer link (manual run 2026-11-20) |
| A-30 | API coverage ≥ 80% | MUST | Tested | 58 API tests, 97.4% lines (2026-11-20) |

## M3 · Accounting sync

| ID | Item | Pri | Status | Evidence / notes |
|---|---|---|---|---|
| S-01 | Connector interface; Tally + None implementations | MUST | Tested | `services/connector.ts`; `sync.test.ts` "accounting connectors" (idempotent queueing, direct existence check, none no-op) |
| S-02 | Outbox jobs (sales on approve, receipt on confirm) | MUST | Tested | approve/confirm insert jobs in the same transaction (`orders.test.ts`, `sync.test.ts` receipts) |
| S-03 | Bridge API: key (hashed, rotate), heartbeat, claim (lease), report | MUST | Tested | `sync.test.ts`: 401 without key, key stored as SHA-256, owner-only rotation, heartbeat → offline since |
| S-04 | `apps/bridge` agent (no deps beyond Node + packages/tally) | MUST | Tested | `apps/bridge/test/agent.test.ts` (9 tests, 100% lines) incl. offline, slow, crash-after-accept; Windows-service packaging in M9 |
| S-05 | Direct transport (same loop in-process) | MUST | Tested | `sync.test.ts` "direct transport" (Mongo lock: a second instance doesn't post); demo run 2026-11-20: 8/8 seeded vouchers synced to fake Tally |
| S-06 | Fake Tally: masters validation, debit==credit, export answers, offline/slow/crash-after-accept | MUST | Tested | `packages/fake-tally` 8 tests, 100% lines |
| S-07 | Lease expiry → `unknown` → existence check; manual resolve (audited) | MUST | Tested | `sync.test.ts`: lease expiry via scheduler round, crash-after-accept → exists → no duplicate, 5 failed checks → manual only, mark synced / re-send audited |
| S-08 | Master check (ledgers, stock items, units) shown before approval | SHOULD | Tested | `sync.test.ts` "master check" (order detail `masterIssues`) |
| S-09 | XML download per job | MUST | Tested | `sync.test.ts` (`/orders/:id/xml`, `/sync/jobs/:id/xml`, attachment filename) |
| S-10 | Sync status (bridge heartbeat, queue, failures with hints) | MUST | Tested | `/api/admin/sync` overview; failures carry plain-language hints (`Ledger 'Corner Kirana' doesn't exist…`) |
| S-11 | Concurrency: parallel approve/claim → exactly one voucher | MUST | Tested | `orders.test.ts` 6 parallel approvals → 1 job; `sync.test.ts` 3 concurrent bridges × 9 orders → each voucher once |
| S-12 | Bill-wise allocations (sales New Ref, receipt Agst Ref) | SHOULD | Tested — needs owner verification | snapshot fixtures; enabled by Settings → Accounting → bill-wise |
| A-29 | Scheduler with Mongo lease lock | MUST | Tested | `services/scheduler.ts`; `sync.test.ts` (`runSchedulerRound` expires leases; lock refuses a second instance) |

## M4 · WhatsApp

| ID | Item | Pri | Status | Evidence / notes |
|---|---|---|---|---|
| WA-01 | Webhook: GET verify, POST raw body + signature (403), 200 fast | MUST | Tested | `whatsapp.test.ts` (api): handshake, unsigned / tampered / wrong-secret → 403 and not processed (legacy C3). Live Meta = owner verification |
| WA-02 | Idempotent on message id | MUST | Tested | same signed payload delivered twice → one reply |
| WA-03 | Delivery statuses → notification timeline | MUST | Tested | sent→read, out-of-order ignored, failed with readable reason |
| WA-04 | Menu (list/buttons) + keywords | MUST | Tested | greeting → 5-row list; keywords incl. Hinglish (hisab, wahi, kahan) |
| WA-05 | New order → CTA URL link | MUST | Tested | `/o/<43-char token>` CTA |
| WA-06 | Repeat last order (current prices, confirm within 30 min) | MUST | Tested | buttons; double tap places one order; expires after 30 min; Change → pre-filled link |
| WA-07 | Order status | MUST | Tested | last 3 orders + "My orders" link (`?next=/orders`) |
| WA-08 | My balance + Pay now | MUST | Tested | nothing-to-pay and Pay-now (`?next=/account`) paths |
| WA-09 | Talk to us → staff alert | MUST | Tested | staff alert recorded (not sent without a template outside the window) |
| WA-10 | Free text → parser → "I understood" + pre-filled cart link (never auto-place) | MUST | Tested | "bhai 10 kulfi aur 2 fries bhej do, 3 biscuit" → 2 lines + unparsed note; exchanged link returns the draft; order count unchanged |
| WA-11 | Unregistered → pending registration | MUST | Tested | one registration per number, staff alerted |
| WA-12 | STOP / START opt-out | MUST | Tested | opted-out customer's order notification recorded "not sent: opted out"; reminders skip them |
| WA-13 | 24 h window; templates outside it; "not sent" recorded | MUST | Tested | free inside window, template outside, `not_sent` reason without template, 131047 re-engagement → template fallback |
| WA-14 | Customer + staff notifications | MUST | Tested | received / approved / changed / rejected / cancelled / dispatched / delivered / payment received; staff: new order, I've paid, registration, help |
| WA-15 | Invoice document send | MUST | Tested | document with a signed 7-day public PDF link; expired/forged token → 404; staff "send invoice" action |
| WA-16 | Payment reminders (caps, quiet hours, opt-out) | SHOULD | Tested | enabled flag, 21:30 IST refused, 7-day cap, opt-out, manual send (salesman 403) |
| WA-17 | Voice note → "please type" | MUST | Tested | audio and image messages get a nudge |
| WA-21 | Admin WhatsApp simulator endpoints (dev/demo only) | MUST | Tested | `/api/admin/simulator*` drive the real webhook path; 404 when the provider isn't the simulator |
| WA-18 | Twilio fallback adapter | COULD | Deferred | Not built in v1. `WHATSAPP_PROVIDER=twilio` logs a warning and records messages as not sent (documented in `.env.example`, `docs/WHATSAPP.md`) |
| WA-19 | LLM `OrderParser` (mocked tests only) | COULD | Deferred | Not built; the rule-based parser (D-13, WA-10) covers v1. ADR 0010; listed in the roadmap |
| WA-20 | `TranscriptionProvider` (mocked tests only) | COULD | Deferred | Not built; voice notes get a "please type" reply (WA-17). Listed in the roadmap |

## M5 · Customer web

| ID | Item | Pri | Status | Evidence / notes |
|---|---|---|---|---|
| CW-01 | Router, API client, design tokens, shared components | MUST | Tested | `lib/router.tsx`, `lib/api.ts`, `styles/base.css` tokens, `components/ui.tsx`; exercised by `src/test/customer.test.tsx` |
| CW-02 | Link exchange `/o/:token` (crawler-safe) | MUST | Tested | Vitest (used link → WhatsApp link; draft → /cart) + API test (GET doesn't consume); browser run 2026-11-20 |
| CW-03 | Shop: search, categories, usual items, item rows, stepper (MOQ/step) | MUST | Tested | Vitest "Stepper honours MOQ, step and max" + catalog test; browser at 375/768 |
| CW-04 | Sticky cart bar with server quote (provisional estimate) | MUST | Tested | Vitest shows "(estimate)" until the quote lands; browser: ₹52.50 → ₹53.00 quoted with round-off |
| CW-05 | Review sheet, 409 "Prices changed", idempotent place order | MUST | Tested | Vitest: 409 → differences shown (was ₹25.00, now ₹26.00) → same idempotency key, new fingerprint → placed |
| CW-06 | Confirmation | MUST | Tested | browser: "Order #1008 placed" with My orders / Back to WhatsApp |
| CW-07 | My orders, detail + timeline, invoice view/PDF, reorder, cancel | MUST | Tested | Vitest orders list (status chips); browser order detail with history; API covers reorder/cancel |
| CW-08 | Account: balance + ageing, invoices, receipts, Pay (UPI/QR), "I've paid" | MUST | Tested | Vitest: `upi://pay` link, late-days, pending receipt, "I've paid" POST body; browser screenshot |
| CW-09 | States: skeleton, empty, offline banner, expired session | MUST | Tested | skeletons/empty/offline banner in components; Vitest first-visit welcome + used-link page; `/api/c/me` answers 200 without a session (no console error) |
| CW-10 | Initial JS ≤ 100 kB gzip | MUST | Tested | `vite build`: 83.95 kB gzip customer entry (admin is a separate lazy chunk) |
| CW-11 | Vitest: stepper, cart/409, orders, account/pay | MUST | Tested | 8 tests pass. Found + fixed: cart cleared right before navigating away wasn't saved |
| CW-12 | Browser-verified at 375 / 768 / 1280 | MUST | Tested | `docs/screenshots/customer-*.jpg`; found + fixed at 768: nav reordered above header, then below content; sheet animation now never starts translucent |

## M6 · Admin web

| ID | Item | Pri | Status | Evidence / notes |
|---|---|---|---|---|
| AW-01 | Login | MUST | Tested | Vitest "shows the login page when signed out and signs in"; API auth tests (lockout, roles x routes); browser: owner login, `/api/admin/me` answers 200 with `user:null` when signed out |
| AW-02 | Inbox dashboard | MUST | Tested | API "dashboard counts lead to actions"; browser 1280 + 375 (`docs/screenshots/admin-inbox-*.jpg`): Tally connected, to review, sync problems, "I've paid", overdue, today's orders, 7-day chart |
| AW-03 | Orders list: tabs, search, filters, cursor pagination, bulk approve | MUST | Tested | API orders tests (tabs, search, cursor, bulk approve); browser: tabs + search/date filters at 1280 and 375 (`admin-orders-375.jpg`) |
| AW-04 | Order detail + actions + timeline | MUST | Tested | Vitest: tax breakdown, quantity edit, approve, reject with reason; browser: #1007 approved → invoice DF/26-27/0007 → "In Tally" within one round, timeline shows the WhatsApp sends (`admin-order-1280.jpg`) |
| AW-05 | New order for a customer | MUST | Tested | API staff-order tests (server pricing, auto-approve setting); browser: new-order page renders the catalog with steppers and a summary |
| AW-06 | Collections (balances, overdue, pending, record receipt, reminder, statement, adjustments) | MUST | Tested | Vitest "confirms an 'I've paid' and records a payment"; API collections tests (oldest-first allocation, ageing, adjustments manager+, statement, payment request, salesman scope); browser: balances, ageing buckets, recent receipts |
| AW-07 | Customers (+ detail, send link, CSV) | MUST | Tested | API customers + CSV round-trip tests; browser: list with ledger, phones, GSTIN/state, credit; detail page, send link, Export/Import CSV |
| AW-08 | Catalog (+ categories, CSV, inline toggles) | MUST | Tested | API items tests (validation, duplicate Tally names, inline toggles) + CSV; browser: catalog table with Tally name/unit, GST, rules, active/in-stock toggles |
| AW-09 | Price lists grid | MUST | Tested | API "price lists and customer-specific prices"; browser: item x list grid at `/admin/prices` with base-price placeholders |
| AW-10 | Settings (all sections) | MUST | Tested | API settings test (owner-only, number formats, GSTIN/state consistency); browser: business, invoicing, Tally, WhatsApp, reminder sections |
| AW-11 | Users (owner) | MUST | Tested | API users test (owner manages staff, last owner kept, reset revokes sessions); browser: role select and active toggle, own row disabled |
| AW-12 | Accounting sync page | MUST | Tested | API sync overview/retry/resolve tests; browser: connected banner, counts (9 synced), Tally names check, recent list (`admin-sync-1280.jpg`) |
| AW-13 | Picking summary + print | MUST | Tested | API picking test; browser: item totals across 3 approved orders + per-order slips; print view 200 text/html |
| AW-14 | Slip print, statements | MUST | Tested | API document tests; browser fetch: slip, invoice HTML, invoice PDF (application/pdf), statement all 200 |
| AW-15 | Audit log (owner) | MUST | Tested | API "audit log records changes with before/after and redacts secrets"; browser: audit table with filter (timestamps kept on one line) |
| AW-16 | WhatsApp simulator page (demo/dev only) | MUST | Tested | API WhatsApp tests drive the simulator; browser: "10 kulfi 2 fries" → parsed draft with a "Review & confirm" link (`admin-simulator-1280.jpg`) |
| AW-17 | Pending registrations | MUST | Tested | API "registrations can be approved into customers or dismissed"; browser: Customers → "New numbers" tab |
| AW-18 | Responsive to 375 px; keyboard paths | MUST | Tested | Browser at 375: drawer opens/closes, closed drawer is hidden from the tab order, no horizontal page scroll (`scrollWidth` 375). Found + fixed: order detail overflowed, stat cards one per row, filter labels beside inputs, drawer shadow showing while closed |
| AW-19 | Vitest: order detail, receipt actions | MUST | Tested | `src/test/admin.test.tsx`: order detail (edit, approve, reject), collections (confirm "I've paid", record payment), login; 12 web tests pass |
| AW-20 | Browser-verified | MUST | Tested | Browser run 2026-11-20 over every admin page in `npm run demo`; no failed requests. Found + fixed: unknown admin URLs silently showed the inbox (now a not-found page); simulator phone picker moved next to the chat |
| AW-21 | Admin dark theme | COULD | Deferred | Not built (COULD). Listed in the roadmap |

## M7 · Parity & legacy removal

| ID | Item | Pri | Status | Evidence / notes |
|---|---|---|---|---|
| P-01 | Parity checklist (every legacy capability exists) | MUST | Tested | `docs/PARITY_CHECKLIST.md`: every legacy route, module, WhatsApp behaviour and screen mapped to its replacement + test. Gap found + fixed: admin login lacked the legacy show/hide password control (Vitest now covers it); `voucherDate()` fixed-date mode gained a unit test |
| P-02 | Delete `backend/`, `frontend/`; fictional demo data only | MUST | Tested | One commit removes both folders (36 files incl. `backend/data/*.json` with real customer data) and their ESLint/Prettier/.gitignore entries; demo data is fictional (`tools/seed-demo.ts`, test "creates fictional demo data with valid-format GSTINs and fake phones"); `npm run check` green after removal. Real data stays in git history; rewriting it is an owner decision (`docs/OWNER_CHECKLIST.md`) |

## M8 · Polish & accessibility

| ID | Item | Pri | Status | Evidence / notes |
|---|---|---|---|---|
| Q-01 | Design-consistency pass | MUST | Tested | Admin order totals right-aligned like the invoice; 7-day chart gains weekday labels + weekly total (was hover-only); inbox tiles all link to an action; simulator, filters, stat grid, audit columns tidied (M6); not-found page. Browser-checked at 1280/375 |
| Q-02 | Accessibility fixes (focus, labels, aria-live, contrast, reduced motion) | MUST | Tested | Out-of-stock rows no longer use opacity (contrast 2.6:1 → full); admin skip link; Escape closes the drawer and returns focus; closed drawer out of the tab order; Show/Hide password with `aria-pressed`; focus-visible, aria-live (cart total, toasts, admin new-order total, simulator), reduced motion already in place. Browser-verified (skip link focuses `main`; Escape → focus on the menu button) |
| Q-03 | Lighthouse a11y ≥ 90 on shop, orders, account (scores reported) | MUST | Tested | Lighthouse 13.6.0 mobile (`npm run lighthouse`), final run: shop / orders / account accessibility **100 / 100 / 100**, performance 100 / 100 / 100, best practices 100. First run was 96 on shop (contrast), fixed. Details + earlier runs in `docs/QUALITY_REPORT.md` |
| Q-04 | Perf fixture 500 items / 200 customers / 5,000 orders (timings reported) | MUST | Tested | `npm run perf` (`tools/perf.ts`) builds the fixture through the service layer and times 19 endpoints × 30: every median < 100 ms, worst p95 137 ms (picking summary, oversized backlog). Found + fixed: responses weren't compressed (gzip added; entry JS 268 kB → 83 kB on the wire). Full table + machine in `docs/QUALITY_REPORT.md` |
| Q-05 | Print styles: invoice A4 + narrow, slip, picking, statement | MUST | Tested | Printed to PDF via headless Chrome with CSS page sizes and read back: invoice A4 1 page; thermal invoice now really 80 mm (named `@page thermal`; was printing A4); slip + picking tick column fixed (was ¼ of the width); statement A4; no split rows/boxes, headers repeat. `docs/QUALITY_REPORT.md` § Print |
| Q-06 | Copy review | MUST | Tested | All UI strings + every API error message reviewed; two reworded (cursor, duplicate price list). `docs/QUALITY_REPORT.md` § Copy review |

## M9 · Production readiness

| ID | Item | Pri | Status | Evidence / notes |
|---|---|---|---|---|
| R-01 | Multi-stage Dockerfile (api + built web) | MUST | Implemented — needs owner verification | `Dockerfile` (deps → web build → runtime with the API's production deps only, non-root, HEALTHCHECK). Docker isn't available here, so the image was never built. Its runtime stage was reproduced by hand: `npm ci --omit=dev -w @tally/api` (49 MB, no dev tools after moving `mongodb-memory-server` to a dev dependency), same file layout, booted with `NODE_ENV=production`: `/health` 200, `/ready` db true, SPA + gzip + immutable assets, HSTS, `create-user` works. The healthcheck one-liner was rewritten after it crashed on Windows |
| R-02 | Example `render.yaml` | MUST | Implemented — needs owner verification | `render.yaml` (Docker runtime, `/ready` health check, secrets `sync: false`, `APP_SECRET` generated, autoDeploy off). Not applied to any account |
| R-03 | Bridge packaging + Windows service instructions | MUST | Tested | `npm run package:bridge` → `dist/tally-bridge/` (plain JS via `module.stripTypeScriptTypes`, no node_modules). `tools/test/package-bridge.test.ts` runs it as its own process against the real API + fake Tally: every queued voucher posted once. NSSM and Task Scheduler steps in `docs/ACCOUNTING_INTEGRATION.md` (not run as a real Windows service: needs owner verification on the Tally PC) |
| R-04 | `npm audit` 0 vulnerabilities | MUST | Tested | `npm audit`: 0 vulnerabilities (all deps) and 0 with `--omit=dev`, 2026-11-20; CI runs `npm audit --omit=dev` |
| R-05 | Security review against `docs/SECURITY.md` | MUST | Tested | `docs/SECURITY.md`: threat model, each control traced to code + test, review table (fixes: `mongodb-memory-server` out of production deps, Twilio option documented as not built), known limits |
| R-06 | Docs (§15) complete and truthful | MUST | Tested | README (Mermaid, demo quick start), ARCHITECTURE (components, data model, state machines, bridge sequence, runtime deps), ACCOUNTING_INTEGRATION, INVOICING_AND_GST, WHATSAPP, SECURITY, OWNER_CHECKLIST, DEPLOYMENT_GUIDE (both modes/transports, Docker, render.yaml, env table), TECHNICAL_AUDIT (Resolution column + after scorecard), IMPROVEMENT_ROADMAP (old → new ID map, future scope), PROJECT_OVERVIEW, PRODUCT_VISION, RESUME_HIGHLIGHTS (real counts). UI paths, setting names and numbers cross-checked against the code |
| R-07 | Final screenshots | MUST | Tested | `docs/screenshots/` (11): customer shop/review/account at 375, shop at 768, orders at 1280; admin inbox/order/sync/simulator at 1280, inbox/orders at 375. Retaken after the M8 changes (inbox chart, out-of-stock rows, order totals) |
| R-08 | `docs/FINAL_STATUS.md` | MUST | Tested | All 13 sections with measured numbers (526 tests, coverage, Lighthouse, perf, bundle, audit); end-to-end demo run over HTTP on 2026-11-20 (WhatsApp text → order #1008 → DF/26-27/0007 → In Tally) |

## v1.1 · From built to best to use (`docs/NEXT_PLAN.md`)

Requested 2026-11-23. P3 items wait for a real pilot.

| ID | Item | Pri | Status | Evidence / notes |
|---|---|---|---|---|
| V-P0.1 | Land the work (merge, push, CI on GitHub, prune branches) | Owner | Owner | Owner action, skipped by Claude |
| V-P0.2 | Tally verification kit `tools/tally-verify` (masters.xml, `npm run tally:verify`, Dr/Cr report) | MUST | Implemented — needs owner verification | `tools/tally-verify/` + `npm run tally:verify`: masters import (units, ledgers incl. GST duty heads, stock items; `masters.xml` kept in sync by a test); 6 scenarios × both conventions on separate TV party/sales ledgers + every docs/tally-samples file with unique numbers; read-back via Day Book (ISDEEMEDPOSITIVE) and Trial Balance (Dr/Cr columns); verdict + Markdown report; refuses non-test company names; read-only `--inspect` for the 3 legacy vouchers; `--write` for manual import. 10 tests against a scripted stand-in + fake Tally accepts all 12 vouchers. **Never run against a real Tally**; default convention unchanged (ADR 0013 "Result: pending") |
| V-P0.3 | Automated end-to-end test of the whole loop in `npm run check` (+ crash-after-accept) | MUST | Tested | `tools/test/e2e.test.ts` (runs in `npm run check`): signed webhook POST to `/api/webhooks/whatsapp` "10 kulfi 2 fries" → bot link → customer session → quote → order (idempotent double tap) → staff approve → real bridge agent (`runOnce` + `HttpBridgeApi`) over HTTP → fake Tally Sales voucher → UPI receipt → Receipt voucher → customer balance = before + invoice − receipt. Crash-after-accept variant: unknown → existence check → exactly one voucher. [SHOULD] Playwright browser E2E: not done yet |
| V-P0.4 | Webhook `--record` mode saving redacted real payloads as fixtures | MUST | Implemented — needs owner verification | `WHATSAPP_RECORD_DIR` / `main.ts --record <dir>` keeps one redacted fixture per payload kind (only signed requests; never overwrites) via `classifyMetaPayload` + `redactMetaPayload` (`packages/whatsapp/src/record.ts`, 100% lines). Tests: redaction of 7 documented Meta shapes (phones mapped consistently, names/text/ids/media removed, our reply ids kept, still parses the same); every fixture in `test/fixtures/meta-simulated|meta-recorded` parses to its kind (8 simulated fixtures committed); API test records over the real webhook. Real payloads need the owner pilot on Meta test number |
| V-P0.5 | CI job builds the Docker image and checks `/health` + `/ready` in the container | MUST | Implemented — needs owner verification | CI job `docker` in `.github/workflows/ci.yml`: `docker build`, run against a `mongo:8.0` service, assert `/health`, `/ready` db true, `/` and SPA fallback, non-root uid, `create-user` inside the container, HEALTHCHECK → healthy, logs on failure. YAML parsed by Prettier. Rehearsed locally without Docker: clean `npm ci` + web build (OK, 84 kB gzip) and the runtime stage (M9). Runs for real on the first push (owner step V-P0.1) |
| V-1.1 | Display unit names; per-unit price; pieces ⇄ packs stepper | MUST | Tested | core `units.ts` (unitNames/unitName/describeQty/pluralize, 100% covered): "pcs"→piece/pieces, "PKT"→packet, "bx"→box…; items may override ("cone", admin field + CSV `unitName`, API test). Shop: "₹26.25 / piece incl. GST", "₹630.00 per peti"; pack items get "Order in petis" (stepper adds whole petis; loose qty rounds up; choice remembered per customer) and "24 pieces (1 peti)" under the stepper; review "24 pieces (1 peti) × ₹28.00 / piece"; order lines and WhatsApp replies say pieces/packets. Tally still receives base units. Vitest + browser 375 (Mango Kulfi 1 peti = 24 pieces, ₹706, minimum reached) |
| V-1.2 | Minimum-order progress in the cart bar; Review disabled with reason | MUST | Tested | Cart bar: progress bar (role=progressbar) + "Add ₹473.00 more for the minimum order (₹500.00)" / "Minimum order reached"; Review disabled with `aria-describedby` to the reason while short. Same basis as the server (grand total; estimate until the quote lands). Vitest (disabled below, enabled at the minimum); browser 375/1024/1280 |
| V-1.3 | "Usual" items not duplicated in All (tag instead) | MUST | Tested | With "Your usual items" shown, the main list becomes "Other items" without those rows; in a search or category the usual item stays in place with a small "usual" tag. Vitest (one row only; tag in search); browser 375 |
| V-1.4 | Repeat-last-order card on the shop | MUST | Tested | Card at the top of the shop when the cart is empty: "Repeat order #1013 · 2 items · ₹1,663.00 last time · prices may have changed" → Repeat re-prices via `/api/c/orders/:id/reorder`, fills the cart and opens review. Vitest (reorder called, cart qty 4, /cart); browser 375 |
| V-1.5 | Customer order page updates live | MUST | Tested | `GET /api/c/events` (own orders only, ids only); customer orders list and order page reload on a matching message. API test (only own orders, keys orderId/type only, 401 without session). Browser 375: order #1013 page changed "Waiting for approval" → "Approved" with invoice and history, no reload |
| V-1.6 | Hindi UI + language toggle remembered per customer | MUST | Tested | Hindi dictionary (apps/web/src/i18n/hi.ts) with English fallback; header switch saved per customer via PATCH /api/c/me (apps/api/test/language.test.ts: default en, persists, rejects fr, 401 signed out); i18n.test.ts guards untranslated keys and placeholders; customer.test switch test; browser 375/1024/1280: shop, orders, order history and account in Hindi, survives reload; price text wraps beside the stepper. npm run check green (web 21, api 99). |
| V-1.7 | Server-sent events for staff: live orders, sync state, payments; new-order toast | MUST | Tested | `GET /api/admin/events` (SSE, `services/live.ts`): order placed/approved/rejected/cancelled/fulfilment, `sync.changed` (new event from every job state mirror), receipt pending/confirmed, registrations; salesman scope applied; `no-transform` so gzip does not buffer. Web `lib/live.ts` (one shared EventSource, debounced reloads): inbox, orders list, order page, sync, collections reload; "New order #… from …" toast with optional sound (Sound on/off, remembered). Tests: API (owner and scoped salesman streams, sync change, closed stream removes its listener, 401 without session); Vitest with a fake EventSource (toast + reload only for this order). Browser 1280: simulator order → toast and list 11→12 rows without reload; approve from outside → order page "To review" → "Approved · Waiting for Tally" → "Approved · In Tally" |
| V-1.8 | Every inbox tile links to its filtered list | MUST | Tested | Tiles were links already but did not look clickable: added a chevron, hover lift and an accessible name ("To review: 1. Open the list"). "Today’s orders" now opens All with today’s date range (orders page reads `from`/`to` from the URL). Banner grammar fixed ("1 voucher needs attention"). Vitest checks the tile hrefs; browser at 1280/1024: hover state, today’s list total ₹3,905 = tile |
| V-1.9 | Order items table fits at 1024 px (Amount always visible) | MUST | Tested | Order items: Tally code + GST % on a second line under the item; the Disc. column only when a line has a discount or staff can edit one; money cells never wrap; tighter cell padding under 600 px; the actions/customer column is sticky from 901 px. Measured in the browser: table scrollWidth = clientWidth at 1024 (441), 1280, 1440 and 375 (309); actions panel stays at top 16 px while scrolling. Also fixed: the customer card showed the order-time Tally ledger, now the live name the voucher uses (ADR 0014) |
| V-1.10 | State code shown as "27 · Maharashtra" everywhere | MUST | Tested | `stateLabel()` in `admin/lib.tsx` (core `stateName`): customers list ("Unregistered · 27 · Maharashtra"), customer detail and the order’s customer card show "27 · Maharashtra"; selects and invoices already named states. Browser at 375 (no horizontal scroll) |
| V-1.11 | Keyboard shortcuts on orders (j/k/Enter/a/r/?) | MUST | Tested | `admin/shortcuts.tsx` (`useShortcuts` + help sheet + header button). Orders list: j/k move a highlighted row (scrolls into view), Enter opens it, x selects it for bulk approve (review tab). Order detail: a approve, r reject, u back. ? (or Shift+/) lists what is available. Off while typing in a field, with Ctrl/Cmd/Alt, or while a dialog is open; buttons carry `aria-keyshortcuts`. Vitest: help lists the keys, typing "a" in the note does nothing, r opens reject, a is blocked while the dialog is open, then a approves. Browser 1280: j j Enter opened #1009, ? opened help, a approved it |
| V-1.12 | Simulator renders template bodies and buttons/lists as chips | MUST | Tested | `TEMPLATE_BODIES` + `renderTemplateBody` in `services/messages.ts` (test: each body uses exactly {{1}}..{{n}} for its params); the admin simulator endpoint renders template sends with the approved body, also for templates configured under another name (API test); reply buttons and list rows render as WhatsApp-style chips (list rows with descriptions), time inside the message. Browser 2026-11-23 at 1280 ("hi" → menu chips, template payment_received rendered) and 375 ("Repeat last order" → Place order / Change chips) |
| V-1.13 | Richer demo seed (overdue, failed + unknown sync, pending I've paid, registration) | MUST | Tested | Seed adds: overdue invoices 50 and 80 days old (Gupta 31–60, Green Leaf 60+; inbox overdue ₹6,036 / 2 customers before the bucket move), a real Tally rejection (Corner Kirana ledger mistyped "Corner Kirana Stores" → hint), an unknown manual-only voucher, a pending "I've paid" (₹1,200), a pending registration; invoice numbers stay in date order. Browser 2026-11-23: inbox tiles, sync page with both problems; fixed the ledger name in the customer form + Retry → synced. Tests updated (packaged bridge now expects the deliberate failure) |
| V-1.14 | First-run setup wizard on an empty database | MUST | Tested | No accounts → /admin shows Set up Tally Automation; owner created with a setup code derived from APP_SECRET (logged at start-up, dead once an owner exists; one claim wins via a unique doc; rate-limited). Checklist reads each step from the data (business, Tally, catalog, staff, WhatsApp test) with inline bridge key and test send; Inbox banner until Finish. apps/api/test/setup.test.ts (6), apps/web/src/test/setup.test.tsx (2); browser via npm run demo -- --fresh at 375/1024/1280: claim → checklist, test not sent outside the window then sent after hi. npm run check green. |
| V-1.15 | Import catalog and customers from Tally with a diff | MUST | Implemented — needs owner verification | Bridge 1.1 reads stock items (unit, HSN, GST, group) and Sundry Debtors (GSTIN, state, address, mobile) on request; tolerant parsers for both Tally shapes (packages/tally/test/import.test.ts); diff new/changed/missing with typo hint, per-row import, new items hidden at price 0 (apps/api/test/tally-import.test.ts, 6 tests); demo loop over HTTP bridge (tools/test/e2e.test.ts); page test (apps/web/src/test/tally-import.test.tsx); browser 375/1024/1280: fetch → review → imported 2 items, 1 updated, 2 customers, 1 updated. Owner: run npm run tally:verify -- --import-check (read-only) on the real company. |
| V-2.1 | Web test depth: every data-changing button | MUST | Tested | Web tests 26 → 40 for this item (21 at the start of v1.1): router (params, wildcards, modified clicks, popstate, fallback) and API client (CSRF header, error/junk/offline mapping) in lib.test.tsx; Catalog toggles/add item/category/CSV check-then-import, Users add/deactivate, Sync retry/mark synced/re-send/check names, Settings save + server error + alerts + read-only (admin-pages.test.tsx); order pack/invoice/note/deliver with cash/cancel, customers add/edit/link/sign-out (admin-actions.test.tsx); customer cancel with confirmation and reorder (customer-actions.test.tsx). npm run check green. |
| V-2.2 | Daily owner summary on WhatsApp (8 pm) | MUST | Tested | Settings → Alerts: daily summary (off by default, 20:00 IST) to the staff alert numbers: orders/value today, to review, sync problems, overdue + top 3. Once per IST day; one-line template version. apps/api/test/alerts.test.ts; in the demo, switched on in Settings at 375 px → the scheduler sent it to the staff number (simulator). |
| V-2.3 | Bridge-offline alert (15 min, business hours); version in admin | MUST | Tested | Bridge quiet or Tally unreachable for N min (15 default) in business hours → one alert per outage, then 'connected again'; waits for business hours; off switch; none in accounting mode None. Sync page shows the bridge version and 'update available' (olderVersion test). apps/api/test/alerts.test.ts (4 tests incl. both). |
| V-2.4 | Backups doc + owner "Export all data" (zip of CSVs) | MUST | Implemented — needs owner verification | Settings → Export all data (.zip), owner only (new data.export permission): customers/items (re-importable), orders, order lines, receipts, adjustments, price lists, users (no passwords), audit log, settings.json, README. Own ZIP writer on node:zlib (round-trip + CRC test; opens in Expand-Archive with a Hindi file name). apps/api/test/export.test.ts (3); demo download 200 application/zip. docs/BACKUPS.md: Atlas (M0 has none), mongodump + Task Scheduler, restore drill — the Atlas/drill steps are owner actions. |
| V-2.5 | Bridge Windows scripts (NSSM install/uninstall), rotating log, `--check` | MUST | Implemented — needs owner verification | node bridge/main.js --check: app /health, key (one heartbeat), Tally HTTP, company open (LINEERROR = not open); plain-language OK/FAIL lines, exit 0/1 (apps/bridge/test/check.test.ts; packaged bridge --check as its own process in tools/test/package-bridge.test.ts). Rotating log file BRIDGE_LOG_FILE / --log-file (5 MB, 3 kept; tested). scripts/install-service.ps1 (NSSM: check first, auto start, restart, rotated log), uninstall-service.ps1, install-task.ps1 (Task Scheduler at boot as SYSTEM, restart every minute), uninstall-task.ps1 — shipped in the package; 0 PowerShell parse errors and every scheduled-task parameter exists on Windows 11. Not run on a real Tally PC (owner). |
| V-2.6 | Active sessions list with revoke; new-device login alert | MUST | Tested | My account: change password (repeat checked first) and 'Where you're signed in' (device label, sign-in/last active, masked IP, sign out one / everywhere else; this browser protected). Owner: Users → Sign out everywhere; GET /users/:id/sessions. Device cookie ta_d (HttpOnly, /api/admin) + last 10 hashes per user: a device new to an account WhatsApps the owners' phones (not on the account's first sign-in) and audits auth.new_device. apps/api/test/sessions.test.ts (4), apps/web/src/test/account.test.tsx; browser 375/1024/1280. npm run check green. |
| V-2.7 | Perf against real Atlas | Owner | Owner | Needs a real Atlas cluster: owner action |
| V-2.8 | Rate limits: single-instance documented or Mongo store | MUST | Tested | One limiter factory (apps/api/src/http/rate-limit.ts) for all 7 limiters; RATE_LIMIT_STORE=memory (default, one instance) or mongo (MongoRateLimitStore: one atomic pipeline upsert per hit, TTL-cleaned rateLimits, passOnStoreError). apps/api/test/rate-limit.test.ts: two app instances on one DB share the setup-claim limit with mongo (11th → 429 on either) and don't with memory; store window/decrement/reset. Documented in SECURITY.md, DEPLOYMENT_GUIDE env table, .env.example. npm run check green. |
| V-2.9 | Git history PII rewrite | Owner | Owner | Owner decision, skipped by Claude |

## 2026-12-01 audit · Phase A (`planning/audit-2026-12-01/MASTER_ROADMAP.md`)

| ID | Item | Priority | Status | Notes |
|---|---|---|---|---|
| A-01 | Push branch to the private remote | P0 | Tested | Pushed 2026-12-01 with owner approval; draft PR #5. First CI run 46595958497: `check` ✓ 2m18s, `docker` ✓ 58s — the Dockerfile builds and boots (P0.5 verified). |
| A-02 | Merge into `main` | P0 | Proposed | Waits for A-04 and owner go-ahead. |
| A-04 | Move untracked 2026-11-20 docs out of the main checkout's `docs/` | P0 | Implemented | Moved unchanged to `planning/2026-11-20/` in the main checkout on 2026-12-01; nothing deleted. |
| A-06 | Real-Tally verdict on the sign convention (P0.2) | P0 | Tested | 2026-12-01, read-only on the owner's TallyPrime (EDU): 1,923 Sales vouchers Tally created in a real company → party `Yes`/negative (Dr), Sale/CGST/SGST/Output IGST `No`/positive (Cr). The legacy app's 9 vouchers in "Test Automation" have the party `No`/positive (Cr = wrong). Default switched to `tally-export`; ADR 0013 Result recorded; regression test in apps/api/test/sync.test.ts. Nothing was posted to Tally. Company data backed up first (owner's D drive). |
| D-R1 | Dry run with a real distributor's masters (offline) | P1 | Tested | 2026-12-01: `npm run demo -- --masters` with the real company's 438 items / 327 debtors (private file, not in git). Import from Tally brought in 336 items + 327 customers; 102 items blocked for no item-level HSN (follow-up: inherit the stock group's HSN). Staff order → approve → invoice → voucher to fake Tally; the voucher matches the real company's own Sales vouchers ledger by ledger (party Yes/−, Sale/CGST/SGST No/+, balanced). Found and fixed: import showed "everything matches" when Tally refused the company; New order listed only 200 customers. Also found: business state defaults to Maharashtra (27). |
| D-R2 | Inherit HSN / GST rate from stock groups on import | P1 | Implemented — needs owner verification | 2026-12-04. The real company's items without HSN say `SRCOFHSNDETAILS = As per Company/Stock Group`. New `stockGroupImportQuery` / `parseStockGroupImport` / `inheritFromGroups` (@tally/tally); bridge reads groups best effort; rows show "(from group …)"; fake Tally answers stock groups; kit `--import-check` saves stock-groups.xml. Tests: tally unit (parse, chain, own values win, loop guard), bridge vs fake Tally, kit CLI. Company-level defaults are not read. Owner: re-run with Tally open to confirm how many of the 102 blocked items now import. |
| D-R3 | No default business state | P1 | Tested | 2026-12-04. `business.stateCode` is optional; `pricingSettings` throws 409 `BUSINESS_STATE_MISSING`; setup checklist lists "state"; Settings has "Choose your state…". apps/api/test/setup.test.ts. Demo seed and test helpers set their state explicitly. |
| A-05 | Clear dependency advisories | P0 | Tested | `cross-spawn` 7.0.6 → 7.1.2 (dev, via eslint; GHSA-ghv9-86vm-4v8m). `npm audit` 0. |
| B-03 | Dependency automation | P1 | Implemented | `.github/dependabot.yml` (npm weekly, grouped; actions monthly) and `.github/workflows/audit.yml` (weekly full audit incl. dev, non-blocking). CI actions bumped: checkout v7, setup-node v7, cache v6 (Node 20 deprecation warnings on the first run). |

## Legacy audit IDs → rebuild IDs

| Audit | Rebuild |
|---|---|
| C1 client pricing | D-06, A-12, A-13 |
| C2 guessable links | A-11, CW-02 |
| S4 lockout | A-11, A-13 (unlimited orders, idempotency) |
| C3 unsigned webhook | W-02, WA-01 |
| C4 duplicate vouchers | S-02, S-03, S-07, S-11 |
| C5 XML escaping | T-01, T-02 |
| C6 advisories | R-04 |
| C7 dev server exposed | F-07, R-01 (Express serves the build) |
| C8 no tests | every row's evidence |
| H1 env / launch | F-02, F-05 |
| H2/H3 hardcoded Tally, no IGST | A-02, D-02, T-01 |
| H8 health / hangs / leaks / Zod details | F-04, F-09 |
| H9 voucher numbers | D-09, A-16 |
| B10 trust proxy | A-06 |
| H12 real phones in repo/logs | F-03, P-02 |
| UI findings | CW-*, AW-*, Q-* |

## Verification log

| Date | What was checked | Result |
|---|---|---|
| 2026-12-04 | `npm run check` after stock-group inheritance and the state fix | green: 636 tests |
| 2026-12-01 | `npm run check` after the import-error and customer-search fixes | green: 633 tests |
| 2026-12-01 | Browser: New order search on the real-masters demo | customers past the first 200 (a search found 28 matches beyond the first 200) selectable |
| 2026-12-01 | GitHub Actions on PR #5 (first ever run) | `check` ✓, `docker` ✓ (image built, `/health`, `/ready` db:true, non-root, create-user, HEALTHCHECK healthy) |
| 2026-12-01 | `npm audit` (all deps) before / after fix | 1 critical (cross-spawn, dev) / 0 |
| 2026-12-01 | `npm run check` (local, before fix) | green: 629 tests, 79 s |
| 2026-11-20 | `npm install` (new workspaces) | 0 vulnerabilities |
| 2026-11-20 | `npm run check` (M0) | green |
| 2026-11-20 | `npm run demo` skeleton | boots; `/ready` 200; web served from API |
| 2026-11-20 | M1 package tests | core 306 tests (99.5% lines), tally 60 (100%), whatsapp 35 (100%) |
| 2026-11-20 | (legacy baseline) Frontend lint / build | Pass / pass (281 kB JS) |
| 2026-11-20 | (legacy baseline) `npm audit` both apps | 16 advisories (2 critical) |
| 2026-11-20 | M6 admin browser run (1280 + 375) | every page renders; approve → In Tally; simulator parses a text order |
| 2026-11-20 | Docker runtime stage reproduced without Docker (production install + boot) | health/ready/SPA/gzip/HSTS/create-user OK |
| 2026-11-20 | Packaged bridge (`dist/tally-bridge`) as a separate process against the real API + fake Tally | every queued voucher posted once |
| 2026-11-20 | `npm audit` / `--omit=dev` | 0 / 0 |
| 2026-11-20 | Final `npm run check` | green: 526 tests (core 306, tally 60, whatsapp 35, fake-tally 8, bridge 9, api 90, tools 6, web 12) |
| 2026-11-20 | End-to-end over HTTP on `npm run demo` | WhatsApp "10 kulfi 2 fries" → link → quote (IGST) → #1008 → DF/26-27/0007 → synced to fake Tally |
| 2026-03-29 | (legacy, from `backend/logs/app.log`) Tally push | 3 vouchers created, 0 errors |
