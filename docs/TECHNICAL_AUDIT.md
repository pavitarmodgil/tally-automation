# Technical Audit — Tally Automation

> Audit date: 2026-11-20 · Commit `325abf2` · Auditor: Claude Code
>
> **Resolution update (end of the v1 rebuild, 2026-11-20):** the tables below now have a Resolution column, and sections A, C, E and F end with a resolution note. IDs in brackets (A-12, S-09, …) point to `docs/IMPLEMENTATION_TRACKER.md` rows with test evidence. The scorecard at the end compares before and after.
>
> **Evidence labels**
> - **[RUN]** reproduced by running the code or tools on 2026-11-20
> - **[CODE]** confirmed by reading the code path end to end; not executed
> - **[INFERRED]** likely, based on how the pieces fit together; not reproduced

## 0. What was run

| Check | Result |
|---|---|
| `frontend: eslint .` | **[RUN]** 0 problems |
| `frontend: vite build` | **[RUN]** succeeds — JS 281 kB (91 kB gzip), CSS 16 kB |
| `backend: npm test` | **[RUN]** no tests exist (script exits 1) |
| Backend lint | no ESLint config in `backend/` |
| `npm audit` backend | **[RUN]** 11 vulnerabilities — 2 critical (`mongoose` prototype pollution, `proxy-addr` IP spoofing), 6 high (`zod`, `axios`, `body-parser`, `form-data`, `ip-address`, `path-to-regexp`), 3 moderate. All have fixes via `npm audit fix`. |
| `npm audit --omit=dev` frontend | **[RUN]** 5 vulnerabilities — 4 high + 1 moderate in `react-router` ≤ 7.14.1. Fix available. |
| `.claude/launch.json` "backend" | **[RUN]** starts from repo root → `.env` not found → `MONGO_URI` undefined → server keeps running with no DB |
| `.claude/launch.json` "frontend" | **[RUN]** Vite root becomes repo root → every page returns **404** |
| Backend started from `backend/` | **[RUN]** env loads (10 vars); **Atlas refuses the connection from this machine's IP** (allowlist). DB-backed flows could not be exercised. |
| `GET /health` with DB down | **[RUN]** returns `{"status":"ok"}` |
| `GET /api/customers/:phone`, `/api/items` with DB down | **[RUN]** hang 10 s, then 500 with internal Mongoose message in the body |
| `POST /whatsapp/incoming` with forged `From`, no signature | **[RUN]** accepted and processed |
| `POST /api/orders` invalid body | **[RUN]** `{"error":"Validation failed","details":[]}` — details always empty |
| UI: `/admin` login (desktop), `/order/:phone` (desktop + 375 px) | **[RUN]** login renders cleanly; order page shows skeleton for ~10 s, then bare red text with no retry or branding |

---

## A. Product & concept

- The problem (WhatsApp orders re-keyed into Tally) is real and specific. Strong concept for one distributor.
- **Core loop is broken for repeat customers** (see S4): after a customer's first order, their link is refused forever. Wholesale customers reorder weekly, so v1 cannot go live as is.
- Missing for real use: managing customers and catalog without a script, rejecting/cancelling orders, telling the customer their order was accepted, IGST for out-of-state customers, voucher date = order date.
- Placeholders shipped in UI: `wa.me/XXXXXXXXXX` link (`frontend/src/pages/OrderForm.jsx:86`), disabled "Dashboard / Customers / Inventory" nav items, brand "Architectural Wholesale".

**Resolution (A):** repeat ordering works (S4); customers and the catalog are managed in the admin, with CSV; reject/cancel with reasons; WhatsApp notifications; IGST; voucher date = invoice date. Placeholders are gone. The `wa.me` number and brand come from Settings.

## B. UI/UX & design

