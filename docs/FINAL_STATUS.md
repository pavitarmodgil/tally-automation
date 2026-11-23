# Final status: Tally Automation v1 rebuild

> v1.1 (2026-11-23) is summarised in section 14; sections 1–13 describe v1 as of 2026-11-20.
>
> 2026-11-20 · branch `claude/zealous-mestorf-749fdb` · 20 commits on top of `main` · **not pushed, not merged, not deployed**. All numbers below were measured on this branch on 2026-11-20.

## 1. Original condition

The prototype (`backend/` Express + Mongoose + Twilio, `frontend/` React + Vite, about 1,500 lines, 11 commits from March–April 2026) proved one hard thing: TallyPrime accepted its GST-split Sales vouchers (three created on 2026-03-29). It ran on the Tally PC, with the **Vite dev server exposed through ngrok**. It had **no tests**. `.claude/launch.json` was broken: the backend found no `.env`, and the frontend served 404s. The MongoDB Atlas cluster refused this machine's IP. `npm audit` reported 16 advisories (2 critical).

## 2. Problems found

From `docs/TECHNICAL_AUDIT.md` (every finding now has a Resolution):

- **Critical:**
  - customers set their own prices;
  - order links were phone numbers, and each customer could order only once;
  - the WhatsApp webhook was unsigned;
  - vouchers could be posted twice under concurrency;
  - the dev server was public;
  - dependency advisories.
- **High:**
  - unescaped XML;
  - hardcoded company, ledgers and a fixed voucher date;
  - no IGST;
  - non-sequential voucher numbers (`TA-3915C3`);
  - rate limits shared by all users behind the proxy;
  - real customer phone numbers in the repository and logs;
  - `/health` OK with the database down, and 500s leaking internals.
- **Product:** the admin was only an order list. There was no way to manage customers, the catalog, collections, rejections or notifications.

## 3. What was built

A from-scratch TypeScript monorepo (Node 24 type stripping, npm workspaces):

- `packages/core`, `tally`, `whatsapp`, `fake-tally`
- `apps/api` (Express 5 + MongoDB native driver, transactions)
- `apps/web` (React 19 shop + lazy admin)
- `apps/bridge` (Tally Bridge agent)
- `tools` (demo, seed, create-user, migrate-legacy, perf, lighthouse, package-bridge)

The legacy folders were deleted in one commit (`e23a080`) after `docs/PARITY_CHECKLIST.md` mapped every legacy capability to its replacement. There are 14 ADRs.

## 4. New features

- **WhatsApp (Meta Cloud API):**
  - signed webhook, menu and Hinglish keywords;
  - free-text orders parsed into a pre-filled cart;
  - repeat last order, status, balance + UPI;
  - unregistered numbers become registrations;
  - STOP/START, 24 h window with templates;
  - delivery statuses, invoice PDF documents, payment reminders.
- **Customer web:** link exchange to a session; server-priced shop with MOQ/step; review with "prices changed"; my orders, reorder, cancel; account with ageing, UPI link + QR, and "I've paid".
- **Admin:**
  - inbox, orders (bulk approve, edits, reject reasons, fulfilment), new order for a customer;
  - collections (receipts, confirmations, adjustments, statements, reminders);
  - customers + CSV, registrations, catalog + CSV, price lists, picking + slips;
  - settings, users and roles, audit log, accounting sync page, simulator.
- **Accounting:**
  - GST invoice numbering per FY (gapless, at approval);
  - CGST/SGST/IGST, inclusive/exclusive pricing, round-off;
  - receipt vouchers, bill-wise;
  - outbox + bridge with exactly-once posting, name checks before approval, `none` mode.

## 5. UI/UX changes

- One design system with tokens and shared components, Lucide icons, and responsive layouts from 375 px.
- Big tappable rows in the shop; dense tables in the admin.
- Plain-language states: empty, offline, expired link, Tally hints.
- Accessibility: Lighthouse accessibility **100 / 100 / 100** on shop, orders and account. Visible focus, a skip link, `aria-live` totals and toasts, and reduced motion.
- Print: A4 and 80 mm thermal invoice, slip, picking summary and statement, checked by printing to PDF.
- Screenshots: `docs/screenshots/` (11, at 375/768/1280).

## 6. Architecture changes

| Before | After |
|---|---|
| One `server.js` with routes, model and config | Domain packages with no I/O; API routes → services → documents |
| Browser computes prices | Server-only pricing with a quote fingerprint; 409 on change; idempotency keys |
| Synchronous "Send to Tally" from the request | Transactional outbox + Tally Bridge (outbound HTTPS, leases, "unknown" → existence check) or in-process direct transport under a lock |
| Shared admin password + JWT in `localStorage` | Named users, scrypt, opaque hashed sessions in HttpOnly cookies, roles × routes |
| Phone number in the URL | Hashed single-exchange links → customer sessions |
| Twilio sandbox | Meta Cloud API, HMAC-verified, with a simulator for dev and demo |
| Float rupees | Integer paise and basis points |
| Vite dev server via ngrok | Express serves the production build; multi-stage Dockerfile |

