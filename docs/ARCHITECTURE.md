# Architecture

Tally Automation v1 is a TypeScript monorepo. One Node process serves the API and the built web app (one origin). A small agent on the Tally PC posts vouchers into TallyPrime. WhatsApp goes through Meta's Cloud API. Decisions are recorded in `docs/adr/`.

## Components

```mermaid
flowchart LR
  subgraph Customers
    WA[WhatsApp]
    Phone[Phone browser]
  end
  subgraph Office
    Staff[Staff browser]
    subgraph TallyPC[Tally PC]
      Bridge[Tally Bridge agent]
      Tally[(TallyPrime :9000)]
    end
  end
  subgraph Cloud[Host: one container]
    API[apps/api\nExpress 5 API + scheduler]
    Web[apps/web build\nReact SPA]
  end
  Meta[Meta WhatsApp\nCloud API]
  DB[(MongoDB Atlas\nreplica set)]

  WA <--> Meta
  Meta -- signed webhook --> API
  API -- Graph API --> Meta
  Phone -- /o/:token, /shop, /api/c --> API
  Staff -- /admin, /api/admin --> API
  API --- Web
  API <--> DB
  Bridge -- HTTPS poll /api/bridge --> API
  Bridge -- Import / Export XML --> Tally
```

| Workspace | What it is | Runtime dependencies |
|---|---|---|
| `packages/core` | Domain rules with no I/O: money (paise), GST, GSTIN, phones, IST/FY dates, pricing and quotes, order/sync/fulfilment state machines, permissions, document numbering, invoice model, receivables/ageing, UPI links, the text-order parser | none |
| `packages/tally` | Tally XML: sales and receipt voucher builders, export queries, tolerant response parser with plain-language hints | `@tally/core` |
| `packages/whatsapp` | Provider interface, Meta Cloud API client (signature check, sends, inbound parsing, error mapping), simulator | `@tally/core` |
| `packages/fake-tally` | An HTTP fake of TallyPrime for tests and the demo: master validation, debit = credit, export answers, offline/slow/crash-after-accept modes | `@tally/tally` (dev and demo only) |
| `apps/api` | Express 5 API, MongoDB repositories and services, sessions and permissions, documents (HTML/PDF), the sync outbox and scheduler, WhatsApp conversation and notifications. In production it also serves `apps/web/dist`. | see below |
| `apps/web` | React 19 SPA: the customer shop (`/shop`, `/orders`, `/account`) and the lazy-loaded admin (`/admin/*`). In-house router (ADR 0011). | react, react-dom, lucide-react |
| `apps/bridge` | Tally Bridge agent: heartbeat, claim, post, report, masters. Packaged as plain JS by `npm run package:bridge`. | `@tally/tally` only (no third-party code) |
| `tools` | `demo`, `dev`, `seed-demo`, `create-user`, `migrate-legacy`, `perf`, `lighthouse`, `package-bridge` | dev only, except `create-user` and `migrate-legacy`, which ship in the image |

TypeScript runs directly on Node 24 through type stripping (ADR 0001). The server has no build step; only the web app is bundled (Vite).

### Runtime dependencies

Production dependencies only. Versions installed on 2026-11-20.

| Package | Version | Used by | Purpose |
|---|---|---|---|
| express | 5.3.0 | api | HTTP server and routing |
| helmet | 8.3.0 | api | Security headers: CSP, HSTS, frame-ancestors |
| express-rate-limit | 8.7.5 | api | Per-IP rate limits (`/api`, login) |
| compression | 1.8.2 | api | gzip for JSON, HTML, JS and CSS |
| mongodb | 7.9.1 | api | Native driver with transactions (ADR 0002) |
| zod | 4.6.7 | api | Validation of config, settings and every request |
| pino | 10.4.0 | api | Structured JSON logs with redaction |
| pino-http | 11.0.0 | api | Request logging and request IDs |
| pdfkit | 0.20.2 | api | Invoice PDFs (with vendored Noto Sans, OFL, for the ₹ sign) |
| qrcode | 1.5.4 | api | UPI QR codes on the account page |
| react, react-dom | 19.3.1 | web | UI |
| lucide-react | 1.76.0 | web | Icons |

Everything else (TypeScript, Vite, Vitest, ESLint, Prettier, mongodb-memory-server, jsdom, Testing Library) is a dev dependency.

## Request flow and boundaries

`apps/api/src/app.ts` assembles the middleware in this order:

