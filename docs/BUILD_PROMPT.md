# Build Prompt — Tally Automation v1 (rebuild from scratch)

> **For the owner:** start a new Claude Code session **in its own git worktree** of this repo (branched from `main`) and give it everything between the two `====` lines below. It's self-contained. The audit it's based on lives in `docs/` of the main checkout (uncommitted at the time of writing).
>
> Written 2026-11-20 · **Revised 2026-11-20 (r2):**
> - normal code libraries are fine;
> - "own vs. buy" now applies to *outside services*;
> - WhatsApp goes direct to Meta's Cloud API (Twilio only as an optional fallback);
> - Tally stays as the books behind a pluggable accounting connector;
> - new: our own GST invoice, collections with UPI payment links, receipts synced to Tally.
>
> Decisions made on your behalf are in §17; you can override any of them.

====================================================================

# Mission

You are the whole product team (product owner, architect, backend, frontend, designer, QA, security, DevOps, technical writer) for **Tally Automation**, the **front office for Indian wholesale distributors**. Customers order over WhatsApp and a mobile web page. Staff review the orders. Approved orders become **GST-correct invoices**. Payments are chased and recorded. Everything flows into the distributor's accounting system: **TallyPrime first**, through a pluggable connector.

The product owns everything *in front of* the books: ordering, pricing, invoices, collections and dispatch. It does **not** try to replace the accounting system (§4).

Rebuild it **from scratch, in this repository, on your worktree branch**, as a finished, tested, well-documented v1 that the owner can review, demo to recruiters, and give to a real distributor. Reuse the proven domain knowledge in the legacy code, but not its structure.

Work autonomously. The owner is not available to answer questions. When something is ambiguous, pick the option a careful senior engineer would pick, write it down as an ADR (`docs/adr/`), and keep going. The only reasons to stop early are the approval gates in §2.

---

# 1. What exists today (read the legacy code first)

The legacy code is in `backend/` (Express 5 + Mongoose + Twilio, plain JS) and `frontend/` (React 19 + Vite). It's about 2.8k lines. It has worked end to end: on 2026-03-29, TallyPrime (EDU) accepted three vouchers it posted (`<CREATED>1</CREATED>`, `<ERRORS>0</ERRORS>`).

**Proven knowledge to preserve:**
- `backend/src/xmlBuilder.js` is a voucher XML structure that has been **verified against real TallyPrime**. Keep this shape:
  - `ENVELOPE > HEADER > TALLYREQUEST=Import Data`
  - `IMPORTDATA > REQUESTDESC > REPORTNAME=Vouchers`, plus `STATICVARIABLES/SVCURRENTCOMPANY`
  - `VOUCHER VCHTYPE="Sales" ACTION="Create"` containing `DATE` (yyyymmdd), `VOUCHERTYPENAME`, `VOUCHERNUMBER` and `PARTYLEDGERNAME`
  - one `ALLINVENTORYENTRIES.LIST` per line: `STOCKITEMNAME`, `ISDEEMEDPOSITIVE=Yes`, `RATE "x/unit"`, a negative `AMOUNT`, `ACTUALQTY`/`BILLEDQTY "q unit"`, and a nested `ACCOUNTINGALLOCATIONS.LIST` to the Sales ledger (Yes, negative)
  - the party `LEDGERENTRIES.LIST` (No, positive total), then CGST and SGST `LEDGERENTRIES.LIST` (Yes, negative)

  Change it only where a new feature needs it, and flag every structural change for real-Tally verification (§15).
- `backend/src/calculator.js` derives the voucher total from already-rounded parts, so debit == credit. Otherwise Tally rejects the voucher with "mismatch in total amount".
- Tally names (company, ledgers, stock items, unit symbols) must match Tally **exactly**, including case.
- TallyPrime **EDU** restricts which voucher dates it accepts. That's why a fixed-date option exists.

**Audit findings (verified 2026-11-20). The rebuild must make each of these impossible:**

| ID | Defect in legacy | Where the rebuild fixes it |
|---|---|---|
| C1 | The browser sends `finalPrice` and the server invoices with it | §7 — the server is the only price authority |
| C2 | Order link is `/order/<phone>`: guessable, and lets anyone enumerate customer names | §8 Customer access |
| S4 | After one order, a customer is locked out forever; the "one-time" check only runs on page load | §8, plus idempotency keys |
| C3 | WhatsApp webhook has no signature check; forged POSTs are accepted | §9 WhatsApp |
| C4 | A double "Send to Tally" can create duplicate vouchers (check-then-act race) | §10 Accounting sync |
| C5 | XML is built with no escaping, so `R&S Bakers` breaks it | §10, `packages/tally` |
| C6 | 16 npm advisories, 2 of them critical | §5 Code libraries |
| C7 | The public site runs on the Vite **dev** server through ngrok with `allowedHosts: true` | §3 Architecture |
| C8 | Zero tests | §13 Quality |
| H1 | `.env` loads relative to cwd; both `.claude/launch.json` configs are broken | §3, M0 |
| H2/H3 | Company "Test Automation", ledgers and date are hardcoded; no IGST | §7, Settings |
| H8 | `/health` says ok while the DB is down; requests hang 10 s; 500s leak internal messages; Zod 4 error details are always empty | §12 |
| H9 | Voucher number is an ObjectId suffix: not sequential, can collide | §7 Numbering |
| B10 | No `trust proxy`, so rate limits are shared by all users | §12 |
| H12 | Real phone numbers in `backend/data/customers.json`; phone numbers in logs | Demo data is fictional; logs mask PII |
| UI | No responsive admin (0 media queries), focus outlines removed, emoji icons, raw stock names shown to customers, placeholder `wa.me/XXXXXXXXXX`, brand "Architectural Wholesale", page title "frontend" | §11, §14 |

If the main checkout's audit is readable at `D:\Development\tally-project\docs\` (`TECHNICAL_AUDIT.md`, `IMPROVEMENT_ROADMAP.md`, …), read it for detail. Copy those files into your worktree's `docs/` as your first commit (`docs: import audit baseline`). If you can't read them, this prompt is enough on its own.

---

# 2. Ground rules

**Autonomy.** Make routine, reversible engineering decisions yourself. Record any decision that's non-obvious or hard to reverse as a short ADR (`docs/adr/NNNN-title.md`: context, decision, consequences).

**Approval gates.** Do NOT do any of these; list them in `docs/OWNER_CHECKLIST.md` instead:
- push, open PRs, force-push, rewrite history, delete branches, or merge into `main`
- connect to the real MongoDB Atlas cluster, Meta/WhatsApp, Twilio, a real TallyPrime, a payment provider, or any paid API. You won't have the real `.env`; don't look for it or copy it from the main checkout.
- deploy anything, create accounts, buy anything, or make the repo public
- send any real WhatsApp message, SMS or email

**Truthfulness.**
- Never mark something done, tested or working without evidence: test output, a command result, or a screenshot you took.
- Anything you can't verify locally (real Tally, real Meta API) gets the status **"Implemented — needs owner verification"**, with exact verification steps in `OWNER_CHECKLIST.md`.
- No invented metrics anywhere, including the résumé doc.