See `docs/ARCHITECTURE.md` (diagrams, data model, state machines, bridge protocol, runtime dependencies).

## 7. Test results (real numbers)

`npm run check` (format, lint, typecheck, tests, build) is green at the last commit.

| Workspace | Tests | Line coverage (gate) |
|---|---:|---|
| packages/core | 306 | 99.50% (95%) |
| packages/tally | 60 | 100% (95%) |
| packages/whatsapp | 35 | 100% (95%) |
| packages/fake-tally | 8 | 100% (90%) |
| apps/bridge | 9 | 100% (85%) |
| apps/api | 90 | 97.39% (80%) |
| tools | 6 | — |
| apps/web (Vitest) | 12 | — |
| **Total** | **526**, all passing | |

Other measurements:

- **Lighthouse 13.6.0 mobile:** accessibility 100 on all three customer pages; performance 100 in the final run (96–100 across runs).
- **Customer initial JS:** 84.2 kB gzip (83,440 bytes over the wire).
- **Perf fixture** (500 items, 200 customers, 5,000 orders): every one of 19 timed endpoints has a median under 100 ms; worst p95 137 ms (picking summary); invoice PDF median 70 ms. Laptop, in-memory MongoDB; details in `docs/QUALITY_REPORT.md`.
- **End-to-end on the demo, over HTTP:** a WhatsApp free-text order "10 kulfi 2 fries" → link → customer session → quote (IGST for a Karnataka customer) → order #1008 → approve → invoice DF/26-27/0007 → **In Tally** within seconds.
- **Packaged bridge** (`dist/tally-bridge`) run as a separate process against the real API and fake Tally: every queued voucher posted exactly once.

## 8. Security status

`docs/SECURITY.md` has the threat model, the controls (each traced to code and a test) and the known limits. All audit Critical and High findings are resolved in code. `npm audit`: **0** vulnerabilities, for all dependencies and `--omit=dev`.

Known limits:
- no 2FA for staff;
- rate limits are per process;
- order links are bearer tokens;
- "I've paid" is a claim confirmed by staff;
- real phone numbers remain in **git history**.

## 9. Deployment readiness (not deployed)

- `Dockerfile` (3 stages, non-root, healthcheck) and an example `render.yaml` (not applied). **The image was never built**: no Docker engine was available. Its runtime stage was reproduced step by step:
  - `npm ci --omit=dev -w @tally/api` gave 49 MB of `node_modules`, with no test MongoDB after a fix;
  - the same file layout, started with `NODE_ENV=production`;
  - results: `/health` 200, `/ready` with `db: true`, SPA fallback, gzip, immutable asset caching, HSTS, and `tools/create-user.ts` worked against the database.
- The Tally Bridge packages to plain JS with no dependencies (`npm run package:bridge`). NSSM and Task Scheduler instructions are in `docs/ACCOUNTING_INTEGRATION.md`, not yet run on a real Windows service.
- `docs/DEPLOYMENT_GUIDE.md`: both accounting modes, both transports, the env table, and a production checklist.

## 10. Repo status

- Branch `claude/zealous-mestorf-749fdb`, 20 commits on top of `main`, conventional messages, each built and passing when made.
- No upstream: **nothing pushed**, no PR, `main` untouched, no history rewritten, no branches deleted.
- 314 files changed against `main` (+42,383 / −7,718 lines, including the legacy removal and `package-lock.json`).
- Correction made along the way: two commits (`09a612a`, `f823f87`) carried a corrupted tracker title line from a shell-escaping mistake. `918b983` restored it and applied the intended row updates. Checked by diffing against the original title.

## 11. Remaining work and what needs owner verification

| Item | Status |
|---|---|
| Sample vouchers imported into a **real TallyPrime** (incl. IGST, round-off, bill-wise, receipts) and the debit/credit **sign convention** confirmed | Needs owner: only the legacy sales shape was ever accepted by real Tally |
| Docker image build and a real host (R-01, R-02) | Implemented, needs owner verification |
| Bridge as a Windows service on the Tally PC (R-03) | Instructions written; needs owner verification |
| `tools/create-user.ts` hidden password prompt (A-28) | Works with `NEW_USER_PASSWORD`; the interactive prompt needs owner verification |
| Meta WhatsApp setup, templates, coexistence check | Owner action (`docs/WHATSAPP.md`) |
| Atlas password rotation and IP allowlist | Owner action |
| Legacy migration (dry run, then `--apply`) against the real database | Owner action; tested only on fixtures |
| E-invoicing decision | Owner + CA |
| Git history with real phone numbers | Owner decision before any public repo |
| Deferred COULD items: Twilio adapter, LLM parser, transcription, admin dark theme | Not built; in the roadmap |

Everything the owner must do is listed in order in `docs/OWNER_CHECKLIST.md`.

## 12. Résumé-ready description

