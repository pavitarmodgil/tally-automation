# Parity checklist: legacy prototype → v1 rebuild

This file shows that every capability of the legacy prototype (`backend/` + `frontend/`, last state at commit `69c6e0e` and earlier) exists in the rebuild. Each row names the replacement and the test or check that covers it. It was written before the legacy folders were deleted (tracker P-01). Git history keeps the old code.

Legend: **Same** = same capability. **Better** = same job, done more safely or completely. **Replaced** = deliberately changed because the legacy behaviour was a defect (the audit ID is given).

## Backend routes (`backend/server.js`)

| Legacy | What it did | Rebuild | Kind | Evidence |
|---|---|---|---|---|
| `GET /health` | uptime + timestamp | `GET /health` (liveness) and `GET /ready` (503 when MongoDB is down) | Better | `apps/api/test/health.test.ts`: "/health is ok without touching the db", "/ready is 503 when the db is down" |
| `POST /api/auth/login` | one shared admin password (bcrypt hash in `.env`), 8 h JWT kept in `localStorage` | `POST /api/admin/login`: named staff users with roles, scrypt hashes, opaque session in an httpOnly SameSite cookie, lockout after 5 failures, logout and password change revoke sessions | Better | `apps/api/test/auth.test.ts` (8 tests); tracker A-03, A-04 |
| `GET /api/customers` (admin) | list every customer | `GET /api/admin/customers` with search, salesman scope, detail page, CSV export/import | Better | `apps/api/test/admin.test.ts` "customers: GSTIN validation, unique phones, search, links, session revoke", "CSV export → import round-trips…" |
| `GET /api/customers/:phone` (public) | validate the order link by phone number; 403 `link_expired` once any order was placed | `GET /o/:token` → `POST /api/c/session`: random hashed link token, 7-day expiry, one exchange per link, then a customer session | Replaced (C2 guessable links, S4 lockout) | `apps/api/test/customer.test.ts` "exchanges once…", "expired links are refused", "a GET of /o/<token> … does not consume the token" |
| `GET /api/items` (public) | the whole catalog with rates, to anyone | `GET /api/c/catalog` (customer session): this customer's prices, stock/MOQ rules, never Tally names | Better | `customer.test.ts` "catalog uses this customer's prices and never exposes Tally names" |
| `POST /api/orders` (public, rate-limited) | store the client's items; prices taken from the request | `POST /api/c/quote` + `POST /api/c/orders`: server re-prices every line, 409 when prices changed, idempotency key, minimum order value, unlimited orders per customer | Replaced (C1 client pricing, S4) | `customer.test.ts` "quote → submit: a tampered price is ignored, a changed price returns 409, retries are idempotent", "invalid carts are explained" |
| `GET /api/orders?status=pending\|sent` | admin order list | `GET /api/admin/orders?tab=review\|approved\|sync\|all` with search, date range, cursor paging, bulk approve | Better | `orders.test.ts` "lists with tabs, search, date filters and cursor pagination…" |
| `GET /api/orders/:id` | admin order detail | `GET /api/admin/orders/:id` with tax breakdown, edits, timeline, documents, sync state | Better | `orders.test.ts`; `apps/web/src/test/admin.test.tsx` "shows the order with tax breakdown…" |
| `POST /api/orders/:id/send` | build voucher XML, write it to `backend/output/`, POST it to Tally, mark `sent` | Approve → invoice number allocated in a transaction → outbox job → bridge or direct transport posts to Tally under a lease → `created / rejected / unreachable / ambiguous` handled; XML downloadable per job; existence check before any re-post | Better (C4 duplicate vouchers, C5 escaping, H9 voucher numbers) | `apps/api/test/sync.test.ts` (14 tests, incl. "crash after Tally accepted → unknown → existence check → synced without a duplicate", "three bridges polling at once…"); tracker S-01…S-12 |
| — 503 "Could not reach Tally" | error to the clicking user | job stays queued, Tally PC shown offline, retried with backoff | Better | `sync.test.ts` "Tally offline…", "unreachable after claim → back to queued with backoff" |
| — 422 "Tally rejected the voucher" | raw Tally response shown | job `failed` with a plain-language hint (which ledger/item/unit), Retry after fixing the name | Better | `sync.test.ts` "rejected → failed with a plain-language hint; fix the name and retry → synced"; `packages/tally` response-parser tests |
| — manual import fallback (`backend/output/voucher_<id>.xml`) | file on the server's disk | "Download XML" per job on the Accounting sync page (`GET /api/admin/sync/jobs/:id/xml`) | Better | tracker S-09; browser check of the sync page |
| `TALLY_DATE` fixed in `.env` | every voucher dated 2025-04-01 (TallyPrime EDU limit) | voucher date = the invoice date (IST, approval day) by default; Settings → Tally can still pin a fixed date for an EDU licence (`accounting.dateMode: fixed`) | Better (H2) | `voucherDate()` in `apps/api/src/services/orders.ts`; settings test; EDU note in `docs/OWNER_CHECKLIST.md` |
| Voucher number `TA-<last 6 of ObjectId>` | not sequential, not GST-compliant | `{prefix}/{fy}/{seq:0000}` per financial year, gapless, allocated at approval | Replaced (H9) | `packages/core` numbering tests; `orders.test.ts` "approval allocates gapless per-FY invoice numbers" |
| Rate limiters (general + orders) | `express-rate-limit` per IP behind no proxy config | rate limits keyed on the real client IP with `trust proxy` hops from config; login lockout per user + IP | Better (B10) | `auth.test.ts` lockout test; tracker A-06 |
| CORS to the Vite dev origin | separate dev server exposed to the internet | Express serves the built web app; same origin; CSRF guard (Origin + `X-Requested-With`) | Replaced (C7) | `auth.test.ts` "requires … the CSRF header for writes (403)"; `health.test.ts` "sets security headers" |
| `errorHandler` middleware | 500 with the error message | uniform `{error:{code,message,issues?}}`, generic 500 with a request id, no internals | Better (H8) | `apps/api/test/errors.test.ts` "hides internal error messages on 500" |
| `validate` + `orderValidator` (Zod) | request validation | Zod schemas on every route; validation issues returned in the error shape | Same | route tests across `apps/api/test/*` |