| # | Finding | Evidence | Resolution (v1, 2026-11-20) |
|---|---|---|---|
| U1 | No responsive rules at all — 0 `@media` queries in 1,090 lines of CSS. Admin layout has a fixed 240 px sidebar; unusable on a phone. | [CODE] `frontend/src/index.css` | Fixed: responsive at 375/768/1280; the admin sidebar becomes a drawer (CW-12, AW-18) |
| U2 | Focus outlines removed (`outline: none` on inputs) → keyboard users can't see focus. | [CODE] `index.css:56` | Fixed: `:focus-visible` outline everywhere; Lighthouse a11y 100 (Q-02, Q-03) |
| U3 | Emoji used as UI icons (🛡️ 👁 🙈 ☁ 🛒 👥 📦) — render differently per OS and are announced oddly by screen readers. | [CODE] `AdminPanel.jsx` | Fixed: Lucide icons only |
| U4 | Stock item names shown raw to customers (`Kulfi_Punjabi_60ml`). Tally names are not display names. | [CODE] `OrderForm.jsx` | Fixed: separate display names; customers never see Tally names (API test) |
| U5 | Error state: plain red sentence, no brand, no retry; customer-lookup error is overwritten by the items error (last write wins). | [RUN] | Fixed: branded error, empty, offline and expired-link states with a next step (CW-09) |
| U6 | "Link expired" screen says "Your order has been placed!" even when the visitor never ordered in this session. | [CODE] `OrderForm.jsx:69-95` | Fixed: used/expired links explain themselves and offer a new link on WhatsApp |
| U7 | No review step before "Place Order"; success screen has no order number, items or total. | [CODE] | Fixed: review sheet with the server quote; confirmation with order number and total (CW-05, CW-06) |
| U8 | Admin: no search, date filter, pagination, order detail, GST breakdown or auto-refresh; one toast at a time; no `aria-live`. | [CODE] | Fixed: tabs, search, date filters, cursor paging, bulk approve, detail with GST breakdown, `aria-live` toasts (AW-03, AW-04) |
| U9 | `index.html` title is "frontend"; default Vite favicon; `Inter` is declared but never loaded; `App.css`, `hero.png`, `react.svg`, `vite.svg` are unused; `frontend/README.md` is the Vite template. | [CODE] | Fixed: the old frontend was removed; titles and branding come from Settings |
| U10 | Visual style is clean and consistent (tokenized colors, radii, shadows) — a good base to build a real design system on. | [RUN] screenshots | Kept: design tokens in one file (`styles/base.css`) and shared components |

## C. Frontend engineering

- Two page components hold all logic (`AdminPanel.jsx` 380 lines incl. login, list, toast). No shared components, API client, or hooks. [CODE]
- Prices computed in the browser and sent to the server (see S1). [CODE] `OrderForm.jsx:47`
- Floating-point money: `rate * (1 + gst/100)` stored unrounded (e.g. `286.286 × 1.05 = 300.6003`). [CODE]
- JWT kept in `localStorage`; 401 handling duplicated per call instead of an axios interceptor. [CODE]
- `react-router` version has 4 high advisories. [RUN]
- No tests, no type checking (plain JS). Lint is clean. [RUN]

**Resolution (C):** TypeScript strict with shared components, a typed API client and hooks; server-side prices; integer paise; httpOnly session cookies; no `react-router` (in-house router, ADR 0011); 12 Vitest tests + lint + typecheck in CI.

## D. Backend engineering

| # | Finding | Evidence | Resolution (v1, 2026-11-20) |
|---|---|---|---|
| B1 | `server.js` mixes config, the `Order` model, and every route (351 lines). | [CODE] | Fixed: packages + routes/services/documents layers (ARCHITECTURE.md) |
| B2 | Hardcoded Tally config: company `Test Automation` (`xmlBuilder.js:34`), ledgers `Sales`/`CGST`/`SGST`, and **every voucher dated `TALLY_DATE` (default 2025-04-01)** instead of the order date (`server.js:287`). | [CODE] | Fixed: company, ledgers, voucher types and date mode in Settings → Accounting; the date is the invoice date |
| B3 | Only intra-state GST (CGST+SGST). No IGST, no customer GSTIN/state. | [CODE] | Fixed: IGST, plus GSTIN/state per customer with check-digit validation |
| B4 | XML built by string interpolation with **no escaping** — a party or item name containing `&` or `<` (e.g. "R&S Bakers") produces invalid XML that Tally rejects. | [CODE] `xmlBuilder.js:43,70` | Fixed: escaped XML builder; special-character test (T-01) |
| B5 | Zod 4 errors expose `issues`, not `errors`, so `validate.js` always returns `details: []`. | [RUN] | Fixed: one error shape with Zod `issues` (F-04) |
| B6 | Error handler returns raw `err.message` for 500s (leaks internals, e.g. Mongoose buffering messages). | [RUN] | Fixed: generic 500 with a request ID (test "hides internal error messages on 500") |
| B7 | `/health` reports ok when MongoDB is down; startup continues after a failed DB connection; requests hang 10 s on Mongoose buffering. | [RUN] | Fixed: `/ready` returns 503 when the DB is down; the process exits if the DB is unreachable at boot (F-09) |
| B8 | Voucher number = last 6 hex chars of the ObjectId (`TA-3915C3`): not sequential, can collide, not per financial year. | [CODE] `server.js:283` | Fixed: `{prefix}/{fy}/{seq}` per FY, ≤ 16 chars, gapless, allocated at approval (D-09, A-16) |
| B9 | N+1 queries: one `Item.findOne` per order line, twice (on create and on send). | [CODE] | Fixed: items loaded in one query per quote/order |
| B10 | No `app.set("trust proxy")`. Behind the Vite proxy every request comes from 127.0.0.1, so the 10/hour order limit and the 5/15-min login limit are **shared by all users** — one person can lock everyone out. | [INFERRED] from `server.js:65-87` + proxy setup | Fixed: `TRUST_PROXY_HOPS`; per-client limits proven with `X-Forwarded-For` (A-06) |
| B11 | Phone handling assumes Indian 10-digit numbers (`slice(-10)`). | [CODE] `whatsapp.js` | Fixed: E.164 phones (`core/phone`) |
| B12 | `dotenv` loads `.env` relative to the working directory, not the file — the cause of the broken launch config. | [RUN] | Fixed: `.env` resolved from the repo root; `launch.json` fixed (F-02, F-05) |
| B13 | Manual-import fallback tells the admin to import `voucher_<id>.xml`, but there's no way to download it from the UI or API. | [CODE] | Fixed: "Download XML" per sync job (S-09) |
| B14 | Order lifecycle has only `pending → sent`. No `rejected`, `failed`, retry count, or stored Tally response. | [CODE] | Fixed: order, sync and fulfilment state machines with stored hints and events (D-07) |