1. request logging;
2. helmet;
3. compression;
4. `/health` and `/ready`;
5. the print stylesheet;
6. the `/api` rate limit;
7. the WhatsApp webhook (raw body, before JSON parsing);
8. the JSON parser (100 kB);
9. the CSRF guard;
10. `/api/admin` (staff session + per-route permission), `/api/c` (customer session), `/api/bridge` (bearer key), `/api/public` (signed links);
11. the static web build with the SPA fallback.

Inside the API:

- **routes** (`routes/**`) parse input with Zod and check permissions.
- **services** (`services/**`) hold the business logic and use the clock and context (`AppContext`: collections, settings, events, WhatsApp provider, transactions).
- **documents** (`documents/**`) render HTML and PDF.

Services emit events (order placed, approved, …). The notification module listens and sends WhatsApp messages, so order code never waits on WhatsApp.

## Live updates

`GET /api/admin/events` (staff) and `GET /api/c/events` (customer) are server-sent event streams (`services/live.ts`, `lib/live.ts` on the web side). Each domain event is mapped to a small, already-authorised message:
- staff get only what their role and salesman scope allow;
- a customer gets only their own orders, as ids.

Pages treat a message as "this changed, reload it": the inbox, orders list, order page, sync page, collections, and the customer's orders and order page. A new order also raises a toast, with an optional sound, at the order desk. Streams send `Cache-Control: no-transform`, so the gzip middleware leaves them alone, plus a keep-alive comment every 25 s. The bus is in-process, so with more than one instance a message only reaches clients of the instance that emitted it; pages still show the truth on their next load.

## Data model (MongoDB)

All IDs are UUID strings. All money is integer paise. Dates are stored as UTC `Date`, plus an IST `YYYY-MM-DD` string where the business day matters. Indexes are created at start for every query path (`db/collections.ts`).

| Collection | Holds |
|---|---|
| `settings` | One document: business, invoicing, orders, collections, accounting (ledgers, sign convention, date mode), WhatsApp templates and text overrides |
| `users`, `sessions`, `loginAttempts` | Staff accounts (scrypt), hashed session tokens (staff and customer), lockout state |
| `customers` | Display name, Tally ledger name, phones (E.164, unique), GSTIN/state, registration type, credit days/limit, credit hold, salesman, price list, opening balance, opt-out |
| `categories`, `items`, `priceLists` | Catalog: Tally stock name + display name, unit, HSN, GST rate, base price, MOQ/step/max, pack size, aliases, active, out of stock; list prices; customer prices |
| `orderLinks` | Hashed single-exchange order-link tokens, expiry, optional draft cart |
| `registrations` | Unknown WhatsApp numbers waiting for staff |
| `orders` | Lines and the **pricing snapshot** (the source for invoice, PDF and voucher), status, sync summary, fulfilment, invoice number and date, notes, edit diffs, timeline |
| `receipts`, `adjustments` | Payments (mode, UTR, allocations, pending → confirmed/rejected, sync) and balance corrections |
| `counters` | Per-FY sequences: invoice and receipt numbers, order numbers |
| `syncJobs` | The outbox: kind (sales/receipt), document number and date, state, attempts, lease, hints, line errors, events |
| `bridge`, `masters`, `locks` | Bridge heartbeat and key hash; the last Tally master names; lease locks for the scheduler and direct transport |
| `notifications`, `waInbound`, `waContacts` | Outbound messages with delivery status; inbound message IDs (idempotency); last-inbound times (24 h window) and opt-outs |
| `auditLog` | Append-only who/what/before/after |

## State machines

### Order

```mermaid
stateDiagram-v2
  [*] --> placed: customer or staff places
  placed --> approved: approve (invoice number allocated, sync job queued)
  placed --> rejected: reject (reason)
  placed --> cancelled: customer or staff cancel
  approved --> cancelled: staff, only while not in Tally and not dispatched
  rejected --> [*]
  cancelled --> [*]
```

Lines can be edited only while `placed`. Fulfilment runs alongside `approved`: `pending → packed → dispatched → delivered` (forward only). Delivery can record cash collected as a receipt.

### Accounting sync (per voucher)

```mermaid
stateDiagram-v2
  [*] --> queued: approve / confirm receipt
  queued --> syncing: bridge claims (2-min lease)
  syncing --> synced: Tally created it
  syncing --> failed: Tally rejected (hint stored)
  syncing --> queued: never reached Tally (backoff)
  syncing --> unknown: sent, no clear answer / lease expired
  unknown --> synced: exists in Tally (check) / staff "It's in Tally"
  unknown --> syncing: checked absent, posted
  unknown --> queued: staff "Re-send" (checks first)
  failed --> queued: staff Retry after fixing names
  queued --> cancelled: order cancelled before posting
  failed --> cancelled
  synced --> [*]
```

