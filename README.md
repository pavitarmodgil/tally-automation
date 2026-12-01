# Tally Automation

**WhatsApp ordering, GST invoicing and collections for wholesale distributors, with TallyPrime kept as the books.**

Small Indian distributors take orders on WhatsApp all day, then an accountant re-types each one into TallyPrime. That is slow and error-prone, and nobody has a shared view of who owes what. This app owns the **front office**:

- customers order on WhatsApp or from a phone-friendly shop;
- staff approve, invoice, pack and collect in one admin;
- every approved invoice and confirmed receipt lands in TallyPrime **exactly once**, through a small bridge agent on the Tally PC.

Tally stays the books. If you don't use Tally, set the accounting mode to `none` and the app's invoices are final.

| Customer shop (375 px) | Review with server quote | Admin order detail |
|---|---|---|
| ![Shop](docs/screenshots/customer-shop-375.jpg) | ![Review](docs/screenshots/customer-review-375.jpg) | ![Order](docs/screenshots/admin-order-1280.jpg) |

| Admin inbox | Accounting sync | WhatsApp simulator |
|---|---|---|
| ![Inbox](docs/screenshots/admin-inbox-1280.jpg) | ![Sync](docs/screenshots/admin-sync-1280.jpg) | ![Simulator](docs/screenshots/admin-simulator-1280.jpg) |

## Try it in one command

```powershell
npm install
npm run demo
```

Node 24 required. The demo needs no accounts and no `.env`, and nothing leaves your machine. It starts an in-memory MongoDB, a fake TallyPrime, the WhatsApp simulator and a fictional distributor ("Demo Frozen Foods"), then prints:

- the admin logins (owner, manager, order desk, salesman);
- a customer link.

Open http://localhost:4000/admin, go to **WhatsApp simulator**, send `hi` or `10 kulfi 2 fries`, place the order from the link, approve it, and watch the chip turn **In Tally**.

The demo data also has the everyday problems:
- two overdue customers;
- a pending "I've paid" to confirm;
- a new number to add;
- a voucher Tally rejected. Corner Kirana's Tally ledger is mistyped: fix it on the customer, then press **Retry** on Accounting sync.
- one voucher that needs checking by hand.

## What it does

**Customers** (WhatsApp + phone web)
- Send `hi` for a menu: new order, repeat last order, order status, balance, talk to us. Hinglish keywords work (`naya order`, `hisab`, `wahi`).
- Type an order the way they already do (`10 kulfi, ek peti malai`) and get "I understood…" plus a pre-filled cart. Nothing is ordered until they confirm.
- Shop with their own prices, MOQ/step-aware steppers, a server-calculated total, and a review step. If prices changed meanwhile, they are told before placing.
- My orders with a timeline, invoices (HTML/PDF), reorder and cancel. Account page with balance, ageing, a UPI pay link and QR, and "I've paid".
- WhatsApp updates: received, approved with the invoice PDF, dispatched, delivered, payment received, reminders. `STOP` opts out.

**Staff** (admin, roles: owner, manager, order desk, salesman)
- Inbox of things to act on; orders with search, filters and bulk approve; order detail with GST breakdown, edits, reject reasons and fulfilment.
- Approval allocates a **gapless, per-financial-year GST invoice number**. Invoices print on A4 or an 80 mm thermal roll.
- Collections: balances, ageing, receipts (cash/UPI/cheque/transfer) allocated oldest-first, "I've paid" confirmations, reminders, statements, adjustments.
- Customers (multi-phone, GSTIN, credit), pending registrations from unknown numbers, catalog, price lists, CSV import/export.
- Picking summary and packing slips; settings; users; audit log; accounting sync page with plain-language Tally error hints and "Download XML".

**Accounting**
- Sales and receipt vouchers with CGST/SGST or IGST, round-off and bill-wise references. Ledger names come from Settings.
- An outbox with leases. A Tally Bridge on the Tally PC polls over outbound HTTPS, so the office opens no port. A "sent but no answer" voucher is checked in Tally before any re-post.

## Architecture