## E. Database & infrastructure

- Indexes: only the unique indexes on `Customer.phone` and `Item.name`. Orders are queried by `phone`+`linkUsed` and by `status` sorted by `createdAt` with no index. [CODE]
- `Order.items[]` stores name + client price only — no snapshot of rate, GST %, unit, or totals at order time, so later catalog edits change how old orders are invoiced. [CODE]
- `Order.customer` stores the name string, not a reference — renaming a customer breaks the link to the Tally ledger. [CODE]
- No migrations tooling (fine for MongoDB at this size, but schema changes must be handled in code).
- Deployment: Vite **dev** server publicly exposed through ngrok with `allowedHosts: true` (`frontend/vite.config.js:7`). Dev servers aren't built for internet exposure (Vite has had several dev-server file-disclosure advisories). ngrok free URLs change on restart, forcing `.env` and Twilio console edits each time. [CODE]
- Architectural constraint: TallyPrime's HTTP server is on the business's Windows PC and has no authentication; it must never be exposed to the internet. Any cloud deployment needs an outbound-only bridge. See [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md).

**Resolution (E):** indexes on every query path (A-01). Orders store a full pricing snapshot and reference customers by ID, with the ledger name resolved at sync time (ADR 0014). The dev server is gone: the production build is served by Express, with a Dockerfile. The outbound-only Tally Bridge is built (S-03, S-04, R-03).

## F. Testing & reliability

- Zero automated tests. `calculator.js` and `xmlBuilder.js` are pure functions and the highest-value test targets (money and accounting correctness).
- **Duplicate vouchers race:** `/send` reads `status`, awaits the Tally HTTP call, then writes `status = "sent"`. Two concurrent sends (double-click, two tabs, retry after a slow response) both push → two Sales vouchers in the books. [CODE] `server.js:263-340`
- If Tally accepts the voucher but the DB write afterwards fails, the order stays `pending` and will be re-sent. [CODE]
- No CI.

**Resolution (F):** 526 automated tests with coverage gates and CI. The duplicate-voucher race is closed by the outbox, leases and an existence check before any re-post. Crash-after-accept and three concurrent bridges are tested (S-07, S-11).

## G. Security