## Backend modules

| Legacy | Rebuild | Kind | Evidence |
|---|---|---|---|
| `src/calculator.js` (CGST/SGST only, floating-point rounding) | `@tally/core` tax: integer paise, CGST/SGST **and IGST**, inclusive/exclusive pricing, discounts, round-off | Better (H3) | `packages/core/test` (306 tests, seeded invariants debit == credit, CGST == SGST) |
| `src/xmlBuilder.js` (string concatenation, no escaping) | `@tally/tally` sales + receipt voucher builders keeping the shape Tally accepted on 2026-03-29, with escaping and ledgers from settings | Better (C5) | `packages/tally/test`; `docs/tally-samples/` for owner import |
| `src/whatsapp.js` (Twilio, "order" keyword → link) | `@tally/whatsapp` Meta Cloud API client + `apps/api` conversation | Better (C3) | see the WhatsApp table below |
| `src/logger.js` (Winston, files, raw phone numbers) | pino to stdout with PII masking and secret redaction | Better (H12) | tracker F-03 |
| `src/middleware/auth.js` (JWT bearer) | `staffSession` + `requirePermission` guards, roles × routes table | Better | `auth.test.ts` "each role gets 403 exactly when it lacks the route's permission" |
| `src/models/Customer.js` (`phone`, `name`) | `customers`: display name, Tally ledger name, several phones, GSTIN + state, credit days/limit, salesman, price list | Better | `admin.test.ts` customers tests |
| `src/models/Item.js` (`name`, `rate`, `gst`, `unit`) | `items`: Tally name + display name, unit, GST, base price, MOQ/step/max, category, active, in stock; price lists and customer prices | Better | `admin.test.ts` items + price-list tests |
| `src/seed.js` + `data/customers.json`, `data/items.json`, `data/order.json` (real customers) | `tools/seed-demo.ts` (fictional "Demo Frozen Foods", fake phones, refused in production) for demos; `tools/migrate-legacy.ts` (dry run by default, idempotent) to bring the real data across from the legacy database | Replaced (H12) | `tools/test/tools.test.ts` (4 tests) |
| `.env.example` | root `.env.example` validated by `apps/api/src/config.ts` (fails fast listing every problem) | Better (H1) | `apps/api/test/config.test.ts` |