`not_applicable` is used when the accounting mode is `none`.

### Receipt

```mermaid
stateDiagram-v2
  [*] --> confirmed: staff record (cash/UPI/cheque/transfer)
  [*] --> pending: customer "I've paid" (UTR)
  pending --> confirmed: staff confirm
  pending --> rejected: staff reject
  confirmed --> [*]: allocated oldest-first, sync job queued
```

## The bridge protocol

```mermaid
sequenceDiagram
  participant B as Tally Bridge
  participant A as API
  participant T as TallyPrime
  B->>T: GET / (is Tally up?)
  B->>A: POST /api/bridge/heartbeat {agentVersion, tallyReachable}
  A-->>B: {company, wantMasters}
  Note over B: Tally unreachable? Stop here; jobs stay queued.
  opt wantMasters
    B->>T: export ledgers, stock items, units
    B->>A: POST /api/bridge/masters
  end
  B->>A: POST /api/bridge/claim {max}
  A-->>B: [{jobId, kind, docNumber, xml, verifyBeforePost, existsQueryXml}] (each leased for 2 min)
  loop each job
    opt verifyBeforePost (the job was "unknown")
      B->>T: export: voucher number exists?
      alt exists
        B->>A: report {created}
      end
    end
    B->>T: POST Import Data XML
    alt CREATED=1
      B->>A: report {created}
    else LINEERROR
      B->>A: report {rejected, lineErrors}
    else connection refused
      B->>A: report {unreachable}
    else timeout / reset after sending
      B->>A: report {ambiguous}
    end
  end
```

Every bridge call carries `Authorization: Bearer <key>`. The server keeps only the key's hash. With `TALLY_TRANSPORT=direct` the same loop runs inside the API process under a MongoDB lease lock, so only one instance posts at a time. Details and failure handling: `docs/ACCOUNTING_INTEGRATION.md`.

## Outside services

| Service | Used for | When it's down |
|---|---|---|
| MongoDB Atlas | All data | `/ready` returns 503; the app exits at start if it can't connect |
| Meta WhatsApp Cloud API | Inbound webhook, outbound messages and templates | Messages are recorded as not sent with the reason; ordering by link still works |
| TallyPrime (via the bridge) | Vouchers in the books | Jobs wait as "Waiting for Tally"; nothing else is blocked |
| Customer's UPI app | Payments (deep link + QR) | Customers pay another way; staff record receipts |

No other external calls are made. The demo replaces MongoDB with an in-memory replica set, Tally with `packages/fake-tally` and WhatsApp with the simulator.

## Background work

A scheduler (every 30 s by default, under a MongoDB lease lock) does three things: it expires bridge leases (`syncing` → `unknown`), sends due payment reminders (with caps and quiet hours), and, with direct transport, runs a bridge round in-process. `SCHEDULER_INTERVAL_MS=0` turns it off (tests).

## Security model

In short:

- **Staff:** opaque hashed sessions in HttpOnly cookies, scrypt passwords, lockout, roles checked per route.
- **Customers:** single-exchange link tokens, then a customer session that only sees their own data.
- **Server-side pricing only.**
- **CSRF:** custom header + Origin check.
- **Signatures:** HMAC-signed webhooks and public links.
- **Bridge:** a hashed bearer key.
- **Output:** escaped XML, HTML and CSV.
- **Logs:** PII masked.

The full threat model and limits are in `docs/SECURITY.md`.

## Testing layout

| Where | Runner | What |
|---|---|---|
| `packages/*/test` | `node:test` with coverage gates (core/tally/whatsapp 95%, fake-tally 90%) | Pure rules, XML snapshots, signatures, invariants with a seeded PRNG |
| `apps/bridge/test` | `node:test` (85%) | Agent against fake Tally and a fake API: offline, crash after accept |
| `apps/api/test` | `node:test` against an in-memory MongoDB replica set (80%) | Every route, the roles matrix, CSRF, rate limits, link exchange, pricing/409/idempotency, concurrency, bridge protocol, WhatsApp |
| `tools/test` | `node:test` | Migration (dry run, idempotent), demo seed, the packaged bridge end to end |
| `apps/web/src/test` | Vitest + Testing Library (jsdom) | Stepper, cart/409, orders, account/pay, admin order detail, receipts, login |

`npm run check` runs format, lint, typecheck, all tests and the build. CI (`.github/workflows/ci.yml`) runs the same steps plus `npm audit --omit=dev`.
