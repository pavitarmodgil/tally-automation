# Technical Audit — Tally Automation

> Audit date: 2026-11-20 · Commit `325abf2` · Auditor: Claude Code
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

## B. UI/UX & design

| # | Finding | Evidence |
|---|---|---|
| U1 | No responsive rules at all — 0 `@media` queries in 1,090 lines of CSS. Admin layout has a fixed 240 px sidebar; unusable on a phone. | [CODE] `frontend/src/index.css` |
| U2 | Focus outlines removed (`outline: none` on inputs) → keyboard users can't see focus. | [CODE] `index.css:56` |
| U3 | Emoji used as UI icons (🛡️ 👁 🙈 ☁ 🛒 👥 📦) — render differently per OS and are announced oddly by screen readers. | [CODE] `AdminPanel.jsx` |
| U4 | Stock item names shown raw to customers (`Kulfi_Punjabi_60ml`). Tally names are not display names. | [CODE] `OrderForm.jsx` |
| U5 | Error state: plain red sentence, no brand, no retry; customer-lookup error is overwritten by the items error (last write wins). | [RUN] |
| U6 | "Link expired" screen says "Your order has been placed!" even when the visitor never ordered in this session. | [CODE] `OrderForm.jsx:69-95` |
| U7 | No review step before "Place Order"; success screen has no order number, items or total. | [CODE] |
| U8 | Admin: no search, date filter, pagination, order detail, GST breakdown or auto-refresh; one toast at a time; no `aria-live`. | [CODE] |
| U9 | `index.html` title is "frontend"; default Vite favicon; `Inter` is declared but never loaded; `App.css`, `hero.png`, `react.svg`, `vite.svg` are unused; `frontend/README.md` is the Vite template. | [CODE] |
| U10 | Visual style is clean and consistent (tokenized colors, radii, shadows) — a good base to build a real design system on. | [RUN] screenshots |

## C. Frontend engineering

- Two page components hold all logic (`AdminPanel.jsx` 380 lines incl. login, list, toast). No shared components, API client, or hooks. [CODE]
- Prices computed in the browser and sent to the server (see S1). [CODE] `OrderForm.jsx:47`
- Floating-point money: `rate * (1 + gst/100)` stored unrounded (e.g. `286.286 × 1.05 = 300.6003`). [CODE]
- JWT kept in `localStorage`; 401 handling duplicated per call instead of an axios interceptor. [CODE]
- `react-router` version has 4 high advisories. [RUN]
- No tests, no type checking (plain JS). Lint is clean. [RUN]

## D. Backend engineering

| # | Finding | Evidence |
|---|---|---|
| B1 | `server.js` mixes config, the `Order` model, and every route (351 lines). | [CODE] |
| B2 | Hardcoded Tally config: company `Test Automation` (`xmlBuilder.js:34`), ledgers `Sales`/`CGST`/`SGST`, and **every voucher dated `TALLY_DATE` (default 2025-04-01)** instead of the order date (`server.js:287`). | [CODE] |
| B3 | Only intra-state GST (CGST+SGST). No IGST, no customer GSTIN/state. | [CODE] |
| B4 | XML built by string interpolation with **no escaping** — a party or item name containing `&` or `<` (e.g. "R&S Bakers") produces invalid XML that Tally rejects. | [CODE] `xmlBuilder.js:43,70` |
| B5 | Zod 4 errors expose `issues`, not `errors`, so `validate.js` always returns `details: []`. | [RUN] |
| B6 | Error handler returns raw `err.message` for 500s (leaks internals, e.g. Mongoose buffering messages). | [RUN] |
| B7 | `/health` reports ok when MongoDB is down; startup continues after a failed DB connection; requests hang 10 s on Mongoose buffering. | [RUN] |
| B8 | Voucher number = last 6 hex chars of the ObjectId (`TA-3915C3`): not sequential, can collide, not per financial year. | [CODE] `server.js:283` |
| B9 | N+1 queries: one `Item.findOne` per order line, twice (on create and on send). | [CODE] |
| B10 | No `app.set("trust proxy")`. Behind the Vite proxy every request comes from 127.0.0.1, so the 10/hour order limit and the 5/15-min login limit are **shared by all users** — one person can lock everyone out. | [INFERRED] from `server.js:65-87` + proxy setup |
| B11 | Phone handling assumes Indian 10-digit numbers (`slice(-10)`). | [CODE] `whatsapp.js` |
| B12 | `dotenv` loads `.env` relative to the working directory, not the file — the cause of the broken launch config. | [RUN] |
| B13 | Manual-import fallback tells the admin to import `voucher_<id>.xml`, but there's no way to download it from the UI or API. | [CODE] |
| B14 | Order lifecycle has only `pending → sent`. No `rejected`, `failed`, retry count, or stored Tally response. | [CODE] |