**Commits.**
- Work on your worktree branch.
- Make small conventional commits (`feat(core): …`, `fix(api): …`, `test: …`, `docs: …`). Every commit must build and pass its tests.
- End every commit message with the attribution line your environment specifies.
- Commit at the end of every milestone, and also whenever a coherent unit is green.

**Durable memory.** Your context will be compacted during this long task. `docs/IMPLEMENTATION_TRACKER.md` is the source of truth:
- Re-read it at the start of every milestone.
- Update it, along with `docs/CHANGELOG.md`, in the same commit as the work.

**Order of work.**
- Follow the milestones in §16 in order.
- Inside a milestone, do [MUST] items first, then [SHOULD], then [COULD].
- If time or context is running out, a complete and tested [MUST] set beats a wide half-finished one.

**Removing legacy.** Build the new structure (`apps/`, `packages/`) alongside `backend/` and `frontend/`. Delete the legacy folders in one dedicated commit, and only after the new system reaches feature parity and the full test suite passes. Git history keeps the old code.

---

# 3. Architecture (decided — don't re-litigate)

```
repo/
  package.json            npm workspaces; scripts: dev, demo, build, start, test, lint, typecheck, check (= all)
  apps/api/               Express 5 API; in production also serves the built web app (one origin, no CORS)
  apps/web/               React 19 + Vite; two entry chunks: customer (/o, /shop, /orders, /account) and admin (/admin/*, lazy)
  apps/bridge/            Tally Bridge agent that runs on the Tally PC (minimal dependencies)
  packages/core/          Pure domain logic, no I/O: money, tax, pricing, quotes, order state machine, numbering,
                          invoice model, receivables maths, GSTIN, phone, IST/FY dates, UPI link builder, text-order parser
  packages/tally/         Pure Tally XML: sales and receipt voucher builders, export-query builders, tolerant response parser
  packages/whatsapp/      WhatsApp provider interface + Meta Cloud API client + simulator (+ optional Twilio adapter)
  packages/fake-tally/    Tally HTTP simulator for tests and demo
  tools/                  seed-demo, migrate-legacy, create-user scripts
  docs/                   all documentation (§15)
```

- **TypeScript everywhere, `strict: true`.**
  - Node 24 runs `.ts` directly through type stripping, so **api, bridge, packages and tools have no build step**. This was verified on this machine with Node 24.14, including importing a workspace package's `.ts` through its `node_modules` symlink.
  - Use only erasable syntax: no `enum`, no `namespace`, no constructor parameter properties.
  - Set `erasableSyntaxOnly` and `verbatimModuleSyntax`, plus `allowImportingTsExtensions` / `rewriteRelativeImportExtensions` as needed. Use explicit `.ts` import extensions.
  - `tsc --noEmit` is the type check. Vite builds the web app.
