# Project Overview — Tally Automation

> Audit date: 2026-11-20 · Commit audited: `325abf2` (main) · Status: **working prototype, not launch-ready**

## 1. Workspace inventory

This session's workspace is `D:\Development\tally-project`, which contains **one product** split into two apps:

| Part | Path | Stack | Size |
|---|---|---|---|
| Backend API + WhatsApp webhook | `backend/` | Node 24, Express 5, Mongoose 9 (MongoDB Atlas), Twilio, JWT/bcrypt, Zod 4, Winston | ~860 lines JS |
| Web app (customer order form + admin panel) | `frontend/` | React 19, Vite 8, React Router 7, axios, hand-written CSS | ~630 lines JSX, ~1,090 lines CSS |

GitHub: `pavitarmodgil/tally-automation` (**private**). 11 commits, all between 2026-03-21 and 2026-04-05.

The parent folder `D:\Development` holds other projects (College-ERP, Healthysmile, Portfolio, RS-Bakers_Website, finapp, e-learning, otp_watcher, …). They are outside this session's workspace and were **not** audited here.

## 2. What it does

A wholesale distributor who keeps their books in **TallyPrime** receives orders from retail customers (bakeries, shops) on WhatsApp and re-types each one into Tally as a Sales voucher. This project automates that loop:

```
Customer (WhatsApp)          Backend (Express)                 Admin (browser)           TallyPrime (Windows PC)
──────────────────           ─────────────────                 ───────────────           ───────────────────────
sends "order"  ──Twilio──►  /whatsapp/incoming
                            looks up phone in MongoDB
               ◄── reply ── "Here is your link: /order/<phone>"
opens link ──────────────►  GET /api/customers/:phone, /api/items
picks quantities, submits ► POST /api/orders  (stored "pending")
                                                               logs in (JWT), sees orders
                                                               clicks "Send to Tally" ─►
                            POST /api/orders/:id/send
                            GST split (CGST/SGST), build XML
                            save XML to backend/output/  ─────────────────────────────►  HTTP :9000 Import Data
                            mark "sent" on <CREATED>1  ◄──────────────────────────────  <RESPONSE>…
```

**Evidence it has worked end to end:** `backend/logs/app.log` records three vouchers accepted by TallyPrime (`<CREATED>1</CREATED>`, `<ERRORS>0</ERRORS>`) on 2026-03-29, and `backend/output/` holds 8 generated voucher XML files.

## 3. Intended users

| User | Job to be done | Touchpoint |
|---|---|---|
| Distributor owner / accountant ("admin") | Get customer orders into Tally without re-typing, with correct GST | `/admin` web panel |
| Retail customer (e.g. a bakery) | Place a repeat wholesale order quickly from a phone | WhatsApp + `/order/:phone` mobile page |

The sample catalog (kulfi, ice-cream combo, frozen fries) suggests a frozen-food distributor. The UI brand "Architectural Wholesale" looks like a leftover design-template name and does not match the catalog.

## 4. Architecture as built

- **Runtime topology (current):** everything runs on the Tally PC. The Vite **dev server** (`:5173`) is exposed to the internet through ngrok and proxies `/api` and `/whatsapp` to Express (`:5000`). Express calls TallyPrime at `http://localhost:9000`. MongoDB is on Atlas.
- **Backend layout:** `server.js` holds config, middleware, the `Order` model, and all routes. Helpers live in `src/` (`calculator.js` GST maths, `xmlBuilder.js` Tally XML, `whatsapp.js` Twilio router, `middleware/`, `models/Customer.js`, `models/Item.js`, `seed.js`).
- **Data model (MongoDB):**
  - `Customer { phone (unique), name }`
  - `Item { name (unique, = Tally stock item name), rate (ex-GST), gst %, unit (Tally unit symbol) }`
  - `Order { customer, phone, items[{name, qty, finalPrice}], status: pending|sent, linkUsed, voucherNumber, createdAt, sentAt }`
- **Seeding:** `node src/seed.js` copies `backend/data/customers.json` and `items.json` into MongoDB. There is no UI for managing customers or items.

## 5. API surface

| Method | Route | Auth | Purpose |
|---|---|---|---|
| GET | `/health` | none | Liveness (does not check DB) |
| POST | `/api/auth/login` | none, 5/15 min | Shared admin password → 8 h JWT |
| GET | `/api/customers` | JWT | List customers |
| GET | `/api/customers/:phone` | **none** | Validate order link, return customer name |
| GET | `/api/items` | none | Catalog |
| POST | `/api/orders` | **none**, 10/h | Customer submits order |
| GET | `/api/orders[?status=]` | JWT | Admin order list |
| GET | `/api/orders/:id` | JWT | Order detail (unused by UI) |
| POST | `/api/orders/:id/send` | JWT | Build voucher XML and push to Tally |
| POST | `/whatsapp/incoming` | **none (no Twilio signature check)** | Twilio webhook |

## 6. Current state in one paragraph

The core idea works and the hardest domain piece — producing Tally-accepted Sales vouchers with a balanced GST split — is solved. Around it, the product is a single-business prototype: prices come from the customer's browser, order links are just phone numbers, each customer can only ever order once, the public site runs on a dev server through a temporary tunnel, there are no tests, and the admin panel only covers the order list. See [TECHNICAL_AUDIT.md](TECHNICAL_AUDIT.md) for evidence and [IMPROVEMENT_ROADMAP.md](IMPROVEMENT_ROADMAP.md) for the plan.