```mermaid
flowchart LR
  WA[Customer WhatsApp] <--> Meta[Meta Cloud API]
  Meta -- signed webhook --> API
  Phone[Customer phone] -- shop --> API
  Staff[Staff browser] -- admin --> API
  subgraph Host[One container]
    API[API: Express 5 + scheduler] --- Web[React SPA build]
  end
  API <--> DB[(MongoDB Atlas)]
  Bridge[Tally Bridge on the Tally PC] -- HTTPS poll --> API
  Bridge -- XML :9000 --> Tally[(TallyPrime)]
```

TypeScript on Node 24, run directly through type stripping (no server build). It is an npm-workspaces monorepo:

| Path | What |
|---|---|
| `packages/core` | Domain rules: paise money, GST, GSTIN, IST/FY dates, pricing, state machines, permissions, numbering, receivables, UPI, text-order parser |
| `packages/tally` | Voucher XML builders, export queries, response parser |
| `packages/whatsapp` | Meta Cloud API client, signature check, simulator |
| `packages/fake-tally` | TallyPrime fake for tests and the demo |
| `apps/api` | Express 5 + MongoDB: sessions, permissions, orders, invoices, receipts, sync, WhatsApp |
| `apps/web` | React 19: customer shop + lazy-loaded admin |
| `apps/bridge` | Tally Bridge agent (no third-party dependencies) |
| `tools` | demo, seed, create-user, migrate-legacy, perf, lighthouse, package-bridge |

More: [Architecture](docs/ARCHITECTURE.md) · [Decisions (ADRs)](docs/adr/README.md) · [Tally integration](docs/ACCOUNTING_INTEGRATION.md) · [Invoicing & GST](docs/INVOICING_AND_GST.md) · [WhatsApp](docs/WHATSAPP.md) · [Security](docs/SECURITY.md) · [Backups](docs/BACKUPS.md)

## Development

```powershell
npm install
npm run dev          # API (watch mode) + Vite dev server; needs a .env (MongoDB replica set)
npm run check        # format, lint, typecheck, all tests, build (what CI runs)
npm test             # tests only
npm run perf         # 500 items / 200 customers / 5,000 orders timing fixture
npm run package:bridge   # dist/tally-bridge for the Tally PC
```

To run against a real database, copy `.env.example` to `.env`; every variable is validated at start. See [Deployment guide](docs/DEPLOYMENT_GUIDE.md) for the full table.

## Quality

- **Tests:** 526 automated tests, all passing:
  - `node:test` for packages, API, bridge and tools, the API running against an in-memory MongoDB replica set;
  - Vitest + Testing Library for the web app.
- **Coverage gates:** core/tally/whatsapp 95%, fake-tally 90%, bridge 85%, API 80%. Measured: core 99.5%, tally/whatsapp/bridge 100%, API 97.4%.
- **Lighthouse (mobile):** accessibility 100 on shop, orders and account. The initial customer JS is 84 kB gzip.
- **Perf fixture:** 5,000 orders; every timed API request has a median under 100 ms on a laptop.
- **`npm audit`:** 0 vulnerabilities.

Details and caveats: [Quality report](docs/QUALITY_REPORT.md).

## Deployment

Not deployed yet. Ready to deploy:

- a multi-stage [`Dockerfile`](Dockerfile);
- an example [`render.yaml`](render.yaml);
- the packaged Tally Bridge with Windows service instructions.

Two options are described in the [Deployment guide](docs/DEPLOYMENT_GUIDE.md): a cloud app with the bridge (recommended), or everything on the Tally PC behind a tunnel. Go-live steps that need the business owner (accounts, Tally verification, WhatsApp approval, data migration) are in the [Owner checklist](docs/OWNER_CHECKLIST.md).

## Roadmap

After v1: a payment gateway, GSP/e-invoice integration, Busy/Marg/Zoho exports, WhatsApp Flows and catalog, a Hindi UI, voice-note transcription and an LLM order parser. See [Improvement roadmap](docs/IMPROVEMENT_ROADMAP.md) and [Status](docs/FINAL_STATUS.md).

## History

This began as a prototype (Express + Mongoose + Twilio + Vite) that proved Tally would accept its vouchers. It was audited ([Technical audit](docs/TECHNICAL_AUDIT.md)) and rebuilt from scratch. The [parity checklist](docs/PARITY_CHECKLIST.md) shows every old capability in the new system. Changes are in the [Changelog](docs/CHANGELOG.md).