> **Tally Automation:** a WhatsApp-first ordering, GST invoicing and collections app for wholesale distributors that keeps TallyPrime as the books. I rebuilt a prototype into a TypeScript monorepo (Node 24, Express 5, MongoDB, React 19) with 526 tests and 97–100% line coverage, server-only pricing, single-exchange customer links and HMAC-verified WhatsApp webhooks. The accounting sync is exactly-once (transactional outbox, outbound-only bridge agent, and existence checks before re-posting), tested against crash-after-accept and concurrent bridges. The customer app scores Lighthouse accessibility 100 and ships 84 kB of initial JS; `npm run demo` runs the full flow offline.

More bullets and talking points: `docs/RESUME_HIGHLIGHTS.md`.

## 13. Review this first: a 15-minute tour

1. **(2 min) Run it.** `npm install && npm run demo`. Keep the printed logins and customer link.
2. **(3 min) Customer on WhatsApp.** Admin (`owner` / `demo-owner-pass`) → **WhatsApp simulator**. Send `hi`, then `10 kulfi 2 fries`, then tap **Review & confirm**. In a phone-sized window, see the pre-filled cart, the server-calculated total and the review sheet. Place the order.
3. **(3 min) Staff.** **Inbox** → To review → open the order: GST breakdown, timeline, Tally names checked. **Approve**: the invoice number appears and, a few seconds later, **In Tally**. Try **Invoice** and **Thermal**.
4. **(2 min) Money.** **Collections**: balances and ageing. **Record payment** for that customer, then watch the receipt voucher sync on **Accounting sync** (and **Download XML**).
5. **(2 min) The design.** Read `docs/ARCHITECTURE.md`'s bridge sequence diagram and the "Exactly once" section of `docs/ACCOUNTING_INTEGRATION.md`.
6. **(3 min) What you must do.** Skim `docs/OWNER_CHECKLIST.md`. The first three items are the Atlas password, the git-history decision, and verifying the sample XML in a test Tally company.

## 14. v1.1 (2026-11-23): what changed since v1

Plan: `docs/NEXT_PLAN.md`. Tracker: the v1.1 section of `docs/IMPLEMENTATION_TRACKER.md` (one row per item, with evidence). Still **not pushed, not merged, not deployed**.

**Built** (each commit had `npm run check` green; UI checked in a browser at 375, 1024 and 1280 px; what still needs real systems is in the owner table below):

- End-to-end test of the whole loop over HTTP, crash-after-accept included (P0.3); CI builds and boots the Docker image (P0.5, first runs on push).
- Customer shop: unit names and pack prices, order in petis; usual items once; minimum-order progress; repeat card; live status; **Hindi**, remembered per customer.
- Admin: inbox tiles as links, state names, items table that fits at 1024 px, keyboard shortcuts, live updates over SSE with a new-order sound, simulator shows templates as WhatsApp would.
- **First-run setup**: claim the owner in the browser with a setup code, then a checklist (business, Tally, catalog, staff, WhatsApp test).
- **Import from Tally**: stock items and Sundry Debtors through the bridge, reviewed as new / changed / missing, imported row by row.
- WhatsApp **daily summary** and **Tally-offline alert**; **Export all data** ZIP; **My account** with sessions and new-device alerts; shared **rate limits** across instances (`RATE_LIMIT_STORE=mongo`).
- Bridge `--check`, rotating log file, PowerShell install scripts. Fixed a real bug on the way: the standalone bridge exited after its first round.
- Richer demo seed, `npm run demo -- --fresh` for the first-run flow, a webhook recorder for real Meta payloads, and a Tally verification kit for the sign convention.

**Tests at the last commit:**

| Workspace | Tests |
|---|---:|
| packages/core | 313 |
| packages/tally | 68 |
| packages/whatsapp | 38 |
| packages/fake-tally | 8 |
| apps/bridge | 15 |
| apps/api | 125 |
| apps/web (Vitest) | 41 |
| tools | 21 |
| **Total** | **629**, all passing (v1: 526) |

**Needs the owner** (implemented here, unverifiable without real systems):

| Item | What to run |
|---|---|
| Sign convention on real Tally (P0.2) | `npm run tally:verify` on a test company (`tools/tally-verify/README.md`) |
| Import from Tally field names (V-1.15) | `npm run tally:verify -- --import-check` on the real company, read-only |
| Bridge install scripts (V-2.5) | `scripts\install-service.ps1` or `install-task.ps1` on the Tally PC; restart once |
| Real Meta payloads (P0.4) | `node apps/api/src/main.ts --record <dir>` with a test number (`docs/WHATSAPP.md`) |
| Docker image in CI (P0.5) | First push runs the `docker` job |
| Backups (V-2.4) | Restore drill in `docs/BACKUPS.md` |
| Merge/push (P0.1), Atlas perf (P2.7), git-history PII (P2.9), P3 | Owner decisions |

Not done: a Playwright browser test of the flow (a SHOULD under P0.3). It needs browser binaries downloaded, which was out of scope here; the HTTP end-to-end test and the per-page web tests cover the same steps without a real browser.
