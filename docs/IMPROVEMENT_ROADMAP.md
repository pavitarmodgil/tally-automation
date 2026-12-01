# Improvement Roadmap — Tally Automation

> Created 2026-11-20 from [TECHNICAL_AUDIT.md](TECHNICAL_AUDIT.md). Live status is tracked in [IMPLEMENTATION_TRACKER.md](IMPLEMENTATION_TRACKER.md).
>
> **Status values:** Proposed → Implemented → Tested → Deployed.
>
> **Update 2026-11-20 (end of the v1 rebuild):** the rebuild used its own IDs (F-, D-, T-, W-, A-, S-, WA-, CW-, AW-, P-, Q-, R- in the tracker). The first table maps every item below to them. The original proposal is kept unchanged under "Original proposal" as a record.
> **Effort:** S ≈ under 2 h · M ≈ half a day · L ≈ 1–2 days.

## Status after the v1 rebuild

"Tested" means the tracker row has test or browser evidence. Nothing is **Deployed**.

| Old ID | Item | Rebuild IDs | Status |
|---|---|---|---|
| C1 | Server-side pricing | D-06, A-12, A-13 | Tested |
| C2 | Secure, expiring order links | A-11, CW-02 | Tested |
| C3 | Verify webhook signatures | W-02, WA-01 (Meta replaces Twilio, ADR 0006) | Tested |
| C4 | No duplicate vouchers | S-02, S-03, S-07, S-11 | Tested |
| C5 | Escape XML | T-01, T-02 | Tested |
| C6 | Patch vulnerable dependencies | R-04 | Tested (0 advisories) |
| C7 | No public dev server | F-07, R-01 | Tested; the Docker image needs owner verification |
| C8 | Test harness | F-01 and every row | Tested (526 tests, CI) |
| H1 | Working local setup | F-02, F-05, F-07 (`npm run demo`) | Tested |
| H2 | Configurable Tally settings | A-02, T-01 | Tested |
| H3 | IGST | D-02, T-01 | Tested |
| H4 | Full order lifecycle + recovery | D-07, A-15–A-18, S-07 | Tested |
| H5 | Admin customers and catalog | A-07–A-10, AW-07–AW-09 | Tested |
| H6 | Order data model hardening | A-13 (pricing snapshot), ADR 0014 | Tested |
| H7 | Backend structure | F-01, `docs/ARCHITECTURE.md` | Tested |
| H8 | Reliability and errors | F-04, F-09 | Tested |
| H9 | Sequential voucher numbers | D-09, A-16 | Tested |
| H10 | Rate limiting behind a proxy | A-06 | Tested |
| H11 | Tell the customer what happened | WA-13, WA-14, WA-15 | Tested |
| H12 | Privacy cleanup | F-03, P-02 | Tested in HEAD; **git history is the owner's decision** |
| H13 | README, docs, CI | F-01, R-06 | Tested |
| H14 | Production WhatsApp sender | W-02 + `docs/WHATSAPP.md` | Implemented; needs owner setup with Meta |
| M1 | Design system and brand | CW-01, Q-01 | Tested |
| M2 | Responsive admin | AW-18 | Tested |
| M3 | Accessibility | Q-02, Q-03 | Tested (Lighthouse a11y 100) |
| M4 | Customer order UX | CW-03–CW-09 | Tested |
| M5 | Admin order UX | AW-03, AW-04 | Tested |
| M6 | Frontend architecture | CW-01, CW-10 | Tested (84 kB gzip, lazy admin) |
| M7 | Money in paise | D-01 | Tested |
| M8 | Phone normalisation | D-04 | Tested |
| M9 | Request logging | F-03 | Tested |
| M10 | Security hardening | A-06, F-02 | Tested |
| L1 | Remove dead files | P-02 (old frontend deleted) | Done |
| L2 | Prune merged remote branches | — | Not done: needs owner approval (nothing was pushed or deleted) |
| L3 | Formatting + lint | F-01 | Tested |
| L4 | Admin dark mode | AW-21 | Deferred (COULD) |
| L5 | Customer PWA | — | Future |
| F1 | Tally Bridge agent | S-03, S-04, R-03 | Tested (packaged, end-to-end test) |
| F2 | Masters from Tally | S-08 reads ledger/stock/unit names to check them | Partly: names are checked, not imported |
| F3 | One-tap reorder | WA-06, CW-07 | Tested; "usual day" reminders are future |
| F4 | Free-text ordering | D-13, WA-10 (rule-based parser); WA-19 LLM | Parser tested; LLM deferred (ADR 0010) |
| F5 | Balance / credit check before accepting | A-22, credit hold | Tested (from the app's own invoices and receipts) |
| F6 | Users, roles, audit log | A-03, A-04, A-25 | Tested |
| F7 | Sales dashboard | AW-02 (action inbox + 7-day chart) | Partly; analytics are future |
| F8 | Multi-tenant SaaS | — | Future |

## Future scope after v1

| Idea | Value | Notes |
|---|---|---|
| **Payment gateway** (UPI intent/collect with webhooks) | Paid status without manual UTR checks | ADR 0007: links first, gateway later |
| **GSP / e-invoice (IRN)** | Required above the e-invoicing threshold | Today: Tally's own e-invoicing, or "Order confirmation" in `none` mode |
| **Busy, Marg, Zoho Books exports** | Distributors who don't use Tally | The connector interface (S-01) is the extension point |
| **WhatsApp Flows / catalog messages** | Order without leaving WhatsApp | Meta features; template and approval work |
| **Hindi UI** (and other languages) | Customers who prefer Hindi | Texts are centralised (`i18n/en.ts`, `TEXTS`) |
| **Voice-note transcription** | Many customers send voice notes | WA-20 interface planned; today they get "please type" |
| **LLM order parser** | Messages the rules can't read | Behind the existing parser interface; mocked tests only (WA-19) |
| Twilio fallback adapter | A second WhatsApp provider | WA-18, deferred |
| Import masters from Tally | One catalog | Extends S-08 |
| TOTP two-factor for owners | Account safety | SECURITY.md § Known limits |
| Sales analytics | By customer, item and week | Beyond the inbox |
| Customer PWA, admin dark theme | Comfort | L4, L5 |
| Multi-tenant SaaS | Many distributors | Data model is single-business today |

---

# Original proposal (2026-11-20, before the rebuild)

## Milestones

| Milestone | Goal | Items | Gate |
|---|---|---|---|
| **M1 · Safe & correct** | Nobody can forge prices, identities or duplicate vouchers; tests prove the money maths | C1–C8, H1 | All Critical items Tested |
| **M2 · Operable** | One distributor can run their week on it without scripts or Atlas console | H2–H9, H11 | Admin can onboard a customer and item, take an order, reject one, send one, recover from a Tally failure |
| **M3 · Polished** | Feels like a real product on phone and desktop | M1–M6 | Lighthouse a11y ≥ 90 on both pages; no console errors; mobile admin usable |
| **M4 · Launched** | Running on real hosting with a secure Tally connection | H10, H12–H14 (+ F1 if chosen) | Owner approval for hosting/costs; live smoke test passes |
| **M5 · Differentiated** | Reasons a distributor would pick this | F2–F4 | Discuss before starting |

---

## Critical — must fix before launch

### C1 · Server-side pricing
- **What:** The API accepts `finalPrice` from the browser and invoices with it.
- **Why:** Any customer can edit the request and get ₹1 invoices into the books. This is the most serious defect.
- **How:** Accept only `{ itemId|name, qty }` from clients. On order creation, load items in one query, compute unit price, line totals and GST on the server, and **snapshot** `rate`, `gst`, `unit`, `lineTotal` into the order. `/send` uses the snapshot, not the live catalog. Frontend keeps showing prices for display only.
- **Files:** `backend/src/validators/orderValidator.js`, `backend/server.js` (order routes + schema), `backend/src/calculator.js`, `frontend/src/pages/OrderForm.jsx`
- **Outcome:** Tampered prices are ignored; invoices always match the catalog at order time.
- **Status:** Proposed · **Testing:** API test posting a tampered price must store the catalog price. · **Effort:** M

### C2 · Secure, expiring order links (fixes phone-number links + permanent lockout)
- **What:** Links are `/order/<phone>`; any order sets `linkUsed`, after which that phone can never order again; `POST /api/orders` doesn't even check it.
- **Why:** Guessable links let anyone order as any customer and enumerate customer names. Lockout breaks repeat ordering, which is the core use case.
- **How:** New `OrderLink { token (32 random bytes, base64url, stored hashed), customerId, expiresAt (e.g. 48 h), usedAt }`. WhatsApp "order" issues a fresh link each time. `GET /api/order-links/:token` returns customer name + catalog; `POST /api/orders` requires the token and atomically marks it used (`findOneAndUpdate({token, usedAt: null, expiresAt > now})`). Remove the public `GET /api/customers/:phone`. Frontend route becomes `/o/:token`.
- **Files:** new `backend/src/models/OrderLink.js`, `backend/src/whatsapp.js`, `backend/server.js`, `frontend/src/App.jsx`, `frontend/src/pages/OrderForm.jsx`
- **Outcome:** Unguessable single-use links; customers can order as often as they like.
- **Status:** Proposed · **Testing:** API tests for valid / reused / expired / unknown token; two parallel submits with one token → exactly one order. · **Effort:** M

### C3 · Verify Twilio webhook signatures
- **What:** `/whatsapp/incoming` trusts any POST.
- **Why:** Forged requests can trigger replies and (today) leak order links.
- **How:** `twilio.webhook({ validate: true, url: PUBLIC_BASE_URL + "/whatsapp/incoming" })` using `TWILIO_AUTH_TOKEN`; skip validation only when `NODE_ENV=test`.
- **Files:** `backend/src/whatsapp.js`, `backend/.env.example`
- **Outcome:** Only Twilio can drive the bot.
- **Status:** Proposed · **Testing:** unsigned request → 403; correctly signed request (signed in test with `twilio.getExpectedTwilioSignature`) → 200. · **Effort:** S

### C4 · No duplicate vouchers (idempotent send)
- **What:** Concurrent "Send to Tally" calls can both push.
- **Why:** Duplicate Sales vouchers corrupt the books and are painful to find.
- **How:** Atomically claim the order: `findOneAndUpdate({ _id, status: { $in: ["pending","failed"] } }, { status: "sending" })`; 409 if not claimed. On success → `sent` with stored Tally response; on failure → `failed` with error. Parse Tally's `<CREATED>`/`<ERRORS>`/`<LINEERROR>` properly instead of string-matching `<STATUS>0`.
- **Files:** `backend/server.js` (send route), new `backend/src/tally/` client + response parser
- **Outcome:** At most one voucher per order, with a visible failure state.
- **Status:** Proposed · **Testing:** two parallel sends against a fake Tally server → one push, one 409. · **Effort:** M

### C5 · Escape XML
- **What:** Names are interpolated raw into voucher XML.
- **Why:** "R&S Bakers" or an item with `<` breaks the voucher.
- **How:** `escapeXml()` for every interpolated value; unit tests with `& < > " '`.
- **Files:** `backend/src/xmlBuilder.js`
- **Outcome:** Any valid name produces valid XML.
- **Status:** Proposed · **Testing:** unit test parses output with an XML parser. · **Effort:** S

### C6 · Patch vulnerable dependencies
- **What:** 2 critical + 10 high advisories (mongoose, proxy-addr, zod, axios, body-parser, react-router, …).
- **Why:** Known, fixable vulnerabilities.
- **How:** `npm audit fix` in both apps (non-breaking ranges), re-run build/lint/tests; review anything `--force` would change by hand.
- **Files:** `backend/package*.json`, `frontend/package*.json`
- **Outcome:** `npm audit` clean or each remaining advisory documented as not applicable.
- **Status:** Proposed · **Testing:** audit + full test suite. · **Effort:** S

### C7 · Stop serving the public site from the Vite dev server
- **What:** The customer site and webhook reach the internet through `vite dev` with `allowedHosts: true`.
- **Why:** Dev servers aren't hardened for public traffic, and the proxy chain hides client IPs.
- **How:** Express serves `frontend/dist` (SPA fallback) in production so there is one origin and no proxy; `allowedHosts` limited to localhost in dev. Works for both deployment options.
- **Files:** `backend/server.js`, `frontend/vite.config.js`, root `package.json` scripts
- **Outcome:** `npm run build && npm start` runs the real production app on one port.
- **Status:** Proposed · **Testing:** production build smoke test (pages load, API works, deep links refresh). · **Effort:** S

### C8 · Test harness and first tests
- **What:** No tests exist.
- **Why:** Money maths and Tally XML must be provably right, and C1–C5 need regression tests.
- **How:** Vitest + Supertest + `mongodb-memory-server` in backend; unit tests for `calculator` (rounding, multi-rate, balance invariant: credit == debit) and `xmlBuilder`; API tests for auth, orders, links, send (fake Tally HTTP server). Frontend: Vitest + Testing Library for the order form.
- **Files:** `backend/test/**`, `frontend/src/**/*.test.jsx`, both `package.json`
- **Outcome:** `npm test` green in both apps; runs offline (no Atlas, no Tally).
- **Status:** Proposed · **Testing:** — · **Effort:** M

---

## High priority

### H1 · Working local dev setup
- **What/Why:** Both launch configs are broken; `.env` loads relative to cwd; missing env vars fail late.
- **How:** `dotenv` with `path.join(__dirname, ".env")`; config module validating required env with Zod at boot; root `package.json` with `dev`, `build`, `start`, `test`; fix `.claude/launch.json` `cwd`s.
- **Files:** `backend/server.js`, new `backend/src/config.js`, `.claude/launch.json`, root `package.json`
- **Outcome:** One command starts everything; clear error if config is missing. · **Status:** Proposed · **Testing:** start from repo root and from `backend/`. · **Effort:** S

### H2 · Configurable Tally settings
- **What/Why:** Company "Test Automation", ledger names and a fixed 2025-04-01 voucher date are hardcoded — wrong for any real company.
- **How:** `Settings` document (company, sales ledger, CGST/SGST/IGST ledgers, voucher prefix, date mode: *order date* or *fixed date (EDU)*), editable in admin; env defaults.
- **Files:** `backend/src/xmlBuilder.js`, new `backend/src/models/Settings.js`, admin Settings page
- **Outcome:** Works against a real Tally company with correct dates. · **Status:** Proposed · **Testing:** XML snapshot tests per setting. · **Effort:** M

### H3 · IGST for inter-state customers
- **What/Why:** Only CGST+SGST is supported; out-of-state sales need IGST.
- **How:** Customer `state` + optional `gstin`; company state in Settings; `calculator` picks CGST/SGST vs IGST; XML emits the right ledgers.
- **Files:** `calculator.js`, `xmlBuilder.js`, `Customer.js`, admin customer form
- **Outcome:** Correct GST type per customer. · **Status:** Proposed · **Testing:** unit tests both paths. · **Effort:** M

### H4 · Full order lifecycle + recovery
- **What/Why:** Only pending→sent; no reject/cancel, failure state, or way to download the fallback XML the error message refers to.
- **How:** States `pending | sending | sent | failed | rejected | cancelled`; store Tally response + attempts; endpoints to reject (with reason), retry, and download XML.
- **Files:** `backend/server.js` → `routes/orders.js`, `AdminPanel` order detail
- **Outcome:** Admin can handle every real situation from the UI. · **Status:** Proposed · **Testing:** API tests per transition. · **Effort:** M

### H5 · Admin management of customers and catalog
- **What/Why:** Adding a customer requires editing JSON and running a script.
- **How:** CRUD API + admin pages for Customers (name = Tally ledger, phone, state, GSTIN, active) and Items (Tally stock name, display name, rate, GST %, unit, active). Keep `seed.js` for first-time import.
- **Files:** new routes + pages; enables the currently disabled nav items
- **Outcome:** No Atlas console or scripts needed day to day. · **Status:** Proposed · **Testing:** API + UI tests. · **Effort:** L

### H6 · Order data model hardening
- **What/Why:** Orders store a name string and a client price; no indexes.
- **How:** `customerId` reference + name snapshot; per-line snapshot (C1); totals snapshot; indexes `{status:1, createdAt:-1}`, `{customerId:1, createdAt:-1}`; one `Item.find({name: {$in}})` instead of N queries. Existing orders kept readable (no destructive migration).
- **Files:** `backend/src/models/Order.js` (moved out of `server.js`)
- **Outcome:** Historical orders invoice the way they were placed; faster queries. · **Status:** Proposed · **Testing:** API tests + legacy-order read test. · **Effort:** M

### H7 · Backend structure
- **What/Why:** `server.js` is a monolith.
- **How:** `app.js` (exported for tests) + `server.js` (listen); `routes/`, `services/` (orders, tally), `models/`, `config.js`. No framework change.
- **Outcome:** Testable, readable modules. · **Status:** Proposed · **Testing:** whole suite. · **Effort:** M

### H8 · Reliability & errors
- **What/Why:** Health lies when DB is down; 10 s hangs; internal errors leak; validation details empty.
- **How:** `/health` (liveness) + `/ready` (DB ping); exit on initial DB connection failure; `bufferCommands: false`; error handler returns generic message for 5xx with a request ID; return Zod `issues`.
- **Outcome:** Fast, honest failures. · **Status:** Proposed · **Testing:** API tests with DB stopped. · **Effort:** S

### H9 · Sequential voucher numbers
- **What/Why:** ObjectId-suffix numbers aren't sequential and can collide.
- **How:** Atomic counter per financial year → `TA/25-26/0001` (prefix from Settings).
- **Outcome:** Accountant-friendly numbering. · **Status:** Proposed · **Testing:** concurrent allocation test. · **Effort:** S

### H10 · Correct rate limiting behind a proxy
- **What/Why:** Limits are shared by all users behind the proxy.
- **How:** `app.set("trust proxy", <exact hop count for the chosen host>)`; key order limits by link token, login limit by IP.
- **Outcome:** One abuser can't lock out everyone. · **Status:** Proposed · **Testing:** API test with `X-Forwarded-For`. · **Effort:** S

### H11 · Tell the customer what happened
- **What/Why:** Customers get no confirmation beyond the web page.
- **How:** WhatsApp message on order received, accepted (sent to Tally), or rejected (with reason), via Twilio REST.
- **Outcome:** Closed loop for the customer. · **Status:** Proposed · **Testing:** service test with Twilio client mocked. · **Effort:** S

### H12 · Privacy cleanup before any public repo
- **What/Why:** Real phone numbers in `backend/data/customers.json`; phone numbers in logs.
- **How:** Replace sample data with fictional numbers; mask phones in logs (`98XXXXX210`); if the repo goes public, rewrite history (needs owner approval — rewrites remote history).
- **Outcome:** No personal data in the repository. · **Status:** Proposed · **Testing:** `git log -p` search for real numbers. · **Effort:** S (+ history rewrite)

### H13 · README, docs and CI
- **What/Why:** No README; template frontend README; no CI.
- **How:** Root README (problem, demo GIF, architecture, setup); GitHub Actions running lint, tests, build on PRs.
- **Outcome:** Recruiter-readable repo with a green badge. · **Status:** Proposed · **Testing:** CI run. · **Effort:** S

### H14 · Production WhatsApp sender ❓
- **What/Why:** The Twilio sandbox needs each customer to opt in with a join code and isn't meant for production.
- **How:** Register a WhatsApp Business sender (Twilio or Meta Cloud API), approved templates for notifications. **Requires owner approval (external accounts, per-message costs).**
- **Status:** Proposed — blocked on decision · **Effort:** M (+ approval wait)

---

## Medium priority

| ID | What | Why | How | Files | Outcome | Status | Testing |
|---|---|---|---|---|---|---|---|
| M1 | Design system & brand | Placeholder brand, emoji icons, unloaded font, "frontend" title | Real brand name; self-hosted font; Lucide icons; tokens for type/spacing scale; shared `Button`, `Input`, `Badge`, `Card`, `Toast`, `EmptyState` | `frontend/src/styles/*`, `components/*`, `index.html` | Cohesive, professional look | Proposed | Visual check desktop + mobile |
| M2 | Responsive admin | 0 media queries; fixed sidebar | Sidebar → top bar + drawer under 768 px; tables → cards on mobile | `AdminPanel`, CSS | Admin usable on a phone | Proposed | 375/768/1280 px screenshots |
| M3 | Accessibility | Focus hidden, unlabeled qty inputs, toasts not announced | Visible focus rings, labels, `aria-live`, contrast ≥ 4.5:1, keyboard paths | CSS + pages | WCAG AA basics | Proposed | Lighthouse/axe |
| M4 | Customer order UX | Raw stock names, no review/confirmation, weak error states, broken WhatsApp link | Display names, review sheet, confirmation with order no. + total, branded error with retry, real contact link from Settings | `OrderForm.jsx` | Confident, fast ordering | Proposed | Component tests + browser run |
| M5 | Admin order UX | No search/filter/detail/GST view | Search, status/date/customer filters, pagination, detail drawer with GST breakdown, polling refresh | `AdminPanel` → `pages/admin/*` | Fast daily triage | Proposed | Browser run |
| M6 | Frontend architecture | Logic in two big pages | API client with 401 interceptor, hooks, route split (`/admin/*`), lazy-loaded admin bundle | `frontend/src/**` | Maintainable FE; smaller customer bundle | Proposed | Lint + tests + build size |
| M7 | Money in paise | Float drift (e.g. 300.6003) | Integer paise end to end, round once per line | `calculator.js`, models | No rounding surprises | Proposed | Property-style tests |
| M8 | Phone normalization | India-only `slice(-10)` | Store E.164; normalize on input | `whatsapp.js`, Customer model | Correct matching | Proposed | Unit tests |
| M9 | Request logging | No request logs/IDs; phones in logs | `pino-http` or Winston middleware with request ID, masked PII | backend | Debuggable production | Proposed | Manual |
| M10 | Security hardening | No headers, implicit body limits, env not checked | `helmet`, `express.json({limit})`, startup env validation, JWT secret length check | backend | Defense in depth | Proposed | API tests |

## Low priority

| ID | What | Why | How | Status |
|---|---|---|---|---|
| L1 | Remove dead files | `App.css`, `hero.png`, `react.svg`, `vite.svg`, template README, root `.vite/` | Delete; fill `package.json` metadata | Proposed |
| L2 | Prune merged remote branches | 4 merged branches on GitHub | Delete after owner approval | Proposed — needs approval |
| L3 | Formatting + backend lint | Inconsistent style, no backend ESLint | ESLint (flat) + Prettier in both apps | Proposed |
| L4 | Admin dark mode | Comfort | Token swap via `prefers-color-scheme` | Optional |
| L5 | Customer PWA | Add to home screen for weekly orderers | Manifest + icons | Optional |

## Future scope

| ID | Idea | Value | Note |
|---|---|---|---|
| F1 | **Tally Bridge agent** — small Windows service on the Tally PC that polls the cloud API for approved vouchers and posts them to `localhost:9000` | Cloud hosting 24/7 without exposing Tally; strong architecture story | **Becomes High (M4) if deployment Option B is chosen** |
| F2 | Sync stock items, rates and ledgers **from** Tally (XML export requests) | One source of truth; no double maintenance | Needs F1 or on-prem backend |
| F3 | One-tap reorder + "you usually order on Mondays" reminders | Retention | Builds on H11 |
| F4 | Free-text WhatsApp ordering parsed by an LLM, constrained to catalog, confirmed by customer | Matches how customers already order | After M2; cost per message to consider |
| F5 | Outstanding balance / credit-limit check from Tally before accepting | Fewer bad debts | Needs F2 |
| F6 | Multiple admin users, roles, audit log | Staff use | |
| F7 | Sales dashboard (by customer, item, week) | Makes the "Dashboard" nav real | |
| F8 | Multi-tenant SaaS | Monetization | Only with several distributors |