- **MongoDB** stays (there's existing data on Atlas, and the free tier is a good host).
  - Use the official `mongodb` driver with a thin repository layer and Zod-validated documents. This is a design choice for explicit queries; it isn't a ban on libraries.
  - Use a **new database name** (`tally_automation`, configurable) so the legacy database is never touched.
  - Use transactions where multi-document invariants need them. Tests use `MongoMemoryReplSet`.
- **Accounting is a connector, not a dependency (§10).**
  - `ACCOUNTING_MODE=tally`: approved invoices and receipts sync to TallyPrime through the bridge.
  - `ACCOUNTING_MODE=none`: our own invoices are the final documents, for distributors without Tally.
  - Both modes share one invoice snapshot.
- **Two Tally transports, one code path:**
  - `TALLY_TRANSPORT=bridge` (recommended for cloud): `apps/bridge` on the Tally PC polls the API over outbound HTTPS. Tally is never exposed to the internet, and customers can order while the PC is off.
  - `TALLY_TRANSPORT=direct` (the API runs on the Tally PC): the API runs the same bridge loop in-process against `TALLY_URL`.
- **Demo mode is a first-class feature.** `npm install && npm run demo` must start everything with **no accounts and no .env**:
  - in-memory MongoDB seeded with a fictional distributor
  - fake Tally on a free port, plus the in-process bridge
  - the WhatsApp **simulator** provider
  - demo users

  It prints URLs and demo credentials. Demo credentials live only in `tools/seed-demo.ts` and are refused when `NODE_ENV=production`. This is how recruiters and the owner will see the product.
- `npm run dev` runs with hot reload (Vite for web, `node --watch` for api) against a `.env`. `.env.example` documents every variable.
- **Time zone.** Business dates, the financial year (1 Apr – 31 Mar, e.g. `2025-26`), invoice dates and due dates are computed in **Asia/Kolkata**, even when the server runs in UTC. Test 23:30 IST on 31 March.

---

# 4. Outside services — what we own and what we connect to

This is the owner's actual "build our own" ask. **We own the front office. We connect to the channel and to the books.** Every outside service sits behind an interface we define, so it can be replaced without touching business logic.

| Service | Role | Decision |
|---|---|---|
| **WhatsApp (Meta)** | The channel where customers already are | Connect **directly to Meta's WhatsApp Cloud API** using our own client (§9). No middleman. |
| **Twilio** | Was the WhatsApp middleman; adds its own fee to every message | **Dropped as primary.** Optional fallback adapter behind the same interface [COULD]. |
| **TallyPrime** | Books, GST returns, e-invoice/e-way bill, audit trail, the CA ecosystem | **Keep as the system of record** via our own connector and bridge agent (§10). Never re-implement accounting. |
| **Tally's HTTP/XML server** | How we reach Tally | Accessed **only** by our bridge agent, on the LAN. |
| **ngrok / tunnels** | Exposed the local PC | **Removed.** Proper hosting plus the bridge replaces it. |
| **Payment gateway** | Automatic payment confirmation | **Not in v1.** Our own UPI payment links and QR codes, plus confirmation by staff (§7). A `PaymentProvider` interface exists for a gateway later. |
| **Speech-to-text / LLM** | Voice notes and free-text orders | Our own deterministic text parser first. Providers sit behind `TranscriptionProvider` / `OrderParser` interfaces, off by default, tested with mocks only (§9). |
| **Government GST systems (IRP, e-way bill)** | IRN/QR on e-invoices, e-way bills | **Not touched directly.** Tally does it in Tally mode. In `none` mode, a Settings flag stops us from presenting our document as a tax invoice when e-invoicing applies (§7). A GSP integration is Future. |
| **MongoDB Atlas, hosting** | Infrastructure | Buy (free/cheap tiers). Hosting choice needs owner approval. |

**Never rebuild:** double-entry bookkeeping, GST return filing, IRN generation, e-way bills, inventory valuation, purchases, payroll. Those are Tally's job, and the reason distributors keep it.

---

# 5. Code libraries — normal engineering

Use mainstream, well-maintained libraries normally. The rules:

- **Remove only what Node 24 already covers:**
  - `dotenv` → `process.loadEnvFile()` + `config.ts` validated by Zod, failing fast with the list of missing variables
  - `axios` → `fetch`
  - `uuid` → `crypto.randomUUID`
  - `cors` → not needed with one origin
  - `bcrypt` (native addon, painful on Windows) → `node:crypto` scrypt, using the OWASP-recommended parameters stored inside the hash string
- **Security-motivated design choices** (not "own code" for its own sake):
  - opaque session tokens, SHA-256-hashed in the DB, sent as httpOnly cookies (revocable; nothing in `localStorage`) instead of JWTs
  - the native Mongo driver instead of Mongoose
  - no official Meta SDK, because the Cloud API is a plain HTTPS/JSON API; we write a small typed client
- **Suggested libraries** (use or swap for equivalents; justify additions in an ADR):
  - api: `express`, `mongodb`, `zod`, `pino` (+ `pino-http`; use its redaction for PII), `helmet`, `express-rate-limit`
  - documents: `pdfkit` (invoice PDF with an embedded Noto Sans font so ₹ renders), `qrcode` (UPI QR)
  - web: `react`, `react-dom`, `react-router` (latest patched), `lucide-react`
  - dev: `typescript`, `@types/*`, `vite`, `@vitejs/plugin-react`, `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `eslint`, `typescript-eslint`, `eslint-plugin-react-hooks`, `prettier`, `mongodb-memory-server`
  - tests: `node:test` for packages, api and bridge (built in; runs `.ts` directly); Vitest for web
- **Keep it lean.**
  - The customer bundle has a budget (§13).
  - The bridge agent should need nothing beyond Node, because it's installed on the distributor's PC.
  - List every runtime dependency with its purpose in `docs/ARCHITECTURE.md`.
- `npm audit` must report **0 vulnerabilities**. Otherwise, document why each remaining advisory doesn't apply.

---

# 6. Who uses this — design from every seat

Every [MUST] feature traces back to one of these people.

| Role | Context | Needs → features |
|---|---|---|
| **Retailer** (bakery, kirana, café owner) | Cheap Android, patchy 3G/4G, busy, orders weekly, often types in Hinglish | Order in under a minute; **"usual items" first**; **repeat last order** from WhatsApp; prices incl. GST and the exact total before confirming; confirmation, invoice and status on WhatsApp; **see what I owe and pay by UPI in one tap**; cancel before approval; links that never "expire on them" confusingly; big tap targets; works at 360 px |
| **Distributor owner** | Approves orders; cares about money and errors | WhatsApp alert for new orders; dashboard **inbox** (to review / sync problems / Tally offline / overdue payments); **who owes me how much, since when**; credit-hold flag; minimum order value; staff accounts; settings without code |
| **Order-desk staff** | Takes WhatsApp and **phone** orders all day | Review queue; edit quantities or remove out-of-stock lines before approving (customer is told what changed); reject with a reason; **create an order on behalf of a customer**; send a customer their order link; record payments |
| **Salesman (field rep)** | Visits shops, books orders and collects cheques/cash on a phone | Mobile admin; create orders for **assigned customers only**; record a collection on the spot; see their own orders |
| **Accountant / CA** | Lives in Tally | Exact Tally names; one invoice number used everywhere (GST-legal format); CGST/SGST vs IGST by place of supply; round-off ledger; narration with order number; **receipts in Tally against the right invoice**; voucher XML download; plain-language Tally error hints; CSV exports with tax breakdown; audit log |
| **Warehouse / packer** | Picks and packs approved orders | Printable order slip; **daily picking summary** (item-wise totals across approved orders) |
| **Delivery** | Drops goods, sometimes collects cash | Mark dispatched / delivered (with an optional cash collection) from mobile admin → customer notified |
| **Developer / recruiter** | Evaluates the repo | `npm run demo` works offline in one command; clean README, architecture doc, ADRs, tests, CI |

---

# 7. Money, tax, pricing, invoices, collections (`packages/core`) — the heart of the product

**Rule zero: the server is the only price authority.**
- Clients send `{ itemId, qty }` and nothing else.
- Every displayed total comes from a server quote, or is a clearly provisional estimate built from server-provided unit prices.
- Each order stores a full **snapshot** of everything used to price it. The invoice, the PDF and the Tally voucher are all rendered from that one snapshot.

**Money.**
- All amounts are **integer paise** (`number`, safe-integer checked). There is no float money anywhere.
- Parse decimal strings straight to paise. `Math.round(1.005 * 100)` gives `100` on this machine, which is the bug to avoid.
- Rates are **basis points** (5% = `500`).
- Round half away from zero, in integer arithmetic.
- Display with `Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" })` and tabular numerals.

**Tax (GST).**
- The GST rate is **data per item**. Never hardcode slabs; they changed in September 2025.
- Each item has an HSN code.
- **Place of supply:**
  - The customer's `stateCode` comes from their GSTIN's first two digits, otherwise staff enter it. The company's `stateCode` is in Settings.
  - Same state → CGST + SGST, each at rate/2 per line, rounded per line, so the two are equal.
  - Different state → IGST.
- **GSTIN:** validate the format, the state code and the **mod-36 check digit**. Write our own implementation, with tests on known-valid GSTINs and the state-code table.
- **Registration type:** `regular | composition | unregistered`.
- **Pricing basis** (a Settings switch):
  - *Exclusive* (default): price + GST.
  - *Inclusive*: line total = inclusive unit × qty exactly; taxable = round(lineTotal × 10000 / (10000 + rateBp)); tax = lineTotal − taxable. Document how an odd paisa is split between CGST and SGST.
- **Round-off** (optional): round the invoice to the nearest rupee and post the difference to a configurable "Round Off" ledger with the correct sign.
- **Invariants:** test these with seeded random carts (a tiny PRNG of our own, thousands of cases):
  - every voucher has total debits == total credits to the paisa
  - CGST == SGST per line in exclusive mode
  - |round-off| ≤ 50 paise

**Pricing resolution.**
- Look up the price in this order: customer-specific item price → the customer's price list (e.g. "Retail", "HoReCa", "Distributor") → the item's base price.
- Line discounts (in basis points) can be set **only by staff with permission**, and are logged.
- Enforce per item: active flag, out-of-stock flag, MOQ, **order step** (multiples of N), and an optional maximum.
- Enforce a minimum order value per order (from Settings).
- Quantities are integers in the item's Tally unit. An optional pack size and label (e.g. 1 *peti* = 24 pcs) is used for display and by the parser.
- `POST /quote` returns a fully priced cart. On submit, the server re-prices; if anything changed since the quote the client showed, return **409 with the new quote**, so the customer confirms the new price rather than seeing a silent change.

**Numbering.**
- The order number shown to customers is short and sequential (`#1042`).
- The **invoice number** is the same everywhere: our invoice, the PDF and the Tally voucher.
  - It's allocated **at approval** from an atomic per-financial-year counter, so rejected orders leave no gaps.
  - The format comes from Settings, e.g. `{prefix}/{fy}/{seq:0000}` → `TA/25-26/0007`.
  - It must be **at most 16 characters**, using only letters, digits, `-` and `/`, and be unique within the financial year (GST invoice-numbering rule). Validate the configured format against this limit.
  - It's kept across retries.

**Order lifecycle.** A pure state machine in core, enforced by the API. Every transition is recorded in an append-only history with the actor and time.
- `status`: `placed → approved | rejected | cancelled`. `approved → cancelled` is allowed only before the accounting sync.
- `sync.state`: `not_applicable` (mode none) | `queued → syncing → synced | failed | unknown`.
  - `failed` → `queued` on retry.
  - `unknown` is resolved by an existence check or manually.
- `fulfilment`: `pending → packed → dispatched → delivered` [SHOULD].
- Staff can edit only while an order is `placed`; each edit is stored as a diff. Approving an edited order notifies the customer of the changes.
- Customers can cancel only while `placed`.

**Invoice (our own document) [MUST].** Rendered from the snapshot as:
- an HTML page (customer and admin views, print stylesheet);
- a PDF [SHOULD], sent as a WhatsApp document.

Include the GST tax-invoice particulars:
- supplier name, address and GSTIN
- invoice number and date
- recipient name, address and GSTIN (if registered)
- place of supply (state name and code)
- per line: description, HSN, qty, unit, rate, discount, taxable value, tax rate and amount per tax
- totals, round-off, and the total in words (Indian numbering)
- "Reverse charge: No"
- an authorised-signatory line
- the order number

Behaviour by mode:
- **Tally mode:** this is a copy of the same voucher; the Tally voucher is the books entry.
- **None mode:** this is the final tax invoice. If Settings says **e-invoicing applies** (aggregate turnover above the legal threshold, currently ₹5 crore), label it "Order confirmation", not "Tax Invoice", and show a banner. IRN generation is out of scope.

**Collections — receivables, not accounting.**
- **Customer balance [MUST]** = opening balance (entered, or imported from Tally) + approved invoices − recorded receipts ± adjustments (manager+, with a reason, audited).
  - Each customer has **credit days**, so due date = invoice date + credit days.
  - Ageing buckets: not due, 1–30, 31–60, 60+.
  - In Tally mode, Tally is the truth. A [COULD] job pulls outstanding from Tally via the connector and shows any difference.
- **Receipts [MUST]:** staff or a salesman record a payment (mode: UPI / cash / cheque / bank transfer; amount; date; reference/UTR; optionally allocated to specific invoices, oldest first by default).
  - Receipts are numbered per FY like invoices.
  - In Tally mode, each receipt syncs as a **Receipt voucher** (§10).
- **UPI payment request [MUST]:**
  - The link is `upi://pay?pa=<business VPA>&pn=<name>&am=<amount>&cu=INR&tn=<invoice or "Balance">`, properly URL-encoded, built in core.
  - Show a QR code on desktop and a "Pay ₹X" button on phones.
  - The customer can tap **"I've paid"** and enter a UTR, which creates a *pending* receipt that staff confirm. A payment is never assumed.
  - Recommend a business/merchant UPI ID in Settings (some UPI apps restrict amount-prefilled links to personal IDs). Note this in the docs.
- **Reminders [SHOULD]:**
  - Overdue balances trigger a WhatsApp payment reminder through an approved **utility template**.
  - Rules: at most one reminder per customer per N days (Settings), never to opted-out customers, and only within quiet hours (09:00–20:00 IST).
  - Staff can also send one manually.
- **Credit hold:** a manual flag; the system *suggests* it when overdue > X days or balance > limit. Orders from customers on hold are flagged in review.

---

# 8. Customer access — secure links without passwords

Owning the customer's WhatsApp number is their identity.

1. The bot (or staff, via "Send order link") issues an **OrderLink**:
   - 32 random bytes, base64url-encoded
   - stored only as a SHA-256 hash
   - expires after 7 days (setting)
   - can be exchanged once

   It's sent as a WhatsApp **CTA URL button** (falling back to a plain URL) pointing at `/o/<token>`.
2. **A GET of the page must not consume the token.** WhatsApp's link-preview crawler fetches it.
   - The page's JavaScript POSTs the token to `/api/c/session`.
   - If the token is valid and unused, the server marks it used and sets a **customer session cookie**: httpOnly, `SameSite=Lax`, `Secure` in production, 30 days (setting), scoped to that customer.
3. If the token is already used:
   - and this browser already has a session for that customer → continue silently;
   - otherwise (expired, unknown, or used by someone else) → show a friendly page with a `wa.me/<business number>?text=order` deep link to get a new one.
4. A customer session can:
   - see the catalog at **that customer's** prices
   - get quotes and place orders (with an **idempotency key** unique per customer, so a double tap or retry returns the same order)
   - see their orders, invoices, balance and receipts
   - pay by UPI, reorder, and cancel while an order is `placed`

   It can see nothing else.
5. Customers can place unlimited orders. The legacy lockout must not exist.
6. Staff can revoke all of a customer's sessions (lost phone).

Remove every unauthenticated lookup by phone number.

---

# 9. WhatsApp — direct on Meta's Cloud API

**Provider interface (`packages/whatsapp`):**
- `verifyWebhook(req)`
- `parseInbound(req) → InboundEvent[]` (messages and delivery statuses)
- `sendText`
- `sendButtons` (≤ 3 reply buttons)
- `sendList` (≤ 10 rows)
- `sendCtaUrl`
- `sendTemplate(name, lang, params)`
- `sendDocument(mediaId|url, filename)`
- `downloadMedia(id)`

Implementations:
- **Meta Cloud API client [MUST]**, our own small typed client using `fetch`:
  - **Webhook verification:** `GET` with `hub.mode=subscribe`, `hub.verify_token` (compare with `WHATSAPP_VERIFY_TOKEN`) → echo `hub.challenge`.
  - **Signature:** every `POST` carries `X-Hub-Signature-256` = `sha256=` + HMAC-SHA256 of the **raw request body** with `WHATSAPP_APP_SECRET`. Capture the raw body (e.g. the `express.raw` / `verify` hook on the webhook route only), compare in constant time, and return 403 on mismatch.
  - **Sending:** `POST https://graph.facebook.com/{WHATSAPP_GRAPH_VERSION}/{WHATSAPP_PHONE_NUMBER_ID}/messages` with a Bearer system-user token. Make the Graph version configurable; set the default to the current version in Meta's docs at build time and record it in an ADR.
  - **Delivery statuses** (`sent / delivered / read / failed`) are written to the notification timeline.
  - **Graph API errors** map to readable "not sent" reasons. Examples to check against Meta's docs: re-engagement required outside the 24 h window, undeliverable number.
  - **Idempotent** on the WhatsApp message id; respond 200 quickly and do the work after.
- **Simulator [MUST]:** in-memory, used for dev, demo and all tests. The admin "WhatsApp simulator" page uses it.
- **Twilio adapter [COULD]:** an optional fallback behind the same interface.

**Rules.**
- Normalise phone numbers to **E.164** (default country +91). One customer can have **several phone numbers** (owner and shop staff). Each phone is unique across customers.
- **24-hour customer-service window:**
  - Free-form messages are allowed only within 24 h of the customer's last inbound message.
  - Outside it, use an approved **utility template**: `order_received`, `order_approved`, `order_changed`, `order_rejected`, `invoice_ready`, `payment_reminder`, `payment_received`.
  - If no template is configured, skip the message and record "not sent — outside 24 h window" on the timeline.
  - Template names and languages live in Settings. The template texts (for the owner to submit to Meta) go in `docs/WHATSAPP.md`.
- **Opt-out:** `STOP` stops notifications and reminders; `START` resumes them.
- **Voice notes:** download them only to transcribe, and delete them after N days.

**Conversation.** Interactive-first, but typed keywords always work too. All texts are editable templates written in plain English that reads naturally to Hinglish speakers.
- **Greeting / unknown** → a list or button menu: New order · Repeat last order · Order status · My balance · Talk to us.
- **New order / `order`** → a fresh order link, sent as a CTA URL button.
- **Repeat last order / `repeat`:**
  - Reply with a summary at **current** prices and buttons [Place order] [Change].
  - "Place order" within 30 minutes places it through the same order service (idempotent).
- **Order status / `status`** → the last three orders with status, plus a link.
- **My balance / `balance`** → outstanding and overdue amounts, plus a [Pay now] CTA (UPI page) and a link to invoices.
- **Talk to us / `help`** → the business contact; staff get notified.
- **Free text that looks like an order** ("10 kulfi 5 fries", "dhai peti kulfi"):
  - Run it through the text-order parser.
  - Reply "I understood: …" with a [Review & confirm] CTA that opens a pre-filled cart.
  - **Never auto-place an order from free text.**
- **Unregistered number** → a polite "not registered yet; we've told the owner", and a **Pending registration** for staff to approve.
- **Voice note:**
  - v1: reply "Please type your order or use the link".
  - If a `TranscriptionProvider` is configured [COULD, mocked tests only], transcribe and treat the result as free text.
- **Staff alerts:** for each new order and each "I've paid", send a WhatsApp message to the configured staff numbers (templates + 24 h rule).

**Text-order parser (`packages/core`, deterministic, no network) [MUST]:**
- **Numbers:** digits plus English and transliterated Hindi/Punjabi number words: ek, do, teen, char, paanch, chhe, saat, aath, nau, das, gyarah, barah, pandrah, bees, pachees, tees, pachaas, sau; aadha/half, dedh (1.5), dhai (2.5), sawa (×1.25), paune (×0.75 of next); darjan/dozen = 12.
- **Pack words:** peti, carton, box, dabba, packet/pkt, pcs/piece. Packs convert via the item's pack size.
- **Item matching:**
  - Use admin-editable **aliases** per item plus normalised names, with Damerau-Levenshtein or trigram similarity above a threshold.
  - Break ties toward items **this customer has ordered before**.
  - If it's still ambiguous, ask.
- **Output:** `{ lines: [{ itemId, qty, confidence, sourceText }], unparsed: string[] }`. Test against a table of at least 40 realistic messages.
- **Optional LLM `OrderParser` [COULD]:**
  - Enabled only by `ANTHROPIC_API_KEY`. Before writing it, load the `claude-api` skill to get the current model IDs and structured-output usage, and default to the cheapest current Claude model.
  - Send only catalog names/aliases and the message text.
  - Validate the output with Zod and against the catalog.
  - Use the same confirm-before-order flow, with a daily call cap.
  - Test with mocked HTTP only.

**Later (document in the roadmap only):** WhatsApp Flows (forms inside WhatsApp) and Meta catalog "order" messages, once per-customer pricing works there.

---

# 10. Accounting sync — the connector and the Tally bridge, exactly-once in practice

**Connector interface (core):**
- `postSales(invoiceSnapshot)`
- `postReceipt(receipt)`
- `voucherExists(type, number, date)`
- `fetchMasters()` [SHOULD]
- `fetchOutstanding()` [COULD]

Implementations: **Tally** (through the bridge), **None** (no-op; the invoice is final). CSV exports for Busy / Marg / Zoho Books are Future.

**Outbox:**
- Approving an order allocates the invoice number and queues a `sales` sync job.
- Confirming a receipt queues a `receipt` job.
- Nothing talks to Tally synchronously from a user request.

**Bridge protocol (`/api/bridge/*`):**
- Authenticated with a bridge API key that is generated and rotated in Settings, stored hashed, and compared in constant time.

1. **`POST /api/bridge/heartbeat`:** the bridge reports it's alive and whether Tally is reachable. The admin shows "Tally connected · last sync 2 min ago" or "Tally PC offline since 18:40".
2. **`POST /api/bridge/claim`:** atomically claims up to N queued jobs (`findOneAndUpdate`; state → `syncing`; 2-minute lease). Returns each job's XML, rendered by the API from the snapshot and Settings.
3. **`POST /api/bridge/report { jobId, outcome: created | rejected | unreachable, raw }`:** the bridge posts the XML to Tally, then reports. The API parses the response with `packages/tally`:
   - `created` → `synced`, storing the raw response and any `LASTVCHID`.
   - `rejected` → `failed`, with Tally's `LINEERROR` and a **plain-language hint**, e.g. "Ledger 'RS Bakers' doesn't exist in Tally: create it, or fix this customer's Tally ledger name".
   - `unreachable` → back to `queued` with exponential backoff. Tally being offline is normal, not an error.
4. **Lease expired without a report → `unknown`.** The bridge may have posted before it died.
   - Before re-posting an `unknown` job, the bridge **asks Tally whether a voucher with that number exists**, using an export request. Exists → `synced`; otherwise → post it.
   - If the existence check can't be made reliable, the admin resolves it manually ("Mark as synced" / "Re-send"). Both are audited.
5. **Master check [SHOULD]:** the bridge fetches Tally's ledger and stock-item names. The admin shows mismatches **before** approval (customer ledger missing; item or unit missing), because most real import failures are name mismatches.

**`packages/tally`:**
- **Sales voucher builder:** the proven structure.
  - **Escape every value** (`& < > " '`).
  - Ledgers come from Settings: sales, CGST, SGST, IGST, round-off.
  - Voucher type, company, `NARRATION` ("Order #1042 via WhatsApp"), and date mode (*invoice date* in IST, or *fixed date* for EDU) also come from Settings.
  - Line discounts are supported.
- **Bill-wise details [SHOULD]:** when Settings says the party maintains bill-by-bill balances, add a party `BILLALLOCATIONS.LIST` (`New Ref`, name = invoice number), so Tally's outstanding report matches ours.
- **Receipt voucher builder [MUST]:** `VCHTYPE="Receipt"`.
  - Party ledger credit, and Cash/Bank ledger debit (the ledger depends on the payment mode; mapping lives in Settings).
  - `BILLALLOCATIONS.LIST` `Agst Ref` against the allocated invoice numbers when bill-wise is on.
  - Narration with the mode and UTR/cheque number.
- **Export-query builders:** voucher exists by number/date; list of ledgers and stock items [SHOULD]; party outstanding [COULD].
- **Response parser:** tolerant of whitespace and CRLF. Reads `CREATED`, `ALTERED`, `ERRORS`, `EXCEPTIONS`, `LINEERROR`, `LASTVCHID`. Never throws on an unknown shape; returns `unknown` instead.
- **Snapshot tests** for: single line, multi-line, multi-rate, IGST, round-off up and down, discount, special characters, bill-wise on/off, and receipts per mode.
- **Real-Tally verification:** everything new beyond the proven sales shape (IGST, round-off, discount, bill allocations, receipts, export queries) is flagged for it. Write sample files to `docs/tally-samples/` so the owner can import them by hand.

**`packages/fake-tally`:** an HTTP server for tests and the demo.
- Accepts Import Data XML for sales and receipts.
- Validates company, ledger, stock-item and unit names against a configurable master list.
- Validates debit == credit, and rejects malformed XML.
- Returns realistic `RESPONSE` XML, and answers the export queries.
- Modes: offline, slow (timeout), and crash-after-accept (to exercise `unknown`).

The admin can **download** any job's XML for manual import.

---

# 11. Apps and screens

## Customer web
Mobile-first; must work at 360 px; initial JS ≤ 100 kB gzip.

- **Entry:** `/o/:token` → session exchange → `/shop`.
- **Shop:**
  - business name header, search, category chips
  - a **"Your usual items"** section first, by this customer's order frequency
  - item rows: display name (never the raw Tally name), pack info, price "₹300.60 incl. GST" with a small "₹286.29 + 5% GST" (respecting the show-prices setting), a quantity stepper that honours MOQ and step, out-of-stock items greyed out
- **Sticky cart bar:** count and total. The total comes from the server quote (debounced); an instant estimate is marked provisional until the quote arrives.
- **Review sheet:**
  - lines, CGST/SGST or IGST, round-off, total
  - minimum-order message, a note to the supplier, requested delivery date [SHOULD]
  - a credit-hold notice if applicable
  - **Place order** (with an idempotency key). A 409 shows "Prices changed" with the differences.
- **Confirmation:** the order number, a summary, "We'll WhatsApp you when it's approved", and buttons: My orders / Back to WhatsApp.
- **My orders:** list with status chips; detail with timeline; invoice (view / download PDF); **Reorder** (re-priced); Cancel while placed.
- **Account:** balance with ageing, open invoices, receipts (incl. pending "I've paid"), **Pay ₹X** (UPI deep link on phones, QR on desktop), and "I've paid" with a UTR field.
- **States:** skeletons, empty, an offline banner with retry, expired session → WhatsApp deep link. No dead ends, no bare error text.
- **i18n-ready:** every string lives in a dictionary module (English for v1). Use system fonts; they render Devanagari well on cheap phones.

## Admin web
At `/admin/*`. Desktop-first, but fully usable at 375 px for salesmen and delivery.

- **Login** (no decorative blobs).
- **Inbox dashboard:** to review · awaiting sync · sync problems · Tally connection · pending "I've paid" · overdue total · today's order value · a 7-day sparkline.
- **Orders:**
  - Tabs: To review · Approved · Sync issues · All. Search by customer, order number or invoice number; filter by date range, customer or salesman; cursor pagination; bulk approve.
  - **Order detail:**
    - customer card (GSTIN, state, balance and overdue, credit hold, salesman)
    - lines editable while placed (qty, remove; discount for permitted roles)
    - customer note and internal note
    - tax breakdown
    - **timeline** (placed, edits, approval, sync attempts with Tally responses, notifications sent / not sent and why)
  - **Actions:** approve, reject (reason templates), cancel, retry sync, resolve `unknown`, download XML, view/print invoice, send invoice on WhatsApp, **print slip**, send link, mark packed / dispatched / delivered [SHOULD] with an optional cash collected.
- **New order for a customer** (staff, salesman). Staff-created orders can auto-approve (setting).
- **Picking summary:** item-wise totals for approved, not-yet-dispatched orders on a date. Printable.
- **Collections:**
  - balances with ageing, overdue list, pending "I've paid" confirmations
  - record a receipt (with allocation)
  - send a reminder / payment link
  - customer statement (printable)
  - adjustments (manager+)
- **Customers:**
  - fields: Tally ledger name (exact), display name, phones, GSTIN (validated), state, registration type, address, price list, salesman, credit days, credit limit, credit hold, opening balance, opted-out, active, notes
  - detail page with orders, invoices, receipts, and "Send order link"
  - CSV import/export
- **Pending registrations.**
- **Catalog:**
  - items: Tally stock name (exact), display name, category, aliases, HSN, GST rate, Tally unit symbol (exact), pack size/label, MOQ, step, max, base price, active and out-of-stock (inline toggles), sort order
  - categories
  - CSV import/export
- **Price lists:** an item × list grid with inline editing; customer assignment.
- **Settings:**
  - *Business:* name, initials for the logo mark, customer-facing WhatsApp number, address, GSTIN, state, show prices, pricing basis, minimum order value, cut-off note.
  - *Invoicing:* invoice and receipt number formats (validated ≤ 16 characters), e-invoicing-applies flag, terms text, signatory name.
  - *Collections:* UPI ID and payee name, default credit days, reminder rules, quiet hours.
  - *Accounting:* mode (Tally / none); Tally company, voucher types, ledgers (sales, taxes, round-off, cash, bank per payment mode), bill-wise on/off, date mode, transport (direct / bridge), bridge key create/rotate.
  - *WhatsApp:* provider, verify token, template names and languages, staff alert numbers.
  - *Users* (owner only).
- **Accounting sync:** bridge status, queue, failures with hints, master-check mismatches.
- **Audit log** (owner): append-only and filterable.
- **WhatsApp simulator:** demo/dev only; disabled in production.

---

# 12. Backend requirements

**Roles.**
- `owner`: everything.
- `manager`: orders, customers, catalog, prices, discounts, adjustments.
- `staff`: orders (review, edit qty, approve, reject); create orders; record receipts; fulfilment.
- `salesman`: create and view orders for assigned customers; record receipts for them.

Implement this as a permission matrix in core, with a **table-driven test covering every route × role**.

**Staff auth.**
- Username + password, hashed with scrypt.
- Sessions live in Mongo with a TTL index. The cookie is httpOnly, `SameSite=Lax`, and `Secure` in production.
- Idle timeout 12 h; absolute timeout 7 days.
- Rotate the session on login. Logout and password change revoke the user's other sessions.
- Rate-limit login by IP + username, with backoff.
- `tools/create-user.ts` bootstraps the first owner. The legacy bcrypt `ADMIN_PASSWORD_HASH` is **not** migrated; document this in `OWNER_CHECKLIST.md`.

**CSRF.** For unsafe methods, check `Origin` against the allowed origin and require the custom header `X-Requested-With: tally-app`. The WhatsApp webhook is exempt; its HMAC signature protects it instead.

**HTTP hardening.**
- Security headers via `helmet`: a strict CSP (self only, no inline script), `frame-ancestors 'none'`, and HSTS in production.
- `express.json({ limit: "100kb" })`; the raw body is kept only on the webhook route.
- `app.set("trust proxy", TRUST_PROXY_HOPS)` from config, documented per host.

**Validation and errors.**
- Validate every input (params, query, body) with Zod.
- Errors have the shape `{ error: { code, message, issues? } }`.
- 5xx responses are generic and carry a `requestId`; the details go to the logs only.

**Health.**
- `/health` is liveness. `/ready` pings the DB and returns 503 if it's down.
- Exit on the initial DB connection failure.
- Configure driver timeouts so no request hangs on a dead DB.

**Data.**
- Index every query path:
  - orders by status + createdAt, by customer + createdAt, by idempotency key
  - unique invoice and receipt numbers per FY
  - sync jobs by state + nextAttemptAt
  - customers by phone (unique)
  - token hashes (unique)
  - sessions (TTL)
  - webhook message ids (unique, TTL)
- Keep an append-only `auditLog`: actor, action, entity, before/after diff, time.

**Migration (`tools/migrate-legacy.ts`, dry-run by default).**
- Reads the legacy `customers`, `items` and `orders` collections from `LEGACY_MONGO_URI`. The legacy shapes are in `backend/src/models/*.js` and `orderDbSchema` in `backend/server.js`.
- Writes to the new database **without modifying the legacy one**. Idempotent.
- Legacy orders come in as history (`legacy: true`; `finalPrice` treated as GST-inclusive).
- Test it only against in-memory fixtures. **Running it against Atlas is an owner action.**

**Logging.** `pino` with one line per request (method, route, status, ms, requestId, actor). Mask PII, e.g. phones as `98XXXXX210`. Never log secrets, tokens, raw webhook bodies or full XML at info level.

**Background work.** A single in-process scheduler for reminders, lease expiry and retry backoff. Make it idempotent and safe if two API instances run: lock with a Mongo lease document.

---

# 13. Quality bar

**Tests.**
- **Packages (core, tally, whatsapp):** ≥ 95% line coverage.
  - The invariants in §7.
  - Table tests for: GSTIN, phone, IST/FY dates, the parser, the state machine, permissions, invoice-number format, UPI link encoding, receivables/ageing maths, and amount in words.
  - XML snapshot tests.
  - Meta signature tests (valid, tampered body, wrong secret), the verify handshake, and inbound parsing of text / interactive / audio / status events.
- **`apps/api`:** ≥ 80% line coverage, against real Mongo (memory replset), fake Tally and the simulator. Cover:
  - auth and the roles matrix
  - CSRF
  - rate limits (with `X-Forwarded-For` + trust proxy)
  - link exchange, including crawler GET, reuse and expiry
  - quote/submit, including a **tampered price being ignored** and the 409 on change
  - idempotent submit
  - lifecycle transitions
  - **parallel approve/claim → exactly one voucher**
  - bridge protocol, including lease expiry → `unknown` → existence check
  - receipts and allocation, and receipt sync
  - the "I've paid" flow
  - the 24 h window / template fallback
  - opt-out
  - reminder frequency caps
  - `/ready` with the DB down
- **`apps/bridge`:** against fake Tally and a fake API, including Tally offline and crash-after-accept.
- **`apps/web`:** Vitest + Testing Library for the stepper (MOQ/step), cart/review (the 409 flow), the order list, the account/pay page, and admin order-detail and receipt actions.
- **Browser verification:** after each UI milestone, use the built-in browser tools. Run `npm run demo`, walk every flow, check the console for errors, and capture screenshots at **375, 768 and 1280 px** into `docs/screenshots/`.
- **CI:** `.github/workflows/ci.yml` (Node 24): install → lint → typecheck → test → build. Commit it; don't push.
- `npm run check` runs everything and must be green at every milestone commit.

**Performance.**
- Customer initial JS ≤ 100 kB gzip; report the real number. The admin bundle is lazy-loaded.
- Use a perf fixture of 500 items, 200 customers and 5,000 orders. Report the timings honestly.

**Accessibility (WCAG 2.2 AA basics).**
- Visible focus, labels on every input, and `aria-live` for the cart total and toasts.
- Contrast ≥ 4.5:1.
- Full keyboard paths in the admin.
- Respect `prefers-reduced-motion`.
- Lighthouse accessibility ≥ 90 on the shop, orders and account pages. Report the scores.

---

# 14. Design direction

Aim for something calm, trustworthy and ledger-like, made for this business. It should not look like a template dashboard.

**Visual system.**
- A warm off-white page, ink-dark text, and **one accent colour** (configurable; default a deep teal).
- Semantic status colours: review = amber, approved = blue, synced/paid = green, problem/overdue = red.
- **Tabular numerals** for all money and quantities; monospace for invoice numbers.
- A 4/8 px spacing scale, radius 8, borders before shadows.
- Dense, scannable tables in the admin; big tappable rows in the shop.
- System font stack and Lucide icons.
- Motion only where it explains a change (cart bar slide, row highlight on status change), 150–200 ms.

**Components.** Design tokens as CSS custom properties in one file, plus a small set of shared components: Button, IconButton, Input, Select, Stepper, Badge/StatusChip, Card, Table, Sheet/Drawer, Dialog, Toast, EmptyState, Skeleton, Money, Timeline.

**Print.** A clean, professional **invoice** layout (A4 and thermal-friendly narrow), plus print stylesheets for slips, the picking summary and customer statements.

**Themes.** Light theme required; a dark theme for the admin is [COULD].

**Avoid:** gradients, glassmorphism, decorative blobs, emoji used as icons, random animation, and "AI dashboard" KPI tiles that don't lead to an action.

---

# 15. Documentation to produce and keep current

**New documents.**
- **`README.md` (root):**
  - what it is and the problem it solves
  - screenshots or a short GIF
  - features by persona
  - the "own the front office, connect to the books" idea
  - an architecture diagram (Mermaid)
  - **`npm run demo` quick start**
  - real setup, tests, deployment options, roadmap
- **`docs/ARCHITECTURE.md`:**
  - components, the data model, and the outside-services map
  - order / sync / receipt state machines (Mermaid)
  - a sequence diagram of the bridge protocol
  - the security model
  - the runtime dependency list with the purpose of each
- **`docs/adr/`**, at least:
  - TypeScript via type stripping
  - native Mongo driver
  - opaque sessions over JWT
  - outbox + bridge agent
  - accounting connector (Tally-optional)
  - Meta Cloud API direct instead of Twilio
  - UPI links before a payment gateway
  - integer paise
  - customer link exchange
  - text parser before LLM
- **`docs/ACCOUNTING_INTEGRATION.md`:**
  - the sales and receipt XML, with annotated samples
  - a checklist for setting up the owner's Tally company: ledgers (party, sales, CGST/SGST/IGST, round-off, cash, bank), stock items, units, bill-wise
  - EDU notes
  - how to enable the HTTP server
  - bridge install as a Windows service (NSSM or Task Scheduler)
  - a troubleshooting table: Tally error → cause → fix
  - how `none` mode works
- **`docs/INVOICING_AND_GST.md`:** invoice particulars, numbering rules, IGST vs CGST/SGST, round-off, inclusive pricing, the e-invoicing threshold, and what we deliberately don't do.
- **`docs/WHATSAPP.md`:**
  - Meta setup: Business portfolio, app, system-user token, phone number ID, webhook URL + verify token + app secret, and the free test number with its allowed recipients
  - the template texts to submit (utility category) and the 24 h window rules
  - **number coexistence:** check whether the distributor's existing WhatsApp Business-app number can also be connected to the Cloud API in their region before migrating it
  - the optional Twilio fallback
- **`docs/SECURITY.md`:** a threat model (assets, actors, entry points), the controls in place, and known limits.
- **`docs/OWNER_CHECKLIST.md`:** everything only the owner can do, including:
  - add their IP to the Atlas allowlist
  - rotate the Atlas DB password (it appeared in a session log on 2026-11-20)
  - create the first owner user
  - Meta Business verification, the WhatsApp number, template approval, and the coexistence check
  - set up Tally ledgers and verify `docs/tally-samples/*.xml` by manual import
  - set the UPI ID
  - decide whether e-invoicing applies
  - run the legacy migration (dry run, then real)
  - choose and approve hosting
  - decide on a public repo: real phone numbers exist in **git history**, which needs an owner-approved history rewrite

**Update the existing audit docs to match the new reality.**
- `PROJECT_OVERVIEW`, `PRODUCT_VISION`, `CHANGELOG`.
- `IMPROVEMENT_ROADMAP`: new IDs mapped to the old C/H/M IDs; Future items include payment gateway, GSP/e-invoice, Busy/Marg/Zoho exports, WhatsApp Flows/catalog, Hindi UI, voice transcription.
- `IMPLEMENTATION_TRACKER`.
- `DEPLOYMENT_GUIDE`: both accounting modes, both transports, Dockerfile, an example `render.yaml`, and an env table.
- `TECHNICAL_AUDIT`: add a "Resolution" column.
- `RESUME_HIGHLIGHTS`: only claims that are true at the end, with real test counts and coverage numbers.

**`docs/FINAL_STATUS.md`** (the very last step):
1. Original condition.
2. Problems found.
3. What was built.
4. New features.
5. UI/UX changes.
6. Architecture changes.
7. Test results, with real numbers.
8. Security status.
9. Deployment readiness (not deployed).
10. Repo status: branch, commits, nothing pushed.
11. Remaining work, and what needs owner verification.
12. A résumé-ready description.
13. **"Review this first"**: a 15-minute guided tour for the owner.

---

# 16. Milestones

Do these in order. Each ends with `npm run check` green, the tracker and changelog updated, and a commit.

**M0 · Foundation [MUST]**
- npm workspaces, TS config, ESLint + Prettier, `node:test` setup, Vitest for web, CI workflow.
- `config.ts` (Zod env, fail fast), pino logger, the error model.
- Fix `.claude/launch.json` for the new layout.
- App shells that boot.
- An `npm run demo` skeleton (memory Mongo + fake Tally stub + simulator).
- Import the audit docs.

**M1 · Domain packages [MUST]**
- `core`: money; tax (CGST/SGST/IGST, inclusive/exclusive, round-off); GSTIN; phone; IST/FY dates; pricing + quote; order state machine; permissions; numbering (≤ 16 chars); invoice model + amount in words; receivables + ageing; UPI link builder; text-order parser.
- `tally`: sales + receipt builders, export queries, parser.
- `whatsapp`: interface + Meta client (signature, verify, send, parse) + simulator.
- Exhaustive tests and invariants. Write `docs/tally-samples/`.

**M2 · API & data [MUST]**
- Repositories + indexes, settings.
- Staff auth + sessions + roles, CSRF, helmet, rate limits.
- Customers, catalog, categories, price lists, pending registrations.
- Order links + customer sessions; quote.
- Orders: customer and staff create, idempotency, edit, approve with invoice allocation, reject, cancel, fulfilment.
- Invoices (HTML; PDF [SHOULD]).
- Receipts, balances, adjustments, "I've paid".
- Audit log, health/ready, CSV import/export.
- The legacy migration tool (dry-run).
- API tests.

**M3 · Accounting sync [MUST]**
- Connector interface; Tally + None implementations.
- Outbox jobs (sales, receipts), bridge endpoints, `apps/bridge`, direct transport.
- Fake Tally (all modes); `unknown` handling + existence check; master check [SHOULD].
- XML download, sync status.
- Tests, including concurrency.

**M4 · WhatsApp [MUST]**
- Webhook route on the Meta client (raw body + signature), idempotency, status events.
- Conversation flows with interactive messages: order, repeat, status, balance, help.
- Free text → draft cart link; unregistered → pending registration.
- Opt-out, the 24 h window + templates.
- Notifications (customer + staff), invoice document send, payment reminders [SHOULD].
- Twilio fallback [COULD]; LLM parser and transcription [COULD, mocked only].

**M5 · Customer web [MUST]**
- Router, API client, design tokens + components.
- Link exchange, shop, usual items, cart, review/409, confirmation.
- My orders, invoices, reorder, cancel; account balance, pay by UPI, "I've paid"; all states.
- Browser-verified at 375 / 768 / 1280.

**M6 · Admin web [MUST]**
- Login, inbox, orders list/detail/actions, new order for a customer.
- Collections; customers; catalog; price lists; settings; users.
- Accounting sync page, picking summary + print, invoice print, statements, audit log, WhatsApp simulator.
- Responsive down to 375 px. Browser-verified.

**M7 · Parity & legacy removal [MUST]**
- Write a checklist proving every legacy capability exists in the new system.
- Then, in one commit, delete `backend/` and `frontend/` and replace `backend/data/*.json` with fictional demo seed data.

**M8 · Polish & accessibility [MUST]**
- A design-consistency pass and accessibility fixes.
- Lighthouse runs and performance numbers.
- Print styles (invoice A4 + narrow, slip, picking summary, statement).
- A copy review: plain, friendly, consistent.

**M9 · Production readiness [MUST]**
- A multi-stage Dockerfile (api + built web), an example `render.yaml`, bridge packaging + Windows service instructions.
- `npm audit` clean; a security review against `docs/SECURITY.md`.
- Full docs (§15), final screenshots, `FINAL_STATUS.md`.
- **Do not deploy.**

---

# 17. Decisions made on the owner's behalf

Record each as an ADR; the owner can override any of them later.

1. Rebuild in TypeScript in this repo. The legacy code is removed after parity; history keeps it.
2. Keep MongoDB, with a new database name, using the native driver.
3. **Own the front office; connect to the books.** Tally is the first accounting connector, and `none` mode makes Tally optional.
4. **WhatsApp goes direct to Meta's Cloud API.** Twilio is only an optional fallback, and the simulator is used for dev/demo.
5. Bridge transport is the recommended production setup; direct transport is supported.
6. **No payment gateway in v1:** UPI links and QR codes, with "I've paid" confirmed by staff.
7. Brand comes from Settings. The demo brand is **"Demo Frozen Foods"**, with a fictional catalog (kulfi, ice-cream combos, frozen snacks) and fictional customers whose phone numbers are clearly fake (`+91 90000 000xx`).
8. Customer links are 7-day single-exchange tokens that turn into 30-day sessions. Customers can place unlimited orders.
9. Staff-created orders auto-approve by default; customer orders always need review.
10. Exclusive pricing (price + GST) is the default. Round-off is on by default. Bill-wise allocation is off by default (the owner turns it on if their Tally uses it).
11. The repo stays private, with no history rewrite.

# 18. Out of scope for v1

List these in the roadmap as Future:
- payment-gateway auto-confirmation
- e-invoice IRN / e-way bill generation (Tally does them; a GSP integration is Future)
- GST return filing
- any double-entry accounting, inventory valuation, purchases or payroll
- stock-quantity sync from Tally (only the master-name check is in scope)
- schemes like "10+1 free"
- credit limits computed from Tally outstanding (v1 has manual limits and holds)
- multi-tenant SaaS
- native mobile apps
- live voice transcription (interface only)
- Hindi UI (strings are i18n-ready)
- delivery route planning
- WhatsApp Flows / Meta catalog ordering
- Busy / Marg / Zoho exports

**Definition of done.**
- All [MUST] items are Tested.
- `npm run check` is green.
- `npm run demo` takes a recruiter through WhatsApp (simulator) → order → review → invoice → Tally voucher → payment request → receipt in Tally, with no accounts.
- The §15 docs are complete and truthful.
- `FINAL_STATUS.md` exists.
- Nothing has been pushed or deployed.

====================================================================