## WhatsApp (`backend/src/whatsapp.js`)

| Legacy behaviour | Rebuild | Kind | Evidence |
|---|---|---|---|
| Any message other than "order" → "Send the word *order*…" | greeting/unknown text → list menu; keywords work too | Better | `whatsapp.test.ts` "greeting → list menu; 'order' → CTA link; status, balance, help" |
| "order" from a registered number → personal link `/order/<phone>` | "order" → CTA button with a single-use signed link | Replaced (C2) | same test |
| Unregistered number → "please contact us" | unregistered number → pending registration, staff told, approve into a customer in one click | Better | "unregistered numbers become pending registrations and staff are told"; `admin.test.ts` registrations test |
| DB failure → apology message | webhook answers 200 fast and processes after; failures are logged with masked phones and the message is not lost (idempotent retry by message id) | Better | "is idempotent on the WhatsApp message id" |
| Unsigned Twilio webhook | Meta signature (`X-Hub-Signature-256`) checked on the raw body; 403 otherwise | Replaced (C3) | "POST with a missing, wrong or tampered signature gets 403 and is not processed" |

## Frontend (`frontend/src`)

| Legacy screen / control | Rebuild | Kind | Evidence |
|---|---|---|---|
| `/order/:phone` order form: item list, − / qty / + per item, Submit | `/shop`: search, categories, usual items first, stepper honouring MOQ/step/max, sticky cart with server quote, review sheet, confirmation | Better | `customer.test.tsx` stepper + catalog + quote tests; screenshots `customer-shop-*.jpg` |
| "Link expired" page | used/expired link page that offers a new link on WhatsApp | Better | `customer.test.tsx` "a used link explains itself and offers a new one on WhatsApp" |
| "Order submitted" page | confirmation with order number, My orders, Back to WhatsApp | Better | browser check CW-06 |
| (none) | My orders with timeline, invoice view/PDF, reorder, cancel; Account with balance, ageing, UPI pay, "I've paid" | New | `customer.test.tsx`; `customer.test.ts` |
| `/admin` password form with show/hide | `/admin` sign-in with username + password and a Show/Hide password button | Better | `admin.test.tsx` "shows the login page when signed out and signs in" (incl. the Show button) |
| Filter pills all / pending / sent | tabs To review / Approved / Sync issues / All + search + dates | Better | `orders.test.ts`; browser AW-03 |
| Refresh button | Refresh on the sync page; lists and counts reload after every action | Same | browser AW-02, AW-12 |
| "Send to Tally" button + "Sent" indicator | Approve (with master-name check first); sync chip "Waiting for Tally" / "In Tally" / "Tally rejected it" / "Needs checking"; Retry / It's in Tally / Re-send on the sync page | Better | `admin.test.tsx` approve; `sync.test.ts` "master check shows name mismatches before approval" |
| Toast that auto-dismisses after 4 s | `ToastProvider` (polite live region) | Same | `components/ui.tsx`; used across admin tests |
| Logout | Sign out (revokes the session on the server) | Better | `auth.test.ts` "logout revokes every session of the user" |
| JWT in `localStorage` | httpOnly cookie; nothing secret in browser storage | Replaced | `auth.test.ts` cookie test |
| Vite dev server reachable via ngrok | production build served by Express | Replaced (C7) | tracker F-07 |

## Behaviour that intentionally does not carry over

- **Phone number in the order URL** (`/order/9876543210`). Anyone could order as anyone (C2). Links are now random, hashed and single-exchange.
- **One order per link, forever** (the `linkUsed` flag). It locked customers out after their first order (S4). A customer session now allows any number of orders.
- **Client-supplied prices.** The server prices every order (C1).
- **Fixed `TALLY_DATE` as the only option.** Vouchers carry their real date by default; a fixed date is now an explicit setting for TallyPrime EDU, listed in `docs/OWNER_CHECKLIST.md`.

## Data

`backend/data/*.json` held the owner's real customer names and phone numbers. It is deleted together with `backend/`. Fictional demo data comes from `tools/seed-demo.ts`. The real data reaches the new database through `tools/migrate-legacy.ts` from the legacy MongoDB (an owner action). Git history still contains the old files; rewriting history is an owner decision listed in `docs/OWNER_CHECKLIST.md`.