## E. Database & infrastructure

- Indexes: only the unique indexes on `Customer.phone` and `Item.name`. Orders are queried by `phone`+`linkUsed` and by `status` sorted by `createdAt` with no index. [CODE]
- `Order.items[]` stores name + client price only — no snapshot of rate, GST %, unit, or totals at order time, so later catalog edits change how old orders are invoiced. [CODE]
- `Order.customer` stores the name string, not a reference — renaming a customer breaks the link to the Tally ledger. [CODE]
- No migrations tooling (fine for MongoDB at this size, but schema changes must be handled in code).
- Deployment: Vite **dev** server publicly exposed through ngrok with `allowedHosts: true` (`frontend/vite.config.js:7`). Dev servers aren't built for internet exposure (Vite has had several dev-server file-disclosure advisories). ngrok free URLs change on restart, forcing `.env` and Twilio console edits each time. [CODE]
- Architectural constraint: TallyPrime's HTTP server is on the business's Windows PC and has no authentication; it must never be exposed to the internet. Any cloud deployment needs an outbound-only bridge. See [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md).

## F. Testing & reliability

- Zero automated tests. `calculator.js` and `xmlBuilder.js` are pure functions and the highest-value test targets (money and accounting correctness).
- **Duplicate vouchers race:** `/send` reads `status`, awaits the Tally HTTP call, then writes `status = "sent"`. Two concurrent sends (double-click, two tabs, retry after a slow response) both push → two Sales vouchers in the books. [CODE] `server.js:263-340`
- If Tally accepts the voucher but the DB write afterwards fails, the order stays `pending` and will be re-sent. [CODE]
- No CI.

## G. Security

| # | Severity | Finding | Evidence |
|---|---|---|---|
| S1 | **Critical** | **Customer controls the price.** `finalPrice` is computed in the browser; the API only checks it is positive and the voucher is built from it. Editing the request yields ₹1 invoices in Tally. | [CODE] `OrderForm.jsx:47` → `orderValidator.js` → `server.js:224, 276` |
| S2 | **Critical** | **Order links are just phone numbers** (`/order/9876543210`). Anyone can guess them, read the customer's name (`GET /api/customers/:phone` is public → enumeration), and place orders as that customer. | [CODE] `App.jsx`, `server.js:180-192` |
| S3 | **Critical** | **Twilio webhook has no signature validation.** Anyone can POST forged messages. | [RUN] |
| S4 | **Critical** (product) | **One-time-link logic** blocks a customer forever after their first order, and is only enforced on page load — `POST /api/orders` never checks `linkUsed`, so the "one-time" guard is cosmetic. | [CODE] `server.js:187, 207-233` |
| S5 | **Critical** | Dev server exposed to the internet (see E). | [CODE] |
| S6 | **Critical** | 2 critical + 10 high dependency advisories across both apps. | [RUN] |
| S7 | High | XML injection/breakage via unescaped names (B4). Names are admin-controlled today, so impact is mostly correctness. | [CODE] |
| S8 | High | Rate limits shared across all clients behind the proxy (B10). | [INFERRED] |
| S9 | High | Real phone numbers committed in `backend/data/customers.json` (repo is private today; must be scrubbed **from history** before going public). Logs also store phone numbers in plain text (logs are git-ignored). | [CODE] |
| S10 | Medium | Single shared admin password; JWT in `localStorage`; no startup check that `JWT_SECRET` / `ADMIN_PASSWORD_HASH` are set; no token revocation. | [CODE] |
| S11 | Medium | 500 responses leak internal error text (B6). | [RUN] |
| S12 | Low | No security headers (`helmet`), no request body size limit set explicitly. | [CODE] |
| — | OK | `.env` is git-ignored and was never committed (`git log --all -- backend/.env` is empty). Admin password stored as bcrypt hash. Login is rate-limited. Admin routes require JWT. | [RUN] |

> **Session note:** during this audit a Node error message printed the full `MONGO_URI` (including the database user's password) into the Claude session output. It was not sent to any other service. Rotating that Atlas user's password is a low-cost precaution and will be needed anyway before production.

## Scorecard (current)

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