| # | Severity | Finding | Evidence | Resolution (v1, 2026-11-20) |
|---|---|---|---|---|
| S1 | **Critical** | **Customer controls the price.** `finalPrice` is computed in the browser; the API only checks it is positive and the voucher is built from it. Editing the request yields ₹1 invoices in Tally. | [CODE] `OrderForm.jsx:47` → `orderValidator.js` → `server.js:224, 276` | Fixed: server-only pricing, 409 on change, idempotent submit (A-12, A-13) |
| S2 | **Critical** | **Order links are just phone numbers** (`/order/9876543210`). Anyone can guess them, read the customer's name (`GET /api/customers/:phone` is public → enumeration), and place orders as that customer. | [CODE] `App.jsx`, `server.js:180-192` | Fixed: random hashed single-exchange links + customer sessions; no public lookup by phone (A-11) |
| S3 | **Critical** | **Twilio webhook has no signature validation.** Anyone can POST forged messages. | [RUN] | Fixed: Meta `X-Hub-Signature-256` on the raw body; 403 otherwise (WA-01) |
| S4 | **Critical** (product) | **One-time-link logic** blocks a customer forever after their first order, and is only enforced on page load — `POST /api/orders` never checks `linkUsed`, so the "one-time" guard is cosmetic. | [CODE] `server.js:187, 207-233` | Fixed: unlimited orders per customer session |
| S5 | **Critical** | Dev server exposed to the internet (see E). | [CODE] | Fixed: Express serves the production build; Dockerfile (R-01) |
| S6 | **Critical** | 2 critical + 10 high dependency advisories across both apps. | [RUN] | Fixed: `npm audit` 0 (all and `--omit=dev`) (R-04) |
| S7 | High | XML injection/breakage via unescaped names (B4). Names are admin-controlled today, so impact is mostly correctness. | [CODE] | Fixed with B4 |
| S8 | High | Rate limits shared across all clients behind the proxy (B10). | [INFERRED] | Fixed with B10 |
| S9 | High | Real phone numbers committed in `backend/data/customers.json` (repo is private today; must be scrubbed **from history** before going public). Logs also store phone numbers in plain text (logs are git-ignored). | [CODE] | Fixed in HEAD: legacy data deleted (P-02), logs mask phones (F-03). **Git history still has them**: owner decision |
| S10 | Medium | Single shared admin password; JWT in `localStorage`; no startup check that `JWT_SECRET` / `ADMIN_PASSWORD_HASH` are set; no token revocation. | [CODE] | Fixed: named users with roles, scrypt, opaque revocable sessions, config validated at start (A-03, F-02) |
| S11 | Medium | 500 responses leak internal error text (B6). | [RUN] | Fixed with B6 |
| S12 | Low | No security headers (`helmet`), no request body size limit set explicitly. | [CODE] | Fixed: helmet CSP/HSTS, 100 kB JSON limit (A-06) |
| — | OK | `.env` is git-ignored and was never committed (`git log --all -- backend/.env` is empty). Admin password stored as bcrypt hash. Login is rate-limited. Admin routes require JWT. | [RUN] | Kept and strengthened (SECURITY.md) |

> **Session note:** during this audit a Node error message printed the full `MONGO_URI` (including the database user's password) into the Claude session output. It was not sent to any other service. Rotating that Atlas user's password is a low-cost precaution and will be needed anyway before production.

## Scorecard (at audit, prototype)

| Area | Score /5 | Comment |
|---|---|---|
| Concept & usefulness | 4 | Real, specific problem; hard Tally part solved |
| Core correctness | 2 | Pricing trust, repeat-order lockout, duplicate-voucher race |
| Security | 1 | Spoofable identity at every entry point |
| Code structure | 2.5 | Readable, well-commented; monolithic server, no shared FE components |
| UI/UX | 3 | Clean visual base; no responsive admin, weak error states |
| Testing | 0 | None |
| Deployability | 1 | Dev server + tunnel; broken launch config |
| Documentation | 2 | Good inline comments; no README; template FE README |

## Scorecard after the v1 rebuild (2026-11-20)

| Area | Before | After | Comment |
|---|---|---|---|
| Concept & usefulness | 4 | 4.5 | Same concept, now with collections, payments and WhatsApp self-service |
| Core correctness | 2 | 4.5 | Server pricing, gapless numbering, exactly-once vouchers, all tested; Tally sign convention still needs a real-Tally check |
| Security | 1 | 4 | Every entry point authenticated or signed; no 2FA yet (SECURITY.md § Known limits) |
| Code structure | 2.5 | 4.5 | Typed packages with clear boundaries; ADRs |
| UI/UX | 3 | 4.5 | Responsive, accessible (Lighthouse a11y 100), complete admin |
| Testing | 0 | 4.5 | 526 tests; coverage 97–100% where gated |
| Deployability | 1 | 3.5 | Dockerfile, render.yaml, bridge package; never deployed, image never built in Docker |
| Documentation | 2 | 4.5 | README, architecture, integration, GST, WhatsApp, security, owner checklist |

These scores are judgement calls by the same auditor, not measurements.
